import { describe, expect, it } from 'vitest';
import * as chassisRoutes from '@antasphere/chassis-contract/routes';
import * as deckRoutes from '@slideless/contract/routes';
import { PlatformClient } from '../src/index.js';

/**
 * SDK ↔ contract drift guard. Request/response SHAPES already fail typecheck
 * (the SDK annotates every method with contract types). This closes the only
 * remaining gap: the method + path string literals inside each SDK method.
 *
 * It walks every route contract, invokes the mapped SDK method against a
 * recording fake fetch, and asserts the method + path the SDK actually hits
 * equals the contract's. Adding a contract route without an SDK method — or
 * typoing an existing path — fails this test by name.
 *
 * Better Auth wrapper methods (session/signInEmail/signOut) call /auth/* and
 * are intentionally NOT in the contract; they are excluded below.
 */

const SAMPLE_ID = '11111111-1111-1111-1111-111111111111';
const SAMPLE_CHILD_ID = '22222222-2222-2222-2222-222222222222';
const SAMPLE_FILE_ID = '33333333-3333-3333-3333-333333333333';
const SAMPLE_TOKEN = 'x'.repeat(24);
const SAMPLE_SHA256 = 'a'.repeat(64);
const SAMPLE_VERSION = 3;
/** A NESTED attachment name: the SDK must send it as ONE percent-encoded segment (PRDCT-2278). */
const SAMPLE_ATTACHMENT = 'sub/notes.md';
const SAMPLE_MANIFEST = [
  { path: 'index.html', sha256: SAMPLE_SHA256, sizeBytes: 1, contentType: 'text/html' }
];

/** contract route → an SDK call. Keyed by `METHOD path` (contract shape). */
/** A Better Auth user id: text, never a uuid. */
const SAMPLE_USER_ID = 'usr_projects_coverage';
const SAMPLE_TEAM_ID = '7b0c3d1e-2f4a-4b6c-8d9e-0f1a2b3c4d5e';
const SAMPLE_DELIVERY_ID = '9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
/** A declared connection source key: lowercase, digits and underscores. */
const SAMPLE_SOURCE = 'sample_source';

