#!/usr/bin/env node
// The fork check. A tool made from the template is a FORK of it: every later change of the
// template reaches the tool by a sync pull request (TEMPLATE-SYNC.md), so the tool keeps no copy
// record of the template's files and runs no guard against one. What can still go wrong is the
// link itself, and this script says so before a merge makes it worse:
//
//   node scripts/check-fork.mjs        (pnpm fork:check)
//
// - In the template (a tree that still holds a file of TEMPLATE_ONLY_FILES): nothing to check, exit 0.
// - In a tool with no `.template-sync.json`: not joined yet, exit 0. Its first sync pull request
//   joins it, and the record arrives with it. Unless its history holds a carrier commit: then it is
//   a joined tool that lost its record, exit 1 (restore the file from git).
// - In a joined tool, exit 1 naming each failure:
//   - the record does not have its shape (the script that writes it is the template's
//     `scripts/template-sync.mjs`, and a hand edit of anything but `drop`, `unresolved`, and a
//     tool's own `rewrite` and `messages` (scripts/lib/rewrite.mjs) breaks the next sync), or a `drop` entry names every tracked file, read the way the sync reads it
//     (every later sync would take nothing, in silence);
//   - the record's `unresolved` names a path: a conflict the runner could not commit as markers (a
//     workflow file, a file the template deleted and the tool changed) kept the tool's version and
//     waits for a person, who removes the entry once the file is resolved;
//   - a template-only file is still in the tree (every sync removes them, a copy the tool made by
//     hand included: one left was put back by hand), or the root package.json still holds a command
//     only the template carries, or one that runs such a file (its script left: it fails where run).
//     Not in a fork whose record says `"carrier": "neutral"` (scripts/lib/rewrite.mjs): a template
//     itself, it keeps what a template carries and makes tools or products in its turn;
//   - scripts/instantiate.mjs cannot be loaded (conflict markers a sync left in it): named as such,
//     never a SyntaxError, and the template-only lists it holds are not checked;
//   - a tracked text file holds a conflict marker, the base section of a three-way conflict included
//     (the runner commits the conflicts it cannot settle as markers: one merged as it is breaks the tool);
//   - no ancestor of HEAD is the carrier commit of the record's `synced` (the sign of a squashed
//     sync pull request: the next sync would bring the same changes again, as conflicts).
//     In a shallow clone that history is not there, and the line says the check was skipped.
//
// - Everywhere, the template and every tool alike, exit 1 naming the file and line (never the text) of
//   each sign-in written under apps/dashboard/e2e/: a string literal passed to the fill
//   of a Password field, or the e-mail address of a person. The screenshot helpers read the owner's
//   sign-in from OWNER_EMAIL and OWNER_PASSWORD; an address at example.com, example.org, example.net or
//   a .test, .example, .invalid or .localhost domain, a role mailbox, or the `git` account of an SSH
//   remote (git@github.com:owner/repo), names no person.
//
// Exit 2 when the check itself cannot run (no git, not a repository).
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dropPathspec } from './lib/drop.mjs';
import { isEntry } from './lib/entry.mjs';
import { carrierProblems, messagesProblems, rewriteProblems } from './lib/rewrite.mjs';

// The template's lists, read from this tree's scripts/instantiate.mjs. A sync whose conflicts were
// committed as markers can leave markers in that very file: imported as it is, the check would end
// on a SyntaxError instead of its own findings (verifier, round 5, R5-4). The import is tried, and
// a file that cannot be read is one more finding, with empty lists for the rest of the check.
let TEMPLATE_ONLY_FILES = [];
let TEMPLATE_ONLY_SCRIPTS = [];
let instantiateProblem = null;
try {
  ({ TEMPLATE_ONLY_FILES = [], TEMPLATE_ONLY_SCRIPTS = [] } = await import('./instantiate.mjs'));
} catch (error) {
  const file = join(dirname(fileURLToPath(import.meta.url)), 'instantiate.mjs');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  instantiateProblem = /^(<<<<<<<|>>>>>>>|\|\|\|\|\|\|\|)( |$)/m.test(text)
    ? 'scripts/instantiate.mjs holds conflict markers: resolve them (the fork check reads the template-only lists from it)'
    : `scripts/instantiate.mjs cannot be loaded (${error.message.split('\n')[0]}): the template-only lists are not checked`;
}

