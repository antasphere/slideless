import { join } from 'node:path';
import { createDb } from '@slideless/db';
import { DECK_WEBHOOK_EVENTS, DECK_WEBHOOK_SUBJECTS, IDENTITY } from '@slideless/contract';
import {
  apiKeyCreateRoute,
  apiKeyRevokeRoute,
  apiKeysListRoute,
  cliAuthCompleteRoute,
  DECK_ACTIONS,
  DECK_FEATURES,
  DECK_LIMITS,
  deckRouteEntitlements,
  fileDeleteRoute,
  meRoute,
  ssoCliConnectRoute,
  workspaceExportRoute
} from '@slideless/contract/routes';
import type { BodyCap, BootOverrides, BootResult, ToolDefinition } from '@antasphere/chassis-server';
import type { Logger } from '@antasphere/chassis-server/logger';
import type { ToolProjects } from '@antasphere/chassis-server/projects';
import { makeClientIp, rateLimit } from '@antasphere/chassis-server/middleware';
import { MAIL_COPY } from './email/brand.js';
import { deckEnvExtension, type DeckEnvShape } from './env.js';
import { INTRINSIC_VERSION } from './version.js';
import { findMigrationsFolder, publicDir } from './runtime.js';
import { CLI_KEY_SCOPES, OAUTH_SCOPES, requiredScopeFor } from './middleware/scopes.js';
import { deckBuckets } from './middleware/deck-rate-limits.js';
import { isDeckIdempotencyTarget } from './middleware/deck-idempotency.js';
import { hostGate } from './middleware/host-gate.js';
import { isDeckAuditExempt } from './audit/deck-exempt.js';
import { deckJobs } from './jobs/deck-jobs.js';
import { slidelessMcp } from './mcp/index.js';
import type { DeckEvents } from './platform/deck-events.js';
import { presentationToWire, registerPresentationRoutes, versionToWire } from './api/presentations.js';
import { registerDocumentRoutes } from './api/documents.js';
import { DocumentService } from './documents/service.js';
import { validationBudget } from './documents/validate-budget.js';
import { registerCollaboratorRoutes } from './api/collaborators.js';
import { slidelessProjectTeams } from './presentations/project-teams.js';
import { blobReadScope, PresentationService } from './presentations/service.js';
import { formOwnerActor } from './presentations/form-owner-actor.js';
import { linksOfDeck } from './presentations/links-of-deck.js';
import { memberSeatHooks } from './presentations/member-seats.js';
import { webhookEndpointsAfterCreate } from './presentations/webhook-seats.js';
import { AnnotationService } from './annotations/service.js';
import { CollaboratorService } from './collaborators/service.js';
import { endDeckAccessOnRemoval } from './collaborators/removal.js';
import { ShareLinkViewWebhooks } from './sharing/view-webhooks.js';
import { DeckWebhooks } from './presentations/deck-webhooks.js';
import { ShareTokenService } from './sharing/service.js';
import { ShareTokenViewService } from './sharing/view-events.js';
import { ShareTokenDownloadService } from './sharing/download-events.js';
import { FormResponseService } from './forms/service.js';
import { FormResponseNotifier } from './forms/notify.js';
import { FormUploadService, formUploadCaps } from './forms/uploads.js';
import { isViewerFormUploadPath, registerViewerFormRoutes } from './viewer/forms-api.js';
import { registerViewerAttachmentRoutes } from './viewer/attachments-api.js';
import { registerViewerAnnotationRoutes, viewerApiCors } from './viewer/annotations-api.js';
import { viewerRoutes } from './viewer/routes.js';
import { Hono } from 'hono';
import { ThumbnailService, type ThumbnailDials } from './thumbnails/service.js';
import type { RendererClient } from './thumbnails/renderer-client.js';
import { rendererClientFor } from './thumbnails/boot.js';
import { rendererRoutes } from './thumbnails/routes.js';

