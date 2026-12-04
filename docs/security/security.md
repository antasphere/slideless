# Security posture

What a Slideless instance enforces out of the box, what its operator is
responsible for, and the rule that governs rendering user content.

## Enforced by every instance

- **Closed sign-up.** Accounts enter through first-boot setup or invitations
  only: the HTTP sign-up endpoint is disabled, OTP signs in existing
  accounts only, social providers have `disableSignUp`. The setup wizard
  always requires a token (`SETUP_TOKEN`, or one the server generates into
  the data volume and logs at first boot) — squatters never get a free claim
  on a freshly exposed instance.
- **Optional per-user 2FA (TOTP + backup codes).** Any
  member can enroll from the account page: password-gated enrollment issues
  an authenticator secret plus 10 one-time backup codes (shown exactly once),
  and 2FA activates only after one TOTP verifies — an abandoned enrollment
  never locks anyone out. An enrolled user's password sign-in AND email-OTP
  sign-in require the code (the email-OTP path is closed by a custom hook —
  the plugin alone would let an emailed code bypass the second factor);
  Google sign-in trusts the IdP's own MFA. Machine credentials (API keys,
  OAuth tokens) never see a 2FA step. Disable is password-gated;
  enable/disable are audited; `/auth/two-factor/*` sits behind the login
  rate-limit wall.
- **Invite-acceptance email verification is honest.** Every
  invitation has two tokens: the copyable link the inviter sees, and a second
  token that exists only inside the invitation email. Accepting with the
  emailed token proves mailbox control → `emailVerified = true`; accepting
  with the copyable link never flips the flag — instead (when an email
  driver delivers) acceptance fires the verification mail so the address can
  still be proven. An address is never marked verified without proof.
- **Live authorization.** Every request re-checks the workspace membership
  row — deactivating a member instantly kills their sessions, API keys, and
  OAuth tokens, regardless of cookie/token age.
- **Workspaces are isolated from each other, on one instance too.** Any
  signed-in member can create another workspace
  ([Workspaces](../concepts/workspaces.md)); its files, members,
  invitations, keys pinned to it, audit log and export are unreadable from
  every other workspace, the instance's first one included, and a request
  that names a workspace the caller does not belong to answers the same 401
  as a workspace that does not exist. Creation is a session act only (API
  keys, OAuth tokens and MCP agents are refused), is capped per person by
  `MAX_WORKSPACES_PER_USER` (`0` closes it), and is recorded in the new
  workspace's audit log alone: a workspace is never told what its members
  do elsewhere.
- **A project is a grouping, and only a grouping.** A project
  ([Projects](../concepts/projects.md)) groups the workspace's items for the
  people in it, and nothing else: its members come from the workspace's own
  roster, a guest is refused, and a project you are not in answers `404`, never
  `403`, so its name, its roster and what it holds are not probeable. Archiving
  is read-only, not a delete. Membership is local to the instance on both
  editions; the cloud edition manages the WORKSPACE roster at Antasphere, never
  the projects inside it.
- **Fail-closed machine access.** API keys and OAuth tokens reach only the
  endpoints consciously listed in `middleware/scopes.ts`, each behind its
  scope. New endpoints are unreachable to machine credentials until opened.
  API keys can carry an optional TTL set at mint; expiry is enforced
  fail-closed at resolution (an expired key answers the same 401 as a
  revoked one) and a nightly sweep normalizes expired keys to revoked.
- **Safe serving of uploads.** Browser-renderable ACTIVE content (HTML, SVG,
  XML) is always `Content-Disposition: attachment` — user content never
  renders on the app origin. Everything carries `nosniff`; HTML we serve is
  locked behind a hash-based CSP with `frame-ancestors 'none'`.
- **Retry-safe creates.** An `Idempotency-Key` header on the create POSTs
  (API keys, invitations, workspaces, projects, project members, reset and
  change-email links) replays
  the original response instead
  of double-creating; cached responses are AES-256-GCM encrypted because
  they carry one-shot secrets.
