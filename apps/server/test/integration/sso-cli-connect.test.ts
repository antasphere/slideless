import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { createDatabase, createTestApp, readJson, startPostgres, type TestApp } from './helpers.js';
import { FakeHub, type HubUserFixture } from '@antasphere/chassis-server/testing';
import * as sso from './sso-helpers.js';

/**
 * CLI cross-tool connect — Phase 5, `POST /api/v1/sso/cli-connect`
 * (internal/federation.md): the endpoint that turns a hub-minted 120 s exchange
 * JWT (hub delta H3, `purpose: 'sso-connect'`, unique `jti`) into an
 * ordinary local `slk_` key, so `antasphere login` is the ONLY login a
 * cloud CLI user ever performs.
 *
 * The endpoint is public (the hub JWT is the credential), so this suite is
 * mostly negative space:
 *
 *  - the full verification chain fail-closed: signature, iss pin, aud pin,
 *    `purpose` required (a flow-(a) hub access token dies here), expiry,
 *    `jti` required, and — G8 — jti ONE-TIME-USE (replay, incl. concurrent);
 *  - JIT parity with SSO login: same user/account/workspace/membership rows
 *    (projection via the SAME fail-closed reconcile — the token's
 *    transitional org claims are never read), the `user.created` seam fires
 *    (once), the two entrances interleave without duplicating anything;
 *  - the H3 GRANT CHANNEL (acquireFromConnect): the request's
 *    `hubRefreshToken` lands encrypted on the account row and drives live
 *    as-the-user org reads immediately — no browser SSO needed; a connect
 *    that can prove no usable grant refuses (hub_grant_missing) instead of
 *    minting a born-dead key;
 *  - the minted key: `slk_`, USER-scoped (workspaceId null — the org is a
 *    per-request parameter), scopes presentations:read +
 *    presentations:write, NEVER data:export;
 *  - oss: the route does not exist (404, absent from the OpenAPI document).
 */

const OWNER = { email: 'owner@connect.test', name: 'Op Erator', password: 'op-erator-password-123' };

const ORG_ACME = '22222222-aaaa-4bbb-8ccc-000000000001';
const ORG_BETA = '22222222-aaaa-4bbb-8ccc-000000000002';

const json = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body)
});

let container: StartedPostgreSqlContainer;
let hub: FakeHub;

beforeAll(async () => {
  [container, hub] = await Promise.all([
    startPostgres(),
    FakeHub.start({ clientId: 'tool-slideless-cloud' })
  ]);
});

afterAll(async () => {
  await Promise.all([container?.stop(), hub?.stop()]);
});

/** The instance's own resource URL — the exchange token's pinned audience. */
const RESOURCE = 'http://localhost:3000/mcp';

function cloudEnv() {
  return {
    EDITION: 'cloud',
    HUB_ISSUER_URL: hub.issuer,
    HUB_CLIENT_ID: 'tool-slideless-cloud',
    HUB_CLIENT_SECRET: 'integration-test-hub-secret-0001'
  };
}

/** POST the exchange token from a fresh per-call IP (the login wall is per IP). */
async function connect(
  app: TestApp,
  token: string,
  hubRefreshToken?: string,
  ip = sso.nextIp()
): Promise<Response> {
  const init = json({ token, ...(hubRefreshToken ? { hubRefreshToken } : {}) });
  return await app.app.request('/api/v1/sso/cli-connect', {
    ...init,
    headers: { ...init.headers, 'x-forwarded-for': ip }
  });
}

