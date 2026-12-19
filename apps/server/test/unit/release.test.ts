import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * PRDCT-2340, tested as BEHAVIOR: the release script is run for real (a
 * child `node` process, exactly as `pnpm release` and release.yml run it)
 * against a throwaway git repository shaped like this one — the version
 * carriers, a `dev` branch, an annotated tag on the last release, and, where the
 * case needs one, a bare origin the tags are pushed to.
 *
 * The contract pinned here:
 *   - a bump moves every version carrier together (root, apps/server,
 *     packages/cli and the CLI's VERSION constant — one version per tool), at the TOP-LEVEL field even
 *     when a nested "version" line sits above it, commits with the release
 *     subject and makes an ANNOTATED tag on that commit, leaving the tree
 *     clean; the file formatting survives byte for byte;
 *   - it refuses a dirty tree (tracked changes; an untracked file is a
 *     recorded non-blocker), a branch other than dev, disagreeing package
 *     files, a tag that already exists locally OR on origin, and it writes
 *     nothing on --dry-run;
 *   - the guard (what release.yml runs first) FAILS when the package version
 *     already carries a v-tag on another commit — the forgotten bump — also
 *     from a shallow or --no-tags clone, because it asks origin; it passes
 *     when the tag points at HEAD and when the version has no tag at all; and
 *     with no origin it refuses a shallow checkout rather than guess. A guard
 *     that never fires is the silent failure this pins.
 */
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const script = join(repoRoot, 'scripts', 'release.mjs');

let root: string;
let origin: string;

/**
 * A child process, ASYNCHRONOUS on purpose (PRDCT-6103): a synchronous one
 * holds the vitest worker's event loop for as long as git or the script runs,
 * and on a loaded machine this file once held it past the 60 s vitest gives a
 * worker to report (`Timeout calling "onTaskUpdate"`). Awaited, the loop is
 * free between processes. Same answer as `spawnSync`'s: status, stdout, stderr.
 */
function spawnIn(
  cwd: string,
  command: string,
  args: string[]
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
    child.on('error', fail);
    child.on('close', (status) => done({ status, stdout, stderr }));
  });
}
async function gitIn(cwd: string, ...args: string[]) {
  const r = await spawnIn(cwd, 'git', args);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function git(...args: string[]) {
  return gitIn(root, ...args);
}
function runIn(cwd: string, ...args: string[]) {
  return spawnIn(cwd, process.execPath, [script, ...args]);
}
function run(...args: string[]) {
  return runIn(root, ...args);
}
async function configure(cwd: string) {
  await gitIn(cwd, 'config', 'user.email', 'test@example.com');
  await gitIn(cwd, 'config', 'user.name', 'Test');
  await gitIn(cwd, 'config', 'commit.gpgsign', 'false');
  await gitIn(cwd, 'config', 'tag.gpgsign', 'false');
}
function writeVersionFiles(
  rootVersion: string,
  serverVersion: string = rootVersion,
  cliVersion: string = rootVersion,
  cliConstant: string = cliVersion
) {
  // Deliberately distinct shapes: the rewrite must touch the top-level version line only.
  writeFileSync(
    join(root, 'package.json'),
    `{\n  "name": "slideless",\n  "private": true,\n  "version": "${rootVersion}",\n  "scripts": {}\n}\n`
  );
  mkdirSync(join(root, 'apps/server'), { recursive: true });
  writeFileSync(
    join(root, 'apps/server/package.json'),
    `{\n  "name": "@slideless/server",\n  "version": "${serverVersion}",\n  "dependencies": { "version": "not-this-one" }\n}\n`
  );
  // The CLI ships at the app's number (one version per tool): its package and
  // the VERSION constant its binary reports move with the other two.
  mkdirSync(join(root, 'packages/cli/src'), { recursive: true });
  writeFileSync(
    join(root, 'packages/cli/package.json'),
    `{\n  "name": "@antasphere/slideless",\n  "version": "${cliVersion}",\n  "bin": { "slideless": "./dist/bin.js" }\n}\n`
  );
  writeFileSync(
    join(root, 'packages/cli/src/index.ts'),
    `import { cli } from './cli.js';\n\nconst VERSION = '${cliConstant}';\n\nexport const program = cli(VERSION);\n`
  );
}
function cliConstant(cwd: string = root) {
  return readFileSync(join(cwd, 'packages/cli/src/index.ts'), 'utf8').match(
    /^const VERSION = '([^']*)';$/m
  )?.[1];
}
function version(file: string, cwd: string = root) {
  return (JSON.parse(readFileSync(join(cwd, file), 'utf8')) as { version: string }).version;
}
/** A bare origin holding dev and every tag, wired as `origin` of the working repo. */
async function withOrigin() {
  await gitIn(origin, 'init', '-q', '--bare', '-b', 'dev'); // HEAD on dev, so a clone checks dev out
  await git('remote', 'add', 'origin', origin);
  await git('push', '-q', 'origin', 'dev', '--tags');
}
/** A clone of origin into a fresh directory, `extra` being the clone flags under test. */
async function cloneOrigin(...extra: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'slideless-release-clone-'));
  // file:// and not the bare path: git silently ignores --depth on a local-path clone.
  await gitIn(tmpdir(), 'clone', '-q', ...extra, `file://${origin}`, dir);
  await configure(dir);
  return dir;
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'slideless-release-'));
  origin = `${root}-origin.git`;
  mkdirSync(origin);
  await git('init', '-q', '-b', 'dev');
  await configure(root);
  writeVersionFiles('0.3.0');
  await git('add', '-A');
  await git('commit', '-q', '-m', 'chore(release): slideless 0.3.0');
  await git('tag', '-a', 'v0.3.0', '-m', 'chore(release): slideless 0.3.0');
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(origin, { recursive: true, force: true });
});

