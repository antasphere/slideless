// The last step of a release, run for real: `node --test scripts/announce-step.test.mjs`.
//
// release.yml announces a release in one of two ways, and the repository variable
// RELEASE_ANNOUNCER_URL says which: empty, the two old steps (a stored App key, a dispatch);
// set, the step « Announce the release », which shows the release announcer this run's own
// identity token (PRDCT-7135). This test reads the workflow file itself. It holds the two
// ways to one another (for any value of the variable exactly one runs), then takes the
// announce step's own lines out of the file and runs them with bash, over a stand-in `curl`
// and a stand-in `sleep` put first on the PATH: nothing is asked of GitHub or of the
// announcer, and every token, digest and address below is invented here.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workflow = readFileSync(join(root, '.github/workflows/release.yml'), 'utf8');

/** One step of the publish job: its lines, from `      - ` up to the next step or the end of the job. */
function stepOf(opening) {
  const lines = workflow.split('\n');
  const starts = lines.flatMap((line, at) => (line === opening ? [at] : []));
  assert.equal(starts.length, 1, `one step opening with « ${opening.trim()} » in release.yml`);
  let end = starts[0] + 1;
  while (end < lines.length && !/^ {6}- /.test(lines[end]) && !/^ {0,4}\S/.test(lines[end])) end += 1;
  const body = lines.slice(starts[0], end);
  const conditions = body
    .filter((line) => /^ {8}if: /.test(line))
    .map((line) => line.slice('        if: '.length));
  assert.equal(conditions.length, 1, `one \`if\` on the step « ${opening.trim()} »`);
  const run = body.findIndex((line) => line === '        run: |');
  return {
    at: starts[0],
    text: body.join('\n'),
    condition: conditions[0],
    script:
      run < 0
        ? ''
        : body
            .slice(run + 1)
            .map((line) => line.slice(10))
            .join('\n')
  };
}
const announce = stepOf('      - name: Announce the release');
const dispatch = stepOf('      - name: Dispatch the fleet roll');
const tokenStep = (() => {
  const lines = workflow.split('\n');
  const at = lines.findIndex(
    (line, i) =>
      line === '      - uses: actions/create-github-app-token@v1' && lines[i + 2] === '        id: fleet'
  );
  assert.ok(at > 0, 'the step that makes the old App token, `id: fleet`');
  return { at, condition: lines[at + 1].slice('        if: '.length) };
})();
/** A release of this repository builds a second image when the step reads the renderer's digest. */
const renderer = announce.text.includes('RENDERER_DIGEST: ${{ steps.renderer-build.outputs.digest }}');

test('for any value of RELEASE_ANNOUNCER_URL exactly one way of announcing runs', () => {
  assert.equal(tokenStep.condition, dispatch.condition);
  assert.ok(dispatch.condition.endsWith(" && vars.RELEASE_ANNOUNCER_URL == ''"), dispatch.condition);
  assert.equal(announce.condition, dispatch.condition.replace(/ == ''$/, " != ''"));
  assert.ok(dispatch.condition.includes("github.ref == 'refs/heads/prod'"));
  assert.equal(workflow.split('RELEASE_ANNOUNCER_URL ==').length - 1, 2);
  assert.equal(workflow.split('RELEASE_ANNOUNCER_URL !=').length - 1, 1);
});

test('a run started by hand announces nothing, in either way', () => {
  // Where the workflow can be started by hand, each of the three steps asks for a push by name:
  // a hand run on `prod` builds the image and stops there. Where it cannot, the branch is enough.
  const byHand = /^ {2}workflow_dispatch:/m.test(workflow);
  for (const condition of [announce.condition, tokenStep.condition, dispatch.condition]) {
    assert.equal(condition.startsWith("github.event_name == 'push' && "), byHand, condition);
    assert.equal(condition.split('github.event_name').length - 1, byHand ? 1 : 0, condition);
  }
});

test('the old steps still hold the stored key and name no announcer; the new step holds no secret', () => {
  assert.ok(announce.at < tokenStep.at && tokenStep.at < dispatch.at);
  assert.ok(!announce.text.includes('secrets.'), 'the announce step reads no secret');
  assert.ok(!dispatch.text.includes('ANNOUNCER_URL }}'), 'the old dispatch does not read the announcer');
  assert.match(dispatch.script, /gh api "?repos\/antasphere\/[^ ]+\/dispatches"? --input -/);
});

