// @vitest-environment jsdom
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HINT_WATCH_THROTTLE_MS } from './hint-watch';

/**
 * The root layout as a hub tool card opens it (PRDCT-5732): a COLD page load
 * of `/?org=<hub organization id>` (PRDCT-3321). SvelteKit builds its root
 * with Svelte's class wrapper, which flushes the effects inside its
 * constructor, so every onMount runs before the client's `root` is assigned
 * and before `started` is true (`@sveltejs/kit` 2.69.1,
 * `src/runtime/client/client.js`, `initialize`). In production
 * `replaceState` skips its development guard, writes the address, then calls
 * `root.$set` on that unassigned root and throws: the layout's onMount
 * stopped there, before it armed the SL-4 hint-watch, and that tab never
 * signed out after a logout on the hub.
 *
 * The harness plays the same order: the layout is mounted and flushed while
 * the router has not started (`replaceState` rewrites the address and then
 * throws, as production does), then the router starts and the navigation's
 * afterNavigate callbacks run, the way the client ends its first navigation.
 */

const kit = vi.hoisted(() => ({
  /** SvelteKit's `started`: false while the root is built, true once the first navigation is done. */
  started: false,
  /** The callbacks `afterNavigate` registered, run when the navigation ends. */
  afterNavigate: new Set<(navigation: unknown) => void>(),
  page: {
    url: new URL('http://localhost/'),
    state: {} as Record<string, unknown>
  }
}));
const replaceState = vi.hoisted(() => vi.fn());
const signOutToLogin = vi.hoisted(() => vi.fn());

vi.mock('$app/state', () => ({ page: kit.page }));
vi.mock('$app/navigation', async () => {
  const { onMount } = await import('svelte');
  return {
    replaceState,
    // SvelteKit's own registration: the callback joins the set when the component mounts
    afterNavigate: (callback: (navigation: unknown) => void) =>
      onMount(() => {
        kit.afterNavigate.add(callback);
        return () => kit.afterNavigate.delete(callback);
      }),
    onNavigate: () => {},
    goto: vi.fn()
  };
});
vi.mock('$lib/session', () => ({ signOutToLogin }));
// the layout reads the tool's gate routes alone: the tool's half is not this test's
vi.mock('$lib/tool', () => ({ tool: { gateRoutes: [] } }));
// the grain draws on a canvas, which jsdom does not have
vi.mock('$lib/components/brand/PageGrain.svelte', () => ({ default: () => {} }));

const { default: Layout } = await import('../routes/+layout.svelte');

/** What production's `replaceState` does: the address first, then `root.$set`, which throws until the root exists. */
function productionReplaceState(url: string | URL, state: Record<string, unknown>) {
  window.history.replaceState(state, '', url);
  if (!kit.started) throw new TypeError("Cannot read properties of undefined (reading '$set')");
  kit.page.url = new URL(window.location.href);
  kit.page.state = state;
}

const ORG = '3f2b8c1e-7d4a-4e6b-9a0f-1c2d3e4f5a6b';
const HINT = 'ant_sso_hint';

/** A cloud instance (hub sign-in) and a person whose only way in is the hub: the hint-watch's target. */
const SIGNED_IN = {
  instance: { auth: { sso: { hintCookieName: HINT, hintCookieDomain: 'localhost' } } },
  me: { via: 'session', ssoOnly: true, user: { id: 'u1', name: 'Ada Lovelace', email: 'ada@studio.example' } }
};
const SIGNED_OUT = { instance: SIGNED_IN.instance, me: null };

const children = createRawSnippet(() => ({ render: () => '<p data-testid="page">page</p>' }));

let clock = 0;
let component: ReturnType<typeof mount> | null = null;

/**
 * A cold load of the layout at `path`: mounted and flushed with the router
 * not started (SvelteKit's root constructor), then the router started and
 * the first navigation's afterNavigate callbacks run. `beforeEnd` plays what
 * happens between the two (a navigation that moved the app on). What the
 * mount threw is answered, never rethrown.
 */
function coldLoad(
  path: string,
  data: unknown,
  beforeEnd?: () => void
): { target: HTMLElement; thrown: unknown } {
  window.history.replaceState(null, '', path);
  kit.page.url = new URL(window.location.href);
  kit.page.state = {};
  kit.started = false;
  const target = document.body.appendChild(document.createElement('div'));
  let thrown: unknown = null;
  try {
    component = mount(Layout, { target, props: { data, children } as never });
    flushSync();
  } catch (e) {
    thrown = e;
  }
  beforeEnd?.();
  kit.started = true;
  for (const callback of [...kit.afterNavigate]) {
    callback({ type: 'enter', from: null, to: { url: kit.page.url }, willUnload: false });
  }
  return { target, thrown };
}

