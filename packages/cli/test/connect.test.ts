import { describe, expect, it } from 'vitest';
import { HUB_TOOL, updateConfig as updateCoreConfig } from '@antasphere/cli-core';
import { run } from '../src/index.js';
import { loadConfig, updateConfig } from '../src/cli.js';
import { routedHarness, tempConfigEnv, type Route } from './harness.js';

/**
 * The cross-tool connect flow (cli-core binding patterns §7): the Antasphere
 * login at the hub the SITE names (never the machine's active login) serves
 * the tool's CLI on a CLOUD instance — on a cache miss its hub key is
 * exchanged for a USER-scoped tool-local slk_ key, kept on the site's
 * profile filed by that hub and the account's e-mail (`hubKeys`), and served
 * from there on every subsequent run, whatever org context is selected (the
 * org is a per-request parameter, never part of the credential — hub ADR 014).
 * Everything here runs against the routed fake fetch on two origins
 * (http://hub / http://tool) with an isolated XDG_CONFIG_HOME; the real
 * flow runs in the federation E2E gate.
 *
 * The invariants under test: oss/direct-key resolution is byte-identical to
 * before (no discovery beyond the probe, no hub call), the hub key is sent
 * to the hub ONLY, the minted slk_ key never travels to the hub, and the
 * second run costs ZERO hub traffic and mints NOTHING (the live drill
 * caught the old per-org cache never serving — the mock's workspaceId,
 * which the real hub no longer sends, had masked it).
 */

const HUB_KEY = 'ant_hubkey12_secretsecretsecret1234';
const MINTED_KEY = 'slk_minted12_0123456789abcdefghijklmnopqrstuvwxyz';

const CLOUD_INSTANCE = {
  name: 'Slideless Cloud',
  instanceId: 'i1',
  edition: 'cloud',
  version: '1.0.0',
  apiVersion: 'v1',
  setupRequired: false,
  auth: {
    methods: ['antasphere', 'api-key', 'oauth'],
    passwordReset: false,
    emailChange: false,
    twoFactor: false
  },
  features: { mcp: true, oauth: true, files: true }
};
const OSS_INSTANCE = {
  ...CLOUD_INSTANCE,
  name: 'Selfhosted',
  edition: 'oss',
  auth: { ...CLOUD_INSTANCE.auth, methods: ['password', 'email-otp', 'api-key', 'oauth'] }
};
/** The cloud as sites describe themselves since they name their hub (`auth.hub`): the sign-in follows it. */
const NAMING_INSTANCE = { ...CLOUD_INSTANCE, auth: { ...CLOUD_INSTANCE.auth, hub: 'http://hub' } };

/**
 * What a profile remembers of CLOUD_INSTANCE, read just now (the chassis
 * suite's `fresh`): a kept key is then served with no request at all.
 */
const fresh = () => ({
  hub: null,
  federated: true,
  name: 'Slideless Cloud',
  cliVersion: null,
  seenAt: new Date().toISOString()
});

const instanceRoute = (info: unknown): Route => ({
  method: 'GET',
  path: /\/api\/v1\/instance$/,
  reply: () => ({ body: info })
});

const filesRoute: Route = {
  method: 'GET',
  path: /\/api\/v1\/files$/,
  reply: () => ({ body: { files: [], nextCursor: null } })
};

const MINTED_META = {
  id: '44444444-4444-4444-4444-444444444444',
  name: 'Antasphere connect 2026-07-13',
  keyId: 'minted12',
  scopes: ['presentations:read', 'presentations:write'],
  createdBy: 'u1',
  createdAt: '2026-07-13T00:00:00.000Z',
  lastUsedAt: null,
  revokedAt: null,
  expiresAt: null
};

/**
 * The hub + tool exchange pair, mirroring the REAL contracts (this FakeHub
 * once returned a `workspaceId` the hub had dropped with ADR 014's Phase-6
 * cleanup — the drift let the old per-org cache pass tests while never
 * serving live; the H8 drill caught a fresh slk_ minted on EVERY run):
 *
 * - hub `POST /sso/tool-token` (hub `ssoToolTokenSchema`):
 *   `{ token, expiresAt, hubRefreshToken }` — NO workspaceId, ever.
 * - tool `POST /sso/cli-connect` (this repo's `ssoCliConnectSchema` +
 *   api/sso-connect.ts): REFUSES a grant-less connect for a fresh user
 *   (403 `hub_grant_missing`) and answers `workspaceId: null`
 *   (user-scoped, unpinned).
 *
 * Tokens are sequenced so a retry is provable.
 */
