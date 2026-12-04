import { describe, expect, it } from 'vitest';
import { requiredScopeFor } from '../../src/middleware/scopes.js';

/**
 * The fail-closed machine allowlist, pinned: the /items tree is the ONE tool
 * surface open to keys and tokens (reads under presentations:read, mutations under
 * presentations:write), and everything the tool has not listed dies at the gate.
 */
const ITEM = '/api/v1/items/11111111-2222-3333-4444-555555555555';

describe('requiredScopeFor — the items tree', () => {
  it('opens reads under presentations:read, for the list and for any path below it', () => {
    expect(requiredScopeFor('/api/v1/items', 'GET')).toBe('presentations:read');
    expect(requiredScopeFor(ITEM, 'GET')).toBe('presentations:read');
    expect(requiredScopeFor(`${ITEM}/anything/below`, 'HEAD')).toBe('presentations:read');
  });

  it('never opens a mutation to a read key: every mutation is presentations:write', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(requiredScopeFor('/api/v1/items', method)).toBe('presentations:write');
      expect(requiredScopeFor(ITEM, method)).toBe('presentations:write');
    }
  });

  it('the item side of projects rides the same tree: a link is presentations:write (the list filter is a query, so the list rule covers it)', () => {
    const LINK = `${ITEM}/projects/66666666-7777-8888-9999-aaaaaaaaaaaa`;
    expect(requiredScopeFor(LINK, 'PUT')).toBe('presentations:write');
    expect(requiredScopeFor(LINK, 'DELETE')).toBe('presentations:write');
    expect(requiredScopeFor(LINK, 'GET')).toBe('presentations:read');
  });

  it('keeps a neighbouring spelling and an unlisted surface fail-closed', () => {
    expect(requiredScopeFor('/api/v1/itemsx', 'GET')).toBeNull();
    expect(requiredScopeFor('/api/v1/item', 'GET')).toBeNull();
    expect(requiredScopeFor('/api/v1/not-a-listed-surface', 'GET')).toBeNull();
  });
});

describe('requiredScopeFor — teams (PRDCT-2813, the chassis rules under the tool’s scope names)', () => {
  const TEAM = '/api/v1/teams/11111111-2222-3333-4444-555555555555';

  it('the list: GET under presentations:read, POST under presentations:write', () => {
    expect(requiredScopeFor('/api/v1/teams', 'GET')).toBe('presentations:read');
    expect(requiredScopeFor('/api/v1/teams', 'POST')).toBe('presentations:write');
  });

  it('the seat of one person: DELETE under presentations:write, every other method closed', () => {
    const seat = `${TEAM}/members/user-abc`;
    expect(requiredScopeFor(seat, 'DELETE')).toBe('presentations:write');
    expect(requiredScopeFor(seat, 'POST')).toBeNull();
    expect(requiredScopeFor(seat, 'PUT')).toBeNull();
    expect(requiredScopeFor(seat, 'PATCH')).toBeNull();
  });

  it('the roster: GET under presentations:read, PUT closed', () => {
    expect(requiredScopeFor(`${TEAM}/members`, 'GET')).toBe('presentations:read');
    expect(requiredScopeFor(`${TEAM}/members`, 'PUT')).toBeNull();
  });

  it('a team id that is not a uuid is not a listed shape', () => {
    expect(requiredScopeFor('/api/v1/teams/not-a-uuid', 'GET')).toBeNull();
  });
});

describe('requiredScopeFor — webhooks (chassis 1.2.0): the family under its own scope, the catalog under the read scope', () => {
  const HOOK = '/api/v1/webhooks/11111111-2222-3333-4444-555555555555';

  it('the endpoints, their deliveries and every write need webhooks:manage', () => {
    expect(requiredScopeFor('/api/v1/webhooks', 'GET')).toBe('webhooks:manage');
    expect(requiredScopeFor('/api/v1/webhooks', 'POST')).toBe('webhooks:manage');
    expect(requiredScopeFor(HOOK, 'GET')).toBe('webhooks:manage');
    expect(requiredScopeFor(HOOK, 'PATCH')).toBe('webhooks:manage');
    expect(requiredScopeFor(HOOK, 'DELETE')).toBe('webhooks:manage');
    expect(requiredScopeFor(`${HOOK}/deliveries`, 'GET')).toBe('webhooks:manage');
    expect(requiredScopeFor(`${HOOK}/test`, 'POST')).toBe('webhooks:manage');
  });

  it('the catalog is a read under presentations:read, never webhooks:manage', () => {
    expect(requiredScopeFor('/api/v1/webhooks/events', 'GET')).toBe('presentations:read');
  });
});