- **Auth-surface rate limits** (login per-IP+email, OTP per-IP+email, setup,
  invitation acceptance, API-key failure wall, password reset, OAuth client
  registration and token endpoints, and a per-IP wall on `/mcp`),
  socket-derived client identity unless `TRUST_PROXY` opts into the
  rightmost `x-forwarded-for` hop behind a controlled proxy.
- **General per-principal API quota.** Every authenticated `/api/v1` request
  consumes from a bucket keyed by the AUTHENTICATED principal identity — the
  API-key id, the OAuth token subject, or the session user id — never by
  anything client-supplied, so a caller can neither rotate its own bucket
  nor fill another principal's; it is consumed before the scope gate, so
  even fail-closed 403 hammering with a valid credential is bounded.
  Defaults: `API_RATE_LIMIT_PER_MINUTE` (600 sustained) +
  `API_RATE_LIMIT_BURST` (100/s spike cap, which burns no sustained points
  when it rejects); per-plan variation hangs on
  `EntitlementService.getRequestQuota`. Buckets share the auth-limiter
  backend: Redis across replicas when `REDIS_URL` is set, per-replica memory
  otherwise, failing OPEN to the in-memory insurance limiter on a Redis
  outage (availability over throttling — authz stays fail-closed). Limited
  requests answer `429` + `Retry-After`; the handled `2xx` and `429`
  responses carry `RateLimit-*`/`X-RateLimit-*` so agents can self-throttle
  (a downstream `403` from the scope gate consumed a point but is not
  stamped). Public
  discovery, setup, and the auth surfaces keep their own walls and are never
  double-limited.
- **Secrets hygiene.** One zod env schema is the only secrets entry point;
  the auto-generated secret lands in `/data` mode 0600; pino redacts
  passwords, tokens, cookies, and connection strings. Rotating `AUTH_SECRET`
  invalidates sessions (sign in again); API keys survive it through
  versioned peppers (next item), and OAuth token signing survives it
  through the `rotate-signing-key` re-key step in the rotation procedure —
  skipping that step fails loudly at the boot preflight instead of 500ing
  in production.
- **Versioned API-key peppers.** Key secrets are stored as
  `sha256(secret + pepper)` and each row records the pepper version that
  hashed it. Version 1 is always the `AUTH_SECRET`-derived pepper (with no
  extra config the behaviour is byte-identical to a single pepper);
  `API_KEY_PEPPERS` pins or adds versions, new keys mint under the highest
  version, and resolution verifies strictly under the stored row's version —
  a version missing from the registry fails closed with the same 401 as a
  revoked key, never a fallback to another pepper.
- **Container hardening.** Non-root user, tini PID 1, read-only rootfs
  (only `/data` and `/tmp` writable), no secrets in image layers, CI image
  vulnerability scan gating every release.
- **Zero phone-home.** No telemetry, no update check. The instance talks only
  to what you configure: the mail driver (SMTP, Resend or Brevo), an S3 bucket,
  Redis, Google sign-in, an OTLP exporter (`OTEL_EXPORTER_OTLP_ENDPOINT`),
  and on the cloud edition the Antasphere hub.
- **Workspace export + account deletion.** `GET /workspace/export` streams a
  zip of the workspace record, its member roster, invitations, workspace-pinned
  API keys, its projects and their members (`projects.json`,
  `project_members.json`), its teams, their seats and their places on projects
  (`teams.json`, `team_members.json`, `project_teams.json`), the audit log
  (NDJSON), file metadata, the workspace's items (`items.json`: id, workspace,
  name, note, author, the two timestamps) and their links to projects
  (`item_projects.json`), and every live blob (invitation token hashes and API-key secret hashes never
  leave). It answers
  an admin or owner only, by session or by a key of theirs that also carries
  the opt-in `data:export` scope (never implied by `presentations:read`, or any admin
  read key would double as a whole-tenant exfiltration tool). Account deletion is
  **sessions only, never machines**: the self-service danger zone
  (password-gated) and the admin Members action; `DELETE /members/{id}` is
  unlisted in the scope allowlist and absent from the CLI — a conscious
  choice, deleting people is a human act. The cascade removes the person
  (sessions, membership, API keys, invitations they issued) while **files
  they uploaded stay with the workspace**, uploader anonymized to NULL. **Audit
  history is kept, and it is not fully anonymized:** earlier rows keep their
  action, IP and metadata with the actor link nulled, and the deletion itself is
  recorded with the erased email. The last-owner rule is **race-free**: a
  `workspace_members` trigger (in the baseline migration) makes a zero-active-owner
  end state impossible under any concurrency, and the HTTP surfaces
  serialize on a per-workspace advisory lock so a concurrent-race loser
  gets a clean `400 last_owner`.
