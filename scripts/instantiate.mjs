#!/usr/bin/env node
// Make a tool out of this template: write the tool's name where no runtime can read it.
//
//   pnpm instantiate <slug> --name "<Display name>" [--domain <host>] [--cli-package <npm name>]
//                    [--hosting container|functions] [--workspaces several|one]
//                    [--template-commit <sha>] [--dry-run] [--no-install]
//   node scripts/instantiate.mjs --current            prints the identity the tree carries today
//   node scripts/instantiate.mjs --survivors <slug>   lists the lines where <slug> still stands, exit 1 when any
//   node scripts/instantiate.mjs --parameters         prints the declaration of every parameter (PARAMETERS)
//
// Every parameter is declared ONCE, in PARAMETERS (table 5): the flags, their grammar, the usage
// line and Steward's manifest (steward-template.json, held to it by scripts/steward-manifest.test.mjs)
// all follow it. A CHOICE (a parameter with a fixed list of values and a default) is recorded in the
// state file, the default included, and a later run reads it back: a rename keeps it, and the
// template sync makes each tool's carrier with the choices the tool recorded (`choicesFor`,
// `applyChoices`), so what a choice removed from a tool never comes back with a sync.
//
// `--hosting` is where the tool runs. `container` (the default) is the Docker image: the files of
// the function profile (FUNCTION_FILES, table 6) leave the tool, with the line of the docs' menu,
// its blocks of .gitignore and pnpm-workspace.yaml, and the Node version of the root package.json.
// `functions` keeps them: Vercel functions and a Postgres behind a pooler
// (docs/self-hosting/functions.md). A tool on `container` cannot take `functions` later from this
// script: the files are gone from its tree.
//
// `--domain <host>` is the tool's cloud home too: it rewrites `IDENTITY.cloud.url`
// (`packages/contract/src/identity.ts`, `https://<host>`), the last step of the CLI's URL
// resolution, so a tool born here runs on its cloud with no flag. Absent, the domain is
// `<slug>.antasphere.com`. A tool with no cloud edits that one value after the run: the
// chassis types it as a string (TEMPLATE-FEEDBACK.md, 2026-09-30).
//
// The script rewrites FROM the identity the repository carries today (read from the
// tree, never written here) TO the one asked for, so it works on the template whatever
// its own name is, and again on a tool already made (a rename). It is idempotent: asked
// for the identity the tree already has, it changes nothing. It refuses a dirty tree, it
// writes only the files of WRITES below (never through a symbolic link), and it prints
// every file it changed.
//
// A name must be a word the tree does not already use. The template's sample data says
// "Acme" and "Beta": a tool named acme could never be renamed, because a later run cannot
// tell `ORG_ACME` the sample from `acmeTool` the name. So a new slug or display name that
// already stands anywhere in the tracked tree, in any casing, is refused before anything is
// written, with the first places it stands. That makes a rename as safe as a first run.
//
// `--template-commit <sha>` is the template commit the tool is made from (`git rev-parse HEAD` in
// the template's clone, before its history is removed: docs/getting-started/make-a-tool.md). The
// run records it, with the template's name, in the state file (`template`, `birth`), and the
// tool's first sync joins the template at that commit instead of searching for it
// (TEMPLATE-SYNC.md, "Joining a tool"). It is the birth record only: a tool is joined by its first
// sync pull request, which writes `.template-sync.json`. Absent, nothing is recorded and the join
// finds the birth by the tree of the tool's first commit, as before. A tool is born once: a later
// run keeps the recorded commit and refuses another one.
//
// A tool made here is a FORK of the template: every later change of the template reaches it by a
// sync pull request (TEMPLATE-SYNC.md), the shell and the workflow files included. So the copy
// records the template keeps of its shell and its workflows, the guards that compare a tree with
// them, the shell carrier, and the sync itself have nothing left to guard in a tool, and a run
// removes them with the other template-only files, and their commands from the root package.json.
//
// Everything the script may touch is in the four tables that follow; table 5 declares what it takes. A name that appears
// in a file outside them fails `--survivors`, which is the point: either the file belongs
// in WRITES, or (better) the name should be read from the one identity definition.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isEntry } from './lib/entry.mjs';
import { fileURLToPath } from 'node:url';

// ── Table 1: the files the script writes ──────────────────────────────────────────────
// Git pathspecs (glob magic), resolved against TRACKED files only. Every rule of RULES
// applies to every file matched. A row leaves this table the day its files read the
// identity definition instead of spelling the name. The workspace scope (`@app/*`) and the
// Postgres role and database (`app`) are generic in the template, so no row is about them.
export const WRITES = [
  {
    paths: ['package.json', 'apps/server/package.json', 'packages/cli/package.json'],
    why: 'the repository name, the published CLI package and its command'
  },
  {
    paths: ['apps/dashboard/**', 'apps/server/**', 'packages/cli/**'],
    why: 'the identity the tool half still spells: the product name in static pages, mails and tests, the CLI command, the env prefix'
  },
  {
    paths: ['packages/contract/src/**', 'packages/db/test/**'],
    why: 'comments and test samples that name the product'
  },
  {
    paths: ['Dockerfile', 'docker-compose*.yml', '.env.example', 'install.sh', 'update.sh'],
    why: 'the image reference and labels, the install path, the sender of dev mail'
  },
  { paths: ['deploy/**'], why: 'the self-hosting template and its static pages' },
  {
    paths: ['scripts/*.sh', 'scripts/*.mjs', 'scripts/lib/**'],
    why: 'operator scripts that run where no package file can be read'
  },
  {
    paths: ['.github/workflows/*.yml'],
    why: 'the image reference, the dispatch event type, the CLI package filter'
  },
  { paths: ['docs/**'], why: 'public pages: the CLI command name, the env prefix, the domain' },
  {
    paths: ['README.md', 'AGENTS.md', 'DESIGN.md', 'CONTRIBUTING.md', 'SECURITY.md', 'LICENSE'],
    why: 'root documents that name the product'
  }
];