describe('pnpm release <kind>', () => {
  it('bumps both package files, commits and makes an annotated tag on the commit', async () => {
    const before = readFileSync(join(root, 'apps/server/package.json'), 'utf8');
    const r = await run('minor', '--title', 'forms remember their answers');
    expect(r.status, r.stderr).toBe(0);
    expect(version('package.json')).toBe('0.4.0');
    expect(version('apps/server/package.json')).toBe('0.4.0');
    expect(version('packages/cli/package.json')).toBe('0.4.0');
    expect(cliConstant()).toBe('0.4.0');
    expect((await git('show', '--name-only', '--format=', 'HEAD')).split('\n').sort()).toEqual([
      'apps/server/package.json',
      'package.json',
      'packages/cli/package.json',
      'packages/cli/src/index.ts'
    ]);
    // Only the version line moved; the decoy "version" key under dependencies did not.
    expect(readFileSync(join(root, 'apps/server/package.json'), 'utf8')).toBe(
      before.replace('"version": "0.3.0"', '"version": "0.4.0"')
    );
    expect(await git('log', '-1', '--format=%s')).toBe(
      'chore(release): slideless 0.4.0 — forms remember their answers'
    );
    expect(await git('cat-file', '-t', 'v0.4.0')).toBe('tag'); // annotated, not lightweight
    expect(await git('rev-parse', 'v0.4.0^{commit}')).toBe(await git('rev-parse', 'HEAD'));
    expect(await git('tag', '-l', '--format=%(subject)', 'v0.4.0')).toBe(
      'chore(release): slideless 0.4.0 — forms remember their answers'
    );
    expect(await git('status', '--porcelain')).toBe('');
    expect(r.stdout).toContain('git push origin dev v0.4.0');
    expect(r.stdout).toContain('git push origin origin/dev:refs/heads/prod');
  });

  it.each([
    ['patch', '0.3.1'],
    ['minor', '0.4.0'],
    ['major', '1.0.0']
  ])('%s → %s', async (kind, expected) => {
    expect((await run(kind)).status).toBe(0);
    expect(version('package.json')).toBe(expected);
    expect(await git('rev-parse', `v${expected}^{commit}`)).toBe(await git('rev-parse', 'HEAD'));
  });

  it('moves the TOP-LEVEL version even when a nested "version" line sits above it in both files', async () => {
    // The shape a settings block above the version field takes (pnpm.overrides,
    // a nested dependency pin): the first "version" line is not the field.
    writeFileSync(
      join(root, 'package.json'),
      `{\n  "pnpm": {\n    "overrides": {\n      "version": "0.3.0"\n    }\n  },\n  "name": "slideless",\n  "version": "0.3.0"\n}\n`
    );
    writeFileSync(
      join(root, 'apps/server/package.json'),
      `{\n  "resolutions": {\n    "version": "0.3.0"\n  },\n  "name": "@slideless/server",\n  "version": "0.3.0"\n}\n`
    );
    await git('commit', '-q', '-am', 'a settings block above the version');
    const r = await run('patch');
    expect(r.status, r.stderr).toBe(0);
    expect(version('package.json')).toBe('0.3.1');
    expect(version('apps/server/package.json')).toBe('0.3.1');
    // The decoys stayed where they were.
    expect(readFileSync(join(root, 'package.json'), 'utf8')).toContain(
      '"overrides": {\n      "version": "0.3.0"'
    );
    expect(readFileSync(join(root, 'apps/server/package.json'), 'utf8')).toContain(
      '"resolutions": {\n    "version": "0.3.0"'
    );
    expect((await run('guard')).status).toBe(0);
  });

  it('picks the top-level line by JSON depth, so mixed tabs and spaces cannot mislead it', async () => {
    // A decoy indented with ONE tab above a top-level field indented with TWO
    // spaces: shorter indentation, deeper structure. Depth wins.
    writeFileSync(
      join(root, 'package.json'),
      `{\n  "pnpm": {\n\t"version": "0.3.0"\n  },\n  "name": "slideless",\n  "version": "0.3.0"\n}\n`
    );
    await git('commit', '-q', '-am', 'mixed indentation');
    const r = await run('patch');
    expect(r.status, r.stderr).toBe(0);
    expect(version('package.json')).toBe('0.3.1');
    expect(readFileSync(join(root, 'package.json'), 'utf8')).toContain('\t"version": "0.3.0"');
  });

  it('is not fooled by an escaped quote and a brace inside a string value above the field', async () => {
    // The scanner must treat \" as part of the string: otherwise the brace that
    // follows counts, every later line is mis-depthed, and the field is lost.
    writeFileSync(
      join(root, 'package.json'),
      `{\n  "description": "he said \\" and { here",\n  "o": {\n    "version": "0.3.0"\n  },\n  "name": "slideless",\n  "version": "0.3.0"\n}\n`
    );
    await git('commit', '-q', '-am', 'an escaped quote in a value');
    const r = await run('patch');
    expect(r.status, r.stderr).toBe(0);
    expect(version('package.json')).toBe('0.3.1');
    expect(readFileSync(join(root, 'package.json'), 'utf8')).toContain('"o": {\n    "version": "0.3.0"');
  });

  it('refuses a file where the top-level version line cannot be identified, and writes nothing', async () => {
    // Two top-level "version" keys: JSON.parse keeps the last, the pick is
    // ambiguous, and the release must stop before touching either file.
    writeFileSync(
      join(root, 'package.json'),
      `{\n  "version": "0.3.0",\n  "name": "slideless",\n  "version": "0.3.0"\n}\n`
    );
    await git('commit', '-q', '-am', 'a duplicate key');
    const r = await run('patch');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('expected exactly one top-level line');
    expect(version('apps/server/package.json')).toBe('0.3.0');
    expect(await git('status', '--porcelain')).toBe('');
    expect((await spawnIn(root, 'git', ['rev-parse', '-q', '--verify', 'refs/tags/v0.3.1'])).status).not.toBe(
      0
    );
  });

  it('writes nothing on --dry-run', async () => {
    const r = await run('patch', '--dry-run');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('0.3.0 → 0.3.1');
    expect(version('package.json')).toBe('0.3.0');
    expect((await spawnIn(root, 'git', ['rev-parse', '-q', '--verify', 'refs/tags/v0.3.1'])).status).not.toBe(
      0
    );
    expect(await git('rev-parse', 'HEAD')).toBe(await git('rev-parse', 'v0.3.0^{commit}'));
  });

  it('pushes dev and the tag on --push, and prints the promotion alone', async () => {
    await withOrigin();
    const r = await run('patch', '--push');
    expect(r.status, r.stderr).toBe(0);
    expect(await gitIn(origin, 'rev-parse', 'refs/heads/dev')).toBe(await git('rev-parse', 'HEAD'));
    expect(await gitIn(origin, 'rev-parse', 'v0.3.1^{commit}')).toBe(await git('rev-parse', 'HEAD'));
    expect(r.stdout).toContain('next:\n  git push origin origin/dev:refs/heads/prod');
    expect(r.stdout).not.toContain('git push origin dev v0.3.1');
  });

  it('refuses a dirty tree', async () => {
    writeFileSync(join(root, 'package.json'), readFileSync(join(root, 'package.json'), 'utf8') + '\n');
    const r = await run('patch');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('not clean');
    expect(await git('rev-parse', 'HEAD')).toBe(await git('rev-parse', 'v0.3.0^{commit}'));
  });

  it('is not blocked by an untracked file: it never reaches the release commit', async () => {
    writeFileSync(join(root, 'scratch.txt'), 'leftover\n');
    const r = await run('patch');
    expect(r.status, r.stderr).toBe(0);
    expect(await git('show', '--stat', '--format=', 'HEAD')).not.toContain('scratch.txt');
    expect(await git('status', '--porcelain')).toBe('?? scratch.txt');
  });

  it('refuses a branch other than dev', async () => {
    await git('checkout', '-q', '-b', 'lane/something');
    const r = await run('patch');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('releases are cut on dev');
    expect(version('package.json')).toBe('0.3.0');
  });

  it('refuses disagreeing package files instead of guessing', async () => {
    writeVersionFiles('0.3.0', '0.2.9');
    await git('commit', '-q', '-am', 'half a bump');
    const r = await run('patch');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('disagree');
  });

  it('refuses a CLI left on a series of its own, in its package or in its VERSION constant', async () => {
    writeVersionFiles('0.3.0', '0.3.0', '0.2.9');
    await git('commit', '-q', '-am', 'the CLI behind the app');
    let r = await run('patch');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('packages/cli/package.json 0.2.9');
    writeVersionFiles('0.3.0', '0.3.0', '0.3.0', '0.2.9');
    await git('commit', '-q', '-am', 'the constant behind the package');
    r = await run('patch');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('packages/cli/src/index.ts 0.2.9');
    expect(version('package.json')).toBe('0.3.0');
  });

  it('refuses a tag that already exists locally', async () => {
    await git('tag', 'v0.3.1', 'HEAD');
    const r = await run('patch');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('v0.3.1 already exists locally');
    expect(version('package.json')).toBe('0.3.0');
  });

  it('refuses a tag that already exists on origin, cut from another machine', async () => {
    await withOrigin();
    await git('tag', 'v0.3.1', 'HEAD');
    await git('push', '-q', 'origin', 'v0.3.1');
    await git('tag', '-d', 'v0.3.1');
    const r = await run('patch');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('v0.3.1 already exists on origin');
    expect(version('package.json')).toBe('0.3.0');
  });

  it('refuses an unknown kind, an unknown option, and a flag where the title should be', async () => {
    expect((await run('bump')).status).toBe(1);
    expect((await run('patch', '--yolo')).status).toBe(1);
    const r = await run('patch', '--title', '--push');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('--title needs a value');
    expect(version('package.json')).toBe('0.3.0');
    expect(await git('rev-parse', 'HEAD')).toBe(await git('rev-parse', 'v0.3.0^{commit}'));
  });
});

