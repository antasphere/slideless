// node --test scripts/entry-checks.test.mjs
//
// The test of the « am I the script Node was started on? » check (PRDCT-6562, PRDCT-6563). Node gives a
// module its real path and the command line the path as typed, so a script reached through a symbolic
// link (on macOS /tmp is one) used to skip its main and exit 0 in silence. Proves three things: the one
// helper (scripts/lib/entry.mjs) answers yes through a link and no for an importer; no script of this
// tree keeps the old comparison; and each script, called by an absolute path through a linked folder,
// does its own work, judged by its own words. The checks job of CI runs this file by name, in the
// template and in every tool, so it reads a tool's own scripts too: a script of the template a tool does
// not carry (the copy guards, the shell carrier, the sync) is skipped where it is absent.
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isEntry } from './lib/entry.mjs';

const root = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const ENTRY = join(root, 'scripts/lib/entry.mjs');
const THIS = 'scripts/entry-checks.test.mjs';

const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A real scratch folder under the system temp folder, removed at the end. */
function scratch(prefix) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `entry-checks-${prefix}-`)));
  dirs.push(dir);
  return dir;
}

/** `node <file> <args>` from `cwd`: its exit code and its two outputs. */
function run(file, args, cwd) {
  const result = spawnSync(process.execPath, [file, ...args], { cwd, encoding: 'utf8', timeout: 60_000 });
  return {
    code: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    all: result.stdout + result.stderr
  };
}

