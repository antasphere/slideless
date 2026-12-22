import type { MessageKey } from '$lib/i18n';

/**
 * What an answer of the projects API refused, read off the thrown error
 * (PRDCT-2582): the SDK's `PlatformApiError` carries a `status` and a `code`.
 * Read by shape, so a page never imports the SDK's class for one field.
 */
export function errorStatus(e: unknown): number | null {
  const status = (e as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : null;
}

export function errorCode(e: unknown): string | null {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
}

/** A project nobody may read here answers 404, to a stranger and to a non-member alike. */
export const isNotFound = (e: unknown) => errorStatus(e) === 404;

/**
 * The words of the three refusals a project's slug and its team bring (chassis
 * 2.3.0), read off the error's code: another project holds the slug (409
 * `slug_taken`), a member may not write a slug in a workspace the hub manages
 * (403 `slug_restricted`), the project is bound to its team and its slug and
 * that team's entry are the account site's (403 `managed_by_hub`). Null for
 * any other code: the server's own words stand.
 */
export function projectRefusalKey(code: string | null): MessageKey | null {
  switch (code) {
    case 'slug_taken':
      return 'projects.refusedSlugTaken';
    case 'slug_restricted':
      return 'projects.refusedSlugRestricted';
    case 'managed_by_hub':
      return 'projects.refusedManagedByHub';
    default:
      return null;
  }
}
