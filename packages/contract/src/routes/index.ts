import { createRoute, z } from '@hono/zod-openapi';
import {
  apiErrorSchema,
  auditedSizeBytes,
  cursorPageQuerySchema,
  declaredContentLength,
  declareRouteEntitlements,
  projectParamsSchema,
  type ActorHook,
  type ActorRef,
  type EntitlementRequest
} from '@antasphere/chassis-contract';
import {
  defineChassisRoutes,
  errorResponses,
  fileUploadRoute,
  idempotencyHeaders,
  jsonBody,
  jsonRequestBody,
  uuidParams,
  webhookCreateRoute
} from '@antasphere/chassis-contract/routes';
import { chassisContract } from '../chassis.js';
import { IDENTITY } from '../identity.js';
import { versionParamSchema } from '../schemas/versions.js';
import { formNameSchema } from '../schemas/forms.js';
import {
  ASSET_PATH_MAX_LENGTH,
  assetPrecheckRequestSchema,
  assetPrecheckResponseSchema,
  assetUploadFormSchema,
  assetUploadedSchema,
  presentationSchema,
  presentationsListQuerySchema,
  presentationsListSchema,
  presentationUpdateSchema,
  presentationVersionDetailSchema,
  presentationVersionsListSchema,
  sha256Schema,
  uploadSessionCommitSchema,
  uploadSessionCreatedSchema,
  versionCommitSchema,
  versionCommittedSchema,
  deckProjectParamsSchema,
  projectBrandSchema,
  projectBrandSetSchema
} from '../schemas/presentations.js';
import {
  previewTokenCreateSchema,
  shareTokenCreatedSchema,
  shareTokenCreateSchema,
  shareTokenSchema,
  shareTokenSendSchema,
  shareTokenSentSchema,
  shareTokensListSchema,
  shareTokenViewsListSchema,
  shareTokenUpdateSchema,
  SHARE_PASSWORD_MIN
} from '../schemas/share-tokens.js';
import {
  collaboratorClaimedSchema,
  collaboratorClaimSchema,
  collaboratorInvitedSchema,
  collaboratorInviteSchema,
  collaboratorLookupSchema,
  collaboratorSchema,
  collaboratorsListSchema
} from '../schemas/collaborators.js';
import {
  formResponseDetailSchema,
  formResponseFilesZipQuerySchema,
  formResponseSchema,
  formResponsesListQuerySchema,
  formResponsesListSchema,
  formResponsesSummarySchema
} from '../schemas/forms.js';
import {
  annotationCreateSchema,
  annotationSchema,
  annotationsListQuerySchema,
  annotationsListSchema,
  annotationUpdateSchema
} from '../schemas/annotations.js';

/**
 * Server-only entry: route contracts for @hono/zod-openapi. Importing this
 * path pulls Hono — the dashboard and SDK must import the package root
 * instead. The OpenAPI document at /api/v1/openapi.json is generated from
 * these definitions; they are the single source of truth for the API shape.
 */

/**
 * The generic routes that carry something of the tool, instantiated ONCE with
 * the Slideless scopes (../chassis.ts), its identity (../identity.ts) and the
 * deck domain's wording of the one OpenAPI sentence that names it. Every
 * other generic route contract is a static export of
 * `@antasphere/chassis-contract/routes`.
 */
export const {
  meRoute,
  apiKeysListRoute,
  apiKeyCreateRoute,
  apiKeyRevokeRoute,
  cliAuthCompleteRoute,
  ssoCliConnectRoute,
  workspaceExportRoute,
  fileDeleteRoute
} = defineChassisRoutes(chassisContract, IDENTITY, {
  fileInUseOpenApi: 'file_in_use: referenced by a presentation version'
});

// ═══ Presentation domain (ADR 011) ═══════════════════════════════════════════
//
// The contract below is FROZEN shape-first and fully LIVE: Phase 3
// (upload/versioning), Phase 4 (sharing + the public viewer), and Phase 5
// (collaborators/annotations) are all implemented.
//
// PUBLIC VIEWER (Phase 4 — LIVE, apps/server/src/viewer/routes.ts),
// deliberately NOT part of /api/v1 (token recipients are not principals):
//   GET  /v/{secret}            → viewer entry (path-carried secret; no ?token= legacy)
//   GET  /v/{secret}/{path...}  → deck asset relative to the version manifest
//   POST /v/{secret}            → password-gate unlock (browser form)
//
// TOKEN-SESSION ANNOTATION SURFACE (Phase 5 — LIVE,
// apps/server/src/viewer/annotations-api.ts), authenticated by the
// share-token secret (never by this file's principal machinery), CORS-open
// because the caller is the injected overlay inside the sandboxed OPAQUE
// origin (ADR 012). Deliberately outside this OpenAPI contract — it is not
// an agent surface:
//   GET  /api/v1/viewer/{secret}/annotations → this token's notes on the resolved version
//   POST /api/v1/viewer/{secret}/annotations → create a note (can_annotate tokens only)

/** Two-level params: `{id}` is always the presentation. */
const tokenParams = z.object({ id: z.uuid(), tokenId: z.uuid() });
const collaboratorParams = z.object({ id: z.uuid(), collaboratorId: z.uuid() });
const annotationParams = z.object({ id: z.uuid(), annotationId: z.uuid() });
// Strict digits + int4 bound (FUZZ-9, PRDCT-1358): `z.coerce.number()` let
// `99999999999999999999` through `.int()` into a Postgres int4 overflow → 500.
const versionParams = z.object({ id: z.uuid(), version: versionParamSchema });
const assetParams = z.object({ id: z.uuid(), sha256: sha256Schema });

// ── Presentations ────────────────────────────────────────────────────────────

export const presentationsListRoute = createRoute({
  method: 'get',
  path: '/presentations',
  tags: ['presentations'],
  summary:
    'List presentations in the workspace (cursor-paginated, newest first); `type` lists references instead of ordinary decks',
  request: { query: presentationsListQuerySchema },
  responses: {
    200: jsonBody(presentationsListSchema, 'Presentations, newest first'),
    401: errorResponses[401],
    404: jsonBody(
      apiErrorSchema,
      'project_not_found: the `project` filter names a project the caller cannot read'
    )
  }
});

