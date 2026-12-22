import { describe, expect, it } from 'vitest';
import { requiredScopeFor } from '../../src/middleware/scopes.js';

/**
 * The fail-closed machine allowlist, pinned where PRDCT-2278 leans on it:
 * the owner-side attachment routes are OPEN to read keys through the
 * /presentations prefix (consciously), and the recipient side under
 * /viewer/* stays UNLISTED — a machine credential presented there dies at
 * the gate, the share secret being the only credential that surface takes.
 */
const DECK = '/api/v1/presentations/11111111-2222-3333-4444-555555555555';

describe('requiredScopeFor — attachments', () => {
  it('opens the owner-side attachment reads under presentations:read', () => {
    expect(requiredScopeFor(`${DECK}/versions/3/downloads.zip`, 'GET')).toBe('presentations:read');
    expect(requiredScopeFor(`${DECK}/versions/3/downloads/figures.csv`, 'GET')).toBe('presentations:read');
    expect(requiredScopeFor(`${DECK}/versions/3/downloads/sub%2Fnotes.md`, 'HEAD')).toBe(
      'presentations:read'
    );
  });

  it('keeps the recipient-side attachments list unlisted (fail-closed for keys and tokens)', () => {
    expect(requiredScopeFor('/api/v1/viewer/abcdefghijklmnopqrstuvwxyz/attachments', 'GET')).toBeNull();
  });

  it('never opens a write on the attachment paths without a conscious listing', () => {
    // A mutation on the read-only attachment paths falls under the generic
    // /presentations mutation rule (presentations:write), exactly like every
    // other unlisted-by-name /presentations path — no read key can reach it.
    expect(requiredScopeFor(`${DECK}/versions/3/downloads.zip`, 'DELETE')).toBe('presentations:write');
  });
});

describe('requiredScopeFor — duplicate (PRDCT-2279)', () => {
  it('opens the duplicate under presentations:write and never to a read key', () => {
    expect(requiredScopeFor(`${DECK}/duplicate`, 'POST')).toBe('presentations:write');
    expect(requiredScopeFor(`${DECK}/duplicate`, 'GET')).toBe('presentations:read');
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

  it('the brand is the one tool shape under /projects, by exact method', () => {
    expect(requiredScopeFor(`${PROJECT}/brand`, 'GET')).toBe('presentations:read');
    expect(requiredScopeFor(`${PROJECT}/brand`, 'PUT')).toBe('presentations:write');
    expect(requiredScopeFor(`${PROJECT}/brand`, 'DELETE')).toBe('presentations:write');
    expect(requiredScopeFor(`${PROJECT}/brand`, 'POST')).toBeNull();
    // The project by its slug (PRDCT-6938): the same shape, the same scopes, nothing wider.
    expect(requiredScopeFor('/api/v1/projects/acme/brand', 'GET')).toBe('presentations:read');
    expect(requiredScopeFor('/api/v1/projects/acme/brand', 'PUT')).toBe('presentations:write');
    expect(requiredScopeFor('/api/v1/projects/acme/brand', 'DELETE')).toBe('presentations:write');
    expect(requiredScopeFor('/api/v1/projects/acme/brand', 'POST')).toBeNull();
    expect(requiredScopeFor('/api/v1/projects/a/b/brand', 'GET')).toBeNull();
    expect(requiredScopeFor('/api/v1/projects/a%2Fb/brand', 'GET')).toBeNull();
    expect(requiredScopeFor(`/api/v1/projects/${'a'.repeat(61)}/brand`, 'GET')).toBeNull();
  });

  it('an unknown shape under /projects stays fail-closed', () => {
    expect(requiredScopeFor(`${PROJECT}/presentations`, 'GET')).toBeNull();
    expect(requiredScopeFor(PROJECT, 'DELETE')).toBeNull();
  });
});

describe('requiredScopeFor — the admin surfaces stay closed to machines', () => {
  // A one-line rule opening one of these hands an owner's read key the audit log, the key list or
  // a mint: none is listed, for any method (the tool template's pin, PRDCT-2901).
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

describe('requiredScopeFor — webhooks (PRDCT-3482, PRDCT-3483)', () => {
  const HOOK = '/api/v1/webhooks/11111111-2222-3333-4444-555555555555';

  it('the endpoints, their deliveries and every write need webhooks:manage', () => {
    expect(requiredScopeFor('/api/v1/webhooks', 'GET')).toBe('webhooks:manage');
    expect(requiredScopeFor('/api/v1/webhooks', 'POST')).toBe('webhooks:manage');
    expect(requiredScopeFor(HOOK, 'GET')).toBe('webhooks:manage');
    expect(requiredScopeFor(HOOK, 'PATCH')).toBe('webhooks:manage');
    expect(requiredScopeFor(HOOK, 'DELETE')).toBe('webhooks:manage');
    expect(requiredScopeFor(`${HOOK}/deliveries`, 'GET')).toBe('webhooks:manage');
  });

  it('the catalog is a read under presentations:read, never webhooks:manage', () => {
    expect(requiredScopeFor('/api/v1/webhooks/events', 'GET')).toBe('presentations:read');
  });
});

describe('requiredScopeFor — data-bound templates (PRDCT-3641)', () => {
  it('the template’s contract: GET under presentations:read, PUT under presentations:write', () => {
    expect(requiredScopeFor(`${DECK}/schema`, 'GET')).toBe('presentations:read');
    expect(requiredScopeFor(`${DECK}/schema`, 'PUT')).toBe('presentations:write');
  });

  it('a document is made under presentations:write, never by a read key', () => {
    expect(requiredScopeFor(`${DECK}/instances`, 'POST')).toBe('presentations:write');
  });

  it('the data: GET under presentations:read, PUT and PATCH under presentations:write', () => {
    expect(requiredScopeFor(`${DECK}/data`, 'GET')).toBe('presentations:read');
    expect(requiredScopeFor(`${DECK}/data`, 'PUT')).toBe('presentations:write');
    expect(requiredScopeFor(`${DECK}/data`, 'PATCH')).toBe('presentations:write');
  });

  it('the history and the answers are reads; the upgrade is a write', () => {
    expect(requiredScopeFor(`${DECK}/data/versions`, 'GET')).toBe('presentations:read');
    expect(requiredScopeFor(`${DECK}/data/versions/3`, 'GET')).toBe('presentations:read');
    expect(requiredScopeFor(`${DECK}/answers`, 'GET')).toBe('presentations:read');
    expect(requiredScopeFor(`${DECK}/answers/gate`, 'DELETE')).toBe('presentations:write');
    expect(requiredScopeFor(`${DECK}/upgrade`, 'POST')).toBe('presentations:write');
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