/**
<<<<<<< HEAD
 * The Slideless tool definition: what the deck domain plugs into the chassis
 * composition (`createPlatform`, `@antasphere/chassis-server`). Every ORDER —
 * the boot sequence, the API app's middleware and route registration, the
 * root app's mounts — belongs to the chassis; this file only fills its named
 * slots, each invoked at the exact place the deck code always sat. The Apps
 * page's `GET /apps` is the chassis's own since 1.5.0 (PRDCT-3493): the other
 * tools of the organization from the hub's catalogue, with their descriptor.
||||||| d6b2b00
 * The tool definition: what the domain plugs into the chassis composition
 * (`createPlatform`, `@antasphere/chassis-server`). Every ORDER — the boot
 * sequence, the API app's middleware and route registration, the root app's
 * mounts — belongs to the chassis; this file only fills its named slots.
 *
 * What the placeholder resource (items) fills: `runtime` (the migrations folder
 * holds `0001_items`), `db` (the handle carries the `items` table), `env`
 * (no key of the tool's own: `./env.ts`), `scopes`
 * (`presentations:read` / `presentations:write` and the rule over `/api/v1/items`), `services`
 * (the `ItemService`, which also owns WHO sees an item: a member all of the
 * workspace's, a guest none, since the template ships no per-item grant; and
 * the item's side of the chassis's PROJECTS, through the tool's own link
 * table and the one predicate the chassis exports: `./items/projects.ts`),
 * `api.filePolicy` (items reference no blob),
 * `api.exportEntries` (the workspace's items and their project links leave
 * in its export, as `items.json` and `item_projects.json`: `./items/export.ts`),
 * `api.routes` (the five item routes and the two link routes; the Apps page's
 * `GET /apps` is the chassis's own since 1.5.0, PRDCT-3493: the other tools
 * of the organization from the hub's catalogue, with their descriptor) and `mcp` (the
 * seven item tools, thin shims over those routes: `./mcp/tools.ts`; the
 * chassis registers `<toolPrefix>whoami`, the eleven project tools and the
 * two team reads itself, before them), and `entitlements` (the billing rail: the two priced actions,
 * the upload cap, the item count and the webhook endpoint count per tier,
 * the member cap the hub enforces, two features, over the route declarations
 * of `@slideless/contract/routes` built with the count hooks of
 * `./items/items-of-workspace.ts` and `./items/webhook-seats.ts`; below), and
 * `webhooks` (the item's event catalog, chassis 1.2.0: the two subjects and
 * the five events of `@slideless/contract`, each emitted by the `ItemService` inside
 * the write's transaction through `./items/webhooks.ts`; the chassis merges
 * its own events, serves the catalog on `GET /webhooks/events`, and owns the
 * endpoints, the deliveries, the eleven routes, the CLI family and the eleven
 * MCP tools). `identity` is the ONE definition
 * that names the tool (`@slideless/contract`, `identity.ts`), and `copy` its wording
 * of the three chassis refusals that name a domain.
 *
 * The optional slots it leaves EMPTY, and what a tool puts there (each is
 * described at its declaration in `ToolDefinition`):
 *
 *  - `jobs`: its pg-boss queues and their handlers: a nightly purge on a cron,
 *    or a queue with no cron that its services arm as a one-off timer
 *    (`core.timers`, a payload at an instant or after a delay, a key).
 *  - `rateLimiters`: its own named rate-limit buckets.
 *  - `api.untrustedOrigins`: a second origin that serves user content and must
 *    never be trusted as the app's.
 *  - `api.csrfExempt`: its token-authed, cookie-less paths the cross-site
 *    guard lets through.
 *  - `api.auditExempt`: its public paths that must land no generic audit row.
 *  - `api.idempotencyTargets`: its POST routes that honour `Idempotency-Key`.
 *  - `api.early`: a middleware that must run before the body caps.
 *  - `api.bodyLimit`: a body-size cap of its own (an upload route).
 *  - `api.jsonDepthExempt`: its paths whose body is never parsed as JSON.
 *  - `api.rateLimits`: the walls that spend its buckets.
 *  - `app.*` (`rootMiddleware`, `cspFrameSrc`, `publicRoutes`): a public,
 *    unauthenticated surface outside `/api/v1`.
 *  - `app.cspImgSrc`: extra `img-src` sources of the dashboard CSP (`blob:`
 *    for a dashboard that shows images it fetched through the API). The item
 *    pages show none.
 *  - `membershipRemoval` (slot 23): the tool's half of a member's removal,
 *    run in the removal's transaction on both editions. Items hang nothing on
 *    a person in a workspace (no invite, no per-person grant: an item's grant
 *    rides on the chassis's projects, which the chassis ends itself), so
 *    there is nothing to end here.
 *  - `demoSessionRefusedRoutes` (slot 24): the tool's own routes a session a
 *    demo link opened is refused (a visit mints no credential). No item route
 *    answers a credential (an invite link, a claim link, a key);
 *    `test/unit/demo-pass-rules.test.ts` walks the contract and fails on the
 *    first that does without joining this list.
 *  - `siblings` (chassis 1.10.0, PRDCT-4393): the sibling tools of the same
 *    hub its services may call as the person of the request
 *    (`core.siblings.call`), by their registry slug. Items call no other
 *    tool, so none is declared: the chassis's default, no sibling.
 *
 * A slot is added when the domain has something to put there, with the test
 * that pins the hand-over in `test/integration/tool-slots.test.ts`.
=======
 * The tool definition: what the domain plugs into the chassis composition
 * (`createPlatform`, `@antasphere/chassis-server`). Every ORDER — the boot
 * sequence, the API app's middleware and route registration, the root app's
 * mounts — belongs to the chassis; this file only fills its named slots.
 *
 * What the placeholder resource (items) fills: `runtime` (the migrations folder
 * holds `0001_items`), `db` (the handle carries the `items` table), `env`
 * (no key of the tool's own: `./env.ts`), `scopes`
 * (`presentations:read` / `presentations:write` and the rule over `/api/v1/items`), `services`
 * (the `ItemService`, which also owns WHO sees an item: a member all of the
 * workspace's, a guest none, since the template ships no per-item grant; and
 * the item's side of the chassis's PROJECTS, through the tool's own link
 * table and the one predicate the chassis exports: `./items/projects.ts`),
 * `api.filePolicy` (items reference no blob),
 * `api.exportEntries` (the workspace's items and their project links leave
 * in its export, as `items.json` and `item_projects.json`: `./items/export.ts`),
 * `api.routes` (the five item routes and the two link routes; the Apps page's
 * `GET /apps` is the chassis's own since 1.5.0, PRDCT-3493: the other tools
 * of the organization from the hub's catalogue, with their descriptor) and `mcp` (the
 * seven item tools, thin shims over those routes: `./mcp/tools.ts`; the
 * chassis registers `<toolPrefix>whoami`, the eleven project tools and the
 * two team reads itself, before them), `projectTeams` (chassis 2.3.0: a
 * project bound to the hub's project team of its slug gives that team the
 * editor role, and `projects ensure <slug>` may create a missing project from
 * its team; below), and `entitlements` (the billing rail: the two priced actions,
 * the upload cap, the item count and the webhook endpoint count per tier,
 * the member cap the hub enforces, two features, over the route declarations
 * of `@slideless/contract/routes` built with the count hooks of
 * `./items/items-of-workspace.ts` and `./items/webhook-seats.ts`; below), and
 * `webhooks` (the item's event catalog, chassis 1.2.0: the two subjects and
 * the five events of `@slideless/contract`, each emitted by the `ItemService` inside
 * the write's transaction through `./items/webhooks.ts`; the chassis merges
 * its own events, serves the catalog on `GET /webhooks/events`, and owns the
 * endpoints, the deliveries, the eleven routes, the CLI family and the eleven
 * MCP tools). `identity` is the ONE definition
 * that names the tool (`@slideless/contract`, `identity.ts`), and `copy` its wording
 * of the three chassis refusals that name a domain.
 *
 * The optional slots it leaves EMPTY, and what a tool puts there (each is
 * described at its declaration in `ToolDefinition`):
 *
 *  - `jobs`: its pg-boss queues and their handlers: a nightly purge on a cron,
 *    or a queue with no cron that its services arm as a one-off timer
 *    (`core.timers`, a payload at an instant or after a delay, a key).
 *  - `rateLimiters`: its own named rate-limit buckets.
 *  - `api.untrustedOrigins`: a second origin that serves user content and must
 *    never be trusted as the app's.
 *  - `api.csrfExempt`: its token-authed, cookie-less paths the cross-site
 *    guard lets through.
 *  - `api.auditExempt`: its public paths that must land no generic audit row.
 *  - `api.idempotencyTargets`: its POST routes that honour `Idempotency-Key`.
 *  - `api.early`: a middleware that must run before the body caps.
 *  - `api.bodyLimit`: a body-size cap of its own (an upload route).
 *  - `api.jsonDepthExempt`: its paths whose body is never parsed as JSON.
 *  - `api.rateLimits`: the walls that spend its buckets.
 *  - `app.*` (`rootMiddleware`, `cspFrameSrc`, `publicRoutes`): a public,
 *    unauthenticated surface outside `/api/v1`.
 *  - `app.cspImgSrc`: extra `img-src` sources of the dashboard CSP (`blob:`
 *    for a dashboard that shows images it fetched through the API). The item
 *    pages show none.
 *  - `membershipRemoval` (slot 23): the tool's half of a member's removal,
 *    run in the removal's transaction on both editions. Items hang nothing on
 *    a person in a workspace (no invite, no per-person grant: an item's grant
 *    rides on the chassis's projects, which the chassis ends itself), so
 *    there is nothing to end here.
 *  - `demoSessionRefusedRoutes` (slot 24): the tool's own routes a session a
 *    demo link opened is refused (a visit mints no credential). No item route
 *    answers a credential (an invite link, a claim link, a key);
 *    `test/unit/demo-pass-rules.test.ts` walks the contract and fails on the
 *    first that does without joining this list.
 *  - `siblings` (chassis 1.10.0, PRDCT-4393): the sibling tools of the same
 *    hub its services may call as the person of the request
 *    (`core.siblings.call`), by their registry slug. Items call no other
 *    tool, so none is declared: the chassis's default, no sibling.
 *
 * A slot is added when the domain has something to put there, with the test
 * that pins the hand-over in `test/integration/tool-slots.test.ts`.
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3
 */