export const presentationGetRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}',
  tags: ['presentations'],
  summary: 'Presentation metadata',
  request: { params: uuidParams },
  responses: {
    200: jsonBody(presentationSchema, 'Presentation'),
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

export const presentationUpdateRoute = createRoute({
  method: 'patch',
  path: '/presentations/{id}',
  tags: ['presentations'],
  summary:
    'Update mutable deck properties (title, metadata — metadata is a full replace; audience and defaultReference on a reference)',
  request: {
    params: uuidParams,
    body: jsonRequestBody(presentationUpdateSchema, 'Fields to change (at least one)')
  },
  responses: {
    200: jsonBody(presentationSchema, 'Updated presentation'),
    400: errorResponses[400],
    401: errorResponses[401],
    403: jsonBody(apiErrorSchema, 'The caller reads this deck but may not change this property'),
    404: errorResponses[404],
    409: jsonBody(
      apiErrorSchema,
      'audience_private or default_reference: the audience and the default disagree'
    ),
    422: jsonBody(apiErrorSchema, 'not_a_reference: audience and defaultReference apply to references only')
  }
});

// ── Projects (ADR 026) ───────────────────────────────────────────────────────
// A deck belongs to projects (the chassis concept); the link is the tool's.
// Linking widens who READS the deck, so it is the deck administrator's act,
// with editor or more on the project. The 404-never-403 posture of ADR 013
// holds: a deck or a project the caller cannot read answers 404.

export const presentationProjectLinkRoute = createRoute({
  method: 'put',
  path: '/presentations/{id}/projects/{projectId}',
  tags: ['presentations', 'projects'],
  summary: 'Link a deck to a project: its members read the deck (deck administrator + project editor)',
  request: { params: deckProjectParamsSchema },
  responses: {
    200: jsonBody(presentationSchema, 'The deck, with the project among its projects'),
    400: errorResponses[400],
    401: errorResponses[401],
    403: jsonBody(
      apiErrorSchema,
      'guest_forbidden, forbidden (not the deck administrator), insufficient_project_role'
    ),
    404: jsonBody(apiErrorSchema, 'Deck not found, or project_not_found'),
    409: jsonBody(apiErrorSchema, 'The project is archived (project_archived)')
  }
});

export const presentationProjectUnlinkRoute = createRoute({
  method: 'delete',
  path: '/presentations/{id}/projects/{projectId}',
  tags: ['presentations', 'projects'],
  summary: 'Take a deck out of a project (the deck administrator, or a project manager)',
  request: { params: deckProjectParamsSchema },
  responses: {
    200: jsonBody(presentationSchema, 'The deck, without the project'),
    400: errorResponses[400],
    401: errorResponses[401],
    403: jsonBody(apiErrorSchema, 'guest_forbidden, or forbidden for a reader who is neither'),
    404: jsonBody(apiErrorSchema, 'Deck not found, project_not_found, or not_linked'),
    409: jsonBody(apiErrorSchema, 'project_archived, for a project manager who does not administer the deck')
  }
});

export const projectBrandGetRoute = createRoute({
  method: 'get',
  path: '/projects/{id}/brand',
  tags: ['projects'],
  summary: "The project's brand: the brand reference its decks are authored with, or null",
  request: { params: projectParamsSchema },
  responses: {
    200: jsonBody(projectBrandSchema, "The project's brand, or null"),
    401: errorResponses[401],
    403: errorResponses[403],
    404: errorResponses[404]
  }
});

export const projectBrandSetRoute = createRoute({
  method: 'put',
  path: '/projects/{id}/brand',
  tags: ['projects'],
  summary: "Set the project's brand: a brand reference already linked to the project (project manager)",
  request: {
    params: projectParamsSchema,
    body: jsonRequestBody(projectBrandSetSchema, 'The deck that becomes the brand')
  },
  responses: {
    200: jsonBody(projectBrandSchema, "The project's brand"),
    400: jsonBody(apiErrorSchema, 'Validation error, or not_a_brand: the deck is not a brand reference'),
    401: errorResponses[401],
    403: jsonBody(apiErrorSchema, 'guest_forbidden or insufficient_project_role'),
    404: jsonBody(apiErrorSchema, 'Project not found, or the deck is not found'),
    409: jsonBody(apiErrorSchema, 'project_archived, or not_linked: link the deck to the project first')
  }
});

export const projectBrandClearRoute = createRoute({
  method: 'delete',
  path: '/projects/{id}/brand',
  tags: ['projects'],
  summary: "Clear the project's brand (project manager). The deck and its link stay",
  request: { params: projectParamsSchema },
  responses: {
    200: jsonBody(projectBrandSchema, 'brand: null'),
    401: errorResponses[401],
    403: jsonBody(apiErrorSchema, 'guest_forbidden or insufficient_project_role'),
    404: errorResponses[404],
    409: jsonBody(apiErrorSchema, 'project_archived')
  }
});

export const presentationDeleteRoute = createRoute({
  method: 'delete',
  path: '/presentations/{id}',
  tags: ['presentations'],
  summary: 'Delete a presentation (soft delete; versions and tokens stop resolving)',
  request: { params: uuidParams },
  responses: {
    200: jsonBody(presentationSchema, 'Deleted presentation (final snapshot)'),
    401: errorResponses[401],
    403: errorResponses[403],
    404: errorResponses[404]
  }
});

// ── Upload (push) ────────────────────────────────────────────────────────────

export const uploadSessionCreateRoute = createRoute({
  method: 'post',
  path: '/presentations/uploads',
  tags: ['upload'],
  summary: 'Reserve a new-deck upload session (~1 h): mints the future presentation id',
  request: { headers: idempotencyHeaders },
  responses: {
    201: jsonBody(uploadSessionCreatedSchema, 'Upload session reserved'),
    401: errorResponses[401],
    403: errorResponses[403],
    409: jsonBody(apiErrorSchema, 'Idempotency conflict')
  }
});

export const assetPrecheckRoute = createRoute({
  method: 'post',
  path: '/presentations/precheck',
  tags: ['upload'],
  summary: 'Which blobs are missing from the workspace (content-addressed dedupe)',
  request: { body: jsonRequestBody(assetPrecheckRequestSchema, 'Candidate sha256 list') },
  responses: {
    200: jsonBody(assetPrecheckResponseSchema, 'Hashes to upload'),
    400: errorResponses[400],
    401: errorResponses[401]
  }
});

export const assetUploadRoute = createRoute({
  method: 'post',
  path: '/presentations/assets',
  tags: ['upload'],
  summary: 'Upload one deck asset (multipart; server re-hashes and rejects a sha256 mismatch)',
  request: {
    body: {
      content: { 'multipart/form-data': { schema: assetUploadFormSchema } },
      description: 'Fields: `sha256` (claimed content address) + `file` (the bytes)'
    }
  },
  responses: {
    201: jsonBody(assetUploadedSchema, 'Stored (content-addressed, idempotent per workspace)'),
    400: jsonBody(apiErrorSchema, 'Hash mismatch or malformed form'),
    401: errorResponses[401],
    403: errorResponses[403],
    413: jsonBody(apiErrorSchema, 'Payload exceeds the instance size cap')
  }
});

export const uploadSessionCommitRoute = createRoute({
  method: 'post',
  path: '/presentations/uploads/{id}/commit',
  tags: ['upload'],
  summary: 'Commit an upload session: creates the deck and its version 1 (one-shot)',
  request: {
    params: uuidParams,
    body: jsonRequestBody(uploadSessionCommitSchema, 'Deck metadata + version-1 manifest')
  },
  responses: {
    201: jsonBody(versionCommittedSchema, 'Deck created at version 1'),
    400: jsonBody(apiErrorSchema, 'Validation error or manifest references missing blobs'),
    401: errorResponses[401],
    403: errorResponses[403],
    404: errorResponses[404],
    409: jsonBody(apiErrorSchema, 'Session already consumed'),
    410: jsonBody(apiErrorSchema, 'Session expired'),
    500: jsonBody(apiErrorSchema, 'The validation worker failed (validator_failed)')
  }
});

export const versionCommitRoute = createRoute({
  method: 'post',
  path: '/presentations/{id}/versions',
  tags: ['upload'],
  summary: 'Commit a new immutable version (optimistic concurrency via expectedBaseVersion)',
  request: {
    params: uuidParams,
    body: jsonRequestBody(versionCommitSchema, 'Manifest + expectedBaseVersion')
  },
  responses: {
    201: jsonBody(versionCommittedSchema, 'Version committed; currentVersion advanced'),
    400: jsonBody(apiErrorSchema, 'Validation error or manifest references missing blobs'),
    401: errorResponses[401],
    // Deliberately NO 403 (AUTH-5, PRDCT-1393): an unauthorized push gets
    // the same 404 a nonexistent deck does — existence is not probeable.
    404: errorResponses[404],
    409: jsonBody(apiErrorSchema, 'version_conflict: expectedBaseVersion is stale — pull and retry'),
    500: jsonBody(apiErrorSchema, 'The validation worker failed (validator_failed)')
  }
});

// ── Pull ─────────────────────────────────────────────────────────────────────

export const versionsListRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/versions',
  tags: ['presentations'],
  summary: 'List versions of a presentation (cursor-paginated, newest first; no manifests)',
  request: { params: uuidParams, query: cursorPageQuerySchema },
  responses: {
    200: jsonBody(presentationVersionsListSchema, 'Versions, newest first'),
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

export const versionGetRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/versions/{version}',
  tags: ['presentations'],
  summary: 'One version including its full manifest (path → sha256)',
  request: { params: versionParams },
  responses: {
    200: jsonBody(presentationVersionDetailSchema, 'Version + manifest'),
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

/**
 * The version's still image (PRDCT-2725): one WebP the server captured of the
 * version's entry page, readable by whoever can read the deck. 404 with
 * `thumbnail_pending`, `thumbnail_failed` or `thumbnail_unavailable` until
 * there is one; `not_found` for an unknown or unreadable deck or version.
 */
export const versionThumbnailRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/versions/{version}/thumbnail',
  tags: ['presentations'],
  summary: "The version's still image (WebP), once captured",
  request: { params: versionParams },
  responses: {
    // No `content` key on the 200 (assetDownloadRoute's precedent): the
    // handler returns a plain streamed Response.
    200: { description: 'WebP image (streamed)' },
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

export const assetDownloadRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/assets/{sha256}',
  tags: ['presentations'],
  summary: 'Download one deck blob by content address (attachment + nosniff)',
  request: { params: assetParams },
  responses: {
    // Deliberately NO `content` key on the 200 (workspace-export precedent):
    // the handler returns a plain streamed Response.
    200: { description: 'Asset bytes (streamed)' },
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

// ── Attachments (PRDCT-2278, the owner side) ─────────────────────────────────
// The `downloads/` entries of ONE version, for the master page's version
// history: the whole set as a streamed store-only zip, or one file by name.
// Both under canReadDeck (404, never 403 — ADR 013), both `attachment` +
// `nosniff` (user content never renders on the app origin), both open to
// machine principals under presentations:read through the /presentations
// prefix rule of the scope allowlist (middleware/scopes.ts, consciously).
// Guests keep their per-deck read here as on the asset route. The
// recipient side (the share link) lives on the viewer: `/v/{secret}/
// downloads.zip`, `/v/{secret}/downloads/{name...}` and the token-authed
// list `GET /api/v1/viewer/{secret}/attachments` (viewer/attachments-api.ts).

/**
 * `{name}` is ONE path segment: an attachment's name relative to
 * `downloads/`, percent-encoded by the client — a nested name
 * (`sub/file.csv`) travels as `sub%2Ffile.csv`, so the route keeps typed
 * parameters and a place in the OpenAPI document. Bounded like a manifest
 * path; the handler applies the traversal rule to the decoded value and
 * looks the path up EXACTLY in the version's manifest.
 */
const attachmentParams = z.object({
  id: z.uuid(),
  version: versionParamSchema,
  name: z.string().min(1).max(ASSET_PATH_MAX_LENGTH)
});

export const versionAttachmentsZipRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/versions/{version}/downloads.zip',
  tags: ['presentations'],
  summary:
    "One version's attachments (its `downloads/` folder) as a streamed store-only zip named " +
    '`<deck-title-slug>-v<n>.zip`; entries are named by their path relative to downloads/. ' +
    '404 no_attachments when the version carries none.',
  request: { params: versionParams },
  responses: {
    // Deliberately NO `content` key on the 200 (the asset-download precedent):
    // the handler returns a plain streamed Response.
    200: { description: 'Zip archive stream (application/zip, attachment)' },
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

export const versionAttachmentDownloadRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/versions/{version}/downloads/{name}',
  tags: ['presentations'],
  summary:
    'One attachment of one version by its name (the path relative to downloads/, percent-encoded — ' +
    'a nested name travels as sub%2Ffile.csv), served attachment + nosniff with the manifest content ' +
    'type, ETag and Range like the asset route.',
  request: { params: attachmentParams },
  responses: {
    200: { description: 'Attachment bytes (streamed, attachment disposition)' },
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

export const agentDocGetRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/agent-doc',
  tags: ['presentations'],
  summary: "The deck's AGENT.md briefing (current version, or ?version=N)",
  request: {
    params: uuidParams,
    query: z.object({ version: versionParamSchema.optional() })
  },
  responses: {
    // Streamed like assetDownloadRoute; markdown bytes, inline disposition.
    200: { description: 'AGENT.md bytes (streamed, text/markdown)' },
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

// ── Sharing ──────────────────────────────────────────────────────────────────

export const shareTokensListRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/tokens',
  tags: ['sharing'],
  summary: 'List share tokens of a presentation (cursor-paginated)',
  request: { params: uuidParams, query: cursorPageQuerySchema },
  responses: {
    200: jsonBody(shareTokensListSchema, 'Share tokens, newest first'),
    401: errorResponses[401],
    // Deliberately NO 403 (deckForSharing's uniform 404, AUTH-5): an
    // ordinary member gets the same 404 an outsider would.
    404: errorResponses[404]
  }
});

export const shareTokenCreateRoute = createRoute({
  method: 'post',
  path: '/presentations/{id}/tokens',
  tags: ['sharing'],
  summary: 'Create a per-recipient share token (the secret + viewer URL appear only here)',
  request: {
    params: uuidParams,
    body: jsonRequestBody(shareTokenCreateSchema, 'Recipient label + access options'),
    headers: idempotencyHeaders
  },
  responses: {
    201: jsonBody(shareTokenCreatedSchema, 'Created; secret shown once, never retrievable'),
    400: errorResponses[400],
    401: errorResponses[401],
    // Deliberately NO 403 (deckForSharing's uniform 404, AUTH-5).
    404: errorResponses[404],
    409: jsonBody(apiErrorSchema, 'Idempotency conflict')
  }
});

export const previewTokenCreateRoute = createRoute({
  method: 'post',
  path: '/presentations/{id}/preview-token',
  tags: ['sharing'],
  summary:
    "Mint the dashboard's own transient preview token (deck owner / workspace admin ONLY — " +
    'never dev collaborators). The server fixes every property: purpose "preview" (hidden ' +
    'from the sharing panel, excluded from view stats), a 1 hour expiry, no annotations, no ' +
    'password. Preview tokens are immutable: no update, no send; revocation is owner/admin ' +
    'only. The public token-create endpoint can never produce one — this route is the sole mint.',
  request: {
    params: uuidParams,
    body: jsonRequestBody(previewTokenCreateSchema, 'Optional version pin (omitted = latest)')
  },
  responses: {
    201: jsonBody(shareTokenCreatedSchema, 'Created; secret shown once, never retrievable'),
    400: errorResponses[400],
    401: errorResponses[401],
    403: errorResponses[403],
    404: errorResponses[404]
  }
});

export const shareTokenUpdateRoute = createRoute({
  method: 'patch',
  path: '/presentations/{id}/tokens/{tokenId}',
  tags: ['sharing'],
  summary: 'Update a share token: pin/unpin version, rename, annotate flag, expiry, password',
  request: {
    params: tokenParams,
    body: jsonRequestBody(shareTokenUpdateSchema, 'Fields to change (null clears expiry/password)')
  },
  responses: {
    200: jsonBody(shareTokenSchema, 'Updated share token'),
    400: errorResponses[400],
    401: errorResponses[401],
    // Deliberately NO 403 (deckForSharing's uniform 404, AUTH-5).
    404: errorResponses[404]
  }
});

export const shareTokenRevokeRoute = createRoute({
  method: 'delete',
  path: '/presentations/{id}/tokens/{tokenId}',
  tags: ['sharing'],
  summary: 'Revoke a share token (soft — access stats survive)',
  request: { params: tokenParams },
  responses: {
    200: jsonBody(shareTokenSchema, 'Revoked share token'),
    401: errorResponses[401],
    // The one reachable 403 on the token surface: a dev collaborator (a
    // PROVEN reader, past deckForSharing) refused a preview-token revoke.
    403: errorResponses[403],
    404: errorResponses[404]
  }
});

export const shareTokenViewsListRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/tokens/{tokenId}/views',
  tags: ['sharing'],
  summary:
    'Per-view events of one share token (cursor-paginated, newest first). Each event carries ' +
    'occurredAt, the referring site host, the sanitized ?p= placement label, a coarse browser ' +
    'family, and the version served. No IP, no geolocation, no full referrer URLs — ever.',
  request: { params: tokenParams, query: cursorPageQuerySchema },
  responses: {
    200: jsonBody(shareTokenViewsListSchema, 'View events, newest first'),
    401: errorResponses[401],
    // Deliberately NO 403 (the annotations-list posture): an ordinary member
    // gets the same 404 an outsider would — existence is not advertised.
    404: errorResponses[404]
  }
});

export const shareTokenSendRoute = createRoute({
  method: 'post',
  path: '/presentations/{id}/tokens/{tokenId}/send',
  tags: ['sharing'],
  summary:
    'Email the viewer link to a recipient. Hash-only storage means the server cannot recover the original secret, so each successful send ROTATES the token onto a fresh secret and mails that — earlier links for THIS token stop resolving (per-recipient tokens make that the natural resend semantics). No delivering email driver = nothing sent, nothing rotated (emailSent false).',
  request: {
    params: tokenParams,
    body: jsonRequestBody(shareTokenSendSchema, 'Recipient email + optional note')
  },
  responses: {
    200: jsonBody(shareTokenSentSchema, 'Delivery attempted; emailSent says whether mail went out'),
    400: errorResponses[400],
    401: errorResponses[401],
    // Deliberately NO 403 (deckForSharing's uniform 404, AUTH-5).
    404: errorResponses[404]
  }
});

// ── Collaborators ────────────────────────────────────────────────────────────

export const collaboratorsListRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/collaborators',
  tags: ['collaborators'],
  summary: 'List collaborators of a presentation (cursor-paginated)',
  request: { params: uuidParams, query: cursorPageQuerySchema },
  responses: {
    200: jsonBody(collaboratorsListSchema, 'Collaborators, newest first'),
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

export const collaboratorInviteRoute = createRoute({
  method: 'post',
  path: '/presentations/{id}/collaborators',
  tags: ['collaborators'],
  summary: 'Invite a dev collaborator by email (always returns a copyable claim link)',
  request: {
    params: uuidParams,
    body: jsonRequestBody(collaboratorInviteSchema, 'Invitee email'),
    headers: idempotencyHeaders
  },
  responses: {
    201: jsonBody(collaboratorInvitedSchema, 'Grant created + claim link'),
    400: errorResponses[400],
    401: errorResponses[401],
    403: errorResponses[403],
    404: errorResponses[404],
    409: jsonBody(apiErrorSchema, 'Already a collaborator, or idempotency conflict')
  }
});

export const collaboratorRemoveRoute = createRoute({
  method: 'delete',
  path: '/presentations/{id}/collaborators/{collaboratorId}',
  tags: ['collaborators'],
  summary: 'Revoke a collaborator grant (pending or active)',
  request: { params: collaboratorParams },
  responses: {
    200: jsonBody(collaboratorSchema, 'Revoked grant'),
    401: errorResponses[401],
    403: errorResponses[403],
    404: errorResponses[404]
  }
});

export const collaboratorLookupRoute = createRoute({
  method: 'get',
  path: '/collaborators/lookup',
  tags: ['collaborators'],
  summary: 'Resolve a collaborator claim token (public; drives the claim page)',
  request: { query: z.object({ token: z.string().min(16) }) },
  responses: {
    200: jsonBody(collaboratorLookupSchema, 'Claim context'),
    404: errorResponses[404]
  }
});

export const collaboratorClaimRoute = createRoute({
  method: 'post',
  path: '/collaborators/claim',
  tags: ['collaborators'],
  summary:
    'Claim a collaborator grant (public; oss creates the account inline, cloud signs in via hub SSO first)',
  request: {
    body: jsonRequestBody(collaboratorClaimSchema, 'Token + credentials for new accounts (oss only)')
  },
  responses: {
    200: jsonBody(collaboratorClaimedSchema, 'Grant claimed (the account is now an active dev collaborator)'),
    400: errorResponses[400],
    404: errorResponses[404],
    409: jsonBody(
      apiErrorSchema,
      'account_exists (sign in, then claim) or sso_required (cloud: sign in with Antasphere first)'
    ),
    410: errorResponses[410]
  }
});

// ── Annotations (owner surface; the token-session surface ships with Phase 4) ─

export const annotationsListRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/annotations',
  tags: ['annotations'],
  summary: 'List annotations of a presentation (filter by version/status; cursor-paginated)',
  request: { params: uuidParams, query: annotationsListQuerySchema },
  responses: {
    200: jsonBody(annotationsListSchema, 'Annotations, newest first'),
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

export const annotationCreateRoute = createRoute({
  method: 'post',
  path: '/presentations/{id}/annotations',
  tags: ['annotations'],
  summary: 'Create an annotation as a signed-in principal (owner/dev note on a version)',
  request: {
    params: uuidParams,
    body: jsonRequestBody(annotationCreateSchema, 'Version + anchor + note')
  },
  responses: {
    201: jsonBody(annotationSchema, 'Created annotation'),
    400: errorResponses[400],
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

export const annotationUpdateRoute = createRoute({
  method: 'patch',
  path: '/presentations/{id}/annotations/{annotationId}',
  tags: ['annotations'],
  summary: 'Update an annotation (edit body, resolve/reopen)',
  request: {
    params: annotationParams,
    body: jsonRequestBody(annotationUpdateSchema, 'Fields to change')
  },
  responses: {
    200: jsonBody(annotationSchema, 'Updated annotation'),
    400: errorResponses[400],
    401: errorResponses[401],
    // Deliberately NO 403 (the annotations-list posture, PRDCT-1393): an
    // ordinary member gets the same 404 an outsider would.
    404: errorResponses[404]
  }
});

export const annotationDeleteRoute = createRoute({
  method: 'delete',
  path: '/presentations/{id}/annotations/{annotationId}',
  tags: ['annotations'],
  summary: 'Delete an annotation',
  request: { params: annotationParams },
  responses: {
    200: jsonBody(annotationSchema, 'Deleted annotation (final snapshot)'),
    401: errorResponses[401],
    // Deliberately NO 403 (the annotations-list posture, PRDCT-1393).
    404: errorResponses[404]
  }
});

export const annotationsInboxRoute = createRoute({
  method: 'get',
  path: '/annotations',
  tags: ['annotations'],
  summary: 'Workspace-wide annotation inbox (all decks; filter by status; cursor-paginated)',
  request: { query: annotationsListQuerySchema },
  responses: {
    200: jsonBody(annotationsListSchema, 'Annotations across the workspace, newest first'),
    401: errorResponses[401]
  }
});

// ── Form responses (owner surface; the token-session submit surface ships
// with the viewer — apps/server viewer/forms-api.ts) ─────────────────────────
// Gated like annotations: the deck's writers (canWrite), 404 for everyone
// else — the response stream's existence is not advertised. NOTE the handler
// registration order: the literal `/responses/summary` route MUST register
// before the `{responseId}` param route (the literal-segment trap, LESSONS.md).

const formResponseParams = z.object({ id: z.uuid(), responseId: z.uuid() });

export const formResponsesListRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/responses',
  tags: ['forms'],
  summary: 'List form responses of a presentation (filter by form/link/source/placement/since)',
  request: { params: uuidParams, query: formResponsesListQuerySchema },
  responses: {
    200: jsonBody(formResponsesListSchema, 'Responses, newest first'),
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

export const formResponsesSummaryRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/responses/summary',
  tags: ['forms'],
  summary: 'Grouped response counts per form × link × source × placement',
  request: { params: uuidParams },
  responses: {
    200: jsonBody(formResponsesSummarySchema, 'Summary buckets plus the deck total'),
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

// ── The files of form responses (PRDCT-2403) ─────────────────────────────────
// What respondents uploaded into a form's file fields. ONE capability of the
// API: the dashboard, the CLI and the MCP tool are three clients of these
// routes. Gated exactly like the responses they belong to (canWrite, 404
// never 403). Bytes are served `attachment` + `nosniff`, never rendered.
// The literal `/responses/files.zip` MUST register before `{responseId}`.

/** Every file of the deck's responses, one folder per response, as one zip. */
export const formResponsesFilesZipRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/responses/files.zip',
  tags: ['forms'],
  summary:
    "Every uploaded file of a presentation's form responses as a streamed store-only zip " +
    '(`<form>/<response>/<field>/<file>`); filter by form, link or since. 404 no_files when none match.',
  request: { params: uuidParams, query: formResponseFilesZipQuerySchema },
  responses: {
    200: { description: 'Zip archive stream (application/zip, attachment)' },
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

/**
 * One response with its edit history (PRDCT-2329): the current row plus
 * every revision, newest first. Owner surface only — the respondent wire
 * (viewer/forms-api.ts) never carries a history. Registered AFTER the
 * literal `/responses/summary` handler (the literal-segment trap).
 */
export const formResponseGetRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/responses/{responseId}',
  tags: ['forms'],
  summary: 'One form response with its revision history (owner surface)',
  request: { params: formResponseParams },
  responses: {
    200: jsonBody(formResponseDetailSchema, 'The response and its revisions, newest first'),
    401: errorResponses[401],
    // Deliberately NO 403 (the responses-list posture): an ordinary member
    // gets the same 404 an outsider would.
    404: errorResponses[404]
  }
});
export const formResponseDeleteRoute = createRoute({
  method: 'delete',
  path: '/presentations/{id}/responses/{responseId}',
  tags: ['forms'],
  summary: 'Delete one form response (owner moderation)',
  request: { params: formResponseParams },
  responses: {
    200: jsonBody(formResponseSchema, 'Deleted response (final snapshot)'),
    401: errorResponses[401],
    // Deliberately NO 403 (the responses-list posture, PRDCT-1393): an
    // ordinary member gets the same 404 an outsider would.
    404: errorResponses[404]
  }
});

const formResponseFileParams = z.object({ id: z.uuid(), responseId: z.uuid(), fileId: z.uuid() });

/** One response's files as one zip (`<field>/<file>`). Registered before the single-file route. */
export const formResponseFilesZipRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/responses/{responseId}/files.zip',
  tags: ['forms'],
  summary:
    "One form response's uploaded files as a streamed store-only zip. 404 no_files when it holds none.",
  request: { params: formResponseParams },
  responses: {
    200: { description: 'Zip archive stream (application/zip, attachment)' },
    401: errorResponses[401],
    404: errorResponses[404]
  }
});

export const formResponseFileDownloadRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/responses/{responseId}/files/{fileId}',
  tags: ['forms'],
  summary: 'Download one file a respondent uploaded (attachment + nosniff; Range supported)',
  request: { params: formResponseFileParams },
  responses: {
    200: { description: 'File bytes' },
    206: { description: 'Partial content' },
    304: { description: 'Not modified' },
    401: errorResponses[401],
    404: errorResponses[404],
    416: { description: 'Range not satisfiable' }
  }
});

// ── Duplicate (PRDCT-2279, lane C of the artifact wave) ──────────────────────
// A per-deck CREATE: reads the source under canReadDeck (404, never 403 —
// ADR 013), creates in the caller's workspace like an upload commit (guests
// refused, 403 guest_forbidden, D2), and mints exactly one copy per
// Idempotency-Key like the other row-minting creates.

import { presentationDuplicateSchema } from '../schemas/presentations.js';

export const presentationDuplicateRoute = createRoute({
  method: 'post',
  path: '/presentations/{id}/duplicate',
  tags: ['presentations'],
  summary:
    'Duplicate a presentation: a new deck in the same workspace whose version 1 references the ' +
    "source version's blobs (no re-upload); lineage recorded in remixedFrom",
  request: {
    params: uuidParams,
    body: jsonRequestBody(
      presentationDuplicateSchema,
      'Source version (default: current) and the copy’s title'
    ),
    headers: idempotencyHeaders
  },
  responses: {
    201: jsonBody(versionCommittedSchema, 'The copy at version 1'),
    400: jsonBody(apiErrorSchema, 'Validation error, or the source version does not exist'),
    401: errorResponses[401],
    403: errorResponses[403],
    404: errorResponses[404],
    409: jsonBody(apiErrorSchema, 'Idempotency conflict')
  }
});

// ── Data-bound templates (PRDCT-3641) ────────────────────────────────────────
// A template (a deck whose AGENT.md says `type: Template`) may ship its data
// contract as two reserved root files, `schema.json` and `data.json`; a
// DOCUMENT is a deck created from a template with data, pinned to the
// template version it was made from. Every write of a document's data is a
// new presentation version (the template's files, the HTML resolved, the
// data at the root), so the push history is the version history. Reads
// follow the deck read rule (404, never 403, ADR 013); the creates and the
// writes are per-deck creates like a duplicate (guests refused, D2).

import {
  documentAnswersSchema,
  documentCreateSchema,
  documentDataMergePatchSchema,
  documentDataSchema,
  documentDataInputSchema,
  documentDataVersionDetailSchema,
  documentDataVersionsListSchema,
  documentUpgradeSchema,
  documentWrittenSchema,
  templateDataContractSchema,
  templateSchemaSetSchema
} from '../schemas/documents.js';

export const templateSchemaGetRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/schema',
  tags: ['documents'],
  summary: "A template's data contract: its JSON Schema, its sample and the field paths its pages bind",
  request: { params: uuidParams },
  responses: {
    200: jsonBody(templateDataContractSchema, 'The contract of the current template version'),
    401: errorResponses[401],
    404: errorResponses[404],
    422: jsonBody(apiErrorSchema, 'The deck is not a template, or the template carries no schema.json')
  }
});

export const templateSchemaSetRoute = createRoute({
  method: 'put',
  path: '/presentations/{id}/schema',
  tags: ['documents'],
  summary:
    "Replace a template's schema.json (and optionally its data.json sample): a new template version " +
    'with the other files unchanged, refused when a page binds a field the schema lacks or the version did not move',
  request: {
    params: uuidParams,
    body: jsonRequestBody(templateSchemaSetSchema, 'The schema and, optionally, the sample')
  },
  responses: {
    200: jsonBody(templateDataContractSchema, 'The contract of the new template version'),
    400: jsonBody(
      apiErrorSchema,
      'Validation error; binding_unknown (a page binds a field the schema lacks, details.unknown); ' +
        'sample_invalid (the sample fails the schema, details.issues); schema_version_unchanged'
    ),
    401: errorResponses[401],
    403: errorResponses[403],
    404: errorResponses[404],
    409: jsonBody(
      apiErrorSchema,
      'The template moved while the schema was being set (version_conflict): retry'
    ),
    422: jsonBody(apiErrorSchema, 'The deck is not a template'),
    500: jsonBody(apiErrorSchema, 'The validation worker failed (validator_failed)')
  }
});

export const documentCreateRoute = createRoute({
  method: 'post',
  path: '/presentations/{id}/instances',
  tags: ['documents'],
  summary:
    'Create a document from this template with initial data: a new deck pinned to the current ' +
    "template version, its version 1 the template's pages resolved against the data",
  request: {
    params: uuidParams,
    body: jsonRequestBody(documentCreateSchema, 'The initial data, an optional title and projects'),
    headers: idempotencyHeaders
  },
  responses: {
    201: jsonBody(documentWrittenSchema, 'The document at version 1'),
    400: jsonBody(
      apiErrorSchema,
      'Validation error; data_invalid (the data fails the schema, details.issues)'
    ),
    401: errorResponses[401],
    403: errorResponses[403],
    404: errorResponses[404],
    409: jsonBody(apiErrorSchema, 'Idempotency conflict'),
    422: jsonBody(apiErrorSchema, 'The deck is not a template with a schema (not_a_data_template)'),
    500: jsonBody(apiErrorSchema, 'The validation worker failed (validator_failed)')
  }
});

export const documentDataGetRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/data',
  tags: ['documents'],
  summary: "A document's current data, the answers branch included, with its template pin",
  request: { params: uuidParams },
  responses: {
    200: jsonBody(documentDataSchema, 'The data'),
    401: errorResponses[401],
    404: errorResponses[404],
    422: jsonBody(apiErrorSchema, 'The deck is not a document (not_a_document)')
  }
});

export const documentDataReplaceRoute = createRoute({
  method: 'put',
  path: '/presentations/{id}/data',
  tags: ['documents'],
  summary:
    "Replace a document's data: validated against the pinned schema, the previous answers carried over, " +
    'a new version rendered',
  request: {
    params: uuidParams,
    body: jsonRequestBody(documentDataInputSchema, 'The whole data (never the answers branch)')
  },
  responses: {
    200: jsonBody(documentWrittenSchema, 'The document at its new version'),
    400: jsonBody(apiErrorSchema, 'Validation error; data_invalid (details.issues name the field)'),
    401: errorResponses[401],
    403: errorResponses[403],
    404: errorResponses[404],
    409: jsonBody(apiErrorSchema, 'Another write on this document is still running (document_busy): retry'),
    422: jsonBody(apiErrorSchema, 'The deck is not a document (not_a_document)'),
    500: jsonBody(apiErrorSchema, 'The validation worker failed (validator_failed)')
  }
});

export const documentDataMergeRoute = createRoute({
  method: 'patch',
  path: '/presentations/{id}/data',
  tags: ['documents'],
  summary:
    "Merge-patch a document's data (RFC 7386: null deletes a key, objects merge, anything else replaces), " +
    'validated against the pinned schema, a new version rendered',
  request: {
    params: uuidParams,
    body: jsonRequestBody(documentDataMergePatchSchema, 'The merge patch (never the answers branch)')
  },
  responses: {
    200: jsonBody(documentWrittenSchema, 'The document at its new version'),
    400: jsonBody(apiErrorSchema, 'Validation error; data_invalid (details.issues name the field)'),
    401: errorResponses[401],
    403: errorResponses[403],
    404: errorResponses[404],
    409: jsonBody(apiErrorSchema, 'Another write on this document is still running (document_busy): retry'),
    422: jsonBody(apiErrorSchema, 'The deck is not a document (not_a_document)'),
    500: jsonBody(apiErrorSchema, 'The validation worker failed (validator_failed)')
  }
});

export const documentDataVersionsRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/data/versions',
  tags: ['documents'],
  summary: "A document's push history: every data version with who, when and what changed, newest first",
  request: { params: uuidParams, query: cursorPageQuerySchema },
  responses: {
    200: jsonBody(documentDataVersionsListSchema, 'The data versions'),
    401: errorResponses[401],
    404: errorResponses[404],
    422: jsonBody(apiErrorSchema, 'The deck is not a document (not_a_document)')
  }
});

