import { sql } from 'drizzle-orm';
import type { DbConn } from '@antasphere/chassis-db';
import type { Logger } from '@antasphere/chassis-server/logger';
import type { ProjectTeamsDeclaration } from '@antasphere/chassis-server/projects';

/**
 * The hub's PROJECT TEAMS on Slideless's projects (chassis 2.3.0, PRDCT-6938).
 *
 * A project of the hub is a team of kind `project` carrying the project's
 * slug. The Slideless project of the same slug is bound to it by the chassis:
 * whoever sits in that team holds `editor` here, so they push and read the
 * project's decks (`presentation_projects`, projects.ts) with nobody granting
 * anything in Slideless. A push to a slug no Slideless project carries yet
 * makes the project on the spot, for someone who sits in its team.
 *
 * What a deck grants BY ITSELF is untouched: the owner, the collaborators and
 * the share links are not in this file and the binding never reads them.
 */
export const slidelessProjectTeams = {
  role: 'editor',
  createOnDemand: true,
  // It ANSWERS, it never throws: the chassis asks it project by project inside
  // one pass, and a project whose check could not be read stays unbound, said
  // in the log, while the others of the workspace bind. The next pass asks
  // again. The read has a transaction of its own (a savepoint when `db` is
  // already one), so its failure does not end the caller's.
  guard: async (candidate, { db, getTool }) => {
    try {
      return !(await db.transaction((tx) => stampedProjectAwaits(tx, candidate)));
    } catch (err) {
      const { workspaceId, projectId, slug } = candidate;
      getTool()?.logger.error(
        { err, workspaceId, projectId, slug },
        'project binding: the check for a stamped project failed, this project stays unbound until the next pass'
      );
      return false;
    }
  }
} as const satisfies ProjectTeamsDeclaration<{ logger: Logger }>;

/**
 * True when ANOTHER live project of the workspace still waits for this slug:
 * Exos wrote it on that project (`metadata.exos.slug`) before Slideless
 * projects had slugs, and the project has none yet.
 *
 * Without this check the first `push --project acme` between the release and
 * the slug backfill (`slideless projects slugs-from-exos`) would create a
 * second, empty project "acme" beside the one that holds the decks, and take
 * the slug from it for good. Refused, the binding is asked again on the next
 * run, and the first one after the backfill succeeds: the check answers
 * nothing once every stamped project has its slug.
 *
 * A project that is itself stamped with this slug is the one Exos means, and
 * passes. An archived project waits for nothing. The stamp is metadata, which
 * a project's manager may write, so nothing HERE grants on it: a false one
 * holds a binding back. What copies a stamp into a slug, and so can bind, is an
 * owner's command, and it leaves alone a project that people outside its team
 * are on (`packages/cli/src/commands/project-slugs.ts`).
 */
async function stampedProjectAwaits(
  db: DbConn,
  { workspaceId, projectId, slug }: { workspaceId: string; projectId: string; slug: string }
): Promise<boolean> {
  const { rows } = await db.execute(sql`
    SELECT EXISTS (
      SELECT 1 FROM projects waiting
       WHERE waiting.workspace_id = ${workspaceId}
         AND waiting.id <> ${projectId}
         AND waiting.slug IS NULL
         AND waiting.archived_at IS NULL
         AND waiting.metadata #>> '{exos,slug}' = ${slug}
    ) AND NOT EXISTS (
      SELECT 1 FROM projects candidate
       WHERE candidate.id = ${projectId}
         AND candidate.metadata #>> '{exos,slug}' = ${slug}
    ) AS awaits
  `);
  return (rows[0] as { awaits: boolean } | undefined)?.awaits === true;
}
