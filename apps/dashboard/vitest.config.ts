import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vitest/config';

/**
 * SvelteKit's `$app/*` modules exist under its Vite plugin alone, which the
 * tests never load. A test whose modules import one mocks it
 * (`vi.mock('$app/state', …)`); each resolves here to an empty module of its
 * own, so a test in the browser environment (`@vitest-environment jsdom`,
 * which mounts a page) can transform a page that imports them. The node
 * environment never needed it: it leaves an unresolved import to the mock.
 */
const appModules: Plugin = {
  name: 'app-modules-for-tests',
  enforce: 'pre',
  resolveId: (id) => (id.startsWith('$app/') ? `\0${id}` : null),
  load: (id) => (id.startsWith('\0$app/') ? 'export {};' : null)
};

// Unit tests only — e2e/ belongs to Playwright (pnpm test:e2e). The svelte
// plugin + browser condition compile the `.svelte.ts` runes modules; the
// $lib alias mirrors SvelteKit's (plain vitest doesn't know it).
// pipeline.test.ts holds the order of the dashboard's own tasks (PRDCT-5175).
export default defineConfig({
  plugins: [svelte(), appModules],
  resolve: {
    conditions: ['browser'],
    alias: { $lib: fileURLToPath(new URL('./src/lib', import.meta.url)) }
  },
  test: {
    include: ['src/**/*.{test,spec}.{js,ts}', 'pipeline.test.ts'],
    passWithNoTests: true
  }
});