export const documentDataVersionGetRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/data/versions/{version}',
  tags: ['documents'],
  summary: 'One data version of a document with the data as it was',
  request: { params: versionParams },
  responses: {
    200: jsonBody(documentDataVersionDetailSchema, 'The data version'),
    401: errorResponses[401],
    404: errorResponses[404],
    422: jsonBody(apiErrorSchema, 'The deck is not a document (not_a_document)')
  }
});

export const documentAnswersRoute = createRoute({
  method: 'get',
  path: '/presentations/{id}/answers',
  tags: ['documents'],
  summary:
    "The forms' answers as the document's data holds them: one entry per form, the fields, who and when",
  request: { params: uuidParams },
  responses: {
    200: jsonBody(documentAnswersSchema, 'The answers'),
    401: errorResponses[401],
    404: errorResponses[404],
    422: jsonBody(apiErrorSchema, 'The deck is not a document (not_a_document)')
  }
});

export const documentAnswerClearRoute = createRoute({
  method: 'delete',
  path: '/presentations/{id}/answers/{form}',
  tags: ['documents'],
  summary:
    "Clear one form's answer from a document's data (the responses stay) and render again: the owner's way " +
    'out of a branch a link holder filled',
  request: { params: z.object({ id: z.uuid(), form: formNameSchema }) },
  responses: {
    200: jsonBody(documentWrittenSchema, 'The document at its new version'),
    401: errorResponses[401],
    403: errorResponses[403],
    404: jsonBody(apiErrorSchema, 'The deck, or no answer under that form name (answer_not_found)'),
    409: jsonBody(apiErrorSchema, 'Another write on this document is running (document_busy)'),
    422: jsonBody(apiErrorSchema, 'The deck is not a document (not_a_document)'),
    500: jsonBody(apiErrorSchema, 'The validation worker failed (validator_failed)')
  }
});