const root = process.env.FORK_CHECK_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..');

export const RECORD = '.template-sync.json';
// The carrier's commits are made under this fixed identity (author AND committer) by the sync, so
// two machines make the same commit from the same inputs. A squash commit repeats the carrier's
// trailer in its message (it lists every commit of the pull request) under the person's name, and a
// rebase merge replays the carrier commits under GitHub's committer: only the carrier commit itself
// has both, so both are what tells it from a copy that only quotes it.
export const CARRIER_AUTHOR = 'tool-template@antasphere.com';
// Files that spell a conflict marker on purpose: this script, and the sync's test that writes them.
const MARKER_EXEMPT = ['scripts/check-fork.mjs', 'scripts/template-sync.test.mjs'];

const SHA = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const KEYS = ['template', 'base', 'birth', 'synced', 'rewrite', 'messages', 'carrier', 'drop', 'unresolved'];
function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

/** The tracked files a list of `drop` entries names, the way the sync reads them (scripts/lib/drop.mjs). */
function trackedUnder(entries) {
  return git(['ls-files', '-z', '--', ...entries.map(dropPathspec)])
    .split('\0')
    .filter(Boolean);
}

// The problems of the `drop` entries, judged by what they name, never by how they are spelled: an
// entry that names every tracked file of this tree (`**`, `**/*`, `**/?*`, `.`) would make every
// later sync take nothing, in silence, and an entry git cannot read stops the next sync.
export function dropProblems(drop) {
  const all = trackedUnder(['**']).length;
  const problems = [];
  for (const entry of drop) {
    let named;
    try {
      named = trackedUnder([entry]).length;
    } catch {
      problems.push(`${RECORD}: "drop" holds "${entry}", which git does not read as a glob pathspec`);
      continue;
    }
    if (all > 0 && named === all)
      problems.push(
        `${RECORD}: "drop" holds "${entry}", which names every file of this tree: every later sync would take nothing`
      );
  }
  return problems;
}

/**
 * The commands of the root package.json that only the template carries, or that run a file only
 * the template carries: their scripts left the tool, so each one fails where it is run (CI first).
 */
export function commandProblems(pkg) {
  const scripts = pkg && typeof pkg.scripts === 'object' && pkg.scripts !== null ? pkg.scripts : {};
  const problems = [];
  for (const [key, command] of Object.entries(scripts)) {
    const file = TEMPLATE_ONLY_FILES.find((path) => typeof command === 'string' && command.includes(path));
    if (TEMPLATE_ONLY_SCRIPTS.includes(key) || file)
      problems.push(
        `package.json: the command "${key}" is the template's (${file ? `it runs ${file}, ` : ''}only the template carries it): remove it`
      );
  }
  return problems;
}

/** What is wrong with the shape of a parsed record, one sentence per problem (none: an empty list). */
export function recordProblems(record) {
  if (record === null || typeof record !== 'object' || Array.isArray(record))
    return [`${RECORD} is not a JSON object`];
  const problems = [];
  const extra = Object.keys(record).filter((key) => !KEYS.includes(key));
  if (extra.length) problems.push(`${RECORD} has keys the sync does not write: ${extra.join(', ')}`);
  if (typeof record.template !== 'string' || !REPO.test(record.template))
    problems.push(`${RECORD}: "template" is not an owner/name repository`);
  if (typeof record.base !== 'string' || record.base.trim() === '' || /\s/.test(record.base))
    problems.push(`${RECORD}: "base" is not a branch name`);
  for (const key of ['birth', 'synced']) {
    if (typeof record[key] !== 'string' || !SHA.test(record[key]))
      problems.push(`${RECORD}: "${key}" is not a full 40-character commit sha`);
  }
  if (
    !Array.isArray(record.drop) ||
    record.drop.some((path) => typeof path !== 'string' || path.trim() === '')
  )
    problems.push(`${RECORD}: "drop" is not a list of paths`);
  if (
    record.unresolved !== undefined &&
    (!Array.isArray(record.unresolved) ||
      record.unresolved.some((path) => typeof path !== 'string' || path.trim() === ''))
  )
    problems.push(`${RECORD}: "unresolved" is not a list of paths`);
  for (const problem of [
    ...rewriteProblems(record.rewrite),
    ...messagesProblems(record.messages),
    ...carrierProblems(record.carrier)
  ])
    problems.push(`${RECORD}: ${problem}`);
  return problems;
}

