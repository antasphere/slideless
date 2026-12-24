import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { startCollabSignIn } from './collab-sign-in';

describe('startCollabSignIn', () => {
  it('starts the antasphere sign-in and comes back to the invitation, refused or not', async () => {
    const calls: unknown[] = [];
    await startCollabSignIn(async (options) => {
      calls.push(options);
      return {};
    }, 'tok_1-a');
    expect(calls).toEqual([
      { provider: 'antasphere', callbackURL: '/collab/tok_1-a', errorCallbackURL: '/collab/tok_1-a' }
    ]);
  });

  it('hands the refusal back to the page, which words it', async () => {
    const refused = { error: { message: 'Provider not found' } };
    expect(await startCollabSignIn(async () => refused, 'tok_1-a')).toBe(refused);
  });

  it('is the one way the invitation page starts it, with the token of its own address', () => {
    const page = readFileSync(new URL('../../routes/collab/[token]/+page.svelte', import.meta.url), 'utf8');
    expect(page).toMatch(
      /startCollabSignIn\(\s*\(options\) => authClient\.signIn\.social\(options\),\s*token\s*\)/
    );
    expect(page.match(/signIn\.social/g)).toHaveLength(1);
  });
});