- **Orphaned-user cleanup.** Users with ZERO workspace memberships (e.g.
  losers of the one-shot setup race: they can sign in but 401 everywhere)
  are garbage-collected by a nightly sweep once older than
  `ORPHAN_USER_RETENTION_HOURS` (default 72; 0 disables). A user with ANY
  membership row — even deactivated — is never touched; deletion runs
  through Better Auth's own cascade path and is audited as
  `user.orphan_purge` (system actor).
- **CSRF posture.** Better Auth's routes are Origin-checked: any
  cookie-bearing or fetch-metadata-bearing request is validated against the
  trusted origins, and sign-in additionally rejects a foreign `Origin`
  outright even on cookieless requests (closes the legacy-browser
  login-CSRF/session-fixation window; CLI/SDK/MCP calls carry no Origin and
  are unaffected). The fresh-session (under 24 h) no-password `/delete-user`
  window is a Better Auth default: blocked cross-site by that Origin guard
  and by SameSite=Lax, it is only self-triggerable. The custom `/api/v1`
  routes are covered by a **cross-site gate of their own**
  (`middleware/cross-site.ts`): every unsafe method under
  `/api/v1` is refused when `Sec-Fetch-Site` says `cross-site`, or when an
  `Origin` arrives that is neither the serving origin nor `PUBLIC_BASE_URL`.
  Exempt, each deliberately and each with a test: safe methods;
  `Authorization`-bearing calls (API keys and OAuth bearers are not ambient
  credentials); and the wildcard-CORS OAuth endpoints
  (`middleware/oauth-public.ts`).
- **The raw request path never reaches the log stream or a trace.** A path
  can carry a secret. The logs and the traces
  carry the MATCHED ROUTE PATTERN instead (`route-label.ts`). Pino redaction
  cannot do this job, because it keys off object properties and `path` is one
  opaque string.
- **Free text is NUL-free at the contract.** `plainText()` in
  the contract schemas refuses NUL and the invisible C0 controls on every
  user-supplied name/label (workspace, invitation and API key names, setup,
  filenames). `app.onError` maps SQLSTATE 22021/22P05 to 400 as the backstop;
  before this, a NUL surfaced as a 500 whose error log printed the statement
  and its bound parameters.
- **Request JSON is depth-capped at 100** (`middleware/json-depth.ts`).
  `JSON.parse` swallows any nesting but `JSON.stringify` is recursive and
  throws `RangeError` on the shipped `node:22-alpine` (measured on v22.23.1:
  depth 1000 fine, depth 5000 throws; host Node 25 reproduces neither).
- **The OpenAPI document is a boot-time buffer** (`api/openapi-doc.ts`), not a
  per-request generation on an unauthenticated path.
- **Authenticated JSON is `Cache-Control: no-store`**
  (`middleware/no-store.ts`); public discovery keeps its own.
- **HSTS** rides every response when `PUBLIC_BASE_URL` is https
  (`HSTS_MAX_AGE`, default 180 days, `0` disables), set-if-absent.
- **`AUTH_SECRET` must look random** (entropy floor, not just `min(32)`), and
  every URL knob is http(s)-only.
- **The login wall consumes on FAILURE, not on arrival**, so nobody can lock an
  account out by typing its address ten times. Residual, stated plainly: an
  attacker's failed guesses still drain the victim's bucket, which is inherent
  to any per-account brute-force wall.