describe('cloud edition: POST /sso/cli-connect', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp(await createDatabase(container, 'sso_cli_connect'), cloudEnv(), {
      // Shrunk reconcile TTL so the between-logins liveness assertions can
      // watch a hub-side change propagate in milliseconds.
      hubDials: { reconcileTtlMs: 120, reconcileStaleMaxMs: 60_000, retryMs: 250 }
    });
    const res = await app.app.request(
      '/api/v1/setup',
      json({ setupToken: 'integration-test-setup-token', instanceName: 'Connect', owner: OWNER })
    );
    expect(res.status).toBe(201);
  });

  afterAll(async () => {
    await app.stop();
  });

  const alice: HubUserFixture = {
    sub: 'hub-cli-alice',
    email: 'alice@connect.test',
    workspaceId: ORG_ACME,
    role: 'member',
    workspaceName: 'Acme Corp'
  };

  it('exchanges a valid token: JIT user + reconciled projection + a USER-scoped slk_ key that works NOW', async () => {
    // The user.created seam must fire exactly once, from the internal
    // adapter's JIT create — the proof this entrance is the sanctioned one
    // (the same hook a tool's own grant sweep can ride).
    const created: Array<{ userId: string; email: string }> = [];
    const off = app.registry.events.on('user.created', (p) => {
      created.push(p);
    });

    const { token, hubRefreshToken } = await hub.signConnectToken(alice, RESOURCE);
    const res = await connect(app, token, hubRefreshToken);
    expect(res.status).toBe(201);
    const body = await readJson(res);

    // The one-shot key: slk_, the CLI grant, never data:export — and
    // USER-scoped: no workspace pin anywhere in the response.
    expect(body.key).toMatch(/^slk_/);
    expect(body.apiKey.scopes.sort()).toEqual([
      'presentations:read',
      'presentations:write',
      'webhooks:manage'
    ]);
    expect(body.apiKey.scopes).not.toContain('data:export');
    expect(body.apiKey.name).toMatch(/^Antasphere CLI \d{4}-\d{2}-\d{2}$/);
    expect(body.apiKey.expiresAt).toBeNull();
    expect(body.apiKey.workspaceId).toBeNull();
    expect(body.workspaceId).toBeNull();
    expect(body.user.email).toBe('alice@connect.test');

    // DB truth — the same rows an SSO login would produce (hub-sso suite):
    // verified user, antasphere account link, projection stamped with the
    // hub org id, membership role verbatim with origin='hub'. The
    // projection came from the fail-closed connect reconcile (as the user,
    // with the grant this very request delivered) — never from the token's
    // transitional org claims.
    const { rows: users } = await app.db.pool.query(
      `SELECT id, email_verified FROM "user" WHERE email = 'alice@connect.test'`
    );
    expect(users).toHaveLength(1);
    expect(users[0].email_verified).toBe(true);
    const { rows: accounts } = await app.db.pool.query(
      `SELECT provider_id, account_id, refresh_token FROM account WHERE user_id = $1`,
      [users[0].id]
    );
    expect(accounts).toHaveLength(1);
    expect(accounts[0].provider_id).toBe('antasphere');
    expect(accounts[0].account_id).toBe('hub-cli-alice');
    // The grant landed ENCRYPTED on the row (never the raw token), and the
    // reconcile's refresh already ROTATED it — the raw H3 token is spent.
    expect(accounts[0].refresh_token).toBeTruthy();
    expect(accounts[0].refresh_token).not.toBe(hubRefreshToken);
    const { rows: ws } = await app.db.pool.query(
      `SELECT id, name FROM workspaces WHERE central_account_id = $1`,
      [ORG_ACME]
    );
    expect(ws).toHaveLength(1);
    expect(ws[0].name).toBe('Acme Corp');
    const { rows: members } = await app.db.pool.query(
      `SELECT role, origin, is_active FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
      [ws[0].id, users[0].id]
    );
    expect(members).toEqual([{ role: 'member', origin: 'hub', is_active: true }]);

    // The key row is UNPINNED (user credential).
    const { rows: keys } = await app.db.pool.query(
      `SELECT workspace_id, scopes FROM api_keys WHERE created_by = $1`,
      [users[0].id]
    );
    expect(keys).toEqual([
      { workspace_id: null, scopes: ['presentations:read', 'presentations:write', 'webhooks:manage'] }
    ]);

    // The reconcile redeemed the grant at the hub with OUR client
    // credentials and the hub-API resource (the tokenResource seam).
    const lastRefresh = hub.refreshRequests.at(-1)!;
    expect(lastRefresh.refreshToken).toBe(hubRefreshToken);
    expect(lastRefresh.clientId).toBe('tool-slideless-cloud');
    expect(lastRefresh.resource).toBe(hub.apiResource);

    // The audit row landed (principal-less route writes it directly) —
    // INSTANCE-attributed: a user-scoped key belongs to no one workspace.
    const { rows: audits } = await app.db.pool.query(
      `SELECT metadata FROM audit_log WHERE workspace_id IS NULL AND action = 'apikey.create'`
    );
    expect(audits).toHaveLength(1);
    expect(audits[0].metadata.via).toBe('sso_cli_connect');
    expect(audits[0].metadata.grantChannel).toBe('h3_exchange');

    // JIT fired the single user.created seam exactly once.
    expect(created).toEqual([{ userId: users[0].id, email: 'alice@connect.test' }]);
    off();

    // THE HEADLINE (replacing the Stage E interim): the key works
    // IMMEDIATELY — no browser SSO needed. The stored H3 grant drives the
    // live gate's as-the-user reconcile.
    const me = await app.app.request('/api/v1/me', {
      headers: { authorization: `Bearer ${body.key}` }
    });
    expect(me.status).toBe(200);
    const meBody = await readJson(me);
    expect(meBody.activeWorkspaceId).toBe(ws[0].id);
    expect(meBody.via).toBe('api_key');

    // …and stays LIVE between logins: a hub-side role change propagates to
    // the next keyed request after the reconcile TTL.
    hub.setUserOrg(alice.sub, ORG_ACME, { name: 'Acme Corp', role: 'admin' });
    await new Promise((r) => setTimeout(r, 200));
    const meAfter = await readJson(
      await app.app.request('/api/v1/me', { headers: { authorization: `Bearer ${body.key}` } })
    );
    expect(meAfter.role).toBe('admin');
    hub.setUserOrg(alice.sub, ORG_ACME, { name: 'Acme Corp', role: 'member' });

    // …and CANNOT reach the export surface (no data:export, ever).
    const exportRes = await app.app.request('/api/v1/workspace/export', {
      headers: { authorization: `Bearer ${body.key}` }
    });
    expect(exportRes.status).toBe(403);
    expect((await readJson(exportRes)).error.code).toBe('insufficient_scope');
  });

  it('a returning user: no second user/account/membership, a second key, no user.created', async () => {
    const created: unknown[] = [];
    const off = app.registry.events.on('user.created', (p) => {
      created.push(p);
    });
    const { token, hubRefreshToken } = await hub.signConnectToken(alice, RESOURCE);
    const res = await connect(app, token, hubRefreshToken);
    expect(res.status).toBe(201);
    off();
    expect(created).toEqual([]);

    const { rows: users } = await app.db.pool.query(
      `SELECT id FROM "user" WHERE email = 'alice@connect.test'`
    );
    expect(users).toHaveLength(1);
    const { rows: accounts } = await app.db.pool.query(`SELECT account_id FROM account WHERE user_id = $1`, [
      users[0].id
    ]);
    expect(accounts).toHaveLength(1);
    const { rows: keys } = await app.db.pool.query(`SELECT id FROM api_keys WHERE created_by = $1`, [
      users[0].id
    ]);
    expect(keys).toHaveLength(2); // first test's key + this one
  });

  it('interleaves with browser SSO login without duplicating rows (same projection path)', async () => {
    // Bob enters via cli-connect first…
    const bob: HubUserFixture = {
      sub: 'hub-cli-bob',
      email: 'bob@connect.test',
      workspaceId: ORG_BETA,
      role: 'owner',
      workspaceName: 'Beta GmbH'
    };
    const { token, hubRefreshToken } = await hub.signConnectToken(bob, RESOURCE);
    const res = await connect(app, token, hubRefreshToken);
    expect(res.status).toBe(201);
    const body = await readJson(res);
    expect(body.workspaceId).toBeNull(); // user-scoped — no pin to report

    // …then logs in via the browser SSO dance: same user, same account
    // link, same projected workspace, still exactly one membership row.
    const cookie = await sso.ssoLogin(app, hub, bob);
    const me = await readJson(await app.app.request('/api/v1/me', { headers: { cookie } }));
    expect(me.user.email).toBe('bob@connect.test');

    const { rows: users } = await app.db.pool.query(`SELECT id FROM "user" WHERE email = 'bob@connect.test'`);
    expect(users).toHaveLength(1);
    const { rows: accounts } = await app.db.pool.query(
      `SELECT account_id FROM account WHERE user_id = $1 AND provider_id = 'antasphere'`,
      [users[0].id]
    );
    expect(accounts).toHaveLength(1);
    const { rows: ws } = await app.db.pool.query(`SELECT id FROM workspaces WHERE central_account_id = $1`, [
      ORG_BETA
    ]);
    expect(ws).toHaveLength(1);
    expect(me.activeWorkspaceId).toBe(ws[0].id);
    const { rows: members } = await app.db.pool.query(
      `SELECT role, origin, is_active FROM workspace_members WHERE user_id = $1`,
      [users[0].id]
    );
    expect(members).toEqual([{ role: 'owner', origin: 'hub', is_active: true }]);
  });

  it('rejects a replayed jti within the TTL — one token mints exactly one key (G8)', async () => {
    const { token, hubRefreshToken } = await hub.signConnectToken(alice, RESOURCE);
    const first = await connect(app, token, hubRefreshToken);
    expect(first.status).toBe(201);

    const replay = await connect(app, token, hubRefreshToken);
    expect(replay.status).toBe(401);
    expect((await readJson(replay)).error.code).toBe('invalid_token');

    // No key row appeared for the replay.
    const { rows: users } = await app.db.pool.query(
      `SELECT id FROM "user" WHERE email = 'alice@connect.test'`
    );
    const { rows: keys } = await app.db.pool.query(`SELECT id FROM api_keys WHERE created_by = $1`, [
      users[0].id
    ]);
    expect(keys).toHaveLength(3); // the two earlier suite keys + first, NOT replay
  });

  it('two CONCURRENT presentations of one token mint exactly one key', async () => {
    const carol: HubUserFixture = {
      sub: 'hub-cli-carol',
      email: 'carol@connect.test',
      workspaceId: ORG_ACME,
      role: 'member'
    };
    const { token, hubRefreshToken } = await hub.signConnectToken(carol, RESOURCE);
    const [a, b] = await Promise.all([
      connect(app, token, hubRefreshToken),
      connect(app, token, hubRefreshToken)
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 401]);

    const { rows: users } = await app.db.pool.query(
      `SELECT id FROM "user" WHERE email = 'carol@connect.test'`
    );
    expect(users).toHaveLength(1);
    const { rows: keys } = await app.db.pool.query(`SELECT id FROM api_keys WHERE created_by = $1`, [
      users[0].id
    ]);
    expect(keys).toHaveLength(1);
  });

  describe('the fail-closed negative space (uniform 401, no key minted)', () => {
    const mallory: HubUserFixture = {
      sub: 'hub-cli-mallory',
      email: 'mallory@connect.test',
      workspaceId: ORG_ACME,
      role: 'member'
    };

    async function expectRejected(token: string): Promise<void> {
      const res = await connect(app, token);
      expect(res.status).toBe(401);
      expect((await readJson(res)).error.code).toBe('invalid_token');
      const { rows } = await app.db.pool.query(`SELECT id FROM "user" WHERE email = $1`, [mallory.email]);
      expect(rows).toHaveLength(0); // nothing provisioned, ever
    }

    it('rejects a token missing the purpose claim', async () => {
      const { token } = await hub.signConnectToken(mallory, RESOURCE, { purpose: null });
      await expectRejected(token);
    });

    it('rejects a wrong purpose', async () => {
      const { token } = await hub.signConnectToken(mallory, RESOURCE, { purpose: 'sso-login' });
      await expectRejected(token);
    });

    it('rejects a flow-(a) hub ACCESS token (right iss/aud, no purpose/jti)', async () => {
      const accessToken = await hub.signAccessToken(mallory, RESOURCE);
      await expectRejected(accessToken);
    });

    it('rejects a token audienced for another tool', async () => {
      const { token } = await hub.signConnectToken(
        { ...mallory, overrides: { accessAud: 'https://other-tool.test/mcp' } },
        RESOURCE
      );
      await expectRejected(token);
    });

    it('rejects a foreign issuer (covers any token this instance minted itself)', async () => {
      const { token } = await hub.signConnectToken(
        { ...mallory, overrides: { iss: 'http://localhost:3000' } },
        RESOURCE
      );
      await expectRejected(token);
    });

    it('rejects an expired token', async () => {
      const { token } = await hub.signConnectToken(
        { ...mallory, overrides: { expiresInSeconds: -60 } },
        RESOURCE
      );
      await expectRejected(token);
    });

    it('rejects a token without a jti', async () => {
      const { token } = await hub.signConnectToken(mallory, RESOURCE, { omitJti: true });
      await expectRejected(token);
    });

    it('rejects a garbage body token', async () => {
      await expectRejected('x'.repeat(64));
    });
  });

  describe('the grant channel (acquireFromConnect): never a born-dead key', () => {
    it('refuses a connect that carries no grant when none is stored (hub_grant_missing, no key)', async () => {
      const dana: HubUserFixture = {
        sub: 'hub-cli-dana',
        email: 'dana@connect.test',
        workspaceId: ORG_ACME,
        role: 'member'
      };
      const { token } = await hub.signConnectToken(dana, RESOURCE);
      const res = await connect(app, token); // deliberately NO hubRefreshToken
      expect(res.status).toBe(403);
      const body = await readJson(res);
      expect(body.error.code).toBe('hub_grant_missing');
      expect(body.error.message).toContain('browser');
      // The user was provisioned (claim-first posture; the orphan purge
      // collects never-returned strands) but NO key exists.
      const { rows: users } = await app.db.pool.query(`SELECT id FROM "user" WHERE email = $1`, [dana.email]);
      expect(users).toHaveLength(1);
      const { rows: keys } = await app.db.pool.query(`SELECT id FROM api_keys WHERE created_by = $1`, [
        users[0].id
      ]);
      expect(keys).toHaveLength(0);
    });

    it('a garbage hubRefreshToken is refused end-to-end (grant_dead at the hub → no key)', async () => {
      const erin: HubUserFixture = {
        sub: 'hub-cli-erin',
        email: 'erin@connect.test',
        workspaceId: ORG_ACME,
        role: 'member'
      };
      const { token } = await hub.signConnectToken(erin, RESOURCE);
      const res = await connect(app, token, 'not-a-real-hub-refresh-token-000000000000');
      expect(res.status).toBe(403);
      expect((await readJson(res)).error.code).toBe('hub_grant_missing');
      const { rows: users } = await app.db.pool.query(`SELECT id FROM "user" WHERE email = $1`, [erin.email]);
      expect(users).toHaveLength(1);
      const { rows: keys } = await app.db.pool.query(`SELECT id FROM api_keys WHERE created_by = $1`, [
        users[0].id
      ]);
      expect(keys).toHaveLength(0);
      // The refusal nulled the garbage grant (the invalid_grant dead
      // marker) — the row is back to the no-grant state, not stuck.
      const { rows: accounts } = await app.db.pool.query(
        `SELECT refresh_token FROM account WHERE user_id = $1 AND provider_id = 'antasphere'`,
        [users[0].id]
      );
      expect(accounts).toEqual([{ refresh_token: null }]);
    });

    it('a grantless connect for a user with a STORED grant mints (older CLI against a healed account)', async () => {
      // alice holds a live stored grant from the earlier connects.
      const { token } = await hub.signConnectToken(alice, RESOURCE);
      const res = await connect(app, token); // no hubRefreshToken carried
      expect(res.status).toBe(201);
      const body = await readJson(res);
      expect(body.apiKey.workspaceId).toBeNull();
      const { rows: audits } = await app.db.pool.query(
        `SELECT metadata FROM audit_log WHERE action = 'apikey.create' AND id = (
           SELECT max(id) FROM audit_log WHERE action = 'apikey.create'
         )`
      );
      expect(audits[0].metadata.grantChannel).toBe('stored');
    });

    it('an unknown hub role on the SOLE org yields no usable membership — refused, never a dead key (D11)', async () => {
      // Roles are DERIVED, never mapped: the reconcile keeps unknown-role
      // entries alive but projects nothing — a fresh user ends with zero
      // memberships, and a key for them would be born dead.
      const frank: HubUserFixture = {
        sub: 'hub-cli-frank',
        email: 'frank@connect.test',
        workspaceId: ORG_BETA,
        role: 'superowner'
      };
      const { token, hubRefreshToken } = await hub.signConnectToken(frank, RESOURCE);
      const res = await connect(app, token, hubRefreshToken);
      expect(res.status).toBe(403);
      expect((await readJson(res)).error.code).toBe('no_membership');
      const { rows: users } = await app.db.pool.query(`SELECT id FROM "user" WHERE email = $1`, [
        frank.email
      ]);
      expect(users).toHaveLength(1);
      const { rows: keys } = await app.db.pool.query(`SELECT id FROM api_keys WHERE created_by = $1`, [
        users[0].id
      ]);
      expect(keys).toHaveLength(0);
      hub.clearUserOrgs(frank.sub);
    });
  });

  it('11 connects from ONE address all pass (a room behind one Wi-Fi, PRDCT-2958 verifier F1)', async () => {
    // On the login wall (10 per 15 minutes per address) the 11th `<tool>
    // login` of a venue was refused. The connect has its own bucket, sized
    // for a room (CLI_CONNECT_IP_LIMIT_PER_15_MIN, default 300): eleven
    // people behind one address all get their key.
    const ip = sso.nextIp();
    for (let i = 0; i < 11; i++) {
      const person: HubUserFixture = {
        sub: `hub-cli-room-${i}`,
        email: `room-${i}@connect.test`,
        workspaceId: ORG_ACME,
        role: 'member',
        workspaceName: 'Acme Corp'
      };
      const { token, hubRefreshToken } = await hub.signConnectToken(person, RESOURCE);
      const res = await connect(app, token, hubRefreshToken, ip);
      expect(res.status, `connect #${i + 1} from ${ip}`).toBe(201);
      expect((await readJson(res)).key).toMatch(/^slk_/);
    }
  });

  it('refuses the trusted link onto an UNVERIFIED local email (403, no key)', async () => {
    // Park an unverified local account (a workspace invitation acceptance
    // path would create one); the connect must refuse rather than take it
    // over — the pre-registration-takeover posture, same as browser SSO.
    const { rows: owner } = await app.db.pool.query(`SELECT id FROM "user" WHERE email = $1`, [OWNER.email]);
    await app.db.pool.query(
      `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
       VALUES ('parked-user-1', 'Parked', 'parked@connect.test', false, now(), now())`
    );
    expect(owner).toHaveLength(1); // sanity: setup ran
    const { token } = await hub.signConnectToken(
      { sub: 'hub-cli-parked', email: 'parked@connect.test', workspaceId: ORG_ACME, role: 'member' },
      RESOURCE
    );
    const res = await connect(app, token);
    expect(res.status).toBe(403);
    expect((await readJson(res)).error.code).toBe('sso_link_refused');
    const { rows: keys } = await app.db.pool.query(
      `SELECT id FROM api_keys WHERE created_by = 'parked-user-1'`
    );
    expect(keys).toHaveLength(0);
  });

  it('links onto a VERIFIED local account of the same email (the D9 operator path)', async () => {
    // The setup operator's email is verified — a connect asserting it links
    // instead of duplicating, exactly like the browser SSO trusted link.
    const { token, hubRefreshToken } = await hub.signConnectToken(
      { sub: 'hub-cli-operator', email: OWNER.email, workspaceId: ORG_ACME, role: 'admin' },
      RESOURCE
    );
    const res = await connect(app, token, hubRefreshToken);
    expect(res.status).toBe(201);
    const { rows: users } = await app.db.pool.query(`SELECT id FROM "user" WHERE email = $1`, [OWNER.email]);
    expect(users).toHaveLength(1); // still one local user
    const { rows: accounts } = await app.db.pool.query(
      `SELECT account_id FROM account WHERE user_id = $1 AND provider_id = 'antasphere'`,
      [users[0].id]
    );
    expect(accounts).toEqual([{ account_id: 'hub-cli-operator' }]);
    // The reconciled role landed on the projected org's membership.
    const { rows: members } = await app.db.pool.query(
      `SELECT wm.role, wm.origin FROM workspace_members wm
       JOIN workspaces w ON w.id = wm.workspace_id
       WHERE wm.user_id = $1 AND w.central_account_id = $2`,
      [users[0].id, ORG_ACME]
    );
    expect(members).toEqual([{ role: 'admin', origin: 'hub' }]);
  });

  it('burns the jti even when provisioning later refuses (claim-first, safe side)', async () => {
    // The parked-user conflict from above still refuses — and re-presenting
    // the SAME token now dies at the replay wall (401), proving claim-first.
    const { token } = await hub.signConnectToken(
      { sub: 'hub-cli-parked', email: 'parked@connect.test', workspaceId: ORG_ACME, role: 'member' },
      RESOURCE
    );
    const first = await connect(app, token);
    expect(first.status).toBe(403);
    const replay = await connect(app, token);
    expect(replay.status).toBe(401);
  });
});