test('the publish job, and it alone, may ask for its identity token', () => {
  const grants = workflow.split('\n').filter((line) => /^\s*id-token:/.test(line));
  assert.equal(grants.length, 1);
  assert.match(grants[0], /^ {6}id-token: write( |$)/);
  const publish = workflow.slice(workflow.indexOf('\n  publish:\n'));
  assert.ok(publish.includes(grants[0]), 'the grant is in the publish job');
});

const VERSION = JSON.parse(readFileSync(join(root, 'apps/server/package.json'), 'utf8')).version;
const IMAGE = '3f1c2a9d8e7b6c5a4f3e2d1c0b9a8f7e6d5c4b3a29180716f5e4d3c2b1a09f8e';
const RENDERER = '9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f';
const ADDRESS = 'https://announcer.example.com';
const TOKEN = 'invented.identity-token.made-in-this-test';
/** The two forms the announcer reads in a token's audience (Steward, apps/release-announcer/src/token.ts). */
const USUAL = /^(\d+\.\d+\.\d+)\/sha256-([0-9a-f]{64})$/;
const LONGER = /^(\d+\.\d+\.\d+)\/sha256-([0-9a-f]{64})\/renderer-sha256-([0-9a-f]{64})$/;

/** Runs the step's own lines. `answers` are the announcer's, one per call: [status, body]. */
function run(answers, change = {}) {
  const work = mkdtempSync(join(tmpdir(), 'announce-step-'));
  try {
    writeFileSync(
      join(work, 'curl'),
      `#!/usr/bin/env bash
# The stand-in: the request for the identity token, then each call of the announcer.
out="" data="" url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift ;;
    --data-binary) data="\${2#@}"; shift ;;
    -H|-w|-X|--max-time|--retry) shift ;;
    -*) ;;
    *) url="$1" ;;
  esac
  shift
done
case "$url" in
  *audience=*) printf '%s\\n' "$url" >>"$FAKE_DIR/token-urls"; printf '{"value":"%s"}' "$FAKE_TOKEN" ;;
  */announce)
    n="$(($(cat "$FAKE_DIR/count" 2>/dev/null || echo 0) + 1))"; echo "$n" >"$FAKE_DIR/count"
    printf '%s\\n' "$url" >>"$FAKE_DIR/announce-urls"
    # How many times the step's own log masked a value before this call was made.
    grep -c '^::add-mask::' "$FAKE_DIR/log" >>"$FAKE_DIR/masked"
    cp "$data" "$FAKE_DIR/body-$n"
    # No answer: as the real curl, the status written is 000 and the exit is not zero.
    [ -f "$FAKE_DIR/answer-$n.status" ] || { printf 000; echo "curl: (7) stand-in down" >&2; exit 7; }
    cp "$FAKE_DIR/answer-$n.json" "$out"
    cat "$FAKE_DIR/answer-$n.status"
    ;;
  *) echo "the stand-in curl was asked something the step should not ask: $url" >&2; exit 64 ;;
esac
`
    );
    writeFileSync(join(work, 'sleep'), '#!/usr/bin/env bash\necho "$1" >>"$FAKE_DIR/sleeps"\n');
    chmodSync(join(work, 'curl'), 0o755);
    chmodSync(join(work, 'sleep'), 0o755);
    answers.forEach(([status, body], i) => {
      writeFileSync(join(work, `answer-${i + 1}.status`), String(status));
      writeFileSync(join(work, `answer-${i + 1}.json`), JSON.stringify(body));
    });
    const env = {
      PATH: `${work}:${process.env.PATH}`,
      FAKE_DIR: work,
      FAKE_TOKEN: TOKEN,
      ANNOUNCER_URL: ADDRESS,
      IMAGE_DIGEST: `sha256:${IMAGE}`,
      ...(renderer ? { RENDERER_DIGEST: `sha256:${RENDERER}` } : {}),
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://actions.invalid/token?api-version=2',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'invented-request-token',
      RUNNER_TEMP: work,
      GITHUB_STEP_SUMMARY: join(work, 'summary'),
      GITHUB_SHA: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
      ...change
    };
    for (const name of Object.keys(env)) if (env[name] === undefined) delete env[name];
    // The step's two outputs go to one file as they are written, so the stand-in can read what the
    // log already held when each call was made.
    const log = openSync(join(work, 'log'), 'a');
    const result = spawnSync('bash', ['-c', announce.script], {
      cwd: root,
      env,
      stdio: ['ignore', log, log]
    });
    closeSync(log);
    const lines = (name) =>
      existsSync(join(work, name)) ? readFileSync(join(work, name), 'utf8').trim().split('\n') : [];
    return {
      status: result.status,
      output: readFileSync(join(work, 'log'), 'utf8'),
      masked: lines('masked'),
      audiences: lines('token-urls').map((url) => new URL(url).searchParams.get('audience')),
      calls: lines('announce-urls'),
      bodies: readdirSync(work)
        .filter((name) => name.startsWith('body-'))
        .sort()
        .map((name) => JSON.parse(readFileSync(join(work, name), 'utf8'))),
      sleeps: lines('sleeps'),
      summary: lines('summary').join('\n'),
      left: readdirSync(work).filter((name) => name === 'announce.json')
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
const ANNOUNCED = [200, { outcome: 'announced', event: 'invented-published' }];
const BUSY = [503, { outcome: 'refused', code: 'unreachable', reason: 'Try again.' }];

test('asks for a token made for this release alone and sends it with the commit subject', () => {
  const ran = run([ANNOUNCED]);
  assert.equal(ran.status, 0, ran.output);
  assert.equal(ran.audiences.length, 1);
  const [audience] = ran.audiences;
  assert.ok(audience.startsWith(`${ADDRESS}/`), audience);
  const tail = audience.slice(ADDRESS.length + 1);
  assert.equal(
    tail,
    renderer ? `${VERSION}/sha256-${IMAGE}/renderer-sha256-${RENDERER}` : `${VERSION}/sha256-${IMAGE}`
  );
  // The form the announcer reads for this repository, and not the other one.
  assert.match(tail, renderer ? LONGER : USUAL);
  assert.doesNotMatch(tail, renderer ? USUAL : LONGER);
  assert.deepEqual(ran.calls, [`${ADDRESS}/announce`]);
  const subject = execFileSync('git', ['log', '-1', '--format=%s'], { cwd: root, encoding: 'utf8' }).trim();
  assert.deepEqual(ran.bodies, [{ token: TOKEN, subject }]);
  assert.match(
    ran.summary,
    /^Announced `invented-published` for a1b2c3d \(\d+\.\d+\.\d+\) through the release announcer$/
  );
  assert.deepEqual(ran.left, [], 'the file that held the token is removed');
  // The token is masked once, is on no other line of the log, and was masked already when the one
  // call that carries it was made. In the step's own lines the mask is the first thing done with it
  // after it is read and found not empty: before it is exported, written to a file or sent.
  assert.deepEqual(ran.masked, ['1']);
  const uses = announce.script.split('\n').filter((line) => /(^|[^_A-Z])TOKEN\b/.test(line));
  assert.match(uses[0], /^TOKEN="\$\(curl /);
  assert.match(uses[1], /^\[ -n "\$TOKEN" \] \|\| /);
  assert.equal(uses[2], 'echo "::add-mask::${TOKEN}"');
  const lines = ran.output.split('\n');
  assert.equal(lines.filter((line) => line === `::add-mask::${TOKEN}`).length, 1, ran.output);
  assert.deepEqual(
    lines.filter((line) => line.includes(TOKEN) && line !== `::add-mask::${TOKEN}`),
    []
  );
});

test('reads the address without its last slash, so the audience has one slash and not two', () => {
  const ran = run([ANNOUNCED], { ANNOUNCER_URL: `${ADDRESS}/` });
  assert.equal(ran.status, 0, ran.output);
  assert.ok(ran.audiences[0].startsWith(`${ADDRESS}/${VERSION}/sha256-`), ran.audiences[0]);
  assert.deepEqual(ran.calls, [`${ADDRESS}/announce`]);
});

test('tries again on 503, 429 and no answer, with the same token, four times at most', () => {
  const later = run([BUSY, [429, {}], ANNOUNCED]);
  assert.equal(later.status, 0, later.output);
  assert.equal(later.calls.length, 3);
  assert.deepEqual(later.sleeps, ['20', '20']);
  assert.deepEqual(later.masked, ['1', '1', '1'], 'masked before each attempt');
  assert.equal(later.audiences.length, 1, 'one token for every attempt');
  assert.deepEqual(new Set(later.bodies.map((body) => body.token)), new Set([TOKEN]));

  const never = run([BUSY, BUSY, BUSY, BUSY, ANNOUNCED]);
  assert.equal(never.status, 1);
  assert.equal(never.calls.length, 4);
  assert.match(
    never.output,
    /::error::the release announcer did not announce this release \(answer 503, unreachable\)/
  );
  assert.equal(never.summary, '');

  const down = run([]);
  assert.equal(down.status, 1);
  assert.equal(down.calls.length, 4);
  assert.match(down.output, /did not announce this release \(answer 000, \)/);
});

test('fails the release on a refusal, once, saying the code and the reason', () => {
  const ran = run([
    [403, { outcome: 'refused', code: 'unknown_repository', reason: 'The repository is not on the list.' }],
    ANNOUNCED
  ]);
  assert.equal(ran.status, 1);
  assert.equal(ran.calls.length, 1);
  assert.match(
    ran.output,
    /\(answer 403, unknown_repository\): The repository is not on the list\. The image is published; roll it by hand/
  );
  assert.equal(ran.summary, '');
  // A 500 is an answer, not a busy announcer: it is not asked again.
  const broken = run([[500, { outcome: 'refused', code: 'internal', reason: 'It broke.' }], ANNOUNCED]);
  assert.equal(broken.status, 1);
  assert.equal(broken.calls.length, 1);
  assert.deepEqual(broken.sleeps, []);
  assert.match(broken.output, /\(answer 500, internal\)/);
  // A 200 that does not say « announced » is not an announcement.
  const odd = run([[200, { outcome: 'refused', code: 'body' }]]);
  assert.equal(odd.status, 1);
});

const BEFORE_ANY_CALL = [
  [
    'an address that is not https',
    { ANNOUNCER_URL: 'http://announcer.example.com' },
    /RELEASE_ANNOUNCER_URL is not an https address/
  ],
  [
    'an address with a query',
    { ANNOUNCER_URL: `${ADDRESS}/?to=elsewhere` },
    /RELEASE_ANNOUNCER_URL is not an https address/
  ],
  ['no image digest', { IMAGE_DIGEST: '' }, /the build answered no image digest/],
  [
    'an image digest of 63 characters',
    { IMAGE_DIGEST: `sha256:${IMAGE.slice(1)}` },
    /the build answered no image digest/
  ],
  [
    'a job that cannot ask for its token',
    { ACTIONS_ID_TOKEN_REQUEST_URL: undefined },
    /it needs the permission id-token: write/
  ],
  ...(renderer
    ? [
        ['no renderer digest', { RENDERER_DIGEST: '' }, /the build answered no renderer digest/],
        [
          'a renderer digest of 63 characters',
          { RENDERER_DIGEST: `sha256:${RENDERER.slice(1)}` },
          /the build answered no renderer digest/
        ]
      ]
    : [])
];
for (const [what, change, said] of BEFORE_ANY_CALL) {
  test(`stops before asking anything on ${what}`, () => {
    const ran = run([ANNOUNCED], change);
    assert.equal(ran.status, 1);
    assert.match(ran.output, said);
    assert.deepEqual([ran.audiences, ran.calls], [[], []]);
  });
}

test('fails when GitHub gives no token, and sends nothing', () => {
  const ran = run([ANNOUNCED], { FAKE_TOKEN: '' });
  assert.equal(ran.status, 1);
  assert.match(ran.output, /GitHub gave no identity token for this run/);
  assert.deepEqual(ran.calls, []);
});

for (const file of ['docs-notify.yml', 'docs-notify-release.yml']) {
  test(`${file} wakes the docs site unless the variable DOCS_NOTIFY is off`, () => {
    const text = readFileSync(join(root, '.github/workflows', file), 'utf8');
    const job = text.slice(text.indexOf('\njobs:\n'));
    assert.match(
      job,
      /^\njobs:\n {2}notify:\n(?: {4}#.*\n)+ {4}if: vars\.DOCS_NOTIFY != 'off'\n {4}runs-on: ubuntu-latest\n {4}steps:\n/
    );
    assert.equal(text.split('DOCS_NOTIFY').length - 1, 2, 'named once in the comment and once in the `if`');
  });
}