/** The tracked text files holding a line that starts a conflict marker, as `file:line` (none: an empty list). */
function markers() {
  const excludes = MARKER_EXEMPT.map((file) => `:(exclude)${file}`);
  try {
    // -I: a binary file is never read. The pattern is built so that no line of this file is one.
    const out = git([
      'grep',
      '-n',
      '-I',
      '-E',
      '-e',
      // The two ends of a conflict, and the base section of a three-way one (zdiff3): a person who
      // removed the ends by hand may leave that section behind.
      `^(${'<'.repeat(7)}|[|]{7}|${'>'.repeat(7)}) `,
      '--',
      '.',
      ...excludes
    ]);
    return out
      .split('\n')
      .filter(Boolean)
      .map((line) => /^([^:]*:\d+):/.exec(line)?.[1] ?? line);
  } catch (error) {
    if (error.status === 1) return []; // 1 is git grep's "nothing found"
    throw error;
  }
}

/** Any carrier commit among the ancestors of HEAD (none, or no commit at all: undefined). */
function anyCarrierInHistory() {
  try {
    git(['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  } catch (error) {
    if (error.status === 1) return undefined; // a repository with no commit yet
    throw error;
  }
  const out = git([
    'log',
    '-1',
    '--no-merges',
    '--format=%H',
    `--author=${CARRIER_AUTHOR}`,
    `--committer=${CARRIER_AUTHOR}`,
    '-E',
    '--grep=^Template-Commit: [0-9a-f]{40}$',
    'HEAD'
  ]).trim();
  return out || undefined;
}

/** The carrier commit of `synced` among the ancestors of HEAD, or undefined. */
function carrierInHistory(synced) {
  const out = git([
    'log',
    '-1',
    '--no-merges',
    '--format=%H',
    `--author=${CARRIER_AUTHOR}`,
    `--committer=${CARRIER_AUTHOR}`,
    '-F',
    `--grep=Template-Commit: ${synced}`,
    'HEAD'
  ]).trim();
  return out || undefined;
}

// The sign-in a file under apps/dashboard/e2e/ must never write. A screenshot helper
// once signed in with a person's address and a password as string literals, and the template carries
// every file to every tool and product made from it. Read the way a person reads the line, not parsed:
// the field is the chain the fill is called on (its lines up to the statement's first), or the
// declaration of the one name it is called on; the argument is read to its closing parenthesis.
export const SIGN_IN_DIR = 'apps/dashboard/e2e/';
const ROLE_MAILBOXES = ['noreply', 'no-reply', 'hello', 'support', 'security', 'contact', 'team'];
// The account of a git remote over SSH (`git@github.com:owner/repo.git`, `ssh://git@host/…`): every
// git host serves it, and no person reads mail there.
const SSH_REMOTE_ACCOUNT = 'git';
// The domains reserved for examples and tests (RFC 2606, RFC 6761): no person reads mail there.
const NO_PERSON_DOMAIN = /(^|\.)example\.(com|org|net)$|\.(test|example|invalid|localhost)$/i;
const ADDRESS = /(?<![\w.%+-])([\w.%+-]+)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})(?![\w-])/g;
const PASSWORD_FIELD = /password/i;

