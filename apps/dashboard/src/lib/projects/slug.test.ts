import { describe, expect, it, vi } from 'vitest';
import { saveProjectEdit, slugBinds, slugChange, slugLock, slugProblem, type SlugViewer } from './slug';

const viewer = (over: Partial<SlugViewer> = {}): SlugViewer => ({
  workspaceRole: 'member',
  hubManaged: true,
  toolBinds: true,
  ...over
});
const unbound = { hubTeamId: null };
const bound = { hubTeamId: 'team_1' };
const refusal = (status: number, code: string) => Object.assign(new Error(code), { status, code });

describe('who gets the slug field open', () => {
  it('a bound project is read-only for everyone, an owner included', () => {
    for (const workspaceRole of ['owner', 'admin', 'member']) {
      expect(slugLock(bound, viewer({ workspaceRole }))).toBe('bound');
    }
  });

  it('in a hub-managed workspace, a manager who is neither owner nor admin is locked out', () => {
    expect(slugLock(unbound, viewer({ workspaceRole: 'member' }))).toBe('restricted');
    expect(slugLock(unbound, viewer({ workspaceRole: 'admin' }))).toBeNull();
    expect(slugLock(unbound, viewer({ workspaceRole: 'owner' }))).toBeNull();
  });

  it('in a workspace the tool manages itself, any manager writes a slug', () => {
    expect(slugLock(unbound, viewer({ hubManaged: false }))).toBeNull();
    expect(slugBinds(viewer({ hubManaged: false }))).toBe(false);
  });

  it('a tool that binds nothing locks nothing, whatever the workspace', () => {
    expect(slugLock(unbound, viewer({ toolBinds: false }))).toBeNull();
    expect(slugLock(bound, viewer({ toolBinds: false }))).toBeNull();
    expect(slugBinds(viewer({ toolBinds: false }))).toBe(false);
    expect(slugBinds(viewer())).toBe(true);
  });
});

describe('what the edit sends for the slug', () => {
  it('nothing when unchanged, null when emptied, the trimmed text otherwise', () => {
    expect(slugChange('acme', { slug: 'acme' }, null)).toEqual({});
    expect(slugChange('', { slug: null }, null)).toEqual({});
    expect(slugChange('  ', { slug: 'acme' }, null)).toEqual({ slug: null });
    expect(slugChange(' acme-two ', { slug: 'acme' }, null)).toEqual({ slug: 'acme-two' });
  });

  it('nothing from a locked field, whatever it holds', () => {
    expect(slugChange('typed', { slug: 'acme' }, 'bound')).toEqual({});
    expect(slugChange('', { slug: 'acme' }, 'restricted')).toEqual({});
  });

  it('says what a slug may contain before a malformed one is sent', () => {
    for (const slug of ['Acme', 'a b', 'a--b', '-a', 'a_b', '7c9e6679-7425-40de-944b-e07fc1f90ae7']) {
      expect(slugProblem({ slug })).toBe('projects.slugInvalid');
    }
    expect(slugProblem({ slug: 'acme-2' })).toBeNull();
    expect(slugProblem({ slug: null })).toBeNull();
    expect(slugProblem({})).toBeNull();
  });
});

describe('a refused slug never costs the rest of the edit', () => {
  const rest = { name: 'New name', description: 'New words' };

  it('one call when the server takes everything', async () => {
    const update = vi.fn().mockResolvedValue({});
    expect(await saveProjectEdit(update, rest, { slug: 'acme' })).toEqual({ saved: 'all' });
    expect(update.mock.calls).toEqual([[{ ...rest, slug: 'acme' }]]);
  });

  it.each([
    [409, 'slug_taken', 'projects.refusedSlugTaken'],
    [403, 'slug_restricted', 'projects.refusedSlugRestricted'],
    [403, 'managed_by_hub', 'projects.refusedManagedByHub']
  ] as const)('on %i %s the name and the description go again alone', async (status, code, key) => {
    const update = vi.fn().mockRejectedValueOnce(refusal(status, code)).mockResolvedValue({});
    expect(await saveProjectEdit(update, rest, { slug: 'acme' })).toEqual({
      saved: 'rest',
      slugRefusal: key
    });
    expect(update.mock.calls).toEqual([[{ ...rest, slug: 'acme' }], [rest]]);
  });

  it('any other refusal is thrown as it came, and nothing is sent twice', async () => {
    const archived = refusal(409, 'project_archived');
    const update = vi.fn().mockRejectedValue(archived);
    await expect(saveProjectEdit(update, rest, { slug: 'acme' })).rejects.toBe(archived);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('an edit that carried no slug is never sent a second time', async () => {
    const gone = refusal(403, 'managed_by_hub');
    const update = vi.fn().mockRejectedValue(gone);
    await expect(saveProjectEdit(update, rest, {})).rejects.toBe(gone);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('a second call that fails is thrown: the person is told nothing was saved', async () => {
    const down = new Error('network');
    const update = vi.fn().mockRejectedValueOnce(refusal(409, 'slug_taken')).mockRejectedValue(down);
    await expect(saveProjectEdit(update, rest, { slug: 'acme' })).rejects.toBe(down);
  });
});
