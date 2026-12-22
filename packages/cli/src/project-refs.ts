import { isProjectSlug, isUuidShaped } from '@antasphere/chassis-contract';
import { CliApiRefusal, CliUsageError } from '@antasphere/chassis-cli';
import { PlatformApiError } from '@slideless/sdk';
import type { Presentation } from '@slideless/contract';
import type { CliContext } from './cli.js';

/**
 * How a project is NAMED on this command line (chassis 2.3.0, PRDCT-6938): its
 * slug, the name the whole workspace knows it by, or its id. The server reads
 * either in the same place, so a listing or an unlink sends what was typed.
 *
 * Putting a deck IN a project does one thing more: a project's team can exist
 * at the Antasphere account site before Slideless holds a project for it, and
 * the first deck is what makes it. That act is the server's `ensure`, for
 * whoever sits in the team; nothing below ever creates a project any other way.
 */

/** The reference as typed, refused here when it can name nothing (a project's NAME is the usual slip). */
export function parseProjectRef(value: string): string {
  if (isUuidShaped(value) || isProjectSlug(value)) return value;
  throw new CliUsageError(
    `"${value}" is neither a project's slug nor its id. A slug is lowercase letters, digits and single hyphens (\`slideless projects list\` shows both).`
  );
}

/** Whether the reference is a slug (else it is an id: `parseProjectRef` let nothing else through). */
export const isSlugRef = (ref: string): boolean => !isUuidShaped(ref);

/** An instance older than the slugs answers a slug with a refusal of its shape; the sentence says what to do. */
const olderInstance = (ref: string, status: number) =>
  new CliApiRefusal(
    `This instance does not name projects by slug yet, so "${ref}" says nothing to it. Name the project by its id (\`slideless projects list\`).`,
    status
  );

/** True when the refusal is an older instance's: it asked for an id where a slug was sent. */
export function isOlderInstance(e: PlatformApiError, ref: string | undefined): boolean {
  return ref !== undefined && isSlugRef(ref) && e.code === 'validation_error';
}

export function refuseOlderInstance(e: PlatformApiError, ref: string): never {
  throw olderInstance(ref, e.status);
}

/** The 404 of a slug, which must not tell its reasons apart, so the sentence names them all. */
export const noSuchSlug = (slug: string): string =>
  `No project "${slug}" for you here. Either nothing has that slug, or you are not in the project (its people are the ones of its team on the Antasphere account site), or it has no slug yet and answers to its id (\`slideless projects list\`).`;

/**
 * The id of the project a slug names, made on the spot when only its team
 * exists. A refusal is a sentence.
 */
export async function ensuredProjectId(ctx: CliContext, slug: string): Promise<string> {
  try {
    return (await ctx.client.ensureProject(slug)).project.id;
  } catch (e) {
    if (e instanceof PlatformApiError) {
      if (e.code === 'not_found') throw new CliApiRefusal(noSuchSlug(slug), e.status);
      // No such route there: the allowlist of an older instance refuses the path itself.
      if (e.code === 'endpoint_not_allowed') throw olderInstance(slug, e.status);
    }
    throw e;
  }
}

/**
 * Link a deck by the reference typed. The link is asked FIRST, so the deck's
 * own refusals (not yours to read, not yours to place) come before anything
 * is made for it; only a slug that names nothing the caller reads goes
 * through `ensure`, and the link is asked again with the id it answered.
 */
export async function linkByRef(
  ctx: CliContext,
  deckId: string,
  ref: string
): Promise<{ presentation: Presentation; projectId: string }> {
  try {
    const presentation = await ctx.client.linkPresentationProject(deckId, ref);
    const named = (Array.isArray(presentation.projects) ? presentation.projects : []).find(
      (p) => p.slug === ref
    );
    return { presentation, projectId: named?.id ?? ref };
  } catch (e) {
    if (!(e instanceof PlatformApiError) || !isSlugRef(ref)) throw e;
    if (isOlderInstance(e, ref)) return refuseOlderInstance(e, ref);
    if (e.code !== 'project_not_found') throw e;
  }
  const projectId = await ensuredProjectId(ctx, ref);
  return { presentation: await ctx.client.linkPresentationProject(deckId, projectId), projectId };
}