describe('the helper', () => {
  const real = scratch('probe');
  writeFileSync(
    join(real, 'probe.mjs'),
    `import { isEntry } from ${JSON.stringify(pathToFileURL(ENTRY).href)};\n` +
      "if (isEntry(import.meta.url)) console.log('ran');\n"
  );
  writeFileSync(join(real, 'importer.mjs'), "import './probe.mjs';\n");
  const link = join(scratch('probe-link'), 'link');
  symlinkSync(real, link);

  test('the script called by its real path runs', () => {
    const r = run(join(real, 'probe.mjs'), [], real);
    assert.equal(r.code, 0, r.all);
    assert.equal(r.stdout, 'ran\n');
  });

  test('the script called through a symbolic link runs', () => {
    const r = run(join(link, 'probe.mjs'), [], dirname(link));
    assert.equal(r.code, 0, r.all);
    assert.equal(r.stdout, 'ran\n');
  });

  test('a module imported by another script does not run', () => {
    const r = run(join(real, 'importer.mjs'), [], real);
    assert.equal(r.code, 0, r.all);
    assert.equal(r.stdout, '');
  });

  test('no started file, or one that names nothing, is not this module', () => {
    // An explicit undefined takes the default, process.argv[1], which under node --test is this very file:
    // the empty path stands for « nothing started » here, and node -e (no argv[1] at all) shows the default.
    assert.equal(isEntry(import.meta.url, ''), false);
    assert.equal(isEntry(import.meta.url, '/no/such/file'), false);
    const inline = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { isEntry } from ${JSON.stringify(pathToFileURL(ENTRY).href)};\n` +
          `console.log(String(isEntry(${JSON.stringify(pathToFileURL(ENTRY).href)})));`
      ],
      { cwd: real, encoding: 'utf8' }
    );
    assert.equal(inline.stdout, 'false\n', inline.stderr);
  });
});

// A script that cannot import the helper makes both sides real itself, in this one form: a TypeScript
// script (it cannot import the helper across its package), or a script that travels without the
// repository (a package's build script copied into the image's build stage, a plugin's script), whose
// `scripts/lib/entry.mjs` is not there to import. Any .ts or .mjs file may (a tool writes its own).
const IN_PLACE = 'realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url';
// Read on the text with its white space collapsed, so a comparison written over two lines is seen too. A
// statement ends at `;`, `{` or `}`, except inside a template literal's `${…}`: the old comparison was
// often written `import.meta.url === \`file://${process.argv[1]}\``, with the name inside one.
const TOGETHER =
  /import\.meta\.url(?:[^;{}]|\$\{)*process\.argv\[1\]|process\.argv\[1\]\}?[^;{}]*import\.meta\.url/g;

/** The statements of one file that compare the two paths in a way the rule refuses. */
function offendersIn(file, text) {
  const offenders = [];
  const flat = text.replace(/\s+/g, ' ');
  for (const match of flat.matchAll(TOGETHER)) {
    const statement = match[0];
    // The match starts at the first of the two names, inside the form: read the form around it.
    const around = flat.slice(
      Math.max(0, match.index - 'realpathSync('.length),
      match.index + statement.length
    );
    if (/\.(ts|mjs)$/.test(file) && around.includes(IN_PLACE)) continue;
    offenders.push(`${file}: ${statement.slice(0, 160)}`);
  }
  return offenders;
}

describe('no script keeps the old check', () => {
  const tracked = execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter((f) => /\.(mjs|js|ts)$/.test(f) && !f.split('/').includes('node_modules'))
    .filter((f) => existsSync(join(root, f)));

  test('the in-place form is accepted in a .ts or .mjs file, and the old comparison nowhere', () => {
    const inPlace =
      'if (realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();';
    const old = "if (import.meta.url === 'file://' + process.argv[1]) main();";
    assert.deepEqual(offendersIn('scripts/build.ts', inPlace), []);
    assert.deepEqual(offendersIn('plugin/scripts/copy.mjs', inPlace), []);
    assert.equal(offendersIn('scripts/build.js', inPlace).length, 1);
    // The old comparison in its two other spellings: a template literal, either side first.
    const literal = 'if (import.meta.url === `file://${process.argv[1]}`) main();';
    const reversed = 'if (`file://${process.argv[1]}` === import.meta.url) main();';
    for (const file of ['scripts/build.ts', 'plugin/scripts/copy.mjs', 'scripts/build.js'])
      for (const text of [old, literal, reversed])
        assert.equal(offendersIn(file, text).length, 1, `${file}: ${text}`);
  });

  test('no statement compares import.meta.url with process.argv[1] outside the helper', () => {
    const offenders = [];
    for (const file of tracked) {
      if (file === 'scripts/lib/entry.mjs' || file === THIS) continue;
      offenders.push(...offendersIn(file, readFileSync(join(root, file), 'utf8')));
    }
    assert.deepEqual(offenders, []);
  });

  test('every script that asks isEntry imports it from lib/entry.mjs, from any depth', () => {
    const askers = tracked.filter(
      (f) => f.endsWith('.mjs') && readFileSync(join(root, f), 'utf8').includes('isEntry(import.meta.url)')
    );
    assert.ok(askers.length > 0, 'at least one script asks the helper');
    for (const file of askers) {
      if (file === THIS) continue;
      assert.match(
        readFileSync(join(root, file), 'utf8'),
        /^import \{ isEntry \} from '(\.\.?\/)+(scripts\/)?lib\/entry\.mjs';$/m,
        file
      );
    }
  });
});

describe('each script, called through a linked folder, does its work', () => {
  const place = scratch('cwd');
  const linked = join(place, 'repo');
  symlinkSync(root, linked);

  // Each case runs where its script is in the tree, and is skipped (said in the run) where it is not.
  const absent = (script) => !existsSync(join(root, script)) && `${script} is not in this tree`;

  test(
    'scripts/check-workflows.mjs: checks the workflows',
    { skip: absent('scripts/check-workflows.mjs') },
    () => {
      const r = run(join(linked, 'scripts/check-workflows.mjs'), [], place);
      assert.equal(r.code, 0, r.all);
      assert.match(r.stdout, /^workflows: /m);
    }
  );

  test(
    'scripts/check-shell-copies.mjs: checks the dashboard shell',
    { skip: absent('scripts/check-shell-copies.mjs') },
    () => {
      const r = run(join(linked, 'scripts/check-shell-copies.mjs'), [], place);
      assert.equal(r.code, 0, r.all);
      assert.match(r.stdout, /^dashboard shell: \d+ files match /m);
    }
  );

  test(
    'scripts/check-fork.mjs: checks the link to the template',
    { skip: absent('scripts/check-fork.mjs') },
    () => {
      const r = run(join(linked, 'scripts/check-fork.mjs'), [], place);
      assert.equal(r.code, 0, r.all);
      assert.match(r.stdout, /^fork: /m);
    }
  );

  test(
    'scripts/template-sync.mjs: with no command, prints its usage and touches nothing',
    { skip: absent('scripts/template-sync.mjs') },
    () => {
      const r = run(join(linked, 'scripts/template-sync.mjs'), [], place);
      assert.equal(r.code, 2, r.all);
      assert.equal(r.stdout, '');
      assert.match(r.stderr, /usage/i);
    }
  );

  test(
    'scripts/instantiate.mjs: prints the identity on record',
    { skip: absent('scripts/instantiate.mjs') },
    () => {
      const r = run(join(linked, 'scripts/instantiate.mjs'), ['--current'], place);
      assert.equal(r.code, 0, r.all);
      const name = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name;
      assert.equal(JSON.parse(r.stdout).slug, name);
    }
  );

  test(
    'scripts/shell-patch.mjs: with no --from, prints its usage and touches nothing',
    { skip: absent('scripts/shell-patch.mjs') },
    () => {
      const r = run(join(linked, 'scripts/shell-patch.mjs'), [], place);
      assert.equal(r.code, 2, r.all);
      assert.equal(
        r.stderr,
        'usage: shell-patch.mjs --from <rev> [--to <rev>] [--target <dir>] [--template <dir>] [--dry-run] [--out <file>]\n'
      );
    }
  );
});
