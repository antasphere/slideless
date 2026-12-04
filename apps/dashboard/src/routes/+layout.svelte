<script lang="ts">
  import '../app.css';
  import { onMount } from 'svelte';
  import { afterNavigate, goto, onNavigate, replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import { Toaster } from '$lib/components/ui/sonner/index.js';
  import PageGrain from '$lib/components/brand/PageGrain.svelte';
  import { createHintWatch } from '$lib/hint-watch';
  import { consumePendingNext, pendingNextStorage } from '$lib/sso';
  import { readOrgLanding, withoutOrgLanding } from '$lib/org-landing';
  import { signOutToLogin } from '$lib/session';
  import { tool } from '$lib/tool';

  let { children, data } = $props();

  // Between two gate pages the right leaf turns (app.css, GateShell). Only
  // there: inside the app a page change stays instant.
  const GATE_ROUTES = [
    'login',
    'forgot-password',
    'reset-password',
    'setup',
    'invite',
    'demo',
    'oauth',
    'no-organization',
    'suspended',
    ...tool.gateRoutes
  ];
  const GATE = new RegExp(`^/(${GATE_ROUTES.join('|')})(/|$)`);
  onNavigate((navigation) => {
    const from = navigation.from?.url.pathname ?? '';
    const to = navigation.to?.url.pathname ?? '';
    if (!document.startViewTransition || !GATE.test(from) || !GATE.test(to) || from === to) return;
    return new Promise<void>((resolve) => {
      document.startViewTransition(async () => {
        resolve();
        await navigation.complete;
      });
    });
  });

  // Return-to-origin (SL-3, decision 7): after a successful bootstrap with
  // a signed-in user, consume the pendingNext memory EXACTLY ONCE. The
  // navigation only fires from the app ROOT — that is where the journeys
  // that lost their deep link re-enter (the hub /verified CTA targets the
  // registry launchUrl = the tool origin); ordinary logins land on the
  // exact deep link via callbackURL, so their consume is a cleanup no-op —
  // and a root-only goto can never hijack an /invite or /collab landing.
  let pendingNextConsumed = false;
  $effect(() => {
    if (!data?.me || pendingNextConsumed) return;
    pendingNextConsumed = true;
    const pending = consumePendingNext(pendingNextStorage(), Date.now());
    if (pending && pending !== '/' && page.url.pathname === '/') void goto(pending);
  });

  /** Whether the `?org=` landing is to leave the address once the router has started. */
  let landingToClean = false;

  onMount(() => {
    document.getElementById('splash')?.remove();

    // SL-4 hint-watch: on bootstrap + every visibilitychange→visible
    // (throttled), a signed-in ssoOnly user whose hub hint cookie vanished
    // (logout on the hub or a sibling tool) is signed out here too. Inert
    // on oss (no auth.sso) and for operators (never ssoOnly) — see
    // $lib/hint-watch.ts for the full predicate rationale.
    const watch = createHintWatch({
      getSso: () => data?.instance?.auth?.sso ?? null,
      getMe: () => data?.me,
      getCookies: () => document.cookie,
      signOut: () => signOutToLogin()
    });
    watch.check();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') watch.check();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // The landing a hub tool card named (`?org=…`) was applied by the root
    // load: off the address once the router has started (afterNavigate
    // below), so a reload or a copied link does not re-select it
    // (PRDCT-3321). Signed-out visitors keep it — the login bounce carries
    // it to the callback.
    landingToClean = Boolean(data?.me && readOrgLanding(page.url.searchParams));

    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  });

  // The landing leaves the address once the first navigation is over. A hub
  // tool card opens the tool cold: there onMount runs while SvelteKit still
  // builds its root, and `replaceState` then rewrites the address and throws
  // in production, which left the hint-watch above unarmed (PRDCT-5732). The
  // address is read again here: the return-to-origin above may have moved
  // the app on before that navigation ended, and a page it reached carries
  // no landing. A cleanup that fails all the same leaves the address as it
  // is, nothing more.
  afterNavigate(() => {
    if (!landingToClean) return;
    landingToClean = false;
    if (!readOrgLanding(page.url.searchParams)) return;
    try {
      replaceState(withoutOrgLanding(`${page.url.pathname}${page.url.search}${page.url.hash}`), page.state);
    } catch {
      // the landing stays in the address: a reload selects its organization again, nothing more
    }
  });
</script>

<Toaster richColors />

<!-- one faint sheet of film grain over the whole app (the brand's paper) -->
<PageGrain />

{@render children()}