function exchangeRoutes(opts: { failConnect?: 'first' | 'always' } = {}): Route[] {
  let tokenSeq = 0;
  let connectSeq = 0;
  return [
    {
      method: 'POST',
      path: /\/api\/v1\/sso\/tool-token$/,
      reply: () => {
        tokenSeq += 1;
        return {
          body: {
            token: `jwt-${tokenSeq}`,
            expiresAt: '2026-07-13T00:02:00.000Z',
            hubRefreshToken: `hrt-${tokenSeq}`
          }
        };
      }
    },
    {
      method: 'POST',
      path: /\/api\/v1\/sso\/cli-connect$/,
      reply: ({ body }) => {
        connectSeq += 1;
        if (opts.failConnect === 'always' || (opts.failConnect === 'first' && connectSeq === 1)) {
          return { status: 401, body: { error: { code: 'invalid_token', message: 'token expired' } } };
        }
        if (!(body as { hubRefreshToken?: string }).hubRefreshToken) {
          return {
            status: 403,
            body: { error: { code: 'hub_grant_missing', message: 'connect carried no hub grant' } }
          };
        }
        return {
          status: 201,
          body: {
            key: MINTED_KEY,
            apiKey: MINTED_META,
            user: { id: 'u1', email: 'ada@x.co', name: 'Ada' },
            workspaceId: null
          }
        };
      }
    }
  ];
}

/** What `antasphere login` leaves behind: a hub profile with key + bound org. */
function seedHubLogin(env: Record<string, string>, workspaceId = 'org1'): void {
  updateCoreConfig(env, HUB_TOOL, () => ({
    activeProfile: 'default',
    profiles: { default: { apiKey: HUB_KEY, baseUrl: 'http://hub', email: 'ada@x.co', workspaceId } }
  }));
}

/**
 * A kept key of a profile, filed by the hub and the account that minted it
 * (cli-core 0.7.0 `hubKeys`, the shape the chassis suite's `kept` seeds).
 */
const kept = (hub: string, email: string, apiKey: string) => ({
  hub,
  email,
  apiKey,
  mintedAt: '2026-11-01T00:00:00.000Z'
});

