import type { Command } from 'commander';
import { isProjectSlug, type Project, type Team } from '@antasphere/chassis-contract';
import {
  CliApiRefusal,
  drainPages,
  explainProjectRefusal,
  printJson,
  table,
  type CliIo
} from '@antasphere/chassis-cli';
import { PlatformApiError } from '@slideless/sdk';
import { requireApiKey, resolveContext, type CliContext } from '../cli.js';

/**
 * `projects slugs-from-exos`: give each project Exos made here the slug Exos
 * already wrote on it (PRDCT-6938).
 *
 * Exos creates a client's Slideless project and stamps `metadata.exos.slug` on
 * it. That was done before a project had a slug of its own, so those projects
 * answer to their id alone and no project team reaches them. This command
 * copies the stamp into the slug, once, for an owner or an admin.
 *
 * It is a person's act, not a migration, on purpose. A slug is what a project
 * team binds to: writing it can give the team's people editor on the project in
 * the same second. So the default run writes NOTHING and says, project by
 * project, what would change and who would gain access; `--apply` does it.
 *
 * What it leaves alone, each said by name: a project that already has a slug,
 * a stamp two projects share, a stamp another project already answers to, a
 * stamp that is no slug, an archived project (read-only until brought back).
 */

/** Why a stamped project is or is not given its slug. */
export type SlugPlanStatus =
  /** It will be (or was) given the slug. */
  | 'set'
  /** Its slug is already the stamp. */
  | 'already'
  /** It has another slug, which stays: someone chose it. */
  | 'other_slug'
  /** Another project has this slug, or carries the same stamp. */
  | 'collision'
  | 'malformed'
  | 'archived';

export interface SlugPlanRow {
  projectId: string;
  name: string;
  /** What Exos wrote on the project. */
  stamp: string;
  /** The project's slug today. */
  slug: string | null;
  status: SlugPlanStatus;
  /** On a collision: the other projects that hold or claim the slug. */
  conflictsWith: Array<{ projectId: string; name: string }>;
  /** The project team of this slug here, whose people get editor with it; null = none yet, nobody gains anything. */
  team: { teamId: string; name: string; membersCount: number } | null;
}

/** The slug Exos wrote on the project, or null when there is no stamp at all. */
export function exosStampOf(project: Pick<Project, 'metadata'>): string | null {
  const exos = project.metadata.exos;
  if (typeof exos !== 'object' || exos === null || Array.isArray(exos)) return null;
  const slug = (exos as { slug?: unknown }).slug;
  return typeof slug === 'string' && slug !== '' ? slug : null;
}

/** The plan, from what the workspace holds. Pure: the dry run and `--apply` read the same one. */
export function planSlugs(projects: readonly Project[], teams: readonly Team[]): SlugPlanRow[] {
  const stamped = projects.flatMap((project) => {
    const stamp = exosStampOf(project);
    return stamp === null ? [] : [{ project, stamp }];
  });
  return stamped.map(({ project, stamp }) => {
    const others = projects.filter(
      (other) =>
        other.id !== project.id &&
        (other.slug === stamp ||
          // Another live project still waiting for the very same slug.
          (other.slug === null && other.archivedAt === null && exosStampOf(other) === stamp))
    );
    const status: SlugPlanStatus = !isProjectSlug(stamp)
      ? 'malformed'
      : project.slug === stamp
        ? 'already'
        : project.slug !== null
          ? 'other_slug'
          : project.archivedAt !== null
            ? 'archived'
            : others.length > 0
              ? 'collision'
              : 'set';
    const team = teams.find((t) => t.kind === 'project' && t.projectKey === stamp);
    return {
      projectId: project.id,
      name: project.name,
      stamp,
      slug: project.slug,
      status,
      conflictsWith: status === 'collision' ? others.map((o) => ({ projectId: o.id, name: o.name })) : [],
      team: team ? { teamId: team.id, name: team.name, membersCount: team.membersCount } : null
    };
  });
}

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** What a row says to the person, after its name and its stamp. */
function explain(row: SlugPlanRow, done: boolean): string {
  switch (row.status) {
    case 'set': {
      const gain = row.team
        ? `its team ("${row.team.name}", ${people(row.team.membersCount)}) ${done ? 'is' : 'becomes'} editor of it`
        : 'no project team has this slug yet, so nobody gains access';
      return `${done ? 'given' : 'would be given'} the slug; ${gain}`;
    }
    case 'already':
      return 'already has it';
    case 'other_slug':
      return `left alone: it already has the slug "${row.slug}"`;
    case 'collision':
      return `left alone: ${row.conflictsWith.map((c) => `"${c.name}" (${c.projectId})`).join(', ')} holds or claims the same slug`;
    case 'malformed':
      return 'left alone: this is not a slug (lowercase letters, digits and single hyphens)';
    case 'archived':
      return 'left alone: archived, so read-only';
  }
}

