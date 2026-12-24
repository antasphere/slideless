import type { StartOauth2 } from '$lib/workspace-create';

/**
 * "Sign in with Antasphere" from a deck invitation: through the account site
 * and back to THIS invitation, whichever way the sign-in ends. The claim
 * finishes on that page, so any other return address leaves the person signed
 * in with the deck unclaimed. The answer is handed back as it came: the page
 * words the refusal.
 */
export async function startCollabSignIn<R extends Awaited<ReturnType<StartOauth2>>>(
  signIn: (options: Parameters<StartOauth2>[0]) => Promise<R>,
  token: string
): Promise<R> {
  const invitation = `/collab/${token}`;
  return signIn({ provider: 'antasphere', callbackURL: invitation, errorCallbackURL: invitation });
}