- **Dynamic client registration has an off switch**
  (`OAUTH_DYNAMIC_CLIENT_REGISTRATION`, default `true` = unchanged behaviour).

- **The client side is treated as a target too.** `slideless files download`
  writes only the BASENAME of the server-chosen stored name, inside the
  directory the caller chose. Any content the CLI prints in human mode is
  stripped of terminal control sequences (`--json` stays byte-exact).

## Operator responsibilities

- **`/metrics` is closed by default.** It exposes route names, queue depth,
  storage bytes, and process stats, so it answers `401` until `METRICS_TOKEN`
  is set; scrapers then authenticate with `Authorization: Bearer <token>`
  (compared in constant time). `setup.sh` and the installer generate the
  token automatically — an existing install created before this change must
  add one to start scraping again.
- **The docs source is off by default.** `GET /docs-source` (the tool's own
  documentation, for the Antasphere Handbook) answers `404` until
  `DOCS_SOURCE_TOKEN` is set; the reader then sends
  `Authorization: Bearer <token>` (compared in constant time) straight to the
  container, and any request that came through a proxy (`X-Forwarded-*`,
  `Forwarded`, `Via`) answers `404` whatever it carries. Leave the key unset on
  a public instance.
- **Terminate TLS at a reverse proxy** and set `TRUST_PROXY=true` only there
  ([reverse-proxy.md](../self-hosting/reverse-proxy.md)).
- **Account recovery when `EMAIL_DRIVER=none`.** Self-service password reset
  and email change both need an email driver (the change mails a verification
  link to the new address). Without one, a workspace **owner** generates a
  one-time copyable link from the Members page instead — a reset link for
  recovery, a change-email link to move a member's address — the same no-SMTP
  pattern as invitations. The change-email link is sign-in-equivalent; hand it
  only to the member it is for. Both links are refused for any member who
  also belongs to another workspace: a `user` account
  is instance-global, so such a link would reach a workspace the minter has
  no authority over. Those people recover self-service, or through the
  operator's break-glass surface.
- **2FA lockout recovery is an operator action.** A member who loses BOTH
  the authenticator and every backup code cannot complete sign-in, and there
  is deliberately no admin "disable someone's 2FA" endpoint (it would make
  every admin a second-factor bypass). After verifying the person's identity
  out of band, the operator clears the factor through the break-glass
  recovery path below (superadmin only, audited), or deletes the account and
  re-invites. A password reset alone does NOT disable 2FA — by design.
- **Break-glass recovery is off by default.** When a workspace ends up with
  no usable owner (sole owner locked out, membership state damaged), the
  operator recovers it through audited break-glass endpoints instead of SQL
  surgery. `SUPERADMIN_EMAILS` (comma-separated) is the whole switch —
  unset/empty means the endpoints answer `403` for everyone. A caller
  qualifies only on a SESSION whose email is on the list AND verified;
  machine credentials (API keys, OAuth tokens) always fail closed. Every use
  lands a `break_glass.*` audit row behind a tight per-IP wall. Treat listed
  accounts as instance-takeover-capable: keep the list empty except while
  needed, and unset it (with a redeploy) when done.
- **Secret rotation is supported without breaking API keys or OAuth.**
  Rotating `AUTH_SECRET` invalidates sessions (users sign in again);
  existing API keys keep resolving as long as their pepper version is pinned
  in `API_KEY_PEPPERS`, and token signing keeps working when the ordered
  procedure is followed: pin version 1 to the historical secret, change
  `AUTH_SECRET`, re-key signing with
  `docker compose run --rm app node dist/index.js rotate-signing-key`, then
  start. A boot whose stored signing key no longer decrypts under the
  current secret is refused at a preflight with the remedy in the message —
  never a booted instance that 500s on every token mint.

## The rule for rendering user content

**Never render user-uploaded or user-authored markup on the app origin.**
On a single-origin self-hosted box, rendered user content plus dashboard
session cookies equals session theft. A product that must render user
content does it under a sandboxing CSP without
`allow-same-origin`, or on a separate origin entirely. The files module's
attachment-by-default policy implements this; keep it when extending.
