import { sql } from 'drizzle-orm';
import type { DbConn } from '@antasphere/chassis-db';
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
  guard: async (candidate, { db }) => !(await stampedProjectAwaits(db, candidate))
} as const satisfies ProjectTeamsDeclaration<unknown>;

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
 * a project's manager may write: the worst a false one does is hold back a
 * binding, never grant one.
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