export const documentUpgradeRoute = createRoute({
  method: 'post',
  path: '/presentations/{id}/upgrade',
  tags: ['documents'],
  summary:
    'Move a document to a newer version of its template (its current one when omitted) and render again; ' +
    'refused when the data no longer validates',
  request: {
    params: uuidParams,
    body: jsonRequestBody(documentUpgradeSchema, 'The template version to move to'),
    headers: idempotencyHeaders
  },
  responses: {
    200: jsonBody(documentWrittenSchema, 'The document at its new version'),
    400: jsonBody(
      apiErrorSchema,
      'Validation error; data_invalid (the data fails the new schema, details.issues); ' +
        'template_version_invalid; already_on_version'
    ),
    401: errorResponses[401],
    403: errorResponses[403],
    404: errorResponses[404],
    409: jsonBody(apiErrorSchema, 'Idempotency conflict'),
    422: jsonBody(
      apiErrorSchema,
      'The deck is not a document, or its template is gone (not_a_document, template_gone)'
    ),
    500: jsonBody(apiErrorSchema, 'The validation worker failed (validator_failed)')
  }
});

// ═══ The billing rail: a price on the route (PRDCT-2626) ═══════════════════
//
// What Slideless meters, which limit a route checks and which feature it
// needs, declared ONCE here beside the routes and enforced by the chassis'
// one entitlement gate for the dashboard, the CLI and the MCP tools alike
// (the pay-per-use billing rail spec, §7). The action keys and the limit
// keys are named here; their credits and their per-tier values are the
// tool's `entitlements` slot (apps/server/src/tool.ts), shown on
// GET /instance. A route absent from this list is free and unmetered.
//
// Every metered action lands in the hub per user and per organization, and
// on a metered account the hub's credit check runs before the handler
// (phase 2, PRDCT-2664). The two anonymous surfaces, a form response and a
// form upload through a share link, are wired below with the owner's
// `actor` hook (PRDCT-2634): the deck's owner pays, the viewer is never
// identified. No view is priced.
export const DECK_ACTIONS = {
  commit: 'presentations.commit',
  upload: 'files.upload',
  shareToken: 'share_tokens.create',
  export: 'workspace.export',
  invite: 'collaborators.invite',
  /** A form response through a share link (PRDCT-2634): the deck's owner pays, per response. */
  formResponse: 'forms.response',
  /** A file uploaded into a form response through a share link (PRDCT-2634): the owner pays, per MB received. */
  formUpload: 'forms.upload'
} as const;