const INVOKERS: Record<string, (c: PlatformClient) => Promise<unknown>> = {
  'GET /instance': (c) => c.instance(),
  'POST /setup': (c) =>
    c.setup({
      instanceName: 'X',
      owner: { email: 'a@b.co', name: 'A', password: 'x'.repeat(12) }
    }),
  'GET /me': (c) => c.me(),
  'POST /me/onboarding/dismiss': (c) => c.dismissOnboarding(),
  'PUT /me/default-workspace': (c) => c.setDefaultWorkspace(SAMPLE_ID),
  'POST /workspaces': (c) => c.createWorkspace('Second'),
  'POST /sso/logout': (c) => c.ssoLogout(),
  'POST /cli/auth/request': (c) => c.cliAuthRequest({ email: 'a@b.co' }),
  'POST /cli/auth/complete': (c) => c.cliAuthComplete({ email: 'a@b.co', otp: '123456' }),
  'DELETE /cli/auth/key': (c) => c.cliAuthRevoke(),
  'POST /sso/cli-connect': (c) => c.ssoCliConnect({ token: SAMPLE_TOKEN }),
  'POST /cli/package': (c) => c.downloadCliPackage({ token: SAMPLE_TOKEN }),
  'GET /members': (c) => c.members(),
  'PATCH /members/{id}': (c) => c.updateMember(SAMPLE_ID, { role: 'admin' }),
  'DELETE /members/{id}': (c) => c.deleteMember(SAMPLE_ID),
  'POST /members/{id}/remove': (c) => c.removeMember(SAMPLE_ID),
  'POST /members/{id}/reset-link': (c) => c.createMemberResetLink(SAMPLE_ID),
  'POST /members/{id}/change-email-link': (c) =>
    c.createMemberChangeEmailLink(SAMPLE_ID, { newEmail: 'a@b.co' }),
  'GET /api-keys': (c) => c.apiKeys(),
  'POST /api-keys': (c) => c.createApiKey({ name: 'k', scopes: ['presentations:read'] }),
  'DELETE /api-keys/{id}': (c) => c.revokeApiKey(SAMPLE_ID),
  'PATCH /workspace': (c) => c.updateWorkspace({ name: 'Acme' }),
  'GET /invitations': (c) => c.invitations(),
  'POST /invitations': (c) => c.createInvitation({ email: 'a@b.co', role: 'member' }),
  'DELETE /invitations/{id}': (c) => c.revokeInvitation(SAMPLE_ID),
  'GET /invitations/lookup': (c) => c.lookupInvitation(SAMPLE_TOKEN),
  'POST /invitations/accept': (c) => c.acceptInvitation({ token: SAMPLE_TOKEN }),
  'POST /admin/break-glass/claim-ownership': (c) => c.breakGlassClaimOwnership(),
  'POST /admin/break-glass/reset-2fa': (c) => c.breakGlassResetTwoFactor({ userId: SAMPLE_ID }),
  'GET /audit': (c) => c.audit(),
  'GET /workspace/export': (c) => c.downloadExport(),
  'GET /files': (c) => c.files(),
  'GET /files/{id}': (c) => c.file(SAMPLE_ID),
  'POST /files': (c) => c.uploadFile('n.txt', new Uint8Array([1])),
  // Chassis 2.2.0: the direct upload (FILES_DIRECT_UPLOAD), off by default; the SDK carries it.
  'POST /files/direct-uploads': (c) =>
    c.startDirectUpload({
      originalName: 'n.txt',
      contentType: 'text/plain',
      sizeBytes: 1,
      sha256: 'a'.repeat(64)
    }),
  'POST /files/direct-uploads/complete': (c) => c.completeDirectUpload({ token: SAMPLE_TOKEN }),
  'DELETE /files/{id}': (c) => c.deleteFile(SAMPLE_ID),
  'GET /presentations': (c) => c.presentations(),
  'GET /presentations/{id}': (c) => c.presentation(SAMPLE_ID),
  'PATCH /presentations/{id}': (c) => c.updatePresentation(SAMPLE_ID, { title: 'T' }),
  'DELETE /presentations/{id}': (c) => c.deletePresentation(SAMPLE_ID),
  'POST /presentations/{id}/duplicate': (c) => c.duplicatePresentation(SAMPLE_ID),
  // Data-bound templates (PRDCT-3641).
  'GET /presentations/{id}/schema': (c) => c.templateSchema(SAMPLE_ID),
  'PUT /presentations/{id}/schema': (c) => c.setTemplateSchema(SAMPLE_ID, { schema: { version: '1' } }),
  'POST /presentations/{id}/instances': (c) => c.createDocument(SAMPLE_ID, { data: {} }),
  'GET /presentations/{id}/data': (c) => c.documentData(SAMPLE_ID),
  'PUT /presentations/{id}/data': (c) => c.replaceDocumentData(SAMPLE_ID, {}),
  'PATCH /presentations/{id}/data': (c) => c.mergeDocumentData(SAMPLE_ID, {}),
  'GET /presentations/{id}/data/versions': (c) => c.documentDataVersions(SAMPLE_ID),
  'GET /presentations/{id}/data/versions/{version}': (c) => c.documentDataVersion(SAMPLE_ID, SAMPLE_VERSION),
  'GET /presentations/{id}/answers': (c) => c.documentAnswers(SAMPLE_ID),
  'DELETE /presentations/{id}/answers/{form}': (c) => c.clearDocumentAnswer(SAMPLE_ID, 'gate'),
  'POST /presentations/{id}/upgrade': (c) => c.upgradeDocument(SAMPLE_ID),
  'PUT /presentations/{id}/projects/{projectId}': (c) =>
    c.linkPresentationProject(SAMPLE_ID, SAMPLE_CHILD_ID),
  'DELETE /presentations/{id}/projects/{projectId}': (c) =>
    c.unlinkPresentationProject(SAMPLE_ID, SAMPLE_CHILD_ID),
  // The chassis' own project routes, inherited by PlatformClient.
  'GET /projects': (c) => c.projects(),
  'POST /projects': (c) => c.createProject({ name: 'P' }),
  'POST /projects/ensure': (c) => c.ensureProject('acme'),
  'GET /projects/{id}': (c) => c.project(SAMPLE_ID),
  'PATCH /projects/{id}': (c) => c.updateProject(SAMPLE_ID, { name: 'P' }),
  'POST /projects/{id}/archive': (c) => c.archiveProject(SAMPLE_ID),
  'POST /projects/{id}/unarchive': (c) => c.unarchiveProject(SAMPLE_ID),
  'POST /projects/{id}/release': (c) => c.releaseProject(SAMPLE_ID),
  'GET /projects/{id}/members': (c) => c.projectMembers(SAMPLE_ID),
  'POST /projects/{id}/members': (c) => c.addProjectMember(SAMPLE_ID, { email: 'a@b.co', role: 'viewer' }),
  'PATCH /projects/{id}/members/{userId}': (c) => c.setProjectMemberRole(SAMPLE_ID, SAMPLE_USER_ID, 'editor'),
  'DELETE /projects/{id}/members/{userId}': (c) => c.removeProjectMember(SAMPLE_ID, SAMPLE_USER_ID),
  'PATCH /projects/{id}/teams/{teamId}': (c) => c.setProjectTeamRole(SAMPLE_ID, SAMPLE_TEAM_ID, 'editor'),
  'DELETE /projects/{id}/teams/{teamId}': (c) => c.removeProjectTeam(SAMPLE_ID, SAMPLE_TEAM_ID),
  'GET /teams': (c) => c.teams(),
  'GET /teams/{id}': (c) => c.team(SAMPLE_ID),
  'POST /teams': (c) => c.createTeam({ name: 'Design' }),
  'PATCH /teams/{id}': (c) => c.updateTeam(SAMPLE_ID, { name: 'Design' }),
  'DELETE /teams/{id}': (c) => c.deleteTeam(SAMPLE_ID),
  'GET /teams/{id}/members': (c) => c.teamMembers(SAMPLE_ID),
  'POST /teams/{id}/members': (c) => c.addTeamMember(SAMPLE_ID, { email: 'a@b.co' }),
  'DELETE /teams/{id}/members/{userId}': (c) => c.removeTeamMember(SAMPLE_ID, SAMPLE_USER_ID),
  // Webhooks (PRDCT-3482): the chassis's eleven routes, served by the chassis client the SDK extends.
  'GET /webhooks': (c) => c.webhooks(),
  'GET /webhooks/events': (c) => c.webhookEvents(),
  'POST /webhooks': (c) => c.createWebhook({ url: 'https://example.com/hook', events: ['deck.*'] }),
  'GET /webhooks/{id}': (c) => c.webhook(SAMPLE_ID),
  'PATCH /webhooks/{id}': (c) => c.updateWebhook(SAMPLE_ID, { description: 'x' }),
  'DELETE /webhooks/{id}': (c) => c.deleteWebhook(SAMPLE_ID),
  'POST /webhooks/{id}/rotate-secret': (c) => c.rotateWebhookSecret(SAMPLE_ID),
  'POST /webhooks/{id}/test': (c) => c.testWebhook(SAMPLE_ID),
  'GET /webhooks/{id}/deliveries': (c) => c.webhookDeliveries(SAMPLE_ID),
  'GET /webhooks/{id}/deliveries/{deliveryId}': (c) => c.webhookDelivery(SAMPLE_ID, SAMPLE_DELIVERY_ID),
  'POST /webhooks/{id}/deliveries/{deliveryId}/redeliver': (c) =>
    c.redeliverWebhook(SAMPLE_ID, SAMPLE_DELIVERY_ID),
  // Connections (PRDCT-3773, PRDCT-3774): the chassis's ten routes, the sibling connect's two included,
  // served by the chassis client the SDK extends.
  'GET /connections': (c) => c.connections(),
  'GET /connections/{source}': (c) => c.connection(SAMPLE_SOURCE),
  'POST /connections/{source}': (c) => c.connectSource(SAMPLE_SOURCE),
  'PUT /connections/{source}/secret': (c) => c.setConnectionSecret(SAMPLE_SOURCE, { secret: 'x'.repeat(12) }),
  'PATCH /connections/{source}': (c) => c.setConnectionFields(SAMPLE_SOURCE, { fields: {} }),
  'POST /connections/{source}/test': (c) => c.testConnection(SAMPLE_SOURCE),
  'DELETE /connections/{source}': (c) => c.disconnectSource(SAMPLE_SOURCE),
  'GET /connections/{source}/deliveries': (c) => c.connectionDeliveries(SAMPLE_SOURCE),
  'POST /connections/{source}/sibling': (c) => c.connectSibling(SAMPLE_SOURCE),
  'DELETE /connections/{source}/sibling': (c) => c.disconnectSibling(SAMPLE_SOURCE),
  // The chassis' demo pass routes, inherited by PlatformClient.
  'GET /demo/passes': (c) => c.demoPasses(),
  'POST /demo/passes': (c) => c.mintDemoPass({ email: 'a@example.com' }),
  'DELETE /demo/passes/{id}': (c) => c.revokeDemoPass(SAMPLE_ID),
  'GET /projects/{id}/brand': (c) => c.projectBrand(SAMPLE_ID),
  'PUT /projects/{id}/brand': (c) => c.setProjectBrand(SAMPLE_ID, SAMPLE_ID),
  'DELETE /projects/{id}/brand': (c) => c.clearProjectBrand(SAMPLE_ID),
  'POST /presentations/uploads': (c) => c.createUploadSession(),
  'POST /presentations/precheck': (c) => c.precheckAssets([SAMPLE_SHA256]),
  'POST /presentations/assets': (c) => c.uploadAsset(SAMPLE_SHA256, new Uint8Array([1])),
  'POST /presentations/uploads/{id}/commit': (c) =>
    c.commitUploadSession(SAMPLE_ID, {
      title: 'T',
      kind: 'presentation',
      interactive: false,
      entryPath: 'index.html',
      manifest: SAMPLE_MANIFEST
    }),
  'POST /presentations/{id}/versions': (c) =>
    c.commitVersion(SAMPLE_ID, {
      expectedBaseVersion: 1,
      entryPath: 'index.html',
      manifest: SAMPLE_MANIFEST
    }),
  'GET /presentations/{id}/versions': (c) => c.presentationVersions(SAMPLE_ID),
  'GET /presentations/{id}/versions/{version}': (c) => c.presentationVersion(SAMPLE_ID, SAMPLE_VERSION),
  'GET /presentations/{id}/assets/{sha256}': (c) => c.downloadPresentationAsset(SAMPLE_ID, SAMPLE_SHA256),
  'GET /presentations/{id}/versions/{version}/downloads.zip': (c) =>
    c.downloadVersionAttachmentsZip(SAMPLE_ID, SAMPLE_VERSION),
  'GET /presentations/{id}/versions/{version}/downloads/{name}': (c) =>
    c.downloadVersionAttachment(SAMPLE_ID, SAMPLE_VERSION, SAMPLE_ATTACHMENT),
  'GET /presentations/{id}/versions/{version}/thumbnail': (c) =>
    c.versionThumbnail(SAMPLE_ID, SAMPLE_VERSION),
  'GET /presentations/{id}/agent-doc': (c) => c.agentDoc(SAMPLE_ID),
  'GET /presentations/{id}/tokens': (c) => c.shareTokens(SAMPLE_ID),
  'POST /presentations/{id}/tokens': (c) => c.createShareToken(SAMPLE_ID, { name: 'Alice' }),
  'POST /presentations/{id}/preview-token': (c) => c.createPreviewToken(SAMPLE_ID),
  'GET /presentations/{id}/tokens/{tokenId}/views': (c) => c.shareTokenViews(SAMPLE_ID, SAMPLE_CHILD_ID),
  'PATCH /presentations/{id}/tokens/{tokenId}': (c) =>
    c.updateShareToken(SAMPLE_ID, SAMPLE_CHILD_ID, { canAnnotate: true }),
  'DELETE /presentations/{id}/tokens/{tokenId}': (c) => c.revokeShareToken(SAMPLE_ID, SAMPLE_CHILD_ID),
  'POST /presentations/{id}/tokens/{tokenId}/send': (c) =>
    c.sendShareToken(SAMPLE_ID, SAMPLE_CHILD_ID, { email: 'a@b.co' }),
  'GET /presentations/{id}/collaborators': (c) => c.collaborators(SAMPLE_ID),
  'POST /presentations/{id}/collaborators': (c) => c.inviteCollaborator(SAMPLE_ID, { email: 'a@b.co' }),
  'DELETE /presentations/{id}/collaborators/{collaboratorId}': (c) =>
    c.removeCollaborator(SAMPLE_ID, SAMPLE_CHILD_ID),
  'GET /collaborators/lookup': (c) => c.lookupCollaboratorInvite(SAMPLE_TOKEN),
  'POST /collaborators/claim': (c) => c.claimCollaboratorInvite({ token: SAMPLE_TOKEN }),
  'GET /presentations/{id}/annotations': (c) => c.annotations(SAMPLE_ID),
  'POST /presentations/{id}/annotations': (c) =>
    c.createAnnotation(SAMPLE_ID, { version: 1, selection: { slide: 1 }, body: 'n' }),
  'PATCH /presentations/{id}/annotations/{annotationId}': (c) =>
    c.updateAnnotation(SAMPLE_ID, SAMPLE_CHILD_ID, { status: 'resolved' }),
  'DELETE /presentations/{id}/annotations/{annotationId}': (c) =>
    c.deleteAnnotation(SAMPLE_ID, SAMPLE_CHILD_ID),
  'GET /annotations': (c) => c.annotationInbox(),
  'GET /presentations/{id}/responses': (c) => c.formResponses(SAMPLE_ID),
  'GET /presentations/{id}/responses/summary': (c) => c.formResponsesSummary(SAMPLE_ID),
  'GET /presentations/{id}/responses/files.zip': (c) => c.downloadFormResponsesFilesZip(SAMPLE_ID),
  'GET /presentations/{id}/responses/{responseId}': (c) => c.formResponse(SAMPLE_ID, SAMPLE_CHILD_ID),
  'GET /presentations/{id}/responses/{responseId}/files.zip': (c) =>
    c.downloadFormResponseFilesZip(SAMPLE_ID, SAMPLE_CHILD_ID),
  'GET /presentations/{id}/responses/{responseId}/files/{fileId}': (c) =>
    c.downloadFormResponseFile(SAMPLE_ID, SAMPLE_CHILD_ID, SAMPLE_FILE_ID),
  'DELETE /presentations/{id}/responses/{responseId}': (c) =>
    c.deleteFormResponse(SAMPLE_ID, SAMPLE_CHILD_ID),
  'GET /apps': (c) => c.apps()
};