describe('cross-tool connect (hub → slk_ exchange)', () => {
  it('a direct key wins outright: no discovery, no hub call, even with a hub login present', async () => {
    const env = await tempConfigEnv();
    seedHubLogin(env);
    const h = routedHarness([filesRoute], env);
    const code = await run(
      ['files', 'list', '--api-url', 'http://tool', '--api-key', 'slk_direct_key'],
      h.io
    );
    expect(h.err()).toBe('');
    expect(code).toBe(0);
    expect(h.wire).toEqual([
      {
        method: 'GET',
        origin: 'http://tool',
        path: '/api/v1/files',
        auth: 'Bearer slk_direct_key'
      }
    ]);
  });

  it('an oss instance without a key keeps the classic error: one anonymous probe, nothing else', async () => {
    const env = await tempConfigEnv();
    seedHubLogin(env); // present but must never be consulted for oss
    const h = routedHarness([instanceRoute(OSS_INSTANCE)], env);
    const code = await run(['files', 'list', '--api-url', 'http://tool'], h.io);
    expect(code).toBe(1);
    expect(h.err()).toContain('API key is required');
    expect(h.wire).toEqual([
      { method: 'GET', origin: 'http://tool', path: '/api/v1/instance', auth: undefined }
    ]);
  });

  it('cloud + cache miss + the login at the hub the site names: one exchange, kept per (hub, e-mail), replayed next run', async () => {
    const env = await tempConfigEnv();
    seedHubLogin(env, 'org1');
    const h = routedHarness([instanceRoute(NAMING_INSTANCE), ...exchangeRoutes(), filesRoute], env);
    const code = await run(['files', 'list', '--json', '--api-url', 'http://tool'], h.io);
    expect(code).toBe(0);
    expect(h.calls.map((c) => c.path)).toEqual([
      '/api/v1/instance',
      '/api/v1/sso/tool-token',
      '/api/v1/sso/cli-connect',
      '/api/v1/files'
    ]);

    // The hub key goes to the hub ONLY; the minted slk_ never visits the hub.
    const toolToken = h.wire.find((w) => w.path.endsWith('/sso/tool-token'))!;
    expect(toolToken.origin).toBe('http://hub');
    expect(toolToken.auth).toBe(`Bearer ${HUB_KEY}`);
    // The exchange names NO org — user-scoped end to end (hub ADR 014).
    expect(toolToken.body).toEqual({ resource: 'http://tool/mcp' });
    const cliConnect = h.wire.find((w) => w.path.endsWith('/sso/cli-connect'))!;
    expect(cliConnect.origin).toBe('http://tool');
    expect(cliConnect.auth).toBeUndefined(); // the JWT in the body IS the credential
    // The one-time offline grant is relayed to the tool alongside the JWT.
    expect(cliConnect.body).toEqual({ token: 'jwt-1', hubRefreshToken: 'hrt-1' });
    const listed = h.wire.find((w) => w.path.endsWith('/files'))!;
    expect(listed.origin).toBe('http://tool');
    expect(listed.auth).toBe(`Bearer ${MINTED_KEY}`);
    for (const w of h.wire) {
      if (w.origin !== 'http://hub') expect(w.auth ?? '').not.toContain(HUB_KEY);
      if (w.origin === 'http://hub') expect(w.auth ?? '').not.toContain(MINTED_KEY);
    }

    // stdout stays machine-clean under --json; the connect notice is stderr.
    expect(JSON.parse(h.out())).toEqual({ files: [], nextCursor: null });
    expect(h.err()).toContain('Connected to http://tool as ada@x.co');

    // Kept on the profile of the instance, filed by the hub and the account's
    // e-mail (cli-core 0.7.0), the profile named for its host (a profile IS
    // an instance, cli-core 0.5.0) and made active because the tool had no
    // profile at all; the relayed grant is never persisted client-side.
    const cfg = loadConfig(env);
    expect(Object.keys(cfg.profiles)).toEqual(['tool']);
    expect(cfg.activeProfile).toBe('tool');
    expect(cfg.profiles.tool?.baseUrl).toBe('http://tool');
    expect(cfg.profiles.tool?.apiKey).toBeUndefined(); // the tool's own login slot is untouched
    expect(cfg.profiles.tool?.hubKeys).toEqual([
      { hub: 'http://hub', email: 'ada@x.co', apiKey: MINTED_KEY, mintedAt: expect.any(String) }
    ]);
    expect(JSON.stringify(cfg)).not.toContain('hrt-');

    // REGRESSION (the live H8 defect): the second invocation — no flags, no
    // discovery, no hub call, NO fresh mint — the cached user-scoped key
    // serves, silently. The harness has no exchange routes at all, so any
    // re-exchange attempt would fail loudly.
    const h2 = routedHarness([filesRoute], env);
    const code2 = await run(['files', 'list'], h2.io);
    expect(h2.err()).toBe('');
    expect(code2).toBe(0);
    expect(h2.wire).toEqual([
      { method: 'GET', origin: 'http://tool', path: '/api/v1/files', auth: `Bearer ${MINTED_KEY}` }
    ]);
  });

  it('the cached key serves whatever org context is selected (user-scoped, org is per-request)', async () => {
    const env = await tempConfigEnv();
    updateConfig(env, () => ({
      activeProfile: 'default',
      profiles: {
        default: {
          baseUrl: 'http://tool',
          site: fresh(),
          hubKeys: [kept('http://hub', 'ada@x.co', 'slk_cached_key')]
        }
      }
    }));
    // The hub login's default organization changed since the mint: the key
    // identifies the USER — no org ever selects or misses the cache.
    updateCoreConfig(env, HUB_TOOL, () => ({
      activeProfile: 'default',
      profiles: {
        default: { apiKey: HUB_KEY, baseUrl: 'http://hub', email: 'ada@x.co', workspaceId: 'org2' }
      }
    }));
    const h = routedHarness([filesRoute], env);
    const code = await run(['files', 'list'], h.io);
    expect(h.err()).toBe('');
    expect(code).toBe(0);
    expect(h.wire).toEqual([
      { method: 'GET', origin: 'http://tool', path: '/api/v1/files', auth: 'Bearer slk_cached_key' }
    ]);
  });

  it('an ORG-LESS hub profile (the live user-scoped shape) still serves the cache', async () => {
    const env = await tempConfigEnv();
    // `antasphere login` under ADR 014 stores no bound org — the old lookup
    // was gated on an org id and skipped the cache entirely for this shape.
    updateCoreConfig(env, HUB_TOOL, () => ({
      activeProfile: 'default',
      profiles: { default: { apiKey: HUB_KEY, baseUrl: 'http://hub', email: 'ada@x.co' } }
    }));
    updateConfig(env, () => ({
      activeProfile: 'default',
      profiles: {
        default: {
          baseUrl: 'http://tool',
          site: fresh(),
          hubKeys: [kept('http://hub', 'ada@x.co', 'slk_cached_key')]
        }
      }
    }));
    const h = routedHarness([filesRoute], env);
    const code = await run(['files', 'list'], h.io);
    expect(h.err()).toBe('');
    expect(code).toBe(0);
    expect(h.wire).toEqual([
      { method: 'GET', origin: 'http://tool', path: '/api/v1/files', auth: 'Bearer slk_cached_key' }
    ]);
  });

  it('cloud + no hub login points at `login --hub` after the single probe', async () => {
    const env = await tempConfigEnv();
    const h = routedHarness([instanceRoute(CLOUD_INSTANCE)], env);
    const code = await run(['files', 'list', '--api-url', 'http://tool'], h.io);
    expect(code).toBe(1);
    expect(h.err()).toBe(
      'Error: http://tool names no Antasphere hub (it runs a version from before sites named theirs), and ' +
        'profile "tool" has never signed in there. This machine holds no Antasphere login. Pick the hub this ' +
        'site trusts: slideless --api-url http://tool login --hub <hub>.\n'
    );
    expect(h.calls.map((c) => c.path)).toEqual(['/api/v1/instance']);
  });

  it('a hub-rejected key maps to the fresh-login guidance (no tool call)', async () => {
    const env = await tempConfigEnv();
    seedHubLogin(env);
    const h = routedHarness(
      [
        instanceRoute(NAMING_INSTANCE),
        {
          method: 'POST',
          path: /\/api\/v1\/sso\/tool-token$/,
          reply: () => ({ status: 401, body: { error: { code: 'unauthenticated', message: 'bad key' } } })
        }
      ],
      env
    );
    const code = await run(['files', 'list', '--api-url', 'http://tool'], h.io);
    expect(code).toBe(1);
    expect(h.err()).toContain('antasphere login');
    expect(h.calls.map((c) => c.path)).toEqual(['/api/v1/instance', '/api/v1/sso/tool-token']);
  });

  it('a tool-rejected JWT triggers exactly one fresh exchange (new token), then succeeds', async () => {
    const env = await tempConfigEnv();
    seedHubLogin(env, 'org1');
    const h = routedHarness(
      [instanceRoute(NAMING_INSTANCE), ...exchangeRoutes({ failConnect: 'first' }), filesRoute],
      env
    );
    const code = await run(['files', 'list', '--api-url', 'http://tool'], h.io);
    expect(code).toBe(0);
    expect(h.calls.map((c) => c.path)).toEqual([
      '/api/v1/instance',
      '/api/v1/sso/tool-token',
      '/api/v1/sso/cli-connect',
      '/api/v1/sso/tool-token',
      '/api/v1/sso/cli-connect',
      '/api/v1/files'
    ]);
    // The retry re-ran the FULL exchange — a fresh JWT + grant, not a replay.
    const connects = h.wire.filter((w) => w.path.endsWith('/sso/cli-connect'));
    expect(connects.map((w) => w.body)).toEqual([
      { token: 'jwt-1', hubRefreshToken: 'hrt-1' },
      { token: 'jwt-2', hubRefreshToken: 'hrt-2' }
    ]);
  });

  it('a persistently rejected JWT fails after the single retry', async () => {
    const env = await tempConfigEnv();
    seedHubLogin(env, 'org1');
    const h = routedHarness(
      [instanceRoute(NAMING_INSTANCE), ...exchangeRoutes({ failConnect: 'always' })],
      env
    );
    const code = await run(['files', 'list', '--api-url', 'http://tool'], h.io);
    expect(code).toBe(1);
    // Exactly two exchange attempts — no retry loop.
    expect(h.calls.filter((c) => c.path.endsWith('/sso/tool-token'))).toHaveLength(2);
    expect(h.calls.filter((c) => c.path.endsWith('/sso/cli-connect'))).toHaveLength(2);
    expect(loadConfig(env).profiles.tool?.hubKeys).toBeUndefined();
  });

  it('logout on a hub-connected profile revokes every cached key server-side and evicts them', async () => {
    const env = await tempConfigEnv();
    seedHubLogin(env, 'org1');
    updateConfig(env, () => ({
      activeProfile: 'default',
      profiles: {
        default: {
          baseUrl: 'http://tool',
          hubKeys: [
            kept('http://hub', 'ada@x.co', 'slk_one_key'),
            kept('http://hub', 'bea@x.co', 'slk_two_key')
          ]
        }
      }
    }));
    const revokeRoute: Route = {
      method: 'DELETE',
      path: /\/api\/v1\/cli\/auth\/key$/,
      reply: () => ({ body: { revoked: true, id: 'k1' } })
    };

    const h = routedHarness([revokeRoute], env);
    expect(await run(['logout'], h.io)).toBe(0);
    // Each cached user-scoped key self-revokes (presenting itself), then is
    // evicted; the profile (baseUrl) survives for the next connect.
    expect(h.wire).toEqual([
      { method: 'DELETE', origin: 'http://tool', path: '/api/v1/cli/auth/key', auth: 'Bearer slk_one_key' },
      { method: 'DELETE', origin: 'http://tool', path: '/api/v1/cli/auth/key', auth: 'Bearer slk_two_key' }
    ]);
    const cfg = loadConfig(env);
    expect(cfg.profiles.default?.hubKeys).toBeUndefined();
    expect(cfg.profiles.default?.baseUrl).toBe('http://tool');
  });

  it('a 403-refused self-revoke is reported as such — never as "already unusable"', async () => {
    const env = await tempConfigEnv();
    seedHubLogin(env, 'org1');
    updateConfig(env, () => ({
      activeProfile: 'default',
      profiles: {
        default: { baseUrl: 'http://tool', hubKeys: [kept('http://hub', 'ada@x.co', 'slk_one_key')] }
      }
    }));
    // An OLDER instance whose fail-closed machine allowlist predates
    // DELETE /cli/auth/key (current instances open the self-revoke): the
    // (perfectly valid) key gets a 403 there — pin the honest reporting.
    const h = routedHarness(
      [
        {
          method: 'DELETE',
          path: /\/api\/v1\/cli\/auth\/key$/,
          reply: () => ({
            status: 403,
            body: { error: { code: 'endpoint_not_allowed', message: 'not available' } }
          })
        }
      ],
      env
    );
    expect(await run(['logout', '--json'], h.io)).toBe(0);
    expect(h.err()).toBe(
      'The instance refused to revoke the key kept for ada@x.co at http://hub (endpoint_not_allowed): ' +
        'it STAYS VALID server-side; revoke it from the dashboard. Forgetting the local copy.\n'
    );
    expect(h.err()).not.toContain('already unusable');
    expect(JSON.parse(h.out())).toEqual({
      profile: 'default',
      baseUrl: 'http://tool',
      revoked: 0,
      refused: 1,
      forgotten: true
    });
    expect(loadConfig(env).profiles.default?.hubKeys).toBeUndefined();
  });

  it('the human summary of a refused revoke says the key stays valid', async () => {
    const env = await tempConfigEnv();
    updateConfig(env, () => ({
      activeProfile: 'default',
      profiles: {
        default: { baseUrl: 'http://tool', hubKeys: [kept('http://hub', 'ada@x.co', 'slk_one_key')] }
      }
    }));
    const h = routedHarness(
      [
        {
          method: 'DELETE',
          path: /\/api\/v1\/cli\/auth\/key$/,
          reply: () => ({
            status: 403,
            body: { error: { code: 'endpoint_not_allowed', message: 'not available' } }
          })
        }
      ],
      env
    );
    expect(await run(['logout'], h.io)).toBe(0);
    expect(h.out()).toBe(
      'Logged out of profile "default" on http://tool — 1 key could NOT be revoked and stay valid.\n'
    );
  });

  it('logout never sends the kept key to the URL variable: --profile at another site is refused, nothing sent', async () => {
    const env = await tempConfigEnv();
    seedHubLogin(env, 'org1');
    updateConfig(env, () => ({
      activeProfile: 'default',
      profiles: {
        default: { baseUrl: 'http://tool', hubKeys: [kept('http://hub', 'ada@x.co', 'slk_one_key')] }
      }
    }));
    const revokeRoute: Route = {
      method: 'DELETE',
      path: /\/api\/v1\/cli\/auth\/key$/,
      reply: () => ({ body: { revoked: true, id: 'k1' } })
    };
    // A stray SLIDELESS_URL pointing somewhere else must never receive the kept key.
    // The new sign-in's rule (chassis 2.0.0): a --profile at another site than the URL is refused, both named.
    const h = routedHarness([revokeRoute], { ...env, SLIDELESS_URL: 'http://other' });
    expect(await run(['logout', '--profile', 'default'], h.io)).toBe(1);
    expect(h.err()).toBe(
      'Error: Profile "default" is the site http://tool, and this command targets http://other. Drop --profile ' +
        'to run on the profile of http://other, or unset SLIDELESS_URL to run on "default".\n'
    );
    expect(h.wire).toEqual([]);
    expect(loadConfig(env).profiles.default?.hubKeys).toEqual([
      kept('http://hub', 'ada@x.co', 'slk_one_key')
    ]);
  });

  it('logout --api-url selects the profile of THAT instance: none saved, nothing to log out of, nothing sent', async () => {
    const env = await tempConfigEnv();
    updateConfig(env, () => ({
      activeProfile: 'default',
      profiles: {
        default: { baseUrl: 'http://tool', hubKeys: [kept('http://hub', 'ada@x.co', 'slk_one_key')] }
      }
    }));
    const h = routedHarness([], env);
    expect(await run(['logout', '--api-url', 'http://elsewhere'], h.io)).toBe(1);
    expect(h.err()).toBe('Error: No profile to log out of.\n');
    expect(h.wire).toEqual([]);
    expect(loadConfig(env).profiles.default?.hubKeys).toEqual([
      kept('http://hub', 'ada@x.co', 'slk_one_key')
    ]);
  });

  it('logout revokes the profile key AND the cached hub key, both on the profile instance', async () => {
    const env = await tempConfigEnv();
    updateConfig(env, () => ({
      activeProfile: 'default',
      profiles: {
        default: {
          apiKey: 'slk_classic_key',
          baseUrl: 'http://tool',
          email: 'ada@x.co',
          hubKeys: [kept('http://hub', 'ada@x.co', 'slk_one_key')]
        }
      }
    }));
    const revokeRoute: Route = {
      method: 'DELETE',
      path: /\/api\/v1\/cli\/auth\/key$/,
      reply: () => ({ body: { revoked: true, id: 'k1' } })
    };
    const h = routedHarness([revokeRoute], env);
    expect(await run(['logout'], h.io)).toBe(0);
    // Its own key first, then the kept one (cli-core `keysOfProfile`).
    expect(h.wire).toEqual([
      {
        method: 'DELETE',
        origin: 'http://tool',
        path: '/api/v1/cli/auth/key',
        auth: 'Bearer slk_classic_key'
      },
      { method: 'DELETE', origin: 'http://tool', path: '/api/v1/cli/auth/key', auth: 'Bearer slk_one_key' }
    ]);
    expect(h.out()).toBe('Logged out of profile "default" on http://tool (2 keys revoked server-side).\n');
    const cfg = loadConfig(env);
    // The profile stays, with its instance: only the credentials go.
    expect(cfg.profiles.default).toEqual({ baseUrl: 'http://tool' });
  });

  it('a cached cloud key never travels to a different instance named by --api-url', async () => {
    const env = await tempConfigEnv();
    seedHubLogin(env, 'org1');
    updateConfig(env, () => ({
      activeProfile: 'default',
      profiles: {
        default: { baseUrl: 'http://tool', hubKeys: [kept('http://hub', 'ada@x.co', 'slk_one_key')] }
      }
    }));
    // Point the SAME profile at another host: the cache must not be replayed
    // there — the probe runs instead (oss ⇒ classic error, no key sent).
    const h = routedHarness([instanceRoute(OSS_INSTANCE)], env);
    const code = await run(['files', 'list', '--api-url', 'http://other'], h.io);
    expect(code).toBe(1);
    expect(h.wire).toEqual([
      { method: 'GET', origin: 'http://other', path: '/api/v1/instance', auth: undefined }
    ]);
  });
});
