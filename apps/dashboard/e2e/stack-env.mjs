import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..', '..');
// Named for the tool: two tools' suites run on one machine at once (a wave's
// lanes) would take each other's containers over under one shared name.
// Overridable, like the port, to run two suites of the SAME tool side by side.
export const COMPOSE_PROJECT = process.env.PW_SMOKE_PROJECT ?? 'pw-smoke-slideless';
// Overridable so the e2e can run beside another instance of the product
// (or the dev stack) already holding the default host port.
export const APP_PORT = process.env.PW_SMOKE_PORT ?? '3100';

export const composeArgs = [
  'compose',
  '-p',
  COMPOSE_PROJECT,
  '-f',
  path.join(REPO_ROOT, 'docker-compose.yml')
];

/** Compose env: isolated image tag, host port, and throwaway credentials. */
export function stackEnv() {
  return {
    ...process.env,
    APP_IMAGE: 'slideless:pw-smoke',
    APP_PORT,
    PUBLIC_BASE_URL: `http://localhost:${APP_PORT}`,
    POSTGRES_PASSWORD: process.env.PW_SMOKE_PG_PASSWORD ?? randomBytes(16).toString('hex'),
    AUTH_SECRET: '',
    // The runner mints this in playwright.config.ts; the smoke presents it.
    SETUP_TOKEN: process.env.PW_SMOKE_SETUP_TOKEN ?? '',
    EMAIL_DRIVER: 'none'
  };
}