interface ContractRoute {
  method: string;
  path: string;
}

function contractRoutes(): Array<{ key: string; method: string; path: string }> {
  // Both route sets: the static generic routes of the chassis, then the deck
  // routes together with the generic routes instantiated with the tool's scopes.
  return (
    [
      ...Object.values(chassisRoutes as Record<string, unknown>),
      ...Object.values(deckRoutes as Record<string, unknown>)
    ]
      .filter((r): r is ContractRoute => {
        const o = r as Partial<ContractRoute>;
        return typeof o?.method === 'string' && typeof o?.path === 'string';
      })
      // The viewer's anonymous doors (`/viewer/{secret}/...`, PRDCT-2634) are
      // declared in the contract for the billing rail's gate, never for a
      // principal: a token recipient is not an SDK caller, so no method maps them.
      .filter((r) => !r.path.startsWith('/viewer/'))
      .map((r) => ({
        key: `${r.method.toUpperCase()} ${r.path}`,
        method: r.method.toUpperCase(),
        path: r.path
      }))
  );
}

/** Records the (method, pathname) of the single request an SDK call makes. */
function recordingClient(): { client: PlatformClient; calls: Array<{ method: string; path: string }> } {
  const calls: Array<{ method: string; path: string }> = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input.toString(), 'http://x');
    calls.push({ method: (init?.method ?? 'GET').toUpperCase(), path: url.pathname });
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { client: new PlatformClient({ fetch }), calls };
}