/**
 * The two anonymous surfaces the price book carries (PRDCT-2634, spec §8): a
 * viewer's form response and a viewer's form file upload, both through a
 * share link, both with no principal. The route's `actor` hook resolves the
 * share secret to the deck's owner, the owner's workspace and account; the
 * owner pays and is reported, the viewer is never identified. The hook needs
 * the server's own services, so the server supplies it (`deckRouteEntitlements`);
 * the plain routes carry none and a client reading them sees the declaration
 * alone.
 */
export const FORM_RESPONSE_ROUTE = {
  method: 'post',
  path: '/viewer/{secret}/forms/{form}/responses'
} as const;
export const FORM_UPLOAD_ROUTE = { method: 'post', path: '/viewer/{secret}/forms/{form}/uploads' } as const;

/** A count limit's hook: the count AFTER this action, or null when there is nothing to judge. */
export type CountHook = (ctx: EntitlementRequest) => Promise<number | null>;

/**
 * The hooks the server supplies to the declarations (PRDCT-2634, PRDCT-2702):
 * every one of them reads the tool's own tables at request time, so the
 * contract names them and `apps/server/src/tool.ts` fills them in. A hook
 * that resolves nothing (null) leaves the route to its own handling.
 */
export interface DeckActorHooks {
  /** The owner of the deck behind `ctx.params.secret`, or null when the secret resolves to nothing. */
  formOwner: (ctx: EntitlementRequest) => Promise<ActorRef | null>;
  /**
   * The workspace's webhook endpoints AFTER this registration (PRDCT-3482),
   * judged only for a caller the handler would let act (an owner or an
   * admin); null for anyone else, so the handler's own refusal answers.
   */
  webhookEndpointsAfterCreate: (ctx: EntitlementRequest) => Promise<number | null>;
  /**
   * The member cap at Slideless's two doors, the collaborator invite and the
   * collaborator claim (PRDCT-2702): the seats of a workspace are its active
   * members of every origin (guests included) plus the addresses that hold
   * a seat without a membership yet (a live pending collaborator grant, an
   * active grant not yet claimed into a membership, an open workspace
   * invitation). Each hook returns the seats AFTER the door's act. The
   * workspace invitation doors are the hub's on every workspace that has a
   * plan (`hub_managed`), so they carry no declaration here.
   */
  /** The collaborator invite: the caller's workspace's seats after inviting the body's email; null for a caller who may not invite on that deck. */
  collaboratorInviteSeats: CountHook;
  /** The collaborator claim: the workspace the grant behind the body's token opens (nothing is metered here; its plan is judged). */
  collaboratorClaimActor: ActorHook;
  /** The collaborator claim: that workspace's seats after the invitee joins. */
  collaboratorClaimSeats: CountHook;
  /** The links of the deck `ctx.params.id` that are not revoked (previews excluded), plus this one; null for a caller who may not see the deck. */
  linksOfDeck: CountHook;
}