// ── Table 2: the files the script never writes, whatever WRITES matches ───────────────
// A file here may keep the old name. `--survivors` skips exactly these and nothing else.
export const NEVER = [
  { paths: ['pnpm-lock.yaml'], why: 'written again by pnpm install at the end of the run' },
  { paths: ['packages/db/drizzle/**'], why: 'applied migrations are history and are never edited' },
  { paths: ['LESSONS.md', 'TEMPLATE-FEEDBACK.md'], why: 'the record of what happened upstream, by name' },
  { paths: ['scripts/instantiate.mjs', 'scripts/instantiate.test.mjs'], why: 'this script and its tests' },
  {
    paths: ['apps/dashboard/src/lib/tool/components/apps/ToolIcon.svelte'],
    why: "the hub's icon catalogue spells lucide's own names (qr-code, mail, key-round), which a tool may share; never the tool's name"
  },
  { paths: ['plugin/**'], why: 'the skills name the first tool made this way as their worked example' }
];

// ── Table 3: what only the template carries, removed from a tool ──────────────────────
// Whole files, blocks between a line holding TEMPLATE_ONLY_BEGIN and the next line holding
// TEMPLATE_ONLY_END (both lines included) in the files listed, and keys of the root
// package.json `scripts`. A tool is a fork that receives the shell and the workflows by a sync
// pull request, so the record of the template's workflow files (`workflows-source.json`), its
// guard and test, the shell carrier and the sync have nothing left to guard there;
// `scripts/check-fork.mjs` is the check a tool carries instead. The sync reads these tables too:
// a template file listed here never reaches a tool, and a copy a tool still holds leaves it.
export const TEMPLATE_ONLY_FILES = [
  // The page that walks a person through making a tool: a tool is made already.
  'docs/getting-started/make-a-tool.md',
  // The template's declaration to Steward as something to instantiate, and its test against
  // PARAMETERS: a tool is not a template.
  'steward-template.json',
  'scripts/steward-manifest.test.mjs',
  // The record of the template's own workflow files and the guard that holds a tree to it: a
  // tool receives the files by the sync pull request instead.
  'workflows-source.json',
  'scripts/check-workflows.mjs',
  'scripts/check-workflows.test.mjs',
  // The shell's record and guard, retired: the template owns its dashboard shell and holds none.
  // The tools made before the sync still carry a copy of each (and the `shell:check` command):
  // listed here, they leave a tool at its join, and the fork check refuses one left behind.
  'shell-source.json',
  'scripts/check-shell-copies.mjs',
  'scripts/check-shell-copies.test.mjs',
  // The shell carrier the sync replaced: it applied a shell delta to a tool by hand. Its two
  // reads of a checkout are in a file of their own, which a tool has no use for either.
  'scripts/shell-patch.mjs',
  'scripts/shell-patch.test.mjs',
  'scripts/lib/shell-identity.mjs',
  // The sync itself and its runner: they run from the template, against the tools.
  'scripts/template-sync.mjs',
  'scripts/template-sync.test.mjs',
  '.github/workflows/template-sync.yml',
  // The strip and the neutral tree it builds (`pnpm neutral`): the template's own record of what is
  // ours in it, and the guard on the lines a pull request adds to what a tool receives. They spell what
  // they strip, so no tool carries them.
  'scripts/lib/strip/instantiate-profile.mjs',
  'scripts/lib/strip/instantiate-hub-text.mjs',
  'scripts/lib/strip/instantiate-own-record.mjs',
  'scripts/lib/strip/instantiate-brand.mjs',
  'scripts/lib/strip/private-names.mjs',
  'scripts/neutral.mjs',
  'scripts/neutral.test.mjs',
  'scripts/neutral-brand.test.mjs',
  'scripts/carrier-guard.mjs',
  'scripts/carrier-guard.test.mjs'
];
export const TEMPLATE_ONLY_BLOCKS = [
  'README.md',
  'CONTRIBUTING.md',
  'docs/nav.yml',
  '.github/workflows/ci.yml',
  '.github/workflows/functions.yml'
];
// The commands of the files above: a tool that kept them would run a script it does not have
// (`shell:check`, retired with its guard, leaves the tools that still carry it).
export const TEMPLATE_ONLY_SCRIPTS = ['shell:check', 'workflows:check', 'neutral'];
export const TEMPLATE_ONLY_BEGIN = 'template-only:begin';
export const TEMPLATE_ONLY_END = 'template-only:end';