/** The contract path with every param substituted, to compare against the SDK's real path. */
function expectedPath(contractPath: string): string {
  return `/api/v1${contractPath
    .replace('{id}', SAMPLE_ID)
    .replace(/\{(tokenId|collaboratorId|annotationId|responseId|projectId)\}/, SAMPLE_CHILD_ID)
    .replace('{userId}', SAMPLE_USER_ID)
    .replace('{teamId}', SAMPLE_TEAM_ID)
    .replace('{deliveryId}', SAMPLE_DELIVERY_ID)
    .replace('{fileId}', SAMPLE_FILE_ID)
    .replace('{version}', String(SAMPLE_VERSION))
    .replace('{sha256}', SAMPLE_SHA256)
    .replace('{name}', encodeURIComponent(SAMPLE_ATTACHMENT))
    .replace('{form}', 'gate')
    .replace('{source}', SAMPLE_SOURCE)}`;
}

describe('SDK route coverage (contract drift guard)', () => {
  const all = contractRoutes();

  it('maps every contract route to an SDK method', () => {
    const missing = all.filter((r) => !(r.key in INVOKERS)).map((r) => r.key);
    expect(missing, `contract routes without an SDK method: ${missing.join(', ')}`).toEqual([]);
  });

  it('has no stale mappings (every mapping targets a real contract route)', () => {
    const keys = new Set(all.map((r) => r.key));
    const stale = Object.keys(INVOKERS).filter((k) => !keys.has(k));
    expect(stale, `INVOKERS entries with no matching contract route: ${stale.join(', ')}`).toEqual([]);
  });

  for (const route of contractRoutes()) {
    it(`${route.key} hits the right method + path`, async () => {
      const invoke = INVOKERS[route.key];
      if (!invoke) return; // coverage asserted separately
      const { client, calls } = recordingClient();
      await invoke(client);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.method).toBe(route.method);
      expect(calls[0]!.path).toBe(expectedPath(route.path));
    });
  }
});
