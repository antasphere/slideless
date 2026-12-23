import { projectRoleAtLeast } from '@antasphere/chassis-contract';
import type { Project, ProjectRole } from './types';

/**
 * Which controls of a project a person gets (PRDCT-2582). A control is on
 * screen only for who may use it: the server answers 403 to a reader who may
 * not do the act and 409 `project_archived` to every change of an archived
 * project but the unarchive, and this file is the dashboard's reading of the
 * same two rules, from the `myRole` the API hands over. It decides what is
 * SHOWN, never what is allowed.
 */
/** The contract's own rank of the three roles: `manager` contains `editor` contains `viewer`. */
export const atLeast = (role: ProjectRole, floor: ProjectRole): boolean => projectRoleAtLeast(role, floor);

type Facts = Pick<Project, 'myRole' | 'archivedAt'>;

const archived = (p: Facts) => p.archivedAt !== null;

export const projectCan = {
  /** Name, description. */
  edit: (p: Facts) => p.myRole === 'manager' && !archived(p),
  archive: (p: Facts) => p.myRole === 'manager' && !archived(p),
  /** The one change an archived project takes. */
  unarchive: (p: Facts) => p.myRole === 'manager' && archived(p),
  /** Add a member, change a role, remove someone else. */
  manageMembers: (p: Facts) => p.myRole === 'manager' && !archived(p),
  /**
   * Change the role of one member entry, or remove it. A manager may, on an
   * open project, except on the project's own team (`managed`, chassis
   * 2.3.0): that entry and its role come from the account site, and the
   * server answers 403 `managed_by_hub` to a manager and an owner alike.
   */
  changeMember: (p: Facts, member: { kind?: string; managed?: boolean }) =>
    p.myRole === 'manager' && !archived(p) && !(member.kind === 'team' && member.managed === true),
  /** What an editor does with the tool's resources: add their own, write the linked ones. */
  write: (p: Facts) => atLeast(p.myRole, 'editor') && !archived(p),
  /**
   * Leaving is removing your own row. A workspace admin who reads a project as
   * its manager without being a member of it has no row, so nothing to leave.
   * A team row carries no `userId` (PRDCT-2794): holding a role through a
   * team is not a row of one's own, so it never opens the leave.
   */
  leave: (p: Facts, members: ReadonlyArray<{ kind?: string; userId?: string }>, myUserId: string) =>
    !archived(p) && members.some((m) => m.userId === myUserId)
};