// ── Table 4: where the current identity is read from ──────────────────────────────────
// The definition wins when it exists (packages/contract/src/identity.ts, PRDCT-2531);
// until then the slug is the root package name and the display name the docs product.
export const IDENTITY_SOURCES = {
  definition: 'packages/contract/src/identity.ts',
  slug: { file: 'package.json', read: (text) => JSON.parse(text).name },
  displayName: { file: 'docs/nav.yml', read: (text) => /^product:\s*(.+?)\s*$/m.exec(text)?.[1] }
};

// ── Table 5: the parameters, declared once ────────────────────────────────────────────
// Each one a person (or Steward, through steward-template.json) gives a run. `pattern` is the
// grammar the run holds a value to; a `choice` has its values and its default, and a run records
// it. REFUSED names the values the run refuses, with the reason, as the manifest's `refuse` says.
export const PARAMETERS = [
  {
    name: 'slug',
    positional: true,
    required: true,
    type: 'string',
    pattern: '^[a-z][a-z0-9]{1,30}$',
    about:
      'One lower-case word, letters and digits, 2 to 31 characters, no hyphen: the package name, the env prefix, the CLI command and a part of identifiers.'
  },
  {
    name: 'name',
    flag: '--name',
    required: true,
    type: 'string',
    about: 'The display name: one line of plain text, without quotes, backslashes or angle brackets.'
  },
  {
    name: 'domain',
    flag: '--domain',
    type: 'string',
    pattern: '^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$',
    about: 'The host name it is served at, without scheme, port or path; <slug>.antasphere.com when absent.'
  },
  {
    name: 'cliPackage',
    flag: '--cli-package',
    type: 'string',
    pattern: '^(?=.{1,214}$)(@[a-z0-9][a-z0-9._-]*\\/)?[a-z0-9][a-z0-9._-]*$',
    about: 'The npm name of its CLI; @antasphere/<slug> when absent.'
  },
  {
    name: 'hosting',
    flag: '--hosting',
    type: 'choice',
    values: ['container', 'functions'],
    default: 'container',
    about:
      'Where the tool runs: the Docker image, or Vercel functions with a Postgres behind a pooler (the function files stay only with functions).'
  },
  {
    name: 'workspaces',
    flag: '--workspaces',
    type: 'choice',
    values: ['several', 'one'],
    default: 'several',
    about: 'Workspaces people create, or one workspace for everybody.'
  }
];
// The combinations a run refuses, before anything is written: each `when` is a set of choices.
export const REFUSED = [
  {
    when: { workspaces: 'one' },
    because:
      'every tool signs in through the hub, which decides who belongs to which workspace: the chassis refuses one-workspace mode on that edition'
  }
];
// The flags that choose what a run does, not what the tool is.
export const OPTIONS = [
  '--template-commit',
  '--dry-run',
  '--no-install',
  '--current',
  '--survivors',
  '--parameters'
];
export const CHOICES = PARAMETERS.filter((p) => p.type === 'choice');
const parameter = (name) => PARAMETERS.find((p) => p.name === name);

// ── Table 6: what `--hosting container` takes out of a tool ──────────────────────────
// The files of the function profile (docs/self-hosting/functions.md): its two entries and their
// config, the server's function modules, local mode, the deployment's env file, their workflow,
// their tests and their page. Git pathspecs, as in WRITES.
export const FUNCTION_FILES = [
  'api/**',
  'apps/server/src/functions/**',
  'vercel.json',
  'scripts/vercel-static.mjs',
  'scripts/functions-local.mjs',
  'scripts/functions-local.test.mjs',
  'scripts/vercel-typecheck.mjs',
  'scripts/vercel-typecheck.test.mjs',
  'scripts/local-up.test.mjs',
  'scripts/entry-checks-functions.test.mjs',
  'scripts/gates.sh',
  'deploy/functions/**',
  'local/**',
  '.github/workflows/functions.yml',
  'docs/self-hosting/functions.md',
  'apps/dashboard/playwright.functions.config.ts',
  'apps/dashboard/e2e/start-functions.mjs',
  'apps/dashboard/e2e/functions-env.mjs',
  'apps/dashboard/e2e/functions-teardown.mjs',
  'apps/dashboard/e2e/functions-upload.spec.ts',
  'apps/server/test/integration/functions.test.ts',
  'apps/server/test/unit/function-entries.test.ts'
];
// The line of the docs' menu that lists the profile's page.
export const FUNCTION_NAV = { file: 'docs/nav.yml', line: '      - self-hosting/functions' };
// The blocks only the profile needs, markers included: the folders its tools write, and the hoisting
// of the one package Vercel's function builder must find at the root.
export const FUNCTION_BLOCKS = [
  { file: '.gitignore', begin: 'hosting:functions:begin', end: 'hosting:functions:end' },
  { file: 'pnpm-workspace.yaml', begin: 'hosting:functions:begin', end: 'hosting:functions:end' }
];
// The Node version Vercel reads from the root package.json's `engines.node` (a range would give it the
// newest), and the range a container tool keeps.
export const FUNCTION_ENGINES = { file: 'package.json', functions: '22.x', container: '>=22' };

// What a run records, at the root of the tool: the identity it wrote, and every choice. The domain
// and the CLI package cannot be read back from anywhere else, and a rename needs them.
export const STATE_FILE = '.instantiate.json';
// The template a tool's birth record names (`template` in the state file, beside `birth`).
export const TEMPLATE_NAME = 'antasphere/tool-template';
const SHA = /^[0-9a-f]{40}$/;