/** A logout on the hub or a sibling tool: the hint cookie is gone. */
function hubLogout() {
  document.cookie = `${HINT}=`;
}

/** The person comes back to the tab, past the watch's throttle. */
function tabVisibleAgain() {
  clock += HINT_WATCH_THROTTLE_MS + 1;
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  // jsdom has no media queries: the toaster asks for the colour scheme, and no query matches
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false
  })) as unknown as typeof window.matchMedia;
  clock = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  document.cookie = `${HINT}=1`;
  sessionStorage.clear();
  kit.afterNavigate.clear();
  replaceState.mockReset();
  replaceState.mockImplementation(productionReplaceState);
  signOutToLogin.mockReset();
});

afterEach(() => {
  if (component) unmount(component);
  component = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('the root layout, opened cold from a hub tool card on ?org= (PRDCT-5732)', () => {
  it('arms the hint-watch, then cleans the address once the router has started', () => {
    const { target, thrown } = coldLoad(`/?org=${ORG}`, SIGNED_IN);
    // the hint was there at boot: nobody is signed out
    expect(signOutToLogin).not.toHaveBeenCalled();
    // a logout on the hub, and the tab signs out when the person comes back to it
    hubLogout();
    tabVisibleAgain();
    expect(signOutToLogin).toHaveBeenCalledTimes(1);
    expect(thrown).toBeNull();
    expect(target.querySelector('[data-testid="page"]')).not.toBeNull();
    // the cleanup waited for the router: one call, after the start, the landing gone from the address
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState.mock.calls[0]![0]).toBe('/');
    expect(window.location.search).toBe('');
  });

  it('a hint already gone at boot signs the tab out at once', () => {
    hubLogout();
    const { thrown } = coldLoad(`/?org=${ORG}`, SIGNED_IN);
    expect(signOutToLogin).toHaveBeenCalledTimes(1);
    expect(thrown).toBeNull();
  });

  it('the other parameters and the fragment stay in the address', () => {
    coldLoad(`/settings?org=${ORG}&tab=general#top`, SIGNED_IN);
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState.mock.calls[0]![0]).toBe('/settings?tab=general#top');
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe(
      '/settings?tab=general#top'
    );
  });

  it('a cleanup that fails even once the router has started leaves the address, and the hint-watch armed', () => {
    replaceState.mockImplementation(() => {
      throw new Error('the address could not be written');
    });
    const { thrown } = coldLoad(`/?org=${ORG}`, SIGNED_IN);
    hubLogout();
    tabVisibleAgain();
    expect(signOutToLogin).toHaveBeenCalledTimes(1);
    expect(thrown).toBeNull();
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe(`?org=${ORG}`);
  });

  it('a navigation that moved the app on before the first one ended is left alone: its address carries no landing', () => {
    coldLoad(`/?org=${ORG}`, SIGNED_IN, () => {
      // the return-to-origin's goto: the first navigation to end is the one that reached the deep link
      window.history.replaceState(null, '', '/settings?tab=general');
      kit.page.url = new URL(window.location.href);
    });
    expect(replaceState).not.toHaveBeenCalled();
    expect(`${window.location.pathname}${window.location.search}`).toBe('/settings?tab=general');
  });

  it('a signed-out visitor keeps the landing: the sign-in carries it to the callback', () => {
    const { thrown } = coldLoad(`/?org=${ORG}`, SIGNED_OUT);
    expect(thrown).toBeNull();
    expect(replaceState).not.toHaveBeenCalled();
    expect(window.location.search).toBe(`?org=${ORG}`);
  });

  it('the cleanup runs once: a later navigation is never touched', () => {
    coldLoad(`/?org=${ORG}`, SIGNED_IN);
    expect(replaceState).toHaveBeenCalledTimes(1);
    window.history.replaceState(null, '', `/settings?org=${ORG}`);
    kit.page.url = new URL(window.location.href);
    for (const callback of [...kit.afterNavigate]) {
      callback({ type: 'link', from: null, to: { url: kit.page.url }, willUnload: false });
    }
    expect(replaceState).toHaveBeenCalledTimes(1);
  });
});
