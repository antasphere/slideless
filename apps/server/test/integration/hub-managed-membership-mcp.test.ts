import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { FakeHub, type HubUserFixture } from '@antasphere/chassis-server/testing';
import { createDatabase, createTestApp, readJson, startPostgres, type TestApp } from './helpers.js';
import * as sso from './sso-helpers.js';

/**
 * P7, the MCP leg: on a hub-origin (projected) workspace, MCP needs zero
 * changes — tools re-enter /api/v1 in-process, so the membership gating and
 * the new /me signals apply to them as to any caller. Split out of
 * hub-managed-membership.test.ts when that file became part of the chassis
 * suite (`@antasphere/chassis-server/test/integration`): these `it`s call the
 * MCP server the TOOL composes, so they stay with the app. Same fixtures the original
 * ran on: a cloud instance, a hub owner whose first SSO login projects ORG_A,
 * and that owner's API key pinned to the projected workspace.
 */
const OPERATOR = { email: 'operator@p7.test', name: 'Operator', password: 'operator-pass-p7-1' };
const ORG_A = '77777777-aaaa-4bbb-8ccc-000000000001';

let container: StartedPostgreSqlContainer;
let hub: FakeHub;
let app: TestApp;

let hubAdminCookie: string;
/** ORG_A's lazy projection — hub-origin (centralAccountId = ORG_A). */
let projectedWorkspaceId: string;
/** hubAdmin's API key, bound to the projected workspace at mint. */
let projectedKey: string;

