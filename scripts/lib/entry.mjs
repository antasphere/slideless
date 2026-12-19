// Is this module the script Node was started on?
//
// Node gives a module its REAL path (import.meta.url) and the command line the path AS TYPED
// (process.argv[1]). A checkout reached through a symbolic link (on macOS /tmp is one, and a home or a
// projects folder may be) makes the two differ, so a check that compares them as they are answers no:
// the script does nothing and exits 0, in silence. Both sides are made real here, and every script of
// this repository asks this function (PRDCT-6562).
//
// A script that cannot import this file makes both sides real itself, in one form and no other:
// `realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))`. That is a
// TypeScript script (it cannot import the helper across its package), and a script that travels
// without the repository: a package's build script copied into the image's build stage, a plugin's
// script installed on its own. scripts/entry-checks.test.mjs accepts that form in a .ts or .mjs file.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** True when the module at `metaUrl` is the file Node was started on, whatever link the path went through. */
export function isEntry(metaUrl, started = process.argv[1]) {
  if (!started) return false;
  try {
    return realpathSync(started) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false; // a path that names no file started nothing of ours
  }
}