/** The text of the argument of a call whose open parenthesis ends at `start`, strings skipped. */
function argumentAt(text, start) {
  let depth = 1;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
    } else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return text.slice(start, i);
  }
  return text.slice(start);
}

/** Whether an argument holds a string literal that is not empty (a template literal's `${}` left out). */
function holdsLiteral(argument) {
  for (const m of argument.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
    const body = m[1] === '`' ? m[2].replace(/\$\{[^}]*\}/g, '') : m[2];
    if (body !== '') return true;
  }
  return false;
}

/**
 * The sign-in written in one file's text: `{ line, kind }` per hit, never the text. `kind` is
 * 'password' (a string literal passed to the fill of a Password field) or 'address' (a person's).
 */
export function signInHits(text) {
  const lines = text.split('\n');
  const lineOf = (index) => text.slice(0, index).split('\n').length;
  const hits = [];
  for (const m of text.matchAll(/\.fill\(/g)) {
    const line = lineOf(m.index);
    // The chain: this line up to the fill, and the lines above while this one continues them.
    let receiver = lines[line - 1].slice(0, m.index - text.lastIndexOf('\n', m.index - 1) - 1);
    for (let k = line - 1; k > 0 && /^\s*\./.test(lines[k]); k--) receiver = `${lines[k - 1]}\n${receiver}`;
    const named = /(?:^|[^\w.$])([A-Za-z_$][\w$]*)\s*$/.exec(receiver)?.[1];
    const declared = named
      ? new RegExp(`\\b(?:const|let|var)\\s+${named.replace(/\$/g, '\\$')}\\s*=([^;]*)`).exec(text)?.[1]
      : undefined;
    if (!PASSWORD_FIELD.test(receiver) && !PASSWORD_FIELD.test(declared ?? '')) continue;
    if (holdsLiteral(argumentAt(text, m.index + m[0].length))) hits.push({ line, kind: 'password' });
  }
  for (const m of text.matchAll(ADDRESS)) {
    const local = m[1].toLowerCase();
    if (ROLE_MAILBOXES.includes(local) || local === SSH_REMOTE_ACCOUNT || NO_PERSON_DOMAIN.test(m[2]))
      continue;
    hits.push({ line: lineOf(m.index), kind: 'address' });
  }
  return hits.sort((a, b) => a.line - b.line);
}

const SIGN_IN_SAYS = {
  password:
    'a string literal is passed to the fill of a Password field: read the password from the environment (OWNER_PASSWORD), never write it in the file',
  address:
    "a person's e-mail address is written here: read it from the environment (OWNER_EMAIL), or use one at example.com"
};

/** The sign-in problems of the tracked files under apps/dashboard/e2e/, as `file:line: what` (none: an empty list). */
export function signInProblems() {
  const problems = [];
  const files = git(['ls-files', '-z', '--', SIGN_IN_DIR]).split('\0').filter(Boolean);
  for (const file of files) {
    const abs = join(root, file);
    if (!existsSync(abs) || lstatSync(abs).isSymbolicLink()) continue;
    const buffer = readFileSync(abs);
    if (buffer.subarray(0, 8000).includes(0)) continue; // a binary file is never read
    for (const { line, kind } of signInHits(buffer.toString('utf8')))
      problems.push(`${file}:${line}: ${SIGN_IN_SAYS[kind]}`);
  }
  return problems;
}

/** The sign-in problems said on their own, where the rest of the check has nothing to say: exit 1. */
function signInFailure(problems) {
  console.error(
    `fork: ${problems.length} problem(s) with a sign-in written under ${SIGN_IN_DIR}:\n  ${problems.join('\n  ')}`
  );
  return 1;
}

export function main() {
  const recordPath = join(root, RECORD);
  // The sign-in gate holds in the template and in every tool, joined or not.
  const signIn = signInProblems();
  // The record first: a joined tool that still holds a template-only file is a failure below,
  // never a tree read as the template.
  if (instantiateProblem && !existsSync(recordPath)) {
    // Without the lists, the template could not be told from a tool not joined yet.
    const all = [instantiateProblem, ...signIn];
    console.error(`fork: ${all.length} problem(s):\n  ${all.join('\n  ')}`);
    return 1;
  }
  if (!existsSync(recordPath)) {
    // A carrier commit in the history means the tool was joined: the record was deleted, not never written.
    const carrier = anyCarrierInHistory();
    if (carrier) {
      console.error(
        `fork: ${RECORD} is missing, but the history holds a carrier commit of the tool template (${carrier.slice(0, 7)}): ` +
          `this tool is joined and lost its record. Restore it from git (git log --diff-filter=D -- ${RECORD} names the ` +
          `commit that deleted it; git checkout <that commit>~1 -- ${RECORD}).`
      );
      return 1;
    }
    if (signIn.length) return signInFailure(signIn);
    if (TEMPLATE_ONLY_FILES.some((file) => existsSync(join(root, file)))) {
      console.log('fork: this is the template: nothing to check');
    } else {
      console.log('fork: not joined to the tool template yet: its first sync pull request joins it');
    }
    return 0;
  }

  const problems = [...(instantiateProblem ? [instantiateProblem] : []), ...signIn];
  let record;
  try {
    record = JSON.parse(readFileSync(recordPath, 'utf8'));
  } catch (error) {
    problems.push(`${RECORD} is not valid JSON (${error.message})`);
  }
  if (record !== undefined) problems.push(...recordProblems(record));
  if (record && Array.isArray(record.drop) && record.drop.every((entry) => typeof entry === 'string'))
    problems.push(...dropProblems(record.drop));

  if (record && Array.isArray(record.unresolved))
    for (const path of record.unresolved)
      problems.push(
        `${path}: a conflict of the last sync was left for a person: resolve it, then remove it from "unresolved" in ${RECORD}`
      );

  // A fork made from the neutral tree is a template itself: what only a template carries is its own.
  const templateFork = record?.carrier === 'neutral';
  for (const file of templateFork ? [] : TEMPLATE_ONLY_FILES) {
    if (existsSync(join(root, file)))
      problems.push(`${file}: only the template carries this file, and the sync removes it from a tool`);
  }

  const pkgPath = join(root, 'package.json');
  if (existsSync(pkgPath) && !templateFork) {
    try {
      problems.push(...commandProblems(JSON.parse(readFileSync(pkgPath, 'utf8'))));
    } catch (error) {
      problems.push(`package.json is not valid JSON (${error.message})`);
    }
  }

  for (const where of markers()) problems.push(`${where}: a conflict marker, left by a sync or a merge`);

  let history;
  if (git(['rev-parse', '--is-shallow-repository']).trim() === 'true') {
    history = 'the history check is skipped: this is a shallow clone';
  } else if (record && typeof record.synced === 'string' && SHA.test(record.synced)) {
    if (carrierInHistory(record.synced)) {
      history = 'the carrier commit of the last sync is in the history';
    } else {
      problems.push(
        `no ancestor of HEAD is the carrier commit of the template at ${record.synced.slice(0, 7)} (the record's "synced"): ` +
          'the last sync pull request was squashed or rebased, not merged with a merge commit. Run the next sync ' +
          '(node scripts/template-sync.mjs sync --tool <this checkout>, from a template checkout): it repairs the link ' +
          'and says so in its pull request.'
      );
    }
  }

  if (problems.length) {
    console.error(
      `fork: ${problems.length} problem(s) with the link to the tool template:\n  ${problems.join('\n  ')}`
    );
    return 1;
  }
  console.log(
    `fork: joined to ${record.template}, synced at ${record.synced.slice(0, 7)}; ${templateFork ? 'a template made from the neutral tree (its template-only files are its own)' : 'no template-only file or command'}, no conflict marker; ${history}`
  );
  return 0;
}

if (isEntry(import.meta.url)) {
  try {
    process.exit(main());
  } catch (error) {
    console.error(`fork: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}