let ipCounter = 0;
const nextIp = () => `10.96.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-forwarded-for': nextIp(), ...headers },
  body: JSON.stringify(body)
});

const hubAdmin: HubUserFixture = {
  sub: 'hub-admin-p7',
  email: 'hub-admin@p7.test',
  name: 'Hub Admin',
  workspaceId: ORG_A,
  role: 'owner',
  workspaceName: 'Org A'
};

let rpcId = 0;
async function mcp(method: string, params: unknown = {}) {
  const res = await app.app.request('/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-forwarded-for': nextIp(),
      authorization: `Bearer ${projectedKey}`
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params })
  });
  expect(res.status).toBe(200);
  const body = await readJson(res);
  expect(body.error, `JSON-RPC error for ${method}: ${JSON.stringify(body.error)}`).toBeUndefined();
  return body.result;
}

beforeAll(async () => {
  [container, hub] = await Promise.all([
    startPostgres(),
    FakeHub.start({ clientId: 'tool-slideless-cloud' })
  ]);
  app = await createTestApp(await createDatabase(container, 'p7_hub_managed_mcp'), {
    EDITION: 'cloud',
    HUB_ISSUER_URL: hub.issuer,
    HUB_CLIENT_ID: 'tool-slideless-cloud',
    HUB_CLIENT_SECRET: 'integration-test-hub-secret-p7'
  });

  const setup = await app.app.request(
    '/api/v1/setup',
    json({ setupToken: 'integration-test-setup-token', instanceName: 'P7 Cloud', owner: OPERATOR })
  );
  expect(setup.status).toBe(201);
  await sso.seedLocalWorkspace(app, 'P7 Cloud', OPERATOR.email);

  // The first login lazily projects the org into a workspace.
  hubAdminCookie = await sso.ssoLogin(app, hub, hubAdmin);
  const me = await readJson(await app.app.request('/api/v1/me', { headers: { cookie: hubAdminCookie } }));
  projectedWorkspaceId = me.activeWorkspaceId;

  // hubAdmin's API key, minted from the session and PINNED to the projected
  // workspace, as in hub-managed-membership.test.ts.
  const minted = await readJson(
    await app.app.request(
      '/api/v1/api-keys',
      json(
        {
          name: 'p7-key',
          scopes: ['presentations:read', 'presentations:write'],
          workspaceId: projectedWorkspaceId
        },
        { cookie: hubAdminCookie, 'x-workspace-id': projectedWorkspaceId }
      )
    )
  );
  projectedKey = minted.key;
}, 180_000);

afterAll(async () => {
  await app?.stop();
  await Promise.all([container?.stop(), hub?.stop()]);
});

describe('MCP names no workspace-membership surface: the project roster is the one local one', () => {
  it('the tool surface exposes NO workspace-membership tool — only the LOCAL project roster', async () => {
    const result = await mcp('tools/list');
    const names = result.tools.map((t: { name: string }) => t.name);
    // The two chassis tools, then whoami, the chassis's project, team and webhook tools, the item tools.
    const expected = [
      'get_me',
      'list_files',
      'slideless_add_project_member',
      'slideless_archive_project',
      'slideless_create_item',
      'slideless_create_project',
      'slideless_create_webhook',
      'slideless_delete_item',
      'slideless_delete_webhook',
      'slideless_get_item',
      'slideless_get_project',
      'slideless_get_webhook',
      'slideless_get_webhook_delivery',
      'slideless_link_item_to_project',
      'slideless_list_items',
      'slideless_list_project_members',
      'slideless_list_projects',
      'slideless_list_team_members',
      'slideless_list_teams',
      'slideless_list_webhook_deliveries',
      'slideless_list_webhooks',
      'slideless_redeliver_webhook',
      'slideless_remove_project_member',
      'slideless_remove_project_team',
      'slideless_rotate_webhook_secret',
      'slideless_set_project_member_role',
      'slideless_set_project_team_role',
      'slideless_test_webhook',
      'slideless_unlink_item_from_project',
      'slideless_update_item',
      'slideless_update_project',
      'slideless_update_webhook',
      'slideless_webhook_events',
      'slideless_whoami'
    ];
    // Sorted on both sides: a tool's slug may sort before or after the chassis's own tool names.
    expect([...names].sort()).toEqual([...expected].sort());
    // The only tools that name a member are the PROJECT roster's, and project
    // membership is LOCAL on a projected workspace (a project is a subgroup of
    // the workspace, its roster the tool's own on both editions), so none is
    // under the hub-managed gate. Nothing touches /members or /invitations,
    // which is what P7 gates. A team's roster read (PRDCT-2813) is a READ of
    // the tool's own tables on both editions; the writes on a hub-origin
    // workspace are the gate's.
    expect(names.filter((n: string) => /member|invit/i.test(n)).sort()).toEqual([
      'slideless_add_project_member',
      'slideless_list_project_members',
      'slideless_list_team_members',
      'slideless_remove_project_member',
      'slideless_set_project_member_role'
    ]);
  });

  it('get_me re-enters /api/v1 in-process and carries the new /me signals', async () => {
    const result = await mcp('tools/call', { name: 'get_me', arguments: {} });
    const me = JSON.parse(result.content[0].text);
    expect(me.workspace.hubOrigin).toBe(true);
    expect(me.origin).toBe('hub');
    expect(me.hubManageUrl).toBe(hub.issuer);
  });

  it('a read on the projected workspace works through MCP', async () => {
    const listed = await mcp('tools/call', { name: 'list_files', arguments: {} });
    expect(listed.isError).toBeFalsy();
    expect(JSON.parse(listed.content[0].text)).toEqual({ files: [], nextCursor: null });
  });

  it('a domain write + read on the projected workspace work through MCP with the same key', async () => {
    const created = await mcp('tools/call', {
      name: 'slideless_create_item',
      arguments: { name: 'On the projection' }
    });
    expect(created.isError).toBeFalsy();
    const { item } = JSON.parse(created.content[0].text);
    expect(item.workspaceId).toBe(projectedWorkspaceId);

    const read = await mcp('tools/call', { name: 'slideless_get_item', arguments: { itemId: item.id } });
    expect(read.isError).toBeFalsy();
    expect(JSON.parse(read.content[0].text).name).toBe('On the projection');
    const list = await mcp('tools/call', { name: 'slideless_list_items', arguments: {} });
    expect(JSON.parse(list.content[0].text).items.map((i: { id: string }) => i.id)).toEqual([item.id]);
  });
});