async function readWorkspace(ctx: CliContext): Promise<{ projects: Project[]; teams: Team[] }> {
  const firstProjects = await ctx.client.projects({ archived: 'all', limit: 100 });
  const projects = await drainPages(
    { rows: firstProjects.projects, nextCursor: firstProjects.nextCursor },
    async (cursor) => {
      const page = await ctx.client.projects({ archived: 'all', limit: 100, cursor });
      return { rows: page.projects, nextCursor: page.nextCursor };
    }
  );
  const firstTeams = await ctx.client.teams({ limit: 100 });
  const teams = await drainPages(
    { rows: firstTeams.teams, nextCursor: firstTeams.nextCursor },
    async (cursor) => {
      const page = await ctx.client.teams({ limit: 100, cursor });
      return { rows: page.teams, nextCursor: page.nextCursor };
    }
  );
  return { projects, teams };
}

export function registerProjectSlugCommands(projects: Command, io: CliIo): void {
  projects
    .command('slugs-from-exos')
    .description(
      'Give each project Exos made here the slug Exos wrote on it (owner or admin). ' +
        'Without --apply nothing is written: it says what would change'
    )
    .option('--apply', 'write the slugs; without it the command only reads', false)
    .action(async (opts: { apply: boolean }, cmd: Command) => {
      const ctx = resolveContext(cmd, io);
      await requireApiKey(ctx);
      const me = await ctx.client.me();
      // Anyone else sees only their own projects, and a plan over half the
      // workspace would miss the collisions with the other half.
      if (me.role !== 'owner' && me.role !== 'admin') {
        throw new CliApiRefusal(
          'Only an owner or an admin of the workspace runs this: it reads every project, and only they write a slug by hand.',
          403
        );
      }
      const held = await readWorkspace(ctx);
      if (held.projects.some((p) => p.slug === undefined)) {
        throw new CliApiRefusal(
          'This instance is older than the project slugs, so there is nothing to fill in yet. Run this again once it is updated.',
          409
        );
      }
      const plan = planSlugs(held.projects, held.teams);
      const failed = new Map<string, string>();
      if (opts.apply) {
        for (const row of plan) {
          if (row.status !== 'set') continue;
          try {
            const updated = await ctx.client.updateProject(row.projectId, { slug: row.stamp });
            if (updated.slug !== row.stamp)
              failed.set(row.projectId, 'the instance answered without the slug');
          } catch (e) {
            if (!(e instanceof PlatformApiError)) throw e;
            failed.set(row.projectId, explainProjectRefusal(e, 'project') ?? e.message);
          }
        }
      }
      const toSet = plan.filter((r) => r.status === 'set');
      const left = plan.filter((r) => r.status !== 'set' && r.status !== 'already').length;
      const already = plan.filter((r) => r.status === 'already').length;
      if (ctx.json) {
        printJson(io, {
          workspace: me.workspace ? { id: me.workspace.id, name: me.workspace.name } : null,
          applied: opts.apply,
          projects: plan.map((row) => ({
            ...row,
            written: opts.apply && row.status === 'set' && !failed.has(row.projectId),
            error: failed.get(row.projectId) ?? null
          })),
          unstamped: held.projects.length - plan.length
        });
      } else {
        io.out.write(
          `${me.workspace?.name ?? 'This workspace'}: ${held.projects.length} project${held.projects.length === 1 ? '' : 's'}, ${plan.length} stamped by Exos.\n`
        );
        if (plan.length > 0) {
          io.out.write(
            table(
              plan.map((row) => [
                row.stamp,
                row.name,
                failed.has(row.projectId)
                  ? `NOT written: ${failed.get(row.projectId)}`
                  : explain(row, opts.apply)
              ])
            )
          );
        }
        const tail = `${already} already had it, ${left} left alone`;
        io.out.write(
          opts.apply
            ? `${toSet.length - failed.size} slug${toSet.length - failed.size === 1 ? '' : 's'} written, ${failed.size} refused, ${tail}.\n`
            : toSet.length === 0
              ? `Nothing to write: ${tail}.\n`
              : `${toSet.length} slug${toSet.length === 1 ? '' : 's'} to write, ${tail}. Nothing was written: run it again with --apply.\n`
        );
      }
      if (failed.size > 0) {
        throw new CliApiRefusal(
          `${failed.size} slug${failed.size === 1 ? ' was' : 's were'} refused; the others are written. Run it again once that is settled: what is done is not done twice.`,
          409
        );
      }
    });
}