describe('requiredScopeFor — workspace creation (PRDCT-2444 / PRDCT-2443)', () => {
  it('stays UNLISTED for every method and every neighbouring spelling: sessions only', () => {
    for (const method of ['POST', 'GET', 'PUT', 'PATCH', 'DELETE', 'HEAD']) {
      expect(requiredScopeFor('/api/v1/workspaces', method)).toBeNull();
      expect(requiredScopeFor('/api/v1/workspaces/', method)).toBeNull();
      expect(requiredScopeFor('/api/v1/workspaces/11111111-2222-3333-4444-555555555555', method)).toBeNull();
    }
    // The export keeps its own singular path and its own scope — the new
    // plural route must never ride it.
    expect(requiredScopeFor('/api/v1/workspace/export', 'GET')).toBe('data:export');
  });
});

describe('requiredScopeFor — members stay closed to machines (ADR 014, PRDCT-2816)', () => {
  const MEMBER = '/api/v1/members/11111111-2222-3333-4444-555555555555';

  it('the account deletion and the removal are UNLISTED for every method: sessions only', () => {
    for (const method of ['POST', 'GET', 'PUT', 'PATCH', 'DELETE']) {
      expect(requiredScopeFor(MEMBER, method)).toBeNull();
      expect(requiredScopeFor(`${MEMBER}/remove`, method)).toBeNull();
    }
  });
});

describe('requiredScopeFor — the default workspace (PRDCT-2815)', () => {
  const PATH = '/api/v1/me/default-workspace';

  it('PUT is listed under presentations:write', () => {
    expect(requiredScopeFor(PATH, 'PUT')).toBe('presentations:write');
  });

  it('every other method on the path stays unlisted', () => {
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      expect(requiredScopeFor(PATH, method)).toBeNull();
    }
  });

  it('a longer path and any other path under /me stay unlisted for PUT', () => {
    expect(requiredScopeFor(`${PATH}/x`, 'PUT')).toBeNull();
    expect(requiredScopeFor('/api/v1/me/anything', 'PUT')).toBeNull();
  });
});

describe('requiredScopeFor — the chassis’s project routes, opened by the chassis rules', () => {
  const PROJECT = '/api/v1/projects/11111111-2222-3333-4444-555555555555';

  it('reads under presentations:read, writes under presentations:write, by exact shape', () => {
    expect(requiredScopeFor('/api/v1/projects', 'GET')).toBe('presentations:read');
    expect(requiredScopeFor('/api/v1/projects', 'POST')).toBe('presentations:write');
    expect(requiredScopeFor(PROJECT, 'GET')).toBe('presentations:read');
    expect(requiredScopeFor(PROJECT, 'PATCH')).toBe('presentations:write');
    expect(requiredScopeFor(`${PROJECT}/archive`, 'POST')).toBe('presentations:write');
    expect(requiredScopeFor(`${PROJECT}/members`, 'GET')).toBe('presentations:read');
    expect(requiredScopeFor(`${PROJECT}/members`, 'POST')).toBe('presentations:write');
    expect(requiredScopeFor(`${PROJECT}/members/usr_1`, 'DELETE')).toBe('presentations:write');
  });

  it('an unknown shape under /projects stays fail-closed: the tool has no route there', () => {
    expect(requiredScopeFor(`${PROJECT}/items`, 'GET')).toBeNull();
    expect(requiredScopeFor(PROJECT, 'DELETE')).toBeNull();
  });
});

describe('requiredScopeFor — the admin surfaces stay closed to machines (lane E1, verifier gap)', () => {
  // A one-line rule opening one of these hands an owner's read key the audit log, the key list or
  // a mint: none is listed, for any method. Pinned here because no test named them before.
  const ADMIN = [
    '/api/v1/audit',
    '/api/v1/api-keys',
    '/api/v1/api-keys/11111111-2222-3333-4444-555555555555',
    '/api/v1/demo/passes',
    '/api/v1/invitations',
    '/api/v1/members/11111111-2222-3333-4444-555555555555/reset-link',
    '/api/v1/members/11111111-2222-3333-4444-555555555555/change-email-link',
    '/api/v1/admin/break-glass/claim-ownership'
  ];
  it('every admin path is unlisted for every method', () => {
    for (const path of ADMIN) {
      for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']) {
        expect(requiredScopeFor(path, method), `${method} ${path}`).toBeNull();
      }
    }
  });
});

describe('requiredScopeFor — the Apps page’s list stays closed to machines', () => {
  it('GET /apps is UNLISTED for every method and every neighbouring spelling: a browser session’s alone', () => {
    for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(requiredScopeFor('/api/v1/apps', method)).toBeNull();
      expect(requiredScopeFor('/api/v1/apps/', method)).toBeNull();
      expect(requiredScopeFor('/api/v1/apps/finance', method)).toBeNull();
    }
  });
});
