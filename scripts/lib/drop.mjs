// The meaning of a `drop` entry of `.template-sync.json`, in one place, and git is the one that
// reads it: the sync (scripts/template-sync.mjs) and the fork check (scripts/check-fork.mjs) both
// hand git the same pathspec, so an entry names the same paths wherever it is read.
//
// An entry is a git glob pathspec (`:(glob)`): a folder names every file under it, `**` crosses
// folders, `*` and `?` stay in one, a backslash escapes the next character. `[` and `]` are ALWAYS
// literal characters: every SvelteKit dynamic route has brackets (`routes/invite/[token]/+page.ts`),
// and read as a class such an entry named its siblings (`routes/invite/t/+page.ts`) too (verifier,
// pilots, X1). A matcher of our own read a folder entry as one path and deleted the tool's copies
// (verifier, round 6, F2): where git cannot be handed the tree itself (a staged deletion, the
// template's file list), the paths are put in a throwaway index and git still answers.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The glob git reads for an entry: its brackets escaped, so git matches them as themselves. */
export function dropGlob(entry) {
  return entry.replace(/[[\]]/g, '\\$&');
}

/** The pathspec git takes for an entry (`git ls-files -- <pathspec>`). */
export function dropPathspec(entry) {
  return `:(glob)${dropGlob(entry)}`;
}

/** `fn(env)` with GIT_INDEX_FILE naming a throwaway index of `paths`, inside the repository at `cwd`. */
function withIndex(cwd, paths, fn) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'template-drop-')));
  const env = { ...process.env, GIT_INDEX_FILE: join(dir, 'index'), LC_ALL: 'C' };
  try {
    // Every path points at the empty blob: git matches names, never contents (nothing is written).
    const blob = execFileSync('git', ['hash-object', '--stdin'], { cwd, input: '' }).toString().trim();
    execFileSync('git', ['update-index', '-z', '--add', '--index-info'], {
      cwd,
      env,
      input: [...new Set(paths)].map((path) => `100644 ${blob}\t${path}\0`).join(''),
      maxBuffer: 256 * 1024 * 1024
    });
    return fn(env);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The paths of `paths` that any of `entries` names, as git reads the entries (a Set). */
export function matchDrop(cwd, entries, paths) {
  if (entries.length === 0 || paths.length === 0) return new Set();
  return withIndex(
    cwd,
    paths,
    (env) =>
      new Set(
        execFileSync('git', ['ls-files', '-z', '--', ...entries.map(dropPathspec)], {
          cwd,
          env,
          maxBuffer: 256 * 1024 * 1024
        })
          .toString()
          .split('\0')
          .filter(Boolean)
      )
  );
}

/** The entries that name none of `paths`, as git reads them. */
export function unmatchedEntries(cwd, entries, paths) {
  if (entries.length === 0) return [];
  if (paths.length === 0) return [...entries];
  return withIndex(cwd, paths, (env) =>
    entries.filter(
      (entry) =>
        execFileSync('git', ['ls-files', '-z', '--', dropPathspec(entry)], {
          cwd,
          env,
          maxBuffer: 256 * 1024 * 1024
        })
          .toString()
          .trim() === ''
    )
  );
}
