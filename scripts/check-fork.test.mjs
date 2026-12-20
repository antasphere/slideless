// node --test scripts/check-fork.test.mjs
//
// The fork check is proven on scratch repositories built here, never on this checkout: a template
// (a tree that holds a template-only file), a tool not joined yet, and a joined tool whose history
// holds the carrier commit the way the sync makes it (its fixed author and committer, its
// `Template-Commit` trailer, merged with `-s ours`). Each failure is then made on a copy of that
// tool: a record of the wrong shape, a template-only file left, a conflict marker, a squashed sync.
// A tool carries this test, so it names no file the template alone has.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CARRIER_AUTHOR, commandProblems, RECORD, recordProblems, signInHits } from './check-fork.mjs';
import { TEMPLATE_ONLY_FILES, TEMPLATE_ONLY_SCRIPTS } from './instantiate.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-fork.mjs');
const TEMPLATE_SHA = 'a'.repeat(40);
const LATER_SHA = 'b'.repeat(40);
// Built, never spelled: a line of this file that started a marker would be one of the findings.
const OPEN = '<'.repeat(7);
const CLOSE = '>'.repeat(7);

const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A real scratch folder under the system temp folder, removed at the end. */
function scratch(prefix) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `check-fork-${prefix}-`)));
  dirs.push(dir);
  return dir;
}

function git(dir, ...args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
}

/** A commit by a person, the way a tool's own work is committed. */
function commit(dir, message, email = 'dev@example.com') {
  git(dir, 'add', '-A');
  git(
    dir,
    '-c',
    'user.name=dev',
    '-c',
    `user.email=${email}`,
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    message
  );
}

function write(dir, file, content) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), content);
}

/** The check run on `dir`: its exit code and its two outputs. */
function check(dir) {
  const result = spawnSync(process.execPath, [script], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, FORK_CHECK_ROOT: dir }
  });
  return {
    code: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    all: result.stdout + result.stderr
  };
}

function record(synced = TEMPLATE_SHA, extra = {}) {
  return `${JSON.stringify(
    {
      template: 'antasphere/tool-template',
      base: 'dev',
      birth: TEMPLATE_SHA,
      synced,
      drop: ['docs/gone.md'],
      ...extra
    },
    null,
    2
  )}\n`;
}

/** The message of a carrier commit, as the sync writes it. */
function carrierMessage(sha) {
  return `The tool template at ${sha.slice(0, 7)}, renamed to sample\n\nA template change\n\nTemplate-Commit: ${sha}\nTemplate-Sync: 1; prettier 3.6.0\n`;
}

/**
 * A tool joined the way the sync joins one: its own history on `dev`, a carrier commit on an
 * unrelated branch under the carrier's fixed identity, the join merge `-s ours` (no file changes),
 * then the record in its own commit.
 */
function joinedTool() {
  const dir = scratch('tool');
  git(dir, 'init', '-q', '-b', 'dev');
  write(dir, 'README.md', '# Sample\n');
  write(
    dir,
    'package.json',
    '{ "name": "sample", "scripts": { "fork:check": "node scripts/check-fork.mjs" } }\n'
  );
  // Files in folders too, so a drop entry that names only the root's files is told from one that names all.
  write(dir, 'docs/guide.md', '# Guide\n');
  write(dir, 'apps/server/src/.env.example', 'KEY=\n');
  commit(dir, 'chore: scaffold');
  git(dir, 'checkout', '-q', '--orphan', 'tool-template');
  write(dir, 'README.md', '# Sample, from the template\n');
  git(dir, 'add', '-A');
  git(
    dir,
    '-c',
    'user.name=Antasphere tool template',
    '-c',
    `user.email=${CARRIER_AUTHOR}`,
    'commit',
    '-q',
    '-m',
    carrierMessage(TEMPLATE_SHA)
  );
  git(dir, 'checkout', '-q', '-f', 'dev');
  git(
    dir,
    '-c',
    'user.name=dev',
    '-c',
    'user.email=dev@example.com',
    'merge',
    '-q',
    '-s',
    'ours',
    '--allow-unrelated-histories',
    '--no-ff',
    '-m',
    'Join the tool template: no file changes',
    'tool-template'
  );
  write(dir, RECORD, record());
  commit(dir, 'Record the join with the tool template');
  return dir;
}

