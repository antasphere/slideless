import {
  buildEnvSchema,
  parseEnv as parseChassisEnv,
  type EnvExtension,
  type EnvOptions,
  type ToolEnv
} from '@antasphere/chassis-server/env';
import { INTRINSIC_VERSION } from './version.js';

export { hubConfig, type HubConfig } from '@antasphere/chassis-server/env';

/**
 * The tool's environment: the chassis schema (every generic key, declared in
 * `@antasphere/chassis-server/env`) plus the tool's own keys below. The docs
 * env reference is generated from the MERGED schema, so each tool key also
 * says which chassis key it follows.
 *
 * The template declares none: the Apps page's `APPS_FILE` moved to the chassis
 * with the page itself (chassis 1.5.0, PRDCT-3493). To add one: declare it here
 * with its doc comment (the zod helpers `numeric`, `httpUrl`, `blankToUndefined`,
 * `optionalString` come from `@antasphere/chassis-server/env`), place it with
 * `after`, add a `refine` for a cross-key check, then run
 * `pnpm --filter @slideless/server docs:env`.
 */
const toolEnvShape = {};

export type ToolEnvShape = typeof toolEnvShape;

/** The env slot of the tool definition (tool.ts): the tool's keys, their placement, their cross-key check. */
export const toolEnvExtension: EnvExtension<ToolEnvShape> = {
  shape: toolEnvShape,
  // Where each tool key sits in the merged schema (and so in the reference), e.g. `{ MY_KEY: 'MAX_FILE_SIZE_MB' }`.
  after: {}
};

const envOptions: EnvOptions<ToolEnvShape> = {
  version: INTRINSIC_VERSION,
  extension: toolEnvExtension
};

export const envSchema = buildEnvSchema(envOptions);

export type Env = ToolEnv<ToolEnvShape>;

export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  return parseChassisEnv(source, envOptions);
}