/** Inline error body matching the wire shape. */
const err = (code: string, message: string) => ({ error: { code, message } });

/** The deck domain's services: what `services` builds and `BootResult.tool` exposes. */
export interface DeckDomain {
  /** The instance's log, for what the chassis calls outside a request: the project binding's guard. */
  logger: Logger;
  /**
   * The chassis's own acts on projects (bind, release, a slug's id), as this tool's services get them.
   * Read by the chassis suite on the booted tool; nothing of the deck domain calls it.
   */
  projects: ToolProjects;
  /** Share tokens (Phase 4) — shared with the public viewer. */
  sharing: ShareTokenService;
  /** The grouped `share_link.viewed` webhook (PRDCT-3483): the window step of a counted view, and the timer's flush. */
  viewWebhooks: ShareLinkViewWebhooks;
  forms: FormResponseService;
  formUploads: FormUploadService;
  /** Owner notifications for form responses (PRDCT-2330). Test seam: `drain()` awaits in-flight owner mails. */
  formsNotifier: FormResponseNotifier;
  /** Per-deck dev grants (Phase 5) — shared with the user.created hook. */
  collaborators: CollaboratorService;
  presentations: PresentationService;
  annotations: AnnotationService;
  /** The still image of each deck version (PRDCT-2725): the queue, the handoff to the renderer, its callbacks. Test seams: `idle()`, `sweep()`. */
  thumbnails: ThumbnailService;
  /**
   * The deck events whose write runs outside a transaction this tool reaches
   * (PRDCT-3483): the share links and the attachment downloads, emitted on
   * the handle right after the write. Every other deck event is emitted by
   * its service inside the write's own transaction.
   */
  deckWebhooks: DeckWebhooks;
}

/** The deck domain's test seams (`BootOverrides.tool`). */
export interface DeckOverrides {
  /**
   * Shrinks the owner-notification cooldown (forms/notify.ts) so integration
   * tests can watch the burst posture in milliseconds. Production always
   * runs the fixed default.
   */
  formsMailCooldownMs?: number;
  /**
   * The renderer the deck versions are handed to (PRDCT-2725): a fake that
   * plays the renderer's side of the protocol, or null for "no renderer".
   * Undefined = production (thumbnails/boot.ts, from the env).
   */
  rendererClient?: RendererClient | null;
  /** Shrinks the lease, retry and backoff of the image queue for the tests. Production runs the fixed defaults. */
  thumbnailDials?: Partial<ThumbnailDials>;
  /** Shrinks the `share_link.viewed` grouping window (five minutes in production) so a suite sees the flush in seconds. */
  viewWebhookWindowMs?: number;
}

type DeckBucket = keyof typeof deckBuckets;

export type SlidelessBootOverrides = BootOverrides<DeckOverrides>;
export type SlidelessBootResult = BootResult<DeckEnvShape, DeckDomain, DeckEvents>;