/** A full clone of a scratch repository, so a failure is made on a copy and the original stays green. */
function copy(dir) {
  const target = join(scratch('copy'), 'tool');
  execFileSync('git', ['clone', '-q', '-b', 'dev', dir, target]);
  return target;
}

describe('where there is nothing to check', () => {
  test('the template (a tree that holds a template-only file) says so and passes', () => {
    const dir = scratch('template');
    git(dir, 'init', '-q', '-b', 'main');
    write(dir, TEMPLATE_ONLY_FILES[0], 'only the template carries this\n');
    commit(dir, 'template');
    const r = check(dir);
    assert.equal(r.code, 0, r.all);
    assert.equal(r.stdout, 'fork: this is the template: nothing to check\n');
  });

  test('a tool with no record is not joined yet, and passes', () => {
    const dir = scratch('unjoined');
    git(dir, 'init', '-q', '-b', 'dev');
    write(dir, 'README.md', '# Sample\n');
    commit(dir, 'chore: scaffold');
    const r = check(dir);
    assert.equal(r.code, 0, r.all);
    assert.equal(
      r.stdout,
      'fork: not joined to the tool template yet: its first sync pull request joins it\n'
    );
  });
});

test('a repository with no commit yet is not joined either', () => {
  const dir = scratch('empty');
  git(dir, 'init', '-q', '-b', 'dev');
  write(dir, 'README.md', '# Sample\n');
  const r = check(dir);
  assert.equal(r.code, 0, r.all);
  assert.match(r.stdout, /^fork: not joined to the tool template yet/);
});

