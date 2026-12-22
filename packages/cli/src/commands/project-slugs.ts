import type { Command } from 'commander';
import {
  isProjectSlug,
  type Project,
  type ProjectMember,
  type ProjectRole,
  type Team,
  type TeamMemberInfo
} from '@antasphere/chassis-contract';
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
 * stamp that is no slug, an archived project (read-only until brought back),
 * and a project that people OUTSIDE its team are on.
 *
 * That last one is why the stamp is not simply trusted. It is metadata, which
 * anyone may write on a project of their own: a member could stamp theirs with
 * the name of a team they do not sit in, and the slug would bring that team's
 * decks to them. The server refuses a member who writes such a slug; this
 * command, run by an owner, must not write it for them. So a project somebody
 * else than its team and the workspace's owners and admins is on is named with
 * those people, and given its slug by hand once they are known to belong.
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
  | 'archived'
  /** People or teams outside its project team are on it: they would read what the team puts there. */
  | 'outsiders';

/** A person or a team on the project by an entry of their own. */
export interface SlugPlanEntry {
  kind: 'person' | 'team';
  id: string;
  name: string;
  /** A person's address: a display name is chosen by who bears it. Null for a team. */
  email: string | null;
  role: ProjectRole;
}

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
  /** The role that team already holds on the project, given by hand; null = not on it. */
  teamRole: ProjectRole | null;
  /**
   * Who holds a place on the project in their own name, whatever they are to
   * its team. They keep reading what lands there, and the team's list here is
   * as old as its people's last visit: somebody taken off the team at the
   * account site stays on it until they come back. So a row that will be
   * written says them too, and the person who runs this judges.
   */
  people: SlugPlanEntry[];
  /** On `outsiders`: those on it who are neither in its team nor known owners or admins. */
  outsiders: SlugPlanEntry[];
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
      team: team ? { teamId: team.id, name: team.name, membersCount: team.membersCount } : null,
      teamRole: null,
      people: [],
      outsiders: []
    };
  });
}

/**
 * The project's own team as the workspace knows it: the project team of the
 * slug, or the ordinary team Exos made under the name `project-<slug>`, for as
 * long as nobody marked it at the account site.
 */
export function ownTeamOf(stamp: string, teams: readonly Team[]): Team | undefined {
  return (
    teams.find((t) => t.kind === 'project' && t.projectKey === stamp) ??
    teams.find((t) => t.hubTeamId !== null && t.slug === `project-${stamp}`)
  );
}

/** A row that would be written, held against who is on the project today. Pure, like the plan. */
export function withAccess(
  row: SlugPlanRow,
  on: {
    members: readonly ProjectMember[];
    ownTeam: Team | undefined;
    /** The people of that team, by user id. */
    ownPeople: ReadonlySet<string>;
    /** The workspace's owners and admins, who read every project anyway. */
    admins: ReadonlySet<string>;
  }
): SlugPlanRow {
  const entries = on.members.map((m): SlugPlanEntry =>
    m.kind === 'team'
      ? { kind: 'team', id: m.teamId, name: m.name, email: null, role: m.role }
      : { kind: 'person', id: m.userId, name: m.name, email: m.email, role: m.role }
  );
  const outsiders = entries.filter((e) =>
    e.kind === 'team' ? e.id !== on.ownTeam?.id : !on.admins.has(e.id) && !on.ownPeople.has(e.id)
  );
  const held = on.members.find((m) => m.kind === 'team' && m.teamId === on.ownTeam?.id);
  return {
    ...row,
    status: outsiders.length > 0 ? 'outsiders' : row.status,
    teamRole: held?.role ?? null,
    people: entries.filter((e) => e.kind === 'person'),
    outsiders
  };
}

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

const nameOf = (e: SlugPlanEntry): string => {
  if (e.kind === 'team') return `the team "${e.name}" (${e.role})`;
  return `${e.name ? `${e.name} <${e.email}>` : e.email} (${e.role})`;
};

