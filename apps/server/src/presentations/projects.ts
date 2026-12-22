import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { presentationProjects } from '@slideless/db';
import type { Principal } from '@antasphere/chassis-contract';
import { projects, type DbConn } from '@antasphere/chassis-db';
import { projectGrantPredicate, projectIdByRef } from '@antasphere/chassis-server/projects';

/**
 * The PROJECT branch of the deck access rules (ADR 026, amending ADR 013).
 *
 * A deck linked to a project (`presentation_projects`) is READ by every
 * member of that project, whatever their role, and WRITTEN by its editors and
 * managers while the project is not archived. `canAdministerDeck` does not
 * know projects: deleting a deck and managing its collaborators stay the
 * owner's and the workspace admins'.
 *
 * Both predicates are the chassis' own question (`projectGrantPredicate`)
 * asked over this tool's link table, so the guest refusal, the live
 * membership, the role ladder and the archived-write rule are the chassis'
 * and cannot drift here. `deckId` is a SQL reference to a presentation id IN
 * THE CALLER'S QUERY, always qualified (`p.id`, `"presentations"."id"`) or a
 * bound value: see the select-list trap documented on the chassis builder.
 *
 * The READ predicate has THREE homes, and they change together:
 * `canReadDeck`, the list's WHERE, and `blobReadScope` (service.ts). Each is
 * pinned on its own by `deck-projects.test.ts`.
 */
type AccessPrincipal = Pick<Principal, 'userId' | 'workspaceId' | 'role' | 'origin'>;

export function deckProjectReadPredicate(principal: AccessPrincipal, deckId: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM presentation_projects dpp_r
    WHERE dpp_r.presentation_id = ${deckId}
      AND ${projectGrantPredicate(principal, sql`dpp_r.project_id`, { atLeast: 'viewer', access: 'read' })}
  )`;
}

export function deckProjectWritePredicate(principal: AccessPrincipal, deckId: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM presentation_projects dpp_w
    WHERE dpp_w.presentation_id = ${deckId}
      AND ${projectGrantPredicate(principal, sql`dpp_w.project_id`, { atLeast: 'editor', access: 'write' })}
  )`;
}

/** `presentations.id`, always qualified: safe wherever drizzle would drop the table name. */
export const PRESENTATIONS_ID: SQL = sql.raw('"presentations"."id"');

/**
 * True when the principal may LINK a resource of their own to this project:
 * editor or more, project not archived (the chassis' archived-write rule).
 */
export function canLinkIntoProject(
  conn: DbConn,
  principal: AccessPrincipal,
  projectId: string
): Promise<boolean> {
  return holds(
    conn,
    projectGrantPredicate(principal, sql`${projectId}::uuid`, { atLeast: 'editor', access: 'write' })
  );
}

/**
 * The projects a NEW deck is born in, each named by its id or its slug
 * (chassis 2.3.0): resolved inside the workspace, one id per project however
 * often and however it was named, the rows locked FOR SHARE, and the caller an
 * editor or more of each with none archived (`canLinkIntoProject`). Runs in
 * the commit's transaction.
 *
 * The refusal carries the reference AS TYPED, never the id it resolved to: a
 * slug no project carries and a project the caller cannot read must answer the
 * very same bytes, or the answer would hand out the id of a project whose
 * existence is not theirs to learn. And the references are JUDGED in the order
 * they were given, a missing one like an unreadable one: naming the missing
 * one first would tell, of `[acme, surely-not-there]`, whether "acme" exists.
 */
export async function resolveLinkTargets(
  tx: DbConn,
  principal: AccessPrincipal,
  refs: readonly string[]
): Promise<{ ok: true; projectIds: string[] } | { ok: false; ref: string }> {
  const targets: Array<{ ref: string; id: string | null }> = [];
  for (const ref of refs) {
    targets.push({ ref, id: await projectIdByRef(tx, principal.workspaceId, ref) });
  }
  const projectIds = [...new Set(targets.flatMap((t) => (t.id === null ? [] : [t.id])))];
  // The project rows FOR SHARE first, like `linkProject`: an archive landing
  // between this check and the link insert waits here, or is seen by the check
  // (a fresh snapshot per statement under READ COMMITTED). A phantom id locks
  // nothing and fails the check.
  if (projectIds.length > 0) {
    await tx
      .select({ id: projects.id })
      .from(projects)
      .where(and(inArray(projects.id, projectIds), eq(projects.workspaceId, principal.workspaceId)))
      .for('share');
  }
  for (const { ref, id } of targets) {
    if (id === null || !(await canLinkIntoProject(tx, principal, id))) return { ok: false, ref };
  }
  return { ok: true, projectIds };
}

async function holds(conn: DbConn, predicate: SQL): Promise<boolean> {
  const { rows } = await conn.execute(sql`SELECT ${predicate} AS ok`);
  return (rows[0] as { ok: boolean } | undefined)?.ok === true;
}

/** True when the principal READS this deck through a project it is linked to. */
export function readsDeckThroughProject(
  conn: DbConn,
  principal: AccessPrincipal,
  deckId: string
): Promise<boolean> {
  if (principal.origin === 'guest') return Promise.resolve(false);
  return holds(conn, deckProjectReadPredicate(principal, sql`${deckId}::uuid`));
}

/** True when the principal WRITES this deck through a live project it is an editor or manager of. */
export function writesDeckThroughProject(
  conn: DbConn,
  principal: AccessPrincipal,
  deckId: string
): Promise<boolean> {
  if (principal.origin === 'guest') return Promise.resolve(false);
  return holds(conn, deckProjectWritePredicate(principal, sql`${deckId}::uuid`));
}

/**
 * The deck's CURRENT project ids, read on `conn` (the transaction of the
 * write an event reports, so the list is the one that write sees): the
 * `project` subject of every deck webhook event (PRDCT-3483). No access
 * rule here: an event is the workspace's, and the endpoint filter is an id
 * list, never a read grant.
 */
export async function projectIdsOf(conn: DbConn, deckId: string): Promise<string[]> {
  const rows = await conn
    .select({ projectId: presentationProjects.projectId })
    .from(presentationProjects)
    .where(eq(presentationProjects.presentationId, deckId))
    .orderBy(presentationProjects.projectId);
  return rows.map((r) => r.projectId);
}