describe('a joined tool', () => {
  const tool = joinedTool();

  test('passes when the record, the tree and the history hold', () => {
    const r = check(tool);
    assert.equal(r.code, 0, r.all);
    assert.match(r.stdout, /^fork: joined to antasphere\/tool-template, synced at aaaaaaa; /);
    assert.match(r.stdout, /the carrier commit of the last sync is in the history\n$/);
  });

  test('a record of the wrong shape fails, each problem named', () => {
    const dir = copy(tool);
    write(
      dir,
      RECORD,
      JSON.stringify({
        template: 'tool-template',
        base: 'dev',
        birth: 'abc',
        synced: TEMPLATE_SHA,
        drop: 'x',
        extra: 1
      })
    );
    commit(dir, 'a record edited by hand');
    const r = check(dir);
    assert.equal(r.code, 1, r.all);
    assert.match(r.stderr, /has keys the sync does not write: extra/);
    assert.match(r.stderr, /"template" is not an owner\/name repository/);
    assert.match(r.stderr, /"birth" is not a full 40-character commit sha/);
    assert.match(r.stderr, /"drop" is not a list of paths/);
    write(dir, RECORD, '{ not json');
    commit(dir, 'a broken record');
    const broken = check(dir);
    assert.equal(broken.code, 1, broken.all);
    assert.match(broken.stderr, /is not valid JSON/);
  });

  test('the shape rules, read alone', () => {
    assert.deepEqual(recordProblems(JSON.parse(record())), []);
    assert.deepEqual(recordProblems([]), [`${RECORD} is not a JSON object`]);
    assert.match(
      recordProblems({ ...JSON.parse(record()), base: 'a b' }).join('\n'),
      /"base" is not a branch/
    );
    assert.match(recordProblems({ ...JSON.parse(record()), drop: [''] }).join('\n'), /"drop" is not a list/);
    // A tool's own rewrite and message kind (scripts/lib/rewrite.mjs): absent for every tool but one.
    // (Never the template's scope here: a carrier with that rewrite would rewrite this test too.)
    const own = {
      ...JSON.parse(record()),
      rewrite: [{ from: '@one/', to: '@two/' }],
      messages: 'neutral'
    };
    assert.deepEqual(recordProblems(own), []);
    assert.match(
      recordProblems({ ...own, rewrite: { '@one/': '@two/' } }).join('\n'),
      /"rewrite" is not a list/
    );
    assert.match(
      recordProblems({ ...own, rewrite: [{ from: '@one/', to: '@one/' }] }).join('\n'),
      /"rewrite"\[0\]/
    );
    assert.match(recordProblems({ ...own, messages: 'quiet' }).join('\n'), /"messages" is not one of/);
    // A fork made from the neutral tree, a template itself.
    assert.deepEqual(recordProblems({ ...JSON.parse(record()), carrier: 'neutral' }), []);
    assert.match(
      recordProblems({ ...JSON.parse(record()), carrier: 'renamed' }).join('\n'),
      /"carrier" is not one of: "neutral"/
    );
  });

  test('a fork made from the neutral tree keeps the files and commands only a template carries, and passes', () => {
    const dir = copy(tool);
    const [command] = TEMPLATE_ONLY_SCRIPTS;
    write(dir, RECORD, record(TEMPLATE_SHA, { carrier: 'neutral' }));
    write(dir, TEMPLATE_ONLY_FILES.at(-1), 'a template file, its own\n');
    write(
      dir,
      'package.json',
      `${JSON.stringify({ name: 'sample', scripts: { [command]: 'node scripts/x.mjs' } }, null, 2)}\n`
    );
    commit(dir, 'a template made from the neutral tree');
    const r = check(dir);
    assert.equal(r.code, 0, r.all);
    assert.match(r.stdout, /a template made from the neutral tree \(its template-only files are its own\)/);
    // The rest of the check still holds there: a conflict marker fails.
    write(dir, 'docs/guide.md', `${OPEN} ours\n`);
    commit(dir, 'a marker');
    assert.equal(check(dir).code, 1);
  });

  test('a template-only file still in the tree fails, named', () => {
    const dir = copy(tool);
    const left = TEMPLATE_ONLY_FILES.at(-1);
    write(dir, left, 'kept by hand\n');
    commit(dir, 'a template-only file kept');
    const r = check(dir);
    assert.equal(r.code, 1, r.all);
    assert.match(
      r.stderr,
      new RegExp(`${left.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: only the template carries`)
    );
  });

  test('a conflict marker in a tracked text file fails with its line; an untracked or binary one is not read', () => {
    const dir = copy(tool);
    write(
      dir,
      'src/merged.ts',
      `const a = 1;\n${OPEN} HEAD\nconst b = 2;\n=======\nconst b = 3;\n${CLOSE} tool-template\n`
    );
    write(dir, 'assets/blob.bin', Buffer.from(`${OPEN} x\0binary\n`));
    commit(dir, 'a merge committed with its markers');
    write(dir, 'scratch.txt', `${OPEN} not tracked\n`);
    const r = check(dir);
    assert.equal(r.code, 1, r.all);
    assert.match(r.stderr, /src\/merged\.ts:2: a conflict marker/);
    assert.match(r.stderr, /src\/merged\.ts:6: a conflict marker/);
    assert.doesNotMatch(
      r.stderr,
      /src\/merged\.ts:4:/,
      'the separator alone is prose (a Markdown heading underline)'
    );
    assert.doesNotMatch(r.stderr, /blob\.bin|scratch\.txt/);
    // A line that only CONTAINS the characters, away from the line start, is prose, not a marker.
    rmSync(join(dir, 'scratch.txt'));
    write(dir, 'src/merged.ts', `const arrow = 'a ${OPEN} b';\n`);
    commit(dir, 'resolved');
    const resolved = check(dir);
    assert.equal(resolved.code, 0, resolved.all);
  });

  test('the base section of a three-way conflict, left after its two ends were removed, fails too', () => {
    const dir = copy(tool);
    write(dir, 'src/merged.ts', `const b = 2;\n${'|'.repeat(7)} base\nconst b = 1;\n=======\nconst b = 3;\n`);
    commit(dir, 'the ends of a zdiff3 conflict removed by hand, its base left');
    const r = check(dir);
    assert.equal(r.code, 1, r.all);
    assert.match(r.stderr, /src\/merged\.ts:2: a conflict marker/);
  });

  test('a conflict the runner left for a person, named in "unresolved", fails until its entry is removed', () => {
    const dir = copy(tool);
    write(dir, RECORD, record(TEMPLATE_SHA, { unresolved: ['.github/workflows/ci.yml', 'docs/old.md'] }));
    commit(dir, 'a sync with two conflicts it could not commit as markers');
    const r = check(dir);
    assert.equal(r.code, 1, r.all);
    assert.match(
      r.stderr,
      /\.github\/workflows\/ci\.yml: a conflict of the last sync was left for a person: resolve it, then remove it from "unresolved"/
    );
    assert.match(r.stderr, /docs\/old\.md: a conflict of the last sync was left for a person/);
    write(dir, RECORD, record(TEMPLATE_SHA, { unresolved: [] }));
    commit(dir, 'both resolved');
    const resolved = check(dir);
    assert.equal(resolved.code, 0, resolved.all);
    assert.match(
      recordProblems({ ...JSON.parse(record()), unresolved: 'ci.yml' }).join('\n'),
      /"unresolved" is not a list/
    );
  });

  test('a drop entry that names every file of the tree fails, judged by what it names, not how it is spelled', () => {
    const dir = copy(tool);
    const everything = ['**', '**/*', '**/?*', '**/**', '.'];
    const some = ['docs/**', '*', '*.md', 'docs/gone.md'];
    write(dir, RECORD, record(TEMPLATE_SHA, { drop: [...everything, ...some, '/'] }));
    commit(dir, 'a drop list with entries of every kind');
    const r = check(dir);
    assert.equal(r.code, 1, r.all);
    for (const entry of everything)
      assert.ok(r.stderr.includes(`"drop" holds "${entry}", which names every file of this tree`), entry);
    for (const entry of some) assert.equal(r.stderr.includes(`"drop" holds "${entry}"`), false, entry);
    assert.match(r.stderr, /"drop" holds "\/", which git does not read as a glob pathspec/);
    write(dir, RECORD, record(TEMPLATE_SHA, { drop: some }));
    commit(dir, 'only entries that name a part of the tree');
    const fine = check(dir);
    assert.equal(fine.code, 0, fine.all);
  });

  test('a drop entry with brackets names its own path, existing or not: neither is a problem, and no sibling counts', () => {
    const dir = copy(tool);
    write(dir, 'apps/web/[id]/page.ts', 'export {};\n');
    write(dir, 'apps/web/i/page.ts', 'export {};\n');
    commit(dir, 'a dynamic route and a sibling');
    write(
      dir,
      RECORD,
      record(TEMPLATE_SHA, { drop: ['apps/web/[id]/page.ts', 'apps/web/[slug]/page.ts', 'apps/web/[id]/**'] })
    );
    commit(dir, 'drop entries with brackets');
    const r = check(dir);
    assert.equal(r.code, 0, r.all);
    assert.doesNotMatch(r.all, /"drop" holds/);
  });

  test('scripts/instantiate.mjs with conflict markers is named as such, never a SyntaxError', () => {
    const scripts = join(scratch('scripts'), 'scripts');
    mkdirSync(join(scripts, 'lib'), { recursive: true });
    for (const file of ['check-fork.mjs', 'lib/entry.mjs', 'lib/drop.mjs', 'lib/rewrite.mjs'])
      copyFileSync(join(dirname(script), file), join(scripts, file));
    writeFileSync(
      join(scripts, 'instantiate.mjs'),
      `export const TEMPLATE_ONLY_FILES = [];\n${OPEN} HEAD\nexport const TEMPLATE_ONLY_SCRIPTS = [];\n=======\nexport const TEMPLATE_ONLY_SCRIPTS = ['x'];\n${CLOSE} tool-template\n`
    );
    for (const dir of [tool, scratch('unjoined')]) {
      if (dir !== tool) git(dir, 'init', '-q');
      const r = spawnSync(process.execPath, [join(scripts, 'check-fork.mjs')], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, FORK_CHECK_ROOT: dir }
      });
      assert.equal(r.status, 1, r.stdout + r.stderr);
      assert.match(r.stderr, /scripts\/instantiate\.mjs holds conflict markers/);
      assert.doesNotMatch(r.stderr, /SyntaxError/);
    }
  });

  test('a root command only the template carries, or one that runs a file only the template carries, fails', () => {
    const dir = copy(tool);
    const [command] = TEMPLATE_ONLY_SCRIPTS;
    write(
      dir,
      'package.json',
      `${JSON.stringify({ name: 'sample', scripts: { [command]: 'node scripts/x.mjs', mine: 'node scripts/check-workflows.mjs --diff', build: 'tsc' } }, null, 2)}\n`
    );
    commit(dir, 'two commands of the template left behind by a conflicted merge');
    const r = check(dir);
    assert.equal(r.code, 1, r.all);
    assert.ok(r.stderr.includes(`package.json: the command "${command}" is the template's`), r.stderr);
    assert.match(r.stderr, /the command "mine" is the template's \(it runs scripts\/check-workflows\.mjs, /);
    assert.doesNotMatch(r.stderr, /the command "build"/);
    assert.deepEqual(
      commandProblems({ scripts: { build: 'tsc', 'fork:check': 'node scripts/check-fork.mjs' } }),
      []
    );
    assert.deepEqual(commandProblems({}), []);
  });

  test('a joined tool whose record was deleted fails and says to restore it, never reads as not joined', () => {
    const dir = copy(tool);
    rmSync(join(dir, RECORD));
    commit(dir, 'the record deleted');
    const r = check(dir);
    assert.equal(r.code, 1, r.all);
    assert.match(r.stderr, /\.template-sync\.json is missing, but the history holds a carrier commit/);
    assert.match(r.stderr, /Restore it from git/);
  });

  test('a squashed sync fails and says how to repair, even when the squash message quotes the trailer', () => {
    const dir = copy(tool);
    // What the base holds after a squash: one ordinary commit, the person as its author, and the
    // carrier's message quoted in its body. The carrier of the new `synced` is not an ancestor.
    write(dir, 'README.md', '# Sample, from the template, later\n');
    write(dir, RECORD, record(LATER_SHA));
    commit(dir, `Sync from the tool template (#12)\n\n* ${carrierMessage(LATER_SHA)}`);
    const r = check(dir);
    assert.equal(r.code, 1, r.all);
    assert.match(r.stderr, /no ancestor of HEAD is the carrier commit of the template at bbbbbbb/);
    assert.match(r.stderr, /template-sync\.mjs sync --tool/);
  });

  test('a rebased sync fails too: the carrier author is kept, its committer is not', () => {
    const dir = copy(tool);
    write(dir, RECORD, record(LATER_SHA));
    git(dir, 'add', '-A');
    git(
      dir,
      '-c',
      'user.name=GitHub',
      '-c',
      'user.email=noreply@github.com',
      'commit',
      '-q',
      `--author=Antasphere tool template <${CARRIER_AUTHOR}>`,
      '-m',
      carrierMessage(LATER_SHA)
    );
    const r = check(dir);
    assert.equal(r.code, 1, r.all);
    assert.match(r.stderr, /no ancestor of HEAD is the carrier commit/);
  });

  test('in a shallow clone the history check is skipped, and the line says so', () => {
    const squashed = copy(tool);
    write(squashed, RECORD, record(LATER_SHA));
    commit(squashed, 'Sync from the tool template (#12), squashed');
    const shallow = join(scratch('shallow'), 'tool');
    execFileSync('git', ['clone', '-q', '--depth', '1', '-b', 'dev', pathToFileURL(squashed).href, shallow]);
    const r = check(shallow);
    assert.equal(r.code, 0, r.all);
    assert.match(r.stdout, /the history check is skipped: this is a shallow clone\n$/);
  });
});