// A slug is one lower-case word: it is also an env prefix (ACME_URL), a CLI command and a
// part of identifiers (acmeTool), and a hyphen is wrong in at least one of those. Two letters
// at least (qr is a tool), thirty-one at most.
const SLUG = new RegExp(parameter('slug').pattern);
const DOMAIN = new RegExp(parameter('domain').pattern);
const NPM_NAME = new RegExp(parameter('cliPackage').pattern);
// Words the tree uses for other things: as a slug they would make a later rename rewrite half the code.
const RESERVED = [
  'tool',
  'tools',
  'app',
  'apps',
  'chassis',
  'hub',
  'antasphere',
  'platform',
  'server',
  'dashboard',
  'items',
  'item',
  'docs',
  'test',
  'tests',
  'api',
  'cli',
  'sdk',
  'mcp',
  'contract',
  'template'
];

const root = process.env.INSTANTIATE_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..');

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

function tracked(paths) {
  const specs = paths.map((p) => `:(glob)${p}`);
  return git(['ls-files', '-z', '--', ...specs])
    .split('\0')
    .filter(Boolean);
}

export function capitalize(word) {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

// A name stands in the tree as a WORD: for a tool named `orb`, the letters of `orb` inside
// `absorb` or `orbit` are not the tool's name, and no rewrite would touch them (the rewrite rules
// match the identity's own forms). A letter or a digit on either side makes it another word;
// anything else (`_`, `-`, `.`, `/`, a quote, a line end) is the neighbour an identity form has
// (`orb_whoami`, `orb-published`, `orb.example.com`, `example/orb`).
function asWord(source) {
  return `(?<![a-z0-9])(?:${source})(?![a-z0-9])`;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A value of a choice flag, held to its values; any other flag's value is returned as it is. */
export function checkChoice(flag, value) {
  const choice = CHOICES.find((p) => p.flag === flag);
  if (choice && !choice.values.includes(value))
    throw new Error(`${flag} is one of ${choice.values.join(', ')}, got "${value}": ${choice.about}`);
  return value;
}

/**
 * The choices a state file recorded, held to the same values as the flags (the file is tracked,
 * and a hand can edit it). Only those recorded: a tool made before the choices existed has none.
 */
export function recordedChoices(recorded, where = STATE_FILE) {
  const out = {};
  for (const p of CHOICES) {
    if (recorded?.[p.name] === undefined) continue;
    if (!p.values.includes(recorded[p.name]))
      throw new Error(
        `${where}: "${p.name}" is not one of ${p.values.join(', ')}: restore the file from git`
      );
    out[p.name] = recorded[p.name];
  }
  return out;
}

/**
 * Every choice of a run: the flag given, else the choice recorded, else the default. The
 * combinations of REFUSED stop the run here, before anything is written. The template sync calls
 * it with a tool's recorded choices and no flag, so a tool that recorded none is made with the
 * defaults, the way the run made it.
 */
export function choicesFor(args = {}, recorded = {}) {
  const choices = {};
  for (const p of CHOICES)
    choices[p.name] = checkChoice(p.flag, args[p.flag] ?? recorded[p.name] ?? p.default);
  for (const { when, because } of REFUSED)
    if (Object.entries(when).every(([name, value]) => choices[name] === value))
      throw new Error(
        `${Object.entries(when)
          .map(([name, value]) => `${parameter(name).flag} ${value}`)
          .join(' with ')} is refused: ${because}`
      );
  return choices;
}

/** The text without the lines from a begin marker to the end marker, and the blank line before them. */
export function withoutBlock(text, { begin, end }) {
  const lines = text.split('\n');
  const from = lines.findIndex((line) => line.includes(begin));
  if (from === -1) return text;
  const to = lines.findIndex((line, i) => i > from && line.includes(end));
  if (to === -1) throw new Error(`a ${begin} line has no ${end} line after it`);
  const start = from > 0 && lines[from - 1] === '' ? from - 1 : from;
  return [...lines.slice(0, start), ...lines.slice(to + 1)].join('\n');
}

/**
 * What the choices write into a tree, the run's and the template sync's carrier alike, called with
 * `{ choices, tracked, remove, edit }`: `tracked` resolves pathspecs against the tree, `remove`
 * and `edit` are the caller's (a path of the tree; `edit` takes a function of the text).
 * `--hosting container` removes the function profile (table 6); `functions` keeps the tree as it
 * is. `--workspaces several` is the chassis's own default, and `one` is refused: it writes nothing.
 * Returns the notes it has for the person.
 */
export function applyChoices({ choices, tracked, remove, edit }) {
  const notes = [];
  // A tree that holds none of the files any more (a tool already on container, or made before the
  // choice existed) is left as it is: its package.json and its menu are its own by now.
  const functionFiles = tracked(FUNCTION_FILES);
  if (choices.hosting === 'container' && functionFiles.length > 0) {
    for (const file of functionFiles) remove(file);
    edit(FUNCTION_NAV.file, (text) =>
      text
        .split('\n')
        .filter((line) => line !== FUNCTION_NAV.line)
        .join('\n')
    );
    for (const block of FUNCTION_BLOCKS) edit(block.file, (text) => withoutBlock(text, block));
    edit(FUNCTION_ENGINES.file, (text) => {
      const pkg = JSON.parse(text);
      if (pkg.engines?.node !== FUNCTION_ENGINES.functions) return text;
      pkg.engines.node = FUNCTION_ENGINES.container;
      return `${JSON.stringify(pkg, null, 2)}\n`;
    });
  }
  return notes;
}

export function readCurrentIdentity() {
  const read = (source) => source.read(readFileSync(join(root, source.file), 'utf8'));
  const identity = { slug: read(IDENTITY_SOURCES.slug), displayName: read(IDENTITY_SOURCES.displayName) };
  const definition = join(root, IDENTITY_SOURCES.definition);
  if (existsSync(definition)) {
    const text = readFileSync(definition, 'utf8');
    const field = (name) => new RegExp(`\\b${name}:\\s*['"]([^'"]+)['"]`).exec(text)?.[1];
    identity.slug = field('slug') ?? identity.slug;
    identity.displayName = field('displayName') ?? identity.displayName;
  }
  // A tool already made recorded the two values the tree cannot give back, and its verdict on a rename.
  const state = join(root, STATE_FILE);
  if (existsSync(state)) {
    let recorded;
    try {
      recorded = JSON.parse(readFileSync(state, 'utf8'));
    } catch (error) {
      throw new Error(
        `${STATE_FILE} is not valid JSON (${error.message}): restore it from git, it is written by this script only`
      );
    }
    // Held to the same grammar as the flags: the file is tracked and a hand can edit it.
    if (recorded.domain !== undefined && !DOMAIN.test(recorded.domain))
      throw new Error(`${STATE_FILE}: "domain" is not a lower-case DNS hostname: restore the file from git`);
    if (recorded.cliPackage !== undefined && !NPM_NAME.test(recorded.cliPackage))
      throw new Error(`${STATE_FILE}: "cliPackage" is not an npm package name: restore the file from git`);
    if (recorded.birth !== undefined && (!SHA.test(recorded.birth) || typeof recorded.template !== 'string'))
      throw new Error(
        `${STATE_FILE}: "birth" is not a full template commit beside the template's name: restore the file from git`
      );
    identity.domain = recorded.domain;
    identity.cliPackage = recorded.cliPackage;
    if (recorded.birth !== undefined) {
      identity.template = recorded.template;
      identity.birth = recorded.birth;
    }
    // Whether the person CHOSE the value or the script derived it from the slug.
    // A value recorded WITHOUT its flag is read as chosen: keeping what somebody may have
    // chosen is the safe side, losing it silently is not.
    identity.domainGiven = recorded.domain !== undefined && recorded.domainGiven !== false;
    identity.cliPackageGiven = recorded.cliPackage !== undefined && recorded.cliPackageGiven !== false;
    Object.assign(identity, recordedChoices(recorded));
  }
  if (!identity.slug || !identity.displayName) {
    throw new Error(
      'cannot read the current identity: see IDENTITY_SOURCES at the top of scripts/instantiate.mjs'
    );
  }
  return identity;
}

// The rules, in the order that keeps a special value from being rewritten by the plain
// slug rule. Each is [pattern, replacement]; the patterns are built from the CURRENT identity.
export function buildRules(from, to) {
  const slug = escapeRegExp(from.slug);
  const Slug = escapeRegExp(capitalize(from.slug));
  const SLUG_UPPER = escapeRegExp(from.slug.toUpperCase());
  const rules = [
    // A digest-pinned image belongs to a release of the previous name: the new tool has none
    // yet. `:unreleased` is the one unpinned form the self-hosting template accepts, and its
    // test refuses anything else (`:latest` included) until a release pins a digest.
    [
      `ghcr\\.io/antasphere/${slug}:[0-9][^@\\s'"]*@sha256:[a-f0-9]{64}`,
      `ghcr.io/antasphere/${to.slug}:unreleased`
    ],
    [escapeRegExp(from.domain ?? `${from.slug}.antasphere.com`), to.domain],
    [`${escapeRegExp(from.cliPackage ?? `@antasphere/${from.slug}`)}(?![a-z0-9-])`, to.cliPackage]
  ];
  // The display name, when it is more than the capitalised slug (a tool already made).
  // A formatter may have put a line break between its words, so any white space matches.
  if (from.displayName !== capitalize(from.slug)) {
    rules.push([from.displayName.split(/\s+/).map(escapeRegExp).join('\\s+'), to.displayName]);
  }
  rules.push(
    [SLUG_UPPER, to.slug.toUpperCase()],
    // Inside an identifier the capitalised word stays one word; on its own it is the display name.
    [`${Slug}(?=[A-Za-z0-9_])|(?<=[A-Za-z0-9_])${Slug}`, capitalize(to.slug)],
    [Slug, to.displayName],
    [slug, to.slug]
  );
  return rules;
}

// ONE pass over the text: at each position the first rule that matches wins, so a special
// value (the domain, the display name taken whole) is never cut up by the plain slug rule.
// The replacement is a function, so a `$&` or `$1` in a name is written as it is.
export function rewrite(text, rules) {
  const pattern = new RegExp(rules.map(([source], i) => `(?<r${i}>${source})`).join('|'), 'g');
  return text.replace(pattern, (...match) => {
    const groups = match.at(-1);
    const hit = rules.findIndex((_, i) => groups[`r${i}`] !== undefined);
    return rules[hit][1];
  });
}

/** Removes the folders of `files` (and their parents, below `root`) that are left empty. */
export function removeEmptyFolders(root, files) {
  for (const file of files) {
    for (let dir = dirname(file); dir !== '.' && dir !== ''; dir = dirname(dir)) {
      const abs = join(root, dir);
      if (!existsSync(abs) || lstatSync(abs).isSymbolicLink() || readdirSync(abs).length > 0) break;
      rmdirSync(abs);
    }
  }
}

export function stripTemplateOnly(text) {
  const lines = text.split('\n');
  const kept = [];
  let inside = false;
  for (const line of lines) {
    if (!inside && line.includes(TEMPLATE_ONLY_BEGIN)) {
      inside = true;
      continue;
    }
    if (inside) {
      if (line.includes(TEMPLATE_ONLY_END)) inside = false;
      continue;
    }
    kept.push(line);
  }
  if (inside) throw new Error(`a ${TEMPLATE_ONLY_BEGIN} line has no ${TEMPLATE_ONLY_END} line after it`);
  return kept.join('\n');
}

// The root package.json without the commands of TEMPLATE_ONLY_SCRIPTS. Written again only when
// one was there, so a second run (or a tool that never had them) leaves the file byte for byte.
export function stripTemplateOnlyScripts(text) {
  const pkg = JSON.parse(text);
  const present = TEMPLATE_ONLY_SCRIPTS.filter((key) => Object.hasOwn(pkg.scripts ?? {}, key));
  if (present.length === 0) return text;
  for (const key of present) delete pkg.scripts[key];
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

function isBinary(buffer) {
  return buffer.subarray(0, 8000).includes(0);
}

function parseArgs(argv) {
  const args = { positional: [] };
  const valued = [...PARAMETERS.filter((p) => p.flag).map((p) => p.flag), '--survivors', '--template-commit'];
  const flags = ['--dry-run', '--no-install', '--current', '--parameters'];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (valued.includes(a)) {
      if (argv[i + 1] === undefined) throw new Error(`${a} needs a value`);
      args[a] = checkChoice(a, argv[++i]);
    } else if (flags.includes(a)) args[a] = true;
    else if (a.startsWith('-')) throw new Error(`unknown option ${a}`);
    else args.positional.push(a);
  }
  return args;
}

const USAGE = `usage: pnpm instantiate <slug> --name "<Display name>" [--domain <host>] [--cli-package <npm name>]${CHOICES.map((p) => ` [${p.flag} ${p.values.join('|')}]`).join('')} [--template-commit <sha>] [--dry-run] [--no-install]`;

// Where a word already stands in what the tool will keep: every tracked text file outside
// NEVER, without the template-only files and blocks (they leave with the run).
function standing(pattern) {
  const never = new Set(tracked(NEVER.flatMap((row) => row.paths)));
  const hits = [];
  for (const file of tracked(['**'])) {
    if (never.has(file) || TEMPLATE_ONLY_FILES.includes(file) || file === STATE_FILE) continue;
    const abs = join(root, file);
    if (!existsSync(abs) || lstatSync(abs).isSymbolicLink()) continue;
    const buffer = readFileSync(abs);
    if (isBinary(buffer)) continue;
    let text = buffer.toString('utf8');
    if (TEMPLATE_ONLY_BLOCKS.includes(file)) text = stripTemplateOnly(text);
    // Over the whole text, not line by line: the rewrite matches a display name across a
    // line break, so the check must see it there too. The line is the one the match starts on.
    for (const match of text.matchAll(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`))) {
      hits.push(`${file}:${text.slice(0, match.index).split('\n').length}`);
    }
  }
  return hits;
}

// What the tree's CURRENT identity spells is not a survivor of an older one: a new slug that
// contains the old one ("zephyrtwo" after "zephyr"), or a domain the person chose to keep.
function ownStrings(identity) {
  const parts = [identity.domain, identity.cliPackage, identity.displayName, identity.slug]
    .filter(Boolean)
    .map((part) => part.split(/\s+/).map(escapeRegExp).join('\\s+'));
  return new RegExp(parts.join('|'), 'gi');
}

function survivors(slug, current = readCurrentIdentity()) {
  if (!SLUG.test(slug)) throw new Error(`--survivors takes a slug, got "${slug}"`);
  const excludes = NEVER.flatMap((row) => row.paths).map((p) => `:(glob,exclude)${p}`);
  let out = '';
  try {
    // No -I: a file git calls binary is reported too, as a 'Binary file ... matches' line. Ignored files are not read.
    out = git(['grep', '-n', '-i', '--untracked', '-e', slug, '--', '.', ...excludes]);
  } catch (error) {
    if (error.status !== 1) throw error; // 1 is git grep's "nothing found"
  }
  const own = current.slug.toLowerCase() === slug.toLowerCase() ? null : ownStrings(current);
  const word = new RegExp(asWord(escapeRegExp(slug)), 'i');
  const lines = out
    .split('\n')
    .filter(Boolean)
    .filter((line) => {
      const text = /^[^:]*:\d+:(.*)$/s.exec(line)?.[1];
      // A "Binary file x matches" line has no text to look into: it stays a survivor.
      return text === undefined || own === null || word.test(text.replace(own, ''));
    });
  if (lines.length === 0) {
    console.log(`no line names "${slug}" outside the ${NEVER.length} rows of NEVER`);
    return 0;
  }
  for (const line of lines) console.log(line);
  console.error(
    `\n${lines.length} line(s) still name "${slug}". For a text file: add it to WRITES in scripts/instantiate.mjs, or make it read the identity definition. For a "Binary file" line: the script never rewrites a binary, replace or regenerate that file by hand.`
  );
  return 1;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args['--current']) {
    console.log(JSON.stringify(readCurrentIdentity()));
    return 0;
  }
  if (args['--survivors'] !== undefined) return survivors(args['--survivors']);
  if (args['--parameters']) {
    console.log(JSON.stringify(PARAMETERS, null, 2));
    return 0;
  }

  const [slug, ...rest] = args.positional;
  if (!slug || rest.length > 0 || !args['--name']) throw new Error(USAGE);
  if (!SLUG.test(slug))
    throw new Error(
      `"${slug}" is not a slug: one lower-case word, letters and digits, 2 to 31 characters, no hyphen (it is also an env prefix, a CLI command and a part of identifiers)`
    );
  if (RESERVED.includes(slug))
    throw new Error(
      `"${slug}" is a word the code uses for something else: pick a name only this tool carries`
    );
  const displayName = args['--name'].trim();
  if (!displayName || /[\n\r"'`\\<>]/.test(displayName))
    throw new Error('--name is one line of plain text, without quotes, backslashes or angle brackets');

  const domainArg = args['--domain'];
  if (domainArg !== undefined && !DOMAIN.test(domainArg))
    throw new Error(`--domain is a lower-case DNS hostname without scheme, port or path, got "${domainArg}"`);
  const cliArg = args['--cli-package'];
  if (cliArg !== undefined && !NPM_NAME.test(cliArg))
    throw new Error(
      `--cli-package is an npm package name (@scope/name or name, lower case), got "${cliArg}"`
    );

  const birthArg = args['--template-commit'];
  if (birthArg !== undefined && !SHA.test(birthArg))
    throw new Error(
      `--template-commit is the full 40-character sha of the template commit the tool is made from, got "${birthArg}"`
    );

  if (git(['status', '--porcelain']).trim() !== '') {
    throw new Error(
      'the working tree is not clean: commit or remove your changes first, so that the diff of this run is the instantiation and nothing else'
    );
  }

  const from = readCurrentIdentity();
  if (birthArg !== undefined && from.birth !== undefined && birthArg !== from.birth)
    throw new Error(
      `${STATE_FILE} already records the template commit this tool was made from (${from.birth}): a tool is born once`
    );
  const birth = birthArg ?? from.birth;
  const choices = choicesFor(args, from);
  if (choices.hosting === 'functions' && tracked(FUNCTION_FILES).length === 0)
    throw new Error(
      '--hosting functions: this tree holds none of the function files (a run with --hosting container removed them, or the tool was made before the choice existed), and this script cannot bring them back. Keep --hosting container'
    );
  const to = {
    slug,
    displayName,
    // A rename keeps a domain the person CHOSE (a domain is final, grants derive from it). A
    // domain the script derived from the old slug was never chosen: it follows the new slug.
    domain: domainArg ?? (from.domainGiven ? from.domain : `${slug}.antasphere.com`),
    cliPackage: cliArg ?? (from.cliPackageGiven ? from.cliPackage : `@antasphere/${slug}`),
    domainGiven: domainArg !== undefined || Boolean(from.domainGiven),
    cliPackageGiven: cliArg !== undefined || Boolean(from.cliPackageGiven)
  };
  const dryRun = Boolean(args['--dry-run']);
  // Asked for the identity it already has, the tree is left alone. Rewriting it onto itself
  // is not harmless: a word of the new name that the tree already used for something else
  // (sample data named "Acme Corp") would be taken for the tool's name on the second pass.
  const sameNames = from.slug === to.slug && from.displayName === to.displayName;
  const sameRecord =
    to.domain === (from.domain ?? to.domain) &&
    to.cliPackage === (from.cliPackage ?? to.cliPackage) &&
    birth === from.birth &&
    CHOICES.every((p) => from[p.name] === choices[p.name]);
  if (sameNames && sameRecord) {
    console.log(
      `nothing to change: the tree already carries this identity (${to.slug}, "${to.displayName}")`
    );
    return 0;
  }
  // The law of a name: a word the tree does not use. Checked before anything is written.
  const words = [];
  if (to.slug !== from.slug) words.push([to.slug, new RegExp(asWord(escapeRegExp(to.slug)), 'i')]);
  if (to.displayName !== from.displayName && to.displayName.toLowerCase() !== to.slug)
    words.push([
      to.displayName,
      new RegExp(asWord(to.displayName.split(/\s+/).map(escapeRegExp).join('\\s+')), 'i')
    ]);
  for (const [word, pattern] of words) {
    const hits = standing(pattern);
    if (hits.length === 0) continue;
    const where = `${hits.slice(0, 5).join(', ')}${hits.length > 5 ? ', ...' : ''}`;
    throw new Error(
      `"${word}" already stands on ${hits.length} line(s) of this tree (${where}). The tool's name would merge with them, and no later run could tell them apart. Pick a word the tree does not use.`
    );
  }
  const rules = buildRules(from, to);
  const never = new Set(tracked(NEVER.flatMap((row) => row.paths)));
  const files = [...new Set(WRITES.flatMap((row) => tracked(row.paths)))]
    .filter((file) => !never.has(file))
    .sort();

  const changed = [];
  const removed = [];
  const skipped = [];
  for (const file of TEMPLATE_ONLY_FILES) {
    if (!existsSync(join(root, file))) continue;
    removed.push(file);
    if (!dryRun) rmSync(join(root, file));
  }
  // A folder the template-only files leave empty goes with them (git keeps no empty folder, the disk does).
  if (!dryRun) removeEmptyFolders(root, removed);
  for (const file of files) {
    if (removed.includes(file)) continue;
    const abs = join(root, file);
    if (!existsSync(abs)) continue;
    // Never through a symbolic link: what it points at may be outside the tables, or outside the repository.
    if (lstatSync(abs).isSymbolicLink()) {
      skipped.push(file);
      continue;
    }
    const buffer = readFileSync(abs);
    if (isBinary(buffer)) continue;
    const before = buffer.toString('utf8');
    let after = rewrite(before, rules);
    if (TEMPLATE_ONLY_BLOCKS.includes(file)) after = stripTemplateOnly(after);
    if (file === 'package.json') after = stripTemplateOnlyScripts(after);
    if (after === before) continue;
    changed.push(file);
    if (!dryRun) writeFileSync(abs, after);
  }
  const notes = applyChoices({
    choices,
    tracked,
    remove: (file) => {
      if (removed.includes(file) || !existsSync(join(root, file))) return;
      const at = changed.indexOf(file);
      if (at !== -1) changed.splice(at, 1);
      removed.push(file);
      if (!dryRun) rmSync(join(root, file));
    },
    edit: (file, change) => {
      const abs = join(root, file);
      if (removed.includes(file) || !existsSync(abs) || lstatSync(abs).isSymbolicLink()) return;
      // A dry run wrote no rename: its edit reads the file as it is, and writes nothing.
      const before = readFileSync(abs, 'utf8');
      const after = change(before);
      if (after === before) return;
      if (!changed.includes(file)) changed.push(file);
      if (!dryRun) writeFileSync(abs, after);
    }
  });

  const record = `${JSON.stringify({ slug: to.slug, displayName: to.displayName, domain: to.domain, domainGiven: to.domainGiven, cliPackage: to.cliPackage, cliPackageGiven: to.cliPackageGiven, ...choices, ...(birth === undefined ? {} : { template: from.template ?? TEMPLATE_NAME, birth }) }, null, 2)}\n`;
  const stateAbs = join(root, STATE_FILE);
  if (!existsSync(stateAbs) || readFileSync(stateAbs, 'utf8') !== record) {
    changed.push(STATE_FILE);
    if (!dryRun) writeFileSync(stateAbs, record);
  }
  changed.sort();

  console.log(
    `${from.slug} ("${from.displayName}") -> ${to.slug} ("${to.displayName}"), domain ${to.domain}, CLI package ${to.cliPackage}, ${CHOICES.map((p) => `${p.name} ${choices[p.name]}`).join(', ')}`
  );
  for (const file of removed) console.log(`  removed  ${file}`);
  for (const file of changed) console.log(`  changed  ${file}`);
  for (const file of skipped)
    console.log(`  skipped  ${file} (a symbolic link: the script never writes through one)`);
  for (const note of notes) console.log(`  note     ${note}`);
  console.log(
    `${changed.length} file(s) changed, ${removed.length} removed${dryRun ? ' (dry run: nothing was written)' : ''}`
  );

  if (!dryRun && !args['--no-install']) {
    console.log('pnpm install (writes pnpm-lock.yaml again for the new package names)');
    execFileSync('pnpm', ['install', '--no-frozen-lockfile'], { cwd: root, stdio: 'inherit' });
    // A longer or shorter name moves line breaks and table columns: format what was changed, nothing else.
    console.log('prettier on the changed files');
    execFileSync(
      'pnpm',
      ['exec', 'prettier', '--write', '--ignore-unknown', '--log-level', 'warn', ...changed],
      { cwd: root, stdio: 'inherit' }
    );
  }
  if (dryRun) return 0;
  if (to.slug === from.slug) {
    console.log('\nthe slug did not change, so there is no old slug to look for');
    return 0;
  }
  // The run ends on its own proof: the name it replaced stands nowhere outside NEVER.
  console.log(`\nwhere "${from.slug}" still stands:`);
  if (to.domainGiven && to.domain.includes(from.slug) && to.slug !== from.slug) {
    console.log(
      `note: the domain stays ${to.domain}, as it was chosen. It holds the old slug "${from.slug}": pass --domain to change it.`
    );
  }
  const left = survivors(from.slug, to);
  console.log(
    `then the gate: pnpm turbo lint typecheck test build && pnpm format:check && pnpm --filter @app/server drift:check && pnpm chassis:check`
  );
  return left;
}

if (isEntry(import.meta.url)) {
  try {
    process.exit(main());
  } catch (error) {
    console.error(`instantiate: ${error.message}`);
    process.exit(2);
  }
}
