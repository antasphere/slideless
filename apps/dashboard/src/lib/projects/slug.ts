import { isProjectSlug } from '@antasphere/chassis-contract';
import type { MessageKey } from '$lib/i18n';
import { errorCode, projectRefusalKey } from './errors';
import type { Project } from './types';

/**
 * The slug field of a project's edit (chassis 2.3.0): who gets it open, what
 * the edit sends, and what a refusal of the slug does to the rest of the edit.
 * The dashboard's reading of the server's rules, never the rules themselves:
 * the server answers 403 `managed_by_hub` and 403 `slug_restricted` whatever
 * this file says. In one place the dashboard is stricter than the server: a
 * manager who is neither owner nor admin gets the whole field read-only,
 * where the server would let them CLEAR the slug of a project bound to
 * nothing (the CLI's `--clear-slug` does it).
 */

/** Who is looking at the field, and in which workspace of which tool. */
export interface SlugViewer {
  /** The person's role in the workspace (`me.role`). */
  workspaceRole: string;
  /** The workspace's people and teams come from the account site (`me.workspace.hubOrigin`). */
  hubManaged: boolean;
  /**
   * The tool binds a project to its team (`projectTeams` in the server's tool
   * definition, on unless `false`; the dashboard's `tool.project.teams` says
   * the same). False: a slug is a name and nothing else, any manager's to write.
   */
  toolBinds: boolean;
}

/**
 * Why the field is read-only, or null when it is open.
 * `bound`: the project is bound to its team and its slug follows the team's key.
 * `restricted`: in a hub-managed workspace of a tool that binds, a slug gives a
 * project team access to the project, so an owner or an admin sets it by hand,
 * never a manager who is neither.
 */
export type SlugLock = 'bound' | 'restricted' | null;

export function slugLock(project: Pick<Project, 'hubTeamId'>, viewer: SlugViewer): SlugLock {
  if (!viewer.toolBinds) return null;
  if (project.hubTeamId !== null) return 'bound';
  const adminOrOwner = viewer.workspaceRole === 'owner' || viewer.workspaceRole === 'admin';
  return viewer.hubManaged && !adminOrOwner ? 'restricted' : null;
}

/** True when a slug written here binds the project to the team of that key. */
export const slugBinds = (viewer: SlugViewer): boolean => viewer.toolBinds && viewer.hubManaged;

/**
 * The slug half of an edit: nothing when the field is locked or unchanged,
 * `null` when a slug was emptied, the new slug otherwise.
 */
export function slugChange(
  typed: string,
  project: Pick<Project, 'slug'>,
  lock: SlugLock
): { slug?: string | null } {
  const next = typed.trim();
  if (lock !== null || next === (project.slug ?? '')) return {};
  return { slug: next === '' ? null : next };
}

/** What is wrong with a slug as typed, before anything is sent; null when it may go. */
export function slugProblem(change: { slug?: string | null }): MessageKey | null {
  return typeof change.slug === 'string' && !isProjectSlug(change.slug) ? 'projects.slugInvalid' : null;
}

export type EditOutcome =
  /** Everything asked was written. */
  | { saved: 'all' }
  /** The slug was refused; the name and the description were written without it. */
  | { saved: 'rest'; slugRefusal: MessageKey };

/**
 * Save an edit so that a refused slug never costs the rest of it. The server
 * refuses a patch whole: a slug another project holds (409 `slug_taken`), one
 * this person may not set (403 `slug_restricted`) or one of a project bound
 * since the page was read (403 `managed_by_hub`) writes nothing, the name and
 * the description included. So on one of those three, and only when the edit
 * carried a slug, the rest goes again alone and the caller is told which
 * refusal the slug met. Any other failure is thrown as it came.
 */
export async function saveProjectEdit<P extends object>(
  update: (patch: P & { slug?: string | null }) => Promise<unknown>,
  rest: P,
  change: { slug?: string | null }
): Promise<EditOutcome> {
  try {
    await update({ ...rest, ...change });
    return { saved: 'all' };
  } catch (e) {
    const slugRefusal = 'slug' in change ? projectRefusalKey(errorCode(e)) : null;
    if (!slugRefusal) throw e;
    await update({ ...rest });
    return { saved: 'rest', slugRefusal };
  }
}