/** What a row says to the person, after its name and its stamp. */
function explain(row: SlugPlanRow, done: boolean): string {
  switch (row.status) {
    case 'set': {
      const gain = row.team
        ? `its team ("${row.team.name}", ${people(row.team.membersCount)}) ${done ? 'is' : 'becomes'} editor of it` +
          (row.teamRole !== null && row.teamRole !== 'editor'
            ? ` (${done ? 'it was' : 'it is'} ${row.teamRole} ${done ? 'before' : 'today'})`
            : '')
        : 'no project team has this slug yet, so nobody gains access';
      const own =
        row.people.length > 0 ? `; on it in their own name: ${row.people.map(nameOf).join(', ')}` : '';
      return `${done ? 'given' : 'would be given'} the slug; ${gain}${own}`;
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
    case 'outsiders': {
      const who = row.outsiders.map(nameOf).join(', ');
      return (
        `left alone: ${who} ${row.outsiders.length === 1 ? 'is' : 'are'} on it and not in its project team, ` +
        `and would read what the team puts there. If that is right: ` +
        `slideless projects update ${row.projectId} --slug ${row.stamp}. If this is not the team's project: ` +
        `slideless projects archive ${row.projectId}, and the team's next push makes its own`
      );
    }
  }
}

/** Every row of one of the paged lists. */
async function everyRow<T>(
  read: (cursor?: string) => Promise<{ rows: T[]; nextCursor: string | null }>
): Promise<T[]> {
  return drainPages(await read(), (cursor) => read(cursor));
}

/**
 * The plan with each row that would be written held against who is on the
 * project. Reads only, and only what a key may read: the workspace's member
 * list is a person's page, closed to every key, so the owners and admins are
 * the ones the teams' own lists name (each seat carries the person's role in
 * the workspace) and the person running this. An owner in no team at all is
 * therefore named like anybody else, which holds a slug back and grants
 * nothing.
 */
async function readAccess(
  ctx: CliContext,
  plan: readonly SlugPlanRow[],
  teams: readonly Team[],
  runBy: string
): Promise<SlugPlanRow[]> {
  if (!plan.some((row) => row.status === 'set')) return [...plan];
  const peopleOf = new Map<string, TeamMemberInfo[]>();
  for (const team of teams) {
    peopleOf.set(
      team.id,
      await everyRow(async (cursor) => {
        const page = await ctx.client.teamMembers(team.id, { limit: 100, ...(cursor ? { cursor } : {}) });
        return { rows: page.members, nextCursor: page.nextCursor };
      })
    );
  }
  const admins = new Set([runBy]);
  for (const m of [...peopleOf.values()].flat()) {
    if (m.role === 'owner' || m.role === 'admin') admins.add(m.userId);
  }
  const out: SlugPlanRow[] = [];
  for (const row of plan) {
    if (row.status !== 'set') {
      out.push(row);
      continue;
    }
    const ownTeam = ownTeamOf(row.stamp, teams);
    const members = await everyRow(async (cursor) => {
      const page = await ctx.client.projectMembers(row.projectId, {
        limit: 100,
        ...(cursor ? { cursor } : {})
      });
      return { rows: page.members, nextCursor: page.nextCursor };
    });
    const seated = ownTeam ? peopleOf.get(ownTeam.id)! : [];
    out.push(withAccess(row, { members, ownTeam, ownPeople: new Set(seated.map((m) => m.userId)), admins }));
  }
  return out;
}

async function readWorkspace(ctx: CliContext): Promise<{ projects: Project[]; teams: Team[] }> {
  const projects = await everyRow(async (cursor) => {
    const page = await ctx.client.projects({ archived: 'all', limit: 100, ...(cursor ? { cursor } : {}) });
    return { rows: page.projects, nextCursor: page.nextCursor };
  });
  const teams = await everyRow(async (cursor) => {
    const page = await ctx.client.teams({ limit: 100, ...(cursor ? { cursor } : {}) });
    return { rows: page.teams, nextCursor: page.nextCursor };
  });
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
      const plan = await readAccess(ctx, planSlugs(held.projects, held.teams), held.teams, me.user.id);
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