describe('release guard (what release.yml runs first on every push)', () => {
  it('passes when the version tag points at HEAD: this is the release', async () => {
    const r = await run('guard');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('points at HEAD');
  });

  it('FAILS on the forgotten bump: the version already carries a tag on another commit', async () => {
    writeFileSync(join(root, 'README.md'), 'a week of real work\n');
    await git('add', '-A');
    await git('commit', '-q', '-m', 'feat: something users see');
    const r = await run('guard');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('0.3.0 is already released');
    expect(r.stderr).toContain('pnpm release');
  });

  it('passes when the version moved and carries no tag yet', async () => {
    writeVersionFiles('0.4.0');
    await git('commit', '-q', '-am', 'chore(release): slideless 0.4.0');
    const r = await run('guard');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('no tag yet');
  });

  it('passes right after pnpm release, and fails again on the next untagged commit', async () => {
    expect((await run('patch')).status).toBe(0);
    expect((await run('guard')).status).toBe(0);
    writeFileSync(join(root, 'README.md'), 'more work\n');
    await git('add', '-A');
    await git('commit', '-q', '-m', 'fix: something');
    expect((await run('guard')).status).toBe(1);
  });

  it('fails on disagreeing package files, the half-bump', async () => {
    writeVersionFiles('0.4.0', '0.3.0');
    await git('commit', '-q', '-am', 'half a bump');
    const r = await run('guard');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('disagree');
  });

  it('fails when the CLI version differs from the app version', async () => {
    writeVersionFiles('0.4.0', '0.4.0', '0.3.0');
    await git('commit', '-q', '-am', 'chore(release): slideless 0.4.0, the CLI forgotten');
    const r = await run('guard');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('disagree');
  });

  it('FAILS on the forgotten bump from a shallow clone, the CI checkout shape: it asks origin', async () => {
    writeFileSync(join(root, 'README.md'), 'a week of real work\n');
    await git('add', '-A');
    await git('commit', '-q', '-m', 'feat: something users see');
    await withOrigin();
    const shallow = await cloneOrigin('--depth', '1');
    expect(await gitIn(shallow, 'tag')).toBe(''); // the clone holds no tag at all
    const r = await runIn(shallow, 'guard');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('v0.3.0 on origin points at');
    rmSync(shallow, { recursive: true, force: true });
  });

  it('FAILS on the forgotten bump from a --no-tags clone: the tag lives on origin only', async () => {
    writeFileSync(join(root, 'README.md'), 'a week of real work\n');
    await git('add', '-A');
    await git('commit', '-q', '-m', 'feat: something users see');
    await withOrigin();
    const clone = await cloneOrigin('--no-tags');
    expect(await gitIn(clone, 'tag')).toBe('');
    const r = await runIn(clone, 'guard');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('0.3.0 is already released');
    rmSync(clone, { recursive: true, force: true });
  });

  it('passes from a shallow clone when the tag on origin points at HEAD', async () => {
    await withOrigin();
    const shallow = await cloneOrigin('--depth', '1');
    const r = await runIn(shallow, 'guard');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('v0.3.0 on origin points at HEAD');
    rmSync(shallow, { recursive: true, force: true });
  });

  it('refuses to answer from a shallow checkout that has no origin to ask', async () => {
    await withOrigin();
    const shallow = await cloneOrigin('--depth', '1');
    await gitIn(shallow, 'remote', 'remove', 'origin');
    const r = await runIn(shallow, 'guard');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('cannot verify');
    rmSync(shallow, { recursive: true, force: true });
  });

  it('FAILS on a release cut here and not pushed: the tag lives in this checkout only, origin has nothing', async () => {
    await withOrigin();
    expect((await run('patch')).status).toBe(0); // v0.3.1 made locally, no --push
    await git('push', '-q', 'origin', 'dev'); // the branch pushed, the tag forgotten
    writeFileSync(join(root, 'README.md'), 'a week of real work\n');
    await git('add', '-A');
    await git('commit', '-q', '-m', 'feat: something users see');
    expect(await gitIn(origin, 'tag')).toBe('v0.3.0'); // origin never saw v0.3.1
    const r = await run('guard');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('v0.3.1 on this checkout points at');
  });

  it('takes no options', async () => {
    const r = await run('guard', '--dry-run');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('guard takes no options');
  });
});