// The sign-in gate. Every value here is invented, and each is built, never spelled:
// no line of this file is the shape the gate refuses.
describe('a sign-in written under apps/dashboard/e2e/', () => {
  const FIELD = 'Pass' + 'word';
  const SECRET = ['planted', 'not', 'real', '42'].join('-');
  const PERSON = ['jane', 'roe'].join('.') + '@' + 'acme-mail.io';
  const HELPER = 'apps/dashboard/e2e/shot.dev.mjs';
  // The helpers' sign-in as the template writes it, the very lines a made product's rewrite produces.
  const ENV_FORM =
    "await page.getByRole('textbox', { name: 'Email' }).fill(process.env.OWNER_EMAIL ?? 'owner@example.com');\n" +
    `await page.getByRole('textbox', { name: '${FIELD}' }).fill(process.env.OWNER_${FIELD.toUpperCase()} ?? '');\n`;
  const planted = (address = 'owner@example.com', password = `'${SECRET}'`) =>
    `await page.getByRole('textbox', { name: 'Email' }).fill('${address}');\n` +
    `await page.getByRole('textbox', { name: '${FIELD}' }).fill(${password});\n`;

  test('a string literal passed to the fill of a Password field is a hit, on its line', () => {
    assert.deepEqual(signInHits(planted()), [{ line: 2, kind: 'password' }]);
  });

  test('the environment form passes, and so does an address at example.com', () => {
    assert.deepEqual(signInHits(ENV_FORM), []);
    assert.deepEqual(
      signInHits(planted('owner@example.com', `process.env.OWNER_${FIELD.toUpperCase()}`)),
      []
    );
  });

  test('a literal left as the fallback of the environment is still a hit', () => {
    const text = planted('owner@example.com', `process.env.OWNER_${FIELD.toUpperCase()} ?? '${SECRET}'`);
    assert.deepEqual(signInHits(text), [{ line: 2, kind: 'password' }]);
  });

  test('the field is read across a chain of lines, by label or by a name declared for it', () => {
    const chained = `await page\n  .getByLabel(/${FIELD.toLowerCase()}/i)\n  .first()\n  .fill('${SECRET}');\n`;
    assert.deepEqual(signInHits(chained), [{ line: 4, kind: 'password' }]);
    const named = `const field = page.getByLabel('${FIELD}');\nawait field.fill(\`${SECRET}\`);\n`;
    assert.deepEqual(signInHits(named), [{ line: 2, kind: 'password' }]);
    // A literal in another field, or an interpolation alone, is no password written.
    assert.deepEqual(signInHits("await page.getByLabel('Name').fill('Ada');\n"), []);
    assert.deepEqual(signInHits(`await page.getByLabel('${FIELD}').fill(\`\${who.secret}\`);\n`), []);
  });

  test("a person's address is a hit; a reserved example domain or a role mailbox is not", () => {
    assert.deepEqual(signInHits(planted(PERSON, 'who.secret')), [{ line: 1, kind: 'address' }]);
    for (const address of [
      'owner@example.com',
      'a@example.org',
      'b@mail.example.net',
      'walk@drill.test',
      'c@tool.example',
      'noreply@acme-mail.io'
    ])
      assert.deepEqual(signInHits(`const who = '${address}';\n`), [], address);
  });

  test("an SSH remote's git account is no person; an invented person's address beside it still is", () => {
    const remotes =
      "const remote = 'git@github.com:acme/sample.git';\n" +
      "const url = 'ssh://git@github.com/acme/sample.git';\n";
    assert.deepEqual(signInHits(remotes), []);
    assert.deepEqual(signInHits(`${remotes}const who = '${PERSON}';\n`), [{ line: 3, kind: 'address' }]);
  });

  /** A template tree (a template-only file in it) with one helper of the given text. */
  function templateWith(text) {
    const dir = scratch('signin');
    git(dir, 'init', '-q', '-b', 'main');
    write(dir, TEMPLATE_ONLY_FILES[0], 'only the template carries this\n');
    write(dir, HELPER, `import { chromium } from 'playwright';\n${text}`);
    commit(dir, 'template');
    return dir;
  }

  test('the check fails in the template on a planted literal, naming file and line, never the text', () => {
    const r = check(templateWith(planted(PERSON)));
    assert.equal(r.code, 1, r.all);
    assert.match(r.stderr, /^fork: 2 problem\(s\) with a sign-in written under apps\/dashboard\/e2e\/:/);
    assert.match(r.stderr, new RegExp(`${HELPER}:2: a person's e-mail address`));
    assert.match(
      r.stderr,
      new RegExp(`${HELPER}:3: a string literal is passed to the fill of a Password field`)
    );
    assert.ok(!r.all.includes(SECRET) && !r.all.includes(PERSON), 'the output echoes a planted value');
  });

  test('the check passes in the template on the environment form', () => {
    const r = check(templateWith(ENV_FORM));
    assert.equal(r.code, 0, r.all);
    assert.equal(r.stdout, 'fork: this is the template: nothing to check\n');
  });

  test('the check fails in a joined tool too, and in one not joined yet', () => {
    const tool = copy(joinedTool());
    write(tool, 'apps/dashboard/e2e/shot.desk.mjs', planted());
    commit(tool, 'a helper of its own');
    const r = check(tool);
    assert.equal(r.code, 1, r.all);
    assert.match(r.stderr, /apps\/dashboard\/e2e\/shot\.desk\.mjs:2: a string literal is passed/);
    assert.ok(!r.all.includes(SECRET), 'the output echoes the planted value');

    const unjoined = scratch('signin-unjoined');
    git(unjoined, 'init', '-q', '-b', 'dev');
    write(unjoined, HELPER, planted());
    commit(unjoined, 'chore: scaffold');
    assert.equal(check(unjoined).code, 1);
  });
});