export const slidelessTool: ToolDefinition<DeckEnvShape, DeckDomain, DeckBucket, DeckEvents, DeckOverrides> =
  {
    identity: IDENTITY,
    runtime: {
      version: INTRINSIC_VERSION,
      findMigrationsDir: findMigrationsFolder,
      publicDir
    },
    db: createDb,
    env: deckEnvExtension,
    scopes: {
      oauth: OAUTH_SCOPES,
      cliKey: CLI_KEY_SCOPES,
      requiredScopeFor,
      contractRoutes: {
        meRoute,
        apiKeysListRoute,
        apiKeyCreateRoute,
        apiKeyRevokeRoute,
        cliAuthCompleteRoute,
        ssoCliConnectRoute,
        workspaceExportRoute,
        fileDeleteRoute
      }
    },

    services: ({
      db,
      env,
      logger,
      storage,
      pepperRegistry,
      email,
      events,
      webhooks,
      timers,
      projects,
      overrides
    }) => {
      // Share-token secrets ride the SAME versioned pepper registry as API keys
      // (ADR 008): sha256(secret + pepper), fail-closed across rotations.
      // The grouped `share_link.viewed` webhook (PRDCT-3483): the first view of a
      // link at once, then at most one event per link per five minutes, the
      // window step inside the view's own transaction.
      const viewWebhooks = new ShareLinkViewWebhooks({
        db,
        webhooks,
        timers,
        logger,
        windowMs: overrides?.viewWebhookWindowMs
      });
      const sharing = new ShareTokenService(db, pepperRegistry, viewWebhooks);

      // Form file uploads (PRDCT-2403): what respondents drop into a form's file
      // fields — stored apart from the workspace's content-addressed files,
      // bounded by the three FORMS_* instance ceilings.
      const formUploads = new FormUploadService(
        db,
        storage,
        join(env.DATA_DIR, 'tmp'),
        logger,
        formUploadCaps(env),
        webhooks
      );
      // Form-response edit secrets: the same credential pattern one level down
      // (ADR 022) — one registry, one rotation story for every peppered secret.
      const forms = new FormResponseService(db, pepperRegistry, formUploads, webhooks);
      // Owner mails on new and edited responses (PRDCT-2330): fire-and-forget
      // after the viewer write, per-deck switch, one mail per deck per window.
      const formsNotifier = new FormResponseNotifier({
        db,
        forms,
        email,
        env,
        logger,
        cooldownMs: overrides?.formsMailCooldownMs
      });

<<<<<<< HEAD
      // Per-deck collaborators (Phase 5). Claim-at-signup: user creation is the
      // moment the template redeems invitations, so a fresh account (created via
      // a workspace invitation or the collaborator claim endpoint) sweeps every
      // live pending grant addressed to its email. The event bus isolates
      // failures; the sweep is idempotent against the claim endpoint's own.
      const collaboratorService = new CollaboratorService(db, webhooks);
      events.on('user.created', async ({ userId, email: userEmail }) => {
        const claimed = await collaboratorService.claimAllPendingForEmail(userEmail, userId);
        if (claimed > 0) {
          logger.info({ userId, claimed }, 'claimed pending collaborator grants at account creation');
||||||| d6b2b00
  mcp: toolMcp,

  // The billing rail (the pay-per-use billing rail spec, §7 and §8b): what the
  // tool prices, the limits and the features per tier, and the routes that
  // carry a meter, a limit or a feature (declared ONCE beside the route
  // contracts, `toolRouteEntitlements`). Shown on `GET /instance` (the hub
  // seeds its price book and its plan entitlements from it, a client reads
  // the limit it is held to) and enforced by the chassis's one gate, after the
  // scope gate and before the handler. On the self-hosted edition nothing is
  // metered: the gate compares a limit against its `oss` value and emits no
  // event. On the cloud edition every metered action of a hub organization is
  // checked at the hub before it runs (402 `entitlement_denied` with the
  // top-up link on an empty balance) and posted after it, and a limit or a
  // feature the account's plan does not allow answers 403 `plan_required`
  // with the upgrade link, before the credit check. A function of the
  // environment so an `oss` value can be the operator's own cap. The slot
  // also receives the chassis's `EntitlementsContext` (the database and the
  // late-bound domain, `getTool()`): the count hook reads the domain through
  // it at request time. An `actor` hook of a public door would read it the
  // same way; the template has no such door.
  //
  // The upload cap is the instance's HARD ceiling (the handler cuts the
  // stream at it), and the boot refuses a tier advertised above it: a plan
  // value the instance cannot serve must not be shown. So the `pro` value IS
  // `MAX_FILE_SIZE_MB`, and `free` is 100 MB or the cap when the cap is
  // smaller (Slideless's values, PRDCT-2653): what discovery advertises is
  // what the instance serves, on a 50 MB self-hosted instance as on a
  // 500 MB cloud one, and a self-hosted instance and a free cloud account
  // refuse an upload at the same size up to 100 MB. The item count is the
  // template's count example: a hundred items per workspace on the free
  // plan, unlimited on pro and on a self-hosted instance (`oss: null`: a
  // self-hosted instance knows no plan, and a null ceiling costs the hook no
  // lookup). The member cap is Slideless's (three seats on free) and is the
  // hub's to enforce (see `TOOL_LIMITS`). The webhook endpoint cap is on the
  // chassis's own create route (free 5, pro 25, self-hosted unlimited: the
  // values Romain ruled for Slideless on 13 October 2026), with the `webhooks`
  // feature on both tiers. The credits are the template's placeholders (a
  // tool sets its own before its price book is seeded); null = unlimited.
  entitlements: (env, { getTool, db }) => {
    const MB = 1024 * 1024;
    const capBytes = env.MAX_FILE_SIZE_MB * MB;
    const freeUploadBytes = Math.min(100 * MB, capBytes);
    return {
      actions: [
        { key: TOOL_ACTIONS.itemCreate, creditsPerUnit: 1, unit: 'call', label: 'Create an item' },
        // Metered in exact bytes, priced per mebibyte: 5 credits buy 1,048,576
        // bytes. The boot refuses a route whose meter unit differs from this
        // one, and items-metering.test.ts pins the credits of a 20 MB upload.
        {
          key: TOOL_ACTIONS.fileUpload,
          creditsPerUnit: 5,
          unit: 'bytes',
          per: MB,
          label: 'Upload a file (5 credits per MB)'
=======
  mcp: toolMcp,

  // One project, one team, every tool (chassis 2.3.0): in a workspace the hub manages, a project whose
  // slug is the key of one of the hub's project teams is bound to that team, which then holds this
  // role on it. `createOnDemand` lets `projects ensure <slug>` create a missing project from its team.
  // `false` here binds nothing; a `guard` is asked before each binding. The chassis page
  // `docs/project-slugs-and-teams.md` says the rest.
  projectTeams: { role: 'editor', createOnDemand: true },

  // The billing rail (the pay-per-use billing rail spec, §7 and §8b): what the
  // tool prices, the limits and the features per tier, and the routes that
  // carry a meter, a limit or a feature (declared ONCE beside the route
  // contracts, `toolRouteEntitlements`). Shown on `GET /instance` (the hub
  // seeds its price book and its plan entitlements from it, a client reads
  // the limit it is held to) and enforced by the chassis's one gate, after the
  // scope gate and before the handler. On the self-hosted edition nothing is
  // metered: the gate compares a limit against its `oss` value and emits no
  // event. On the cloud edition every metered action of a hub organization is
  // checked at the hub before it runs (402 `entitlement_denied` with the
  // top-up link on an empty balance) and posted after it, and a limit or a
  // feature the account's plan does not allow answers 403 `plan_required`
  // with the upgrade link, before the credit check. A function of the
  // environment so an `oss` value can be the operator's own cap. The slot
  // also receives the chassis's `EntitlementsContext` (the database and the
  // late-bound domain, `getTool()`): the count hook reads the domain through
  // it at request time. An `actor` hook of a public door would read it the
  // same way; the template has no such door.
  //
  // The upload cap is the instance's HARD ceiling (the handler cuts the
  // stream at it), and the boot refuses a tier advertised above it: a plan
  // value the instance cannot serve must not be shown. So the `pro` value IS
  // `MAX_FILE_SIZE_MB`, and `free` is 100 MB or the cap when the cap is
  // smaller (Slideless's values, PRDCT-2653): what discovery advertises is
  // what the instance serves, on a 50 MB self-hosted instance as on a
  // 500 MB cloud one, and a self-hosted instance and a free cloud account
  // refuse an upload at the same size up to 100 MB. The item count is the
  // template's count example: a hundred items per workspace on the free
  // plan, unlimited on pro and on a self-hosted instance (`oss: null`: a
  // self-hosted instance knows no plan, and a null ceiling costs the hook no
  // lookup). The member cap is Slideless's (three seats on free) and is the
  // hub's to enforce (see `TOOL_LIMITS`). The webhook endpoint cap is on the
  // chassis's own create route (free 5, pro 25, self-hosted unlimited: the
  // values Romain ruled for Slideless on 13 October 2026), with the `webhooks`
  // feature on both tiers. The credits are the template's placeholders (a
  // tool sets its own before its price book is seeded); null = unlimited.
  entitlements: (env, { getTool, db }) => {
    const MB = 1024 * 1024;
    const capBytes = env.MAX_FILE_SIZE_MB * MB;
    const freeUploadBytes = Math.min(100 * MB, capBytes);
    return {
      actions: [
        { key: TOOL_ACTIONS.itemCreate, creditsPerUnit: 1, unit: 'call', label: 'Create an item' },
        // Metered in exact bytes, priced per mebibyte: 5 credits buy 1,048,576
        // bytes. The boot refuses a route whose meter unit differs from this
        // one, and items-metering.test.ts pins the credits of a 20 MB upload.
        {
          key: TOOL_ACTIONS.fileUpload,
          creditsPerUnit: 5,
          unit: 'bytes',
          per: MB,
          label: 'Upload a file (5 credits per MB)'
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3
        }
      });

      // Presentation domain (ADR 011): Phases 3 (upload/versioning/pull),
      // 4 (sharing + viewer), and 5 (collaborators/annotations) are all live.
      const presentationService = new PresentationService(db, webhooks);
      const annotationService = new AnnotationService(db, webhooks);

      // The still image of each deck version (PRDCT-2725): handed to the
      // optional renderer container, fire and forget; null = no renderer,
      // this instance makes no images (thumbnails/boot.ts). Every replica
      // hands off and every replica takes the callbacks: the table is the
      // only state, so the api/worker split needs nothing here.
      const renderer =
        overrides?.rendererClient !== undefined ? overrides.rendererClient : rendererClientFor(env, logger);
      const thumbnails = new ThumbnailService({
        db,
        storage,
        logger,
        renderer,
        webhooks,
        ...(overrides?.thumbnailDials ? { dials: overrides.thumbnailDials } : {})
      });

      return {
        logger,
        projects,
        sharing,
        viewWebhooks,
        forms,
        formUploads,
        formsNotifier,
        collaborators: collaboratorService,
        presentations: presentationService,
        annotations: annotationService,
        thumbnails,
        deckWebhooks: new DeckWebhooks(db, webhooks, logger)
      };
    },

    // The form-upload purge needs the storage driver, which is probed after the
    // jobs are created; the job reads the service through `getTool` at RUN time (nightly).
    jobs: ({ env, db, logger, getTool }) =>
      deckJobs({
        env,
        db,
        logger,
        purgeFormUploads: async () => (await getTool()?.formUploads.purgeUnattached()) ?? 0,
        sweepThumbnails: async () => {
          await getTool()?.thumbnails.sweep();
        },
        flushViewWindow: async (tokenId) => {
          await getTool()?.viewWebhooks.flush(tokenId);
        }
      }),

    rateLimiters: deckBuckets,

    api: {
      // The origin that is never trusted — the viewer origin, where
      // author-controlled deck script runs (PRDCT-1352). Unset = nothing installed.
      untrustedOrigins: (env) => (env.VIEWER_BASE_URL ? [new URL(env.VIEWER_BASE_URL).origin] : []),
      // `/api/v1/viewer/*` is the share-token annotation API, and it is a
      // DELIBERATE wildcard-CORS surface (viewer/annotations-api.ts): it is
      // called by the overlay client running inside the sandboxed viewer
      // iframe, whose origin is the opaque `null`. Nothing there is
      // cookie-authenticated — the share token in the path is the credential —
      // so it is not the ambient-credential class the cross-site guard closes, and
      // refusing `Origin: null` would break annotations outright.
      csrfExempt: (path) => path.startsWith('/api/v1/viewer/'),
      auditExempt: isDeckAuditExempt,
      idempotencyTargets: isDeckIdempotencyTarget,

      // The public viewer-token annotation surface (Phase 5): same posture — the
      // overlay calls cross-origin from the sandboxed opaque origin (Origin:
      // null), token-authed, never cookie-authed, so wildcard CORS is safe.
      early: (api) => {
        api.use('/viewer/*', viewerApiCors());
      },

      // Body size caps beside the chassis ones (its `/files` rule first, its
      // 1 MiB default last):
      //  - /presentations/assets: multipart deck-asset uploads — capped at
      //    MAX_FILE_SIZE_MB (+1 MiB multipart framing headroom) so an unbounded
      //    body can never balloon the buffering parse;
      //  - the rest of /presentations: JSON, but commit manifests are legal up to
      //    5000 entries × 1 KiB paths — a 16 MiB cap fits any contract-valid
      //    manifest while still bounding abuse.
      //  - the viewer's form file upload (PRDCT-2403): one raw streamed file per
      //    request, capped MID-STREAM by the form-upload ceiling in its handler.
      //  The chassis builds the middleware from these caps and, on the asset
      //  door (a route that declares the plan limit), refuses a declared
      //  oversize body only AFTER the plan gate judged it (PRDCT-2632): a
      //  metered account meets 403 plan_required with the upgrade link at
      //  any size; this 413 is the instance's hard ceiling behind it.
      bodyLimit: ({ env }) => {
        const manifestBodyLimit: BodyCap = {
          maxBytes: 16 * 1024 * 1024,
          onError: (c) => c.json(err('payload_too_large', 'Request body exceeds the 16 MiB limit'), 413)
        };
        const assetBodyLimit: BodyCap = {
          maxBytes: env.MAX_FILE_SIZE_MB * 1024 * 1024 + 1024 * 1024,
          onError: (c) =>
            c.json(err('file_too_large', `Asset exceeds the ${env.MAX_FILE_SIZE_MB} MB instance cap`), 413)
        };
        return (path) => {
          if (isViewerFormUploadPath(path)) return 'exempt';
          if (path === '/api/v1/presentations/assets') return assetBodyLimit;
          if (path.startsWith('/api/v1/presentations')) return manifestBodyLimit;
          return undefined;
        };
      },

      // The form file upload is exempt from the JSON nesting cap: its body is a
      // FILE, never parsed, and a respondent's `.json` sent with a JSON content
      // type would otherwise be cloned into memory whole (up to the upload
      // ceiling) by the scan.
      jsonDepthExempt: isViewerFormUploadPath,

      // Collaborator claims are invitation acceptances in per-deck clothing —
      // the same public token-redemption surface, the same wall.
      rateLimits: (api, { limiters, clientIp, hubSso }) => {
        api.use('/collaborators/claim', rateLimit(limiters.invitationAccept, clientIp));
        api.use('/collaborators/lookup', rateLimit(limiters.invitationAccept, clientIp));
        // The two priced viewer doors (PRDCT-2634): a per-ADDRESS wall runs
        // here, BEFORE the billing gate's owner lookup and hub check, so one
        // share-link holder cannot make the instance ask the hub on every
        // request unchecked (the code review). The address alone is the key:
        // a key on the share secret would cap a link's whole audience
        // (verifier round 5), and the handlers' own walls behind the gate are
        // already per address AND link. Cloud only, where the gate asks the
        // hub: on oss the doors keep their handler walls and nothing else.
        if (hubSso) {
          api.use('/viewer/:secret/forms/:form/responses', rateLimit(limiters.viewerFormGate, clientIp));
          api.use('/viewer/:secret/forms/:form/uploads', rateLimit(limiters.viewerFormGate, clientIp));
        }
      },

      filePolicy: ({ presentations: presentationService }) => ({
        // ADR 011 sharp edge closed: a blob referenced by a live deck version
        // manifest is not deletable through the generic files surface.
        blobInUse: (tx, workspaceId, sha256) => presentationService.blobInUse(tx, workspaceId, sha256),
        // SL-B1: the generic files surface authorizes per DECK, not per
        // workspace — the ADR 013 policy expressed as a WHERE predicate.
        blobReadScope
      }),

      routes: (api, ctx, deps) => {
        const { db, env, auth, email, audit, registry, logger, limiters, clientIp, hubSso } = ctx;
        const presentationService = deps.presentations;
        const annotationService = deps.annotations;
        // Documents (PRDCT-3641): built here because the chassis's file
        // service, which stores the rendered pages, exists at the routes
        // slot; the viewer's form routes take the same instance for the
        // answers that re-render a document.
        const documents = new DocumentService({
          db,
          storage: ctx.storage,
          fileService: ctx.fileService,
          presentations: presentationService,
          logger,
          onVersion: () => deps.thumbnails.kick()
        });
        // The validation workers warm ahead of the first write (their cold
        // start is the contract import, never charged to a job).
        void validationBudget().warm();
        registerPresentationRoutes(api, {
          service: presentationService,
          sharing: deps.sharing,
          views: new ShareTokenViewService(db, logger),
          annotations: annotationService,
          forms: deps.forms,
          formUploads: deps.formUploads,
          thumbnails: deps.thumbnails,
          fileService: ctx.fileService,
          storage: ctx.storage,
          registry,
          env,
          email,
          logger,
          deckWebhooks: deps.deckWebhooks
        });
        // The document routes (PRDCT-3641), after the deck routes for the same reason.
        registerDocumentRoutes(api, {
          db,
          presentations: presentationService,
          documents,
          storage: ctx.storage,
          registry,
          logger,
          wire: async (principal, deck) =>
            presentationToWire(
              deck,
              (await presentationService.projectsOf(principal, [deck.id])).get(deck.id) ?? []
            ),
          versionToWire
        });
        // Collaborator routes AFTER registerPresentationRoutes: the /presentations
        // requireAuth gates registered there must precede these handlers.
        registerCollaboratorRoutes(api, {
          db,
          env,
          auth,
          email,
          audit,
          registry,
          logger,
          presentations: presentationService,
          collaborators: deps.collaborators,
          // Cloud presence switch (internal/federation.md P6): closes the claim
          // endpoint's local-password account creation — invitees arrive through
          // the P3 SSO entrance instead. undefined on oss.
          hubSso
        });
        // The PUBLIC viewer-token annotation surface (Phase 5): token-authed,
        // deliberately outside requireAuth and the scope allowlist — see the
        // module's containment story. Registered before the 404 terminator.
        registerViewerAnnotationRoutes(api, {
          sharing: deps.sharing,
          presentations: presentationService,
          annotations: annotationService,
          logger,
          authSecret: ctx.authSecret,
          annotateLimiter: limiters.viewerAnnotate,
          passwordLimiter: limiters.viewerPassword,
          clientIp
        });
        // The PUBLIC viewer-token form surface (ADR 022): the annotation surface's
        // sibling — same containment story, same shared token-session resolver.
        registerViewerFormRoutes(api, {
          sharing: deps.sharing,
          presentations: presentationService,
          forms: deps.forms,
          logger,
          authSecret: ctx.authSecret,
          email,
          env,
          formSubmitLimiter: limiters.viewerFormSubmit,
          formEmailLimiter: limiters.viewerFormEmail,
          passwordLimiter: limiters.viewerPassword,
          clientIp,
          notifier: deps.formsNotifier,
          uploads: deps.formUploads,
          formUploadLimiter: limiters.viewerFormUpload,
          documents
        });
        // The PUBLIC viewer-token attachments list (PRDCT-2278): the read-only
        // third sibling — same resolver, same containment. Unknown-secret probes
        // burn the annotation surface's per-IP bucket (nothing is written here,
        // the bucket only keeps the endpoint from being a cheaper secret oracle
        // than /v).
        registerViewerAttachmentRoutes(api, {
          sharing: deps.sharing,
          presentations: presentationService,
          logger,
          authSecret: ctx.authSecret,
          invalidSecretLimiter: limiters.viewerAnnotate,
          passwordLimiter: limiters.viewerPassword,
          clientIp
        });
      }
    },

    app: {
      // PRDCT-1352: the viewer-origin host gate, BEFORE every mount — the
      // boundary between the two hostnames must be decided before any route
      // (and any cookie-reading middleware) runs. Unset = NOTHING installed.
      rootMiddleware: (env) =>
        env.VIEWER_BASE_URL ? hostGate({ viewerBaseUrl: env.VIEWER_BASE_URL }) : undefined,
      // The dashboard CSP may frame the viewer origin (the preview iframe).
      cspFrameSrc: (env) => (env.VIEWER_BASE_URL ? [new URL(env.VIEWER_BASE_URL).origin] : []),
      // The still image of a deck version (PRDCT-2725) is fetched through
      // the SDK (an <img> cannot send X-Workspace-Id) and shown from an
      // object URL: `blob:` is the one extra image source, and a blob is
      // bytes the page itself fetched from this origin, never a third host.
      cspImgSrc: () => ['blob:'],
      // The public share-link viewer (Phase 4, ADR 012): anonymous, mounted in
      // the chassis app's public-route slot, serves user HTML ONLY under CSP: sandbox.
      // The renderer's callbacks (PRDCT-2725, thumbnails/routes.ts) ride the
      // same slot: token-authed, cookie-less, outside /api/v1, under
      // /internal/renderer/. A wrong key answers 401 and nothing else.
      publicRoutes: (
        { db, env, logger, storage, fileService, email, limiters, authSecret },
        { sharing, formUploads, thumbnails, presentations, deckWebhooks }
      ) =>
        new Hono().route('/', rendererRoutes({ thumbnails, logger })).route(
          '/',
          viewerRoutes({
            sharing,
            views: new ShareTokenViewService(db, logger),
            downloads: new ShareTokenDownloadService(db, logger),
            presentations,
            deckWebhooks,
            fileService,
            storage,
            logger,
            authSecret,
            passwordLimiter: limiters.viewerPassword,
            clientIp: makeClientIp(env.TRUST_PROXY),
            secureCookies: env.PUBLIC_BASE_URL.startsWith('https://'),
            viewDedupeWindowMs: env.VIEW_DEDUPE_WINDOW_MINUTES * 60_000,
            // The forms runtime's email opt-in flag. NOTHING identity-shaped is
            // handed to the viewer any more: ADR 022 leg 3 read the serving
            // request's session here and injected a signed assertion of the viewer's
            // identity into the deck document, which deck JS could lift
            // (PRDCT-1331). Never reintroduce a session read on this path.
            emailDelivers: email.delivers,
            formUploadCaps: formUploads.caps,
            // The agent index's absolute URLs (PRDCT-2670): the same base
            // buildViewerUrl builds share links on, never the request Host.
            viewerBaseUrl: env.VIEWER_BASE_URL ?? env.PUBLIC_BASE_URL
          })
        )
    },

    mcp: slidelessMcp,

    // A project's own team at the hub holds editor on it here, and a push may
    // create the project of a slug on demand (chassis 2.3.0, PRDCT-6938).
    projectTeams: slidelessProjectTeams,

    // The billing rail (slot 22, PRDCT-2626): what Slideless prices, its
    // limits and its features per tier, beside the routes that declare them
    // (@slideless/contract/routes, DECK_ROUTE_ENTITLEMENTS). DATA: the seed
    // Romain ruled on 22 September 2026 (the hub seeds its price book and
    // its plan entitlements from this on discovery, then its rows win).
    // The upload cap (PRDCT-2653): the PAID tier's value IS the operator's
    // MAX_FILE_SIZE_MB, the ceiling the handlers enforce mid-stream, so what
    // discovery advertises is what the instance serves by construction; the
    // free value is 100 MB, or the cap when the cap is smaller (an instance
    // capped at 100 MB, today's cloud, serves free and pro alike until the
    // operator raises the cap to the 500 MB the seed intends). The oss
    // value is the operator's own knob. null = unlimited.
    entitlements: (env, { db, getTool }) => {
      const MB = 1024 * 1024;
      const capBytes = env.MAX_FILE_SIZE_MB * MB;
      const freeUploadBytes = Math.min(100 * MB, capBytes);
      return {
        actions: [
          { key: DECK_ACTIONS.commit, creditsPerUnit: 50, unit: 'call', label: 'Publish a deck' },
          // Metered in exact bytes, priced per mebibyte (PRDCT-2627): 5
          // credits buy 1,048,576 bytes; the boot refuses a route whose meter
          // unit differs from this one, and entitlements.test.ts pins the
          // credits of a 20 MB upload from this declaration.
          {
            key: DECK_ACTIONS.upload,
            creditsPerUnit: 5,
            unit: 'bytes',
            per: MB,
            // The bytes RECEIVED are metered, a deduplicated upload included:
            // dedupe is the instance's saving, not the account's (Romain's
            // ruling on PRDCT-2655, 23 September 2026); the label says so.
            label: 'Upload deck files (5 credits per MB received)'
          },
          { key: DECK_ACTIONS.shareToken, creditsPerUnit: 20, unit: 'call', label: 'Create a share link' },
          { key: DECK_ACTIONS.export, creditsPerUnit: 100, unit: 'call', label: 'Export the workspace' },
          {
            key: DECK_ACTIONS.invite,
            creditsPerUnit: 10,
            unit: 'call',
            label: 'Invite a collaborator on a deck'
          },
          // The anonymous surfaces (PRDCT-2634, Romain's ruling of 23 September
          // 2026): a viewer's form response and a viewer's file uploaded into
          // one, both through a share link, both paid by the deck's owner. The
          // response is 1 credit per call (Romain's seed ruling of 24
          // September 2026, PRDCT-2702; the 22 September seed said 5, and a
          // hub that already seeded 5 keeps it until staff edits the row); the
          // upload is the same 5 per MB received as the owner's own uploads,
          // under its own key so the usage report tells the two apart.
          {
            key: DECK_ACTIONS.formResponse,
            creditsPerUnit: 1,
            unit: 'call',
            label: 'Receive a form response'
          },
          {
            key: DECK_ACTIONS.formUpload,
            creditsPerUnit: 5,
            unit: 'bytes',
            per: MB,
            label: 'Receive a file in a form response (5 credits per MB received)'
          }
        ],
        limits: {
          [DECK_LIMITS.fileBytes]: { oss: capBytes, free: freeUploadBytes, pro: capBytes },
          // Free 5 (Romain's ruling of 13 October 2026, from 3), pro unlimited.
          [DECK_LIMITS.workspaceMembers]: { oss: null, free: 5, pro: null },
          [DECK_LIMITS.linksPerDeck]: { oss: null, free: 10, pro: null },
          // Webhook endpoints per workspace (PRDCT-3482): free 5, pro 25, self-hosted unlimited; seeds the hub's rows override.
          [DECK_LIMITS.webhooksPerWorkspace]: { oss: null, free: 5, pro: 25 }
        },
        features: {
          [DECK_FEATURES.customDomain]: { free: false, pro: true },
          [DECK_FEATURES.deckPassword]: { free: false, pro: true },
          [DECK_FEATURES.webhooks]: { free: true, pro: true }
        },
        // The hooks the declarations need (PRDCT-2702): the member seats at
        // the four doors, the deck's live links, the form owner. Each reads
        // the domain late, at request time.
        routes: deckRouteEntitlements({
          formOwner: formOwnerActor(db, getTool),
          webhookEndpointsAfterCreate: webhookEndpointsAfterCreate(db),
          ...memberSeatHooks(db, getTool),
          linksOfDeck: linksOfDeck(getTool)
        })
      };
    },

    // The webhook event catalog (PRDCT-3483): the deck's life as the outside world may subscribe to it,
    // stated once in @slideless/contract (the zod schemas), served on GET /webhooks/events by the chassis.
    webhooks: { subjects: DECK_WEBHOOK_SUBJECTS, events: DECK_WEBHOOK_EVENTS },

    // The connections slot (chassis 1.6.0, PRDCT-3773): every source the tool receives signed
    // deliveries from or holds a key to read, declared once (a key, a name, a kind, a verifier,
    // the fields, a handler, a probe), the secret kept sealed by the chassis and read by a sync
    // through `core.connections`. Left ABSENT: Slideless receives no signed deliveries and holds no
    // workspace key of another service (the renderer's secret is the operator's environment, and
    // its job channel is the instance's own), so the chassis serves the `/connections` routes,
    // Settings › Connections and the `connections` CLI group with an empty list, mounts no door
    // (`POST /hooks/<source>/<token>`) and registers no connection MCP tool. The CRM (Meet inbound,
    // the Lemlist and Granola keys) is the worked example.

    // A removed member's deck invites and deck grants end with the membership (PRDCT-2816).
    membershipRemoval: endDeckAccessOnRemoval,

    // A session a demo link opened is a visit: it invites nobody to a deck,
    // colleague or outsider (a deck invite answers a claim link, and an
    // outsider's claim seats a standing guest member). Appended to the
    // chassis's list at its one mount; `demo-pass-rules.test.ts` walks this
    // contract so the next product route that answers a credential joins it.
    demoSessionRefusedRoutes: [
      { method: 'POST', path: '/presentations/:id/collaborators', does: 'invite someone to a deck' }
    ],

    // The chassis refusals that name the tool's domain, in Slideless's words (decks, presentations).
    copy: {
      guestForbidden: 'Guest access is limited to the decks you were invited to',
      guestTarget:
        'This member is an external per-deck guest — their account is not this workspace’s to recover',
      // Its OpenAPI twin is in @slideless/contract/routes, where the delete route is instantiated.
      fileInUse: 'This file is referenced by a presentation version — delete the presentation first',
      // The account mails' words that are Slideless's own; the deck mails are email/deck-templates.ts.
      mail: MAIL_COPY
    }
  };