describe('cloud edition: the connect wall is per address and bounded (CLI_CONNECT_IP_LIMIT_PER_15_MIN)', () => {
  const LIMIT = 3;
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp(await createDatabase(container, 'sso_cli_connect_wall'), {
      ...cloudEnv(),
      CLI_CONNECT_IP_LIMIT_PER_15_MIN: String(LIMIT)
    });
    const res = await app.app.request(
      '/api/v1/setup',
      json({ setupToken: 'integration-test-setup-token', instanceName: 'Wall', owner: OWNER })
    );
    expect(res.status).toBe(201);
  });

  afterAll(async () => {
    await app.stop();
  });

  it('the per-address ceiling holds: CLI_CONNECT_IP_LIMIT_PER_15_MIN + 1 connects from one address, the last 429 rate_limited', async () => {
    const ip = sso.nextIp();
    const person = (i: number): HubUserFixture => ({
      sub: `hub-cli-wall-${i}`,
      email: `wall-${i}@connect.test`,
      workspaceId: ORG_ACME,
      role: 'member',
      workspaceName: 'Acme Corp'
    });
    for (let i = 0; i < LIMIT; i++) {
      const { token, hubRefreshToken } = await hub.signConnectToken(person(i), RESOURCE);
      const res = await connect(app, token, hubRefreshToken, ip);
      expect(res.status, `connect #${i + 1} from ${ip}`).toBe(201);
    }
    // A valid, never-presented token: the wall refuses it before the handler.
    const last = person(LIMIT);
    const { token, hubRefreshToken } = await hub.signConnectToken(last, RESOURCE);
    const refused = await connect(app, token, hubRefreshToken, ip);
    expect(refused.status).toBe(429);
    expect((await readJson(refused)).error.code).toBe('rate_limited');
    const { rows } = await app.db.pool.query(`SELECT id FROM "user" WHERE email = $1`, [last.email]);
    expect(rows).toHaveLength(0); // nothing provisioned behind the wall

    // The wall is per address: the same token from another address passes.
    const elsewhere = await connect(app, token, hubRefreshToken, sso.nextIp());
    expect(elsewhere.status).toBe(201);
  });
});