/**
 * Whether a share link body SETS a password (PRDCT-2702): a string the
 * schemas would accept, on the mint or the update. `null` on the update is
 * a removal, `undefined` no change, and a string shorter than the schemas'
 * minimum is the validator's 400; none of these is the act the
 * `deck.password` feature sells. A set password is a fact: a link locked
 * before a downgrade keeps its lock.
 */
export async function sharePasswordSet(ctx: EntitlementRequest): Promise<boolean> {
  const body = (await ctx.body()) as { password?: unknown } | undefined;
  return typeof body?.password === 'string' && body.password.length >= SHARE_PASSWORD_MIN;
}

/** The upload cap, one key for both upload doors (the deck asset route and the generic files route). */
export const DECK_LIMITS = {
  fileBytes: 'files.maxBytes',
  workspaceMembers: 'workspace.members',
  linksPerDeck: 'links.perDeck',
  /** Webhook endpoints per workspace (PRDCT-3482): free 5, pro 25, self-hosted unlimited. */
  webhooksPerWorkspace: 'webhooks.perWorkspace'
} as const;

export const DECK_FEATURES = {
  customDomain: 'custom_domain',
  deckPassword: 'deck.password',
  /** Outbound webhooks, on both tiers (the limit above is what differs). */
  webhooks: 'webhooks'
} as const;

