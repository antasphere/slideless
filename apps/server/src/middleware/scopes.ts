import { IDENTITY, type Scope } from '@slideless/contract';
import { createScopeAllowlist, type ScopeRule } from '@antasphere/chassis-server/middleware';

/**
 * The tool's half of the fail-closed endpoint allowlist for machine
 * principals. The mechanism and the rules of the generic endpoints (`/me`,
 * `/files`, `DELETE /cli/auth/key`, `/workspace/export`) live in
 * `@antasphere/chassis-server/middleware`; this file owns the scope NAMES and
 * the item rules, and exports the composed `requiredScopeFor` — chassis rules
 * first, then the rules below, `null` (403) when nothing matched.
 */
export type { Scope };

/** The four scope names, spelled ONCE in the tool's identity (`packages/contract/src/identity.ts`). */
const { read: READ, write: WRITE, dataExport: DATA_EXPORT, webhooks: WEBHOOKS } = IDENTITY.scopes;

/**
 * Products rename presentations:read / presentations:write to their domain's scopes in the
 * tool's identity, and in the consent page copy.
 */
export const OAUTH_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  READ,
  WRITE,
  // Full-workspace export download — a deliberate opt-in, never implied by
  // presentations:read (see the chassis allowlist rules).
  DATA_EXPORT,
  // The workspace's webhook endpoints (chassis 1.2.0): a standing read of the
  // workspace to a URL, its own scope, owner or admin on top (the chassis rule).
  WEBHOOKS
] as const;

/**
 * The CLI key's fixed grant — the agent surface, never data:export; the
 * webhooks scope rides it like read and write (Romain, 13 October 2026), so
 * `<bin> webhooks …` works on a `login` key.
 */
export const CLI_KEY_SCOPES = [READ, WRITE, WEBHOOKS] as const;

const itemRules: ReadonlyArray<ScopeRule<Scope>> = [
  // The item domain: the primary agent surface. Covers the whole /items
  // tree. Reads → presentations:read, mutations → presentations:write. (Per-route
  // authorization still applies on top: the scope opens the door, the
  // handler's own checks rule.)
  (path, _method, isRead) => {
    if (path === '/api/v1/items' || path.startsWith('/api/v1/items/')) {
      return isRead ? READ : WRITE;
    }
    return null;
  }
  // Anything NOT listed here or beside the chassis rules is fail-closed (403)
  // for keys and tokens: a new surface stays shut to machine credentials until
  // it is opened by a rule. (The generic unlisted surfaces — /sso/logout,
  // POST /workspaces, /me/onboarding/dismiss — are recorded beside the chassis
  // rules.)
];

export const requiredScopeFor = createScopeAllowlist<Scope>({
  read: READ,
  write: WRITE,
  dataExport: DATA_EXPORT,
  // The chassis's `/webhooks` family opens under this scope (the catalog read
  // stays under presentations:read); without it no machine reaches the family at all.
  webhooks: WEBHOOKS,
  rules: itemRules
});