describe('oss edition: the route does not exist', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp(await createDatabase(container, 'sso_cli_connect_oss'));
    const res = await app.app.request(
      '/api/v1/setup',
      json({ setupToken: 'integration-test-setup-token', instanceName: 'OSS', owner: OWNER })
    );
    expect(res.status).toBe(201);
  });

  afterAll(async () => {
    await app.stop();
  });

  it('answers the JSON 404 terminator for a well-formed exchange request', async () => {
    const { token } = await hub.signConnectToken(
      { sub: 'hub-oss-x', email: 'x@oss.test', workspaceId: ORG_ACME, role: 'member' },
      RESOURCE
    );
    const res = await connect(app, token);
    expect(res.status).toBe(404);
    expect((await readJson(res)).error.code).toBe('not_found');
    // Nothing provisioned, nothing minted.
    const { rows } = await app.db.pool.query(`SELECT id FROM "user" WHERE email = 'x@oss.test'`);
    expect(rows).toHaveLength(0);
  });

  it('does not advertise the route in the OpenAPI document', async () => {
    const doc = await readJson(await app.app.request('/api/v1/openapi.json'));
    expect(doc.paths['/sso/cli-connect']).toBeUndefined();
  });
});

describe('cloud edition: the OpenAPI document advertises the route', () => {
  it('serves /sso/cli-connect in paths', async () => {
    const app = await createTestApp(await createDatabase(container, 'sso_cli_connect_doc'), cloudEnv());
    try {
      const doc = await readJson(await app.app.request('/api/v1/openapi.json'));
      expect(doc.paths['/sso/cli-connect']).toBeDefined();
    } finally {
      await app.stop();
    }
  });
});