/**
 * The route declarations, with the actor hooks the server supplies for the
 * two anonymous surfaces. A hook that resolves nothing leaves the surface
 * unmetered (the route's own handling answers).
 */
export function deckRouteEntitlements(actors: DeckActorHooks) {
  return declareRouteEntitlements([
    // The two upload doors: the declared Content-Length is checked against the
    // cap before a byte is read, the bytes actually kept are what is metered.
    {
      route: assetUploadRoute,
      meter: { key: DECK_ACTIONS.upload, unit: 'bytes', quantity: auditedSizeBytes },
      limit: { key: DECK_LIMITS.fileBytes, value: declaredContentLength }
    },
    {
      route: fileUploadRoute,
      meter: { key: DECK_ACTIONS.upload, unit: 'bytes', quantity: auditedSizeBytes },
      limit: { key: DECK_LIMITS.fileBytes, value: declaredContentLength }
    },
    { route: uploadSessionCommitRoute, meter: { key: DECK_ACTIONS.commit, unit: 'call' } },
    // A document's writes (PRDCT-3641) are edits: each mints a presentation
    // version, so each meters the commit action at its price. A form answer's
    // re-render is not here: the answer keeps its own price (forms.response).
    { route: documentCreateRoute, meter: { key: DECK_ACTIONS.commit, unit: 'call' } },
    { route: documentDataReplaceRoute, meter: { key: DECK_ACTIONS.commit, unit: 'call' } },
    { route: documentDataMergeRoute, meter: { key: DECK_ACTIONS.commit, unit: 'call' } },
    { route: documentUpgradeRoute, meter: { key: DECK_ACTIONS.commit, unit: 'call' } },
    { route: templateSchemaSetRoute, meter: { key: DECK_ACTIONS.commit, unit: 'call' } },
    { route: documentAnswerClearRoute, meter: { key: DECK_ACTIONS.commit, unit: 'call' } },
    // A share link (PRDCT-2702): the mint counts against the deck's links
    // and, when the body sets a password, needs the feature; the update
    // needs the feature for the same act alone. Feature, then limit, then
    // the price (the gate's order).
    {
      route: shareTokenCreateRoute,
      meter: { key: DECK_ACTIONS.shareToken, unit: 'call' },
      limit: { key: DECK_LIMITS.linksPerDeck, value: actors.linksOfDeck },
      feature: { key: DECK_FEATURES.deckPassword, when: sharePasswordSet }
    },
    { route: shareTokenUpdateRoute, feature: { key: DECK_FEATURES.deckPassword, when: sharePasswordSet } },
    { route: workspaceExportRoute, meter: { key: DECK_ACTIONS.export, unit: 'call' } },
    // The member cap at Slideless's two doors (PRDCT-2702, the wave's ruling
    // 2): the collaborator invite and claim, the guest door. The workspace
    // invitation create and accept carry NO declaration: on every workspace
    // that has a plan they answer `hub_managed` and the hub enforces the
    // same cap at its own doors, and a workspace without a plan has nothing
    // to judge (a declaration that could never refuse is a false guarantee;
    // the code review of PRDCT-2702). The claim is a public door: the
    // entry-level actor names the workspace it opens, and the invitee reads
    // the neutral refusal.
    {
      route: collaboratorInviteRoute,
      meter: { key: DECK_ACTIONS.invite, unit: 'call' },
      limit: { key: DECK_LIMITS.workspaceMembers, value: actors.collaboratorInviteSeats }
    },
    {
      route: collaboratorClaimRoute,
      actor: actors.collaboratorClaimActor,
      limit: { key: DECK_LIMITS.workspaceMembers, value: actors.collaboratorClaimSeats }
    },
    // The anonymous surfaces (PRDCT-2634): no principal, the owner resolved
    // from the share secret pays. The upload meters the bytes kept.
    {
      route: FORM_RESPONSE_ROUTE,
      meter: { key: DECK_ACTIONS.formResponse, unit: 'call', actor: actors.formOwner }
    },
    {
      route: FORM_UPLOAD_ROUTE,
      meter: {
        key: DECK_ACTIONS.formUpload,
        unit: 'bytes',
        quantity: auditedSizeBytes,
        actor: actors.formOwner
      }
    },
    // A webhook endpoint (PRDCT-3482): the chassis's own route, priced by
    // the tool's declaration (a price is a declaration on the route and the
    // chassis names no key): the feature on both tiers, the count against
    // the per-workspace limit.
    {
      route: webhookCreateRoute,
      feature: DECK_FEATURES.webhooks,
      limit: { key: DECK_LIMITS.webhooksPerWorkspace, value: actors.webhookEndpointsAfterCreate }
    }
  ]);
}

/** The declarations with hooks that resolve nothing: what a client reads; the server builds its own with `deckRouteEntitlements`. */
export const DECK_ROUTE_ENTITLEMENTS = deckRouteEntitlements({
  formOwner: async () => null,
  webhookEndpointsAfterCreate: async () => null,
  collaboratorInviteSeats: async () => null,
  collaboratorClaimActor: async () => null,
  collaboratorClaimSeats: async () => null,
  linksOfDeck: async () => null
});
