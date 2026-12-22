import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { DbConn } from '@antasphere/chassis-db';
import type { Logger } from '@antasphere/chassis-server/logger';
import { bindWorkspaceProjects } from '@antasphere/chassis-server/projects';
import { FakeHub, type FakeHubTeam, type HubUserFixture } from '@antasphere/chassis-server/testing';
import { createDatabase, createTestApp, readJson, startPostgres, type TestApp } from './helpers.js';
import * as sso from './sso-helpers.js';
import { slidelessProjectTeams } from '../../src/presentations/project-teams.js';

/**
 * A project of the hub reaches its decks here by itself (chassis 2.3.0,
 * PRDCT-6938). The chassis suite proves the binding; this one proves what it
 * means for a DECK, on the slot Slideless really declares (no override of
 * `projectTeams` anywhere below):
 *
 *  - what a deck grants by itself (its owner, its collaborators, its share
 *    links) reads the same before the project is bound, after, and after the
 *    team is retired;
 *  - a person seated in the project's team pushes to the project by its slug
 *    and reads its decks through the three homes; one who is not seated gets
 *    the 404 a missing project gets, byte for byte;
 *  - a slug names the project on every deck route that takes one;
 *  - the project of a slug is created on the first push for who sits in its
 *    team, and never beside a project Exos already stamped with that slug;
 *  - an older hub, which sends no kind, binds nothing and breaks nothing.
 */
const ORG = '24240000-aaaa-4bbb-8ccc-000000000001';
const ORG_OLD = '24240000-aaaa-4bbb-8ccc-000000000002';
const ORG_STAMP = '24240000-aaaa-4bbb-8ccc-000000000003';
const ORG_LIVE = '24240000-aaaa-4bbb-8ccc-000000000004';
const ORG_RELEASE = '24240000-aaaa-4bbb-8ccc-000000000005';

const teamId = (n: number) => `24240000-dddd-4eee-8fff-${String(n).padStart(12, '0')}`;
const projectTeam = (n: number, key: string, name = key.toUpperCase()): FakeHubTeam => ({
  id: teamId(n),
  slug: `project-${key}`,
  name,
  kind: 'project',
  projectKey: key
});

const DIALS = {
  reconcileTtlMs: 120,
  reconcileStaleMaxMs: 60_000,
  retryMs: 250,
  orgsTimeoutMs: 2_000,
  tokenTimeoutMs: 5_000,
  orgTeamsTtlMs: 1_000
};
let clock = Date.now();
/** The person's reconcile cache and the org's team list both expire: the next request runs a whole pass. */
const expire = () => {
  clock += DIALS.orgTeamsTtlMs + DIALS.reconcileTtlMs + DIALS.retryMs + 100;
};

let container: StartedPostgreSqlContainer;
let hub: FakeHub;
let app: TestApp;

beforeAll(async () => {
  [container, hub] = await Promise.all([
    startPostgres(),
    FakeHub.start({ clientId: 'tool-slideless-cloud' })
  ]);
  app = await createTestApp(
    await createDatabase(container, 'deck_project_teams'),
    {
      EDITION: 'cloud',
      HUB_ISSUER_URL: hub.issuer,
      HUB_CLIENT_ID: 'tool-slideless-cloud',
      HUB_CLIENT_SECRET: 'integration-test-hub-secret-deck-teams'
    },
    { hubDials: DIALS, hubNow: () => clock }
  );
  const setup = await app.app.request(
    '/api/v1/setup',
    sso.json({
      setupToken: 'integration-test-setup-token',
      instanceName: 'Deck teams',
      owner: { email: 'op@deck-teams.test', name: 'Op', password: 'op-password-deck-teams-1' }
    })
  );
  expect(setup.status).toBe(201);
}, 240_000);

afterAll(async () => {
  await app?.stop();
  await Promise.all([container?.stop(), hub?.stop()]);
});

interface Person {
  fixture: HubUserFixture;
  cookie: string;
  workspaceId: string;
}

/** Sign a person in at the hub with a role and teams; they land in the org's workspace. */
async function signIn(
  sub: string,
  org: string,
  role: 'owner' | 'admin' | 'member',
  teams: FakeHubTeam[] = []
): Promise<Person> {
  const p: Person = {
    fixture: {
      sub,
      email: `${sub}@deck-teams.test`,
      name: sub,
      workspaceId: org,
      role,
      workspaceName: `Org ${org.slice(-1)}`
    },
    cookie: '',
    workspaceId: ''
  };
  seat(p, teams);
  p.cookie = await sso.ssoLogin(app, hub, p.fixture);
  const { rows } = await app.db.pool.query(`SELECT id FROM workspaces WHERE central_account_id = $1`, [org]);
  p.workspaceId = rows[0].id as string;
  return p;
}

function seat(p: Person, teams: FakeHubTeam[]): void {
  hub.setUserOrg(p.fixture.sub, p.fixture.workspaceId, {
    name: p.fixture.workspaceName ?? 'Org',
    role: p.fixture.role ?? 'member',
    teams
  });
}

function call(p: Person, method: string, path: string, body?: unknown): Promise<Response> {
  return Promise.resolve(
    app.app.request(`/api/v1${path}`, {
      method,
      headers: {
        cookie: p.cookie,
        'x-workspace-id': p.workspaceId,
        'x-forwarded-for': sso.nextIp(),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {})
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    })
  );
}

/** A whole pass for this person: both windows expired, then any authenticated read. */
async function pass(p: Person): Promise<void> {
  expire();
  expect((await call(p, 'GET', '/me')).status).toBe(200);
}

const shaOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const htmlOf = (label: string) => Buffer.from(`<!doctype html><html><body><h1>${label}</h1></body></html>`);

async function upload(p: Person, bytes: Buffer, path: string, contentType: string): Promise<void> {
  const form = new FormData();
  form.set('sha256', shaOf(bytes));
  form.set('file', new Blob([new Uint8Array(bytes)], { type: contentType }), path);
  // Metered on a cloud instance, so the length is declared (411 without it).
  const encoded = new Response(form);
  const multipart = await encoded.arrayBuffer();
  const uploaded = await app.app.request('/api/v1/presentations/assets', {
    method: 'POST',
    headers: {
      cookie: p.cookie,
      'x-workspace-id': p.workspaceId,
      'x-forwarded-for': sso.nextIp(),
      'content-type': encoded.headers.get('content-type')!,
      'content-length': String(multipart.byteLength)
    },
    body: multipart
  });
  expect(uploaded.status).toBe(201);
}

/** Upload + commit a one-page deck, the projects named as given. */
async function push(p: Person, title: string, projectIds?: string[]): Promise<Response> {
  const bytes = htmlOf(title);
  await upload(p, bytes, 'index.html', 'text/html');
  const { uploadSession } = await readJson(await call(p, 'POST', '/presentations/uploads'));
  return call(p, 'POST', `/presentations/uploads/${uploadSession.id}/commit`, {
    title,
    entryPath: 'index.html',
    manifest: [
      { path: 'index.html', sha256: shaOf(bytes), sizeBytes: bytes.length, contentType: 'text/html' }
    ],
    ...(projectIds ? { projectIds } : {})
  });
}

async function pushed(p: Person, title: string, projectIds?: string[]) {
  const res = await push(p, title, projectIds);
  const body = await readJson(res);
  expect({ status: res.status, error: body.error }).toEqual({ status: 201, error: undefined });
  return body.presentation as {
    id: string;
    ownerUserId: string;
    projects: Array<{ id: string; name: string; slug: string | null; isBrand: boolean }>;
  };
}

/** Status and body, for "the same answer, byte for byte". */
async function answer(res: Response): Promise<{ status: number; body: unknown }> {
  return { status: res.status, body: await res.json() };
}

/** The three homes of the deck read rule for one person: the deck, the list, the bytes. */
async function homes(p: Person, deckId: string, title: string) {
  const sha = shaOf(htmlOf(title));
  const [deck, asset, list] = await Promise.all([
    call(p, 'GET', `/presentations/${deckId}`),
    call(p, 'GET', `/presentations/${deckId}/assets/${sha}`),
    call(p, 'GET', '/presentations?limit=100')
  ]);
  const listed = ((await readJson(list)).presentations as Array<{ id: string }>).some((d) => d.id === deckId);
  return { deck: deck.status, asset: asset.status, listed };
}
const OPEN = { deck: 200, asset: 200, listed: true };
const CLOSED = { deck: 404, asset: 404, listed: false };

/** A template with data, so a document can be made from it. */
async function dataTemplate(p: Person): Promise<string> {
  const files = {
    'index.html': ['text/html', '<h1>{{title}}</h1>'],
    'AGENT.md': ['text/markdown', '---\ntype: Template\ntitle: T\n---\nx'],
    'data.json': ['application/json', '{"title":"S"}'],
    'schema.json': [
      'application/json',
      JSON.stringify({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        version: '1',
        type: 'object',
        properties: { title: { type: 'string' } },
        required: ['title']
      })
    ]
  } as const;
  const manifest = [];
  for (const [path, [contentType, text]] of Object.entries(files)) {
    const bytes = Buffer.from(text);
    await upload(p, bytes, path, contentType);
    manifest.push({ path, sha256: shaOf(bytes), sizeBytes: bytes.length, contentType });
  }
  const { uploadSession } = await readJson(await call(p, 'POST', '/presentations/uploads'));
  const res = await call(p, 'POST', `/presentations/uploads/${uploadSession.id}/commit`, {
    title: 'T',
    entryPath: 'index.html',
    manifest
  });
  expect(res.status).toBe(201);
  return (await readJson(res)).presentation.id;
}

async function projectRow(id: string) {
  const { rows } = await app.db.pool.query(`SELECT slug, hub_team_id FROM projects WHERE id = $1`, [id]);
  return rows[0] as { slug: string | null; hub_team_id: string | null };
}

async function projectsOfSlug(workspaceId: string, slug: string): Promise<string[]> {
  const { rows } = await app.db.pool.query(`SELECT id FROM projects WHERE workspace_id = $1 AND slug = $2`, [
    workspaceId,
    slug
  ]);
  return rows.map((r) => r.id as string);
}

describe('what a deck grants by itself is untouched by the binding', () => {
  const ATLAS = projectTeam(1, 'atlas', 'Atlas');
  const TITLE = 'the atlas deck';
  let olga: Person;
  let ana: Person;
  let cole: Person;
  let mia: Person;
  let ned: Person;
  let atlasId = '';
  let deckId = '';
  let shareUrl = '';
  let shareTokenId = '';

  /** Everything the deck grants by itself, read as rows and as each person: the thing that must not move. */
  async function ownGrants() {
    const deck = await app.db.pool.query(`SELECT owner_user_id, audience FROM presentations WHERE id = $1`, [
      deckId
    ]);
    const collaborators = await app.db.pool.query(
      `SELECT id, email, user_id, role, status, revoked_at FROM collaborators WHERE presentation_id = $1 ORDER BY id`,
      [deckId]
    );
    const tokens = await app.db.pool.query(
      `SELECT id, name, revoked_at, expires_at, can_download, can_submit_forms, can_annotate, pinned_version
         FROM share_tokens WHERE presentation_id = $1 ORDER BY id`,
      [deckId]
    );
    const anonymous = await app.app.request(new URL(shareUrl).pathname, {
      headers: { 'x-forwarded-for': sso.nextIp() }
    });
    return {
      deck: deck.rows,
      collaborators: collaborators.rows,
      tokens: tokens.rows,
      theLinkOpens: { status: anonymous.status, page: (await anonymous.text()).includes(TITLE) },
      theOwnerReads: await homes(ana, deckId, TITLE),
      theCollaboratorReads: await homes(cole, deckId, TITLE),
      // The deck administrator's surfaces: the owner's, never the collaborator's nor a project member's.
      theOwnerAdministers: (await call(ana, 'GET', `/presentations/${deckId}/collaborators`)).status
    };
  }
  let before: Awaited<ReturnType<typeof ownGrants>>;

  it('before: the owner, one collaborator and one share link reach the deck; the project has a slug and no team yet', async () => {
    hub.setOrgTeams(ORG, []);
    olga = await signIn('olga-owner', ORG, 'owner');
    ana = await signIn('ana-author', ORG, 'member');
    cole = await signIn('cole-collaborator', ORG, 'member');
    mia = await signIn('mia-seated', ORG, 'member');
    ned = await signIn('ned-unseated', ORG, 'member');

    const project = await call(olga, 'POST', '/projects', { name: 'Atlas', slug: 'atlas' });
    expect(project.status).toBe(201);
    atlasId = (await readJson(project)).id;
    const member = await call(olga, 'POST', `/projects/${atlasId}/members`, {
      email: ana.fixture.email,
      role: 'editor'
    });
    expect(member.status).toBe(201);

    deckId = (await pushed(ana, TITLE, [atlasId])).id;
    const invited = await call(ana, 'POST', `/presentations/${deckId}/collaborators`, {
      email: cole.fixture.email
    });
    expect(invited.status).toBe(201);
    const claim = new URL((await readJson(invited)).claimUrl);
    const claimToken = claim.searchParams.get('token') ?? claim.pathname.split('/').pop()!;
    const claimed = await call(cole, 'POST', '/collaborators/claim', { token: claimToken });
    expect(claimed.status).toBe(200);
    const shared = await call(ana, 'POST', `/presentations/${deckId}/tokens`, { name: 'The client' });
    expect(shared.status).toBe(201);
    const sharedBody = await readJson(shared);
    shareUrl = sharedBody.url;
    shareTokenId = sharedBody.shareToken.id;

    before = await ownGrants();
    expect(before.collaborators).toHaveLength(1);
    expect(before.tokens).toEqual([expect.objectContaining({ id: shareTokenId, revoked_at: null })]);
    expect(before).toMatchObject({
      theLinkOpens: { status: 200, page: true },
      theOwnerReads: OPEN,
      theCollaboratorReads: OPEN,
      theOwnerAdministers: 200
    });
    expect(await homes(mia, deckId, TITLE)).toEqual(CLOSED);
  });

  it('bound: the seated person reads the deck, the unseated one does not; the owner, the collaborator and the link are exactly as before', async () => {
    hub.setOrgTeams(ORG, [ATLAS]);
    seat(mia, [ATLAS]);
    await pass(mia);
    expect(await projectRow(atlasId)).toEqual({ slug: 'atlas', hub_team_id: ATLAS.id });

    expect(await homes(mia, deckId, TITLE)).toEqual(OPEN);
    expect(await homes(ned, deckId, TITLE)).toEqual(CLOSED);
    const { rows: grants } = await app.db.pool.query(
      `SELECT pt.role, t.hub_team_id FROM project_teams pt JOIN workspace_teams t ON t.id = pt.team_id WHERE pt.project_id = $1`,
      [atlasId]
    );
    expect(grants).toEqual([{ role: 'editor', hub_team_id: ATLAS.id }]);
    expect(await ownGrants()).toEqual(before);
  });

  it('the project’s editor through the team is not the deck’s administrator: no collaborators list, no delete, no link elsewhere', async () => {
    const second = await call(mia, 'POST', '/projects', { name: 'Mia’s own' });
    expect(second.status).toBe(201);
    const elsewhere = (await readJson(second)).id;
    expect((await call(mia, 'PUT', `/presentations/${deckId}/projects/${elsewhere}`)).status).toBe(403);
    expect(
      (await call(mia, 'POST', `/presentations/${deckId}/collaborators`, { email: ned.fixture.email })).status
    ).toBe(403);
    expect((await call(mia, 'DELETE', `/presentations/${deckId}`)).status).toBe(403);
    expect(await ownGrants()).toEqual(before);
  });

  it('renamed at the hub: the slug follows, the old one names nothing, the deck and what it grants stay', async () => {
    const RENAMED = { ...ATLAS, slug: 'project-atlas-two', projectKey: 'atlas-two' };
    hub.setOrgTeams(ORG, [RENAMED]);
    seat(mia, [RENAMED]);
    await pass(mia);
    expect(await projectRow(atlasId)).toEqual({ slug: 'atlas-two', hub_team_id: ATLAS.id });
    const byNewName = await call(mia, 'GET', '/presentations?project=atlas-two');
    expect((await readJson(byNewName)).presentations.map((d: { id: string }) => d.id)).toEqual([deckId]);
    expect((await call(mia, 'GET', '/presentations?project=atlas')).status).toBe(404);
    expect(await homes(mia, deckId, TITLE)).toEqual(OPEN);
    expect(await ownGrants()).toEqual(before);
  });

  it('retired at the hub: the seated person’s access ends, the project and its decks stay, what the deck grants stays', async () => {
    hub.setOrgTeams(ORG, []);
    seat(mia, []);
    await pass(mia);
    expect((await projectRow(atlasId)).hub_team_id).toBeNull();
    expect(await homes(mia, deckId, TITLE)).toEqual(CLOSED);
    const links = await app.db.pool.query(`SELECT 1 FROM presentation_projects WHERE presentation_id = $1`, [
      deckId
    ]);
    expect(links.rows).toHaveLength(1);
    expect(await ownGrants()).toEqual(before);
  });
});

describe('a project is named by its slug on every deck route that takes one', () => {
  const BORA = projectTeam(10, 'bora', 'Bora');
  const HIDDEN = projectTeam(11, 'hidden', 'Hidden');
  let mia: Person;
  let vera: Person;
  let ned: Person;
  let olga: Person;
  let boraId = '';
  let hiddenId = '';

  beforeAll(async () => {
    hub.setOrgTeams(ORG, [BORA, HIDDEN]);
    olga = await signIn('olga-slugs', ORG, 'owner');
    mia = await signIn('mia-slugs', ORG, 'member', [BORA]);
    vera = await signIn('vera-slugs', ORG, 'member', [BORA]);
    ned = await signIn('ned-slugs', ORG, 'member', []);
    const bora = await call(olga, 'POST', '/projects', { name: 'Bora', slug: 'bora' });
    boraId = (await readJson(bora)).id;
    const hidden = await call(olga, 'POST', '/projects', { name: 'Hidden', slug: 'hidden' });
    hiddenId = (await readJson(hidden)).id;
    expect(await projectRow(boraId)).toEqual({ slug: 'bora', hub_team_id: BORA.id });
    expect(await projectRow(hiddenId)).toEqual({ slug: 'hidden', hub_team_id: HIDDEN.id });
  });

  it('a seated person pushes to it by slug, the payload names it, and a colleague of the team reads the deck', async () => {
    const deck = await pushed(mia, 'pushed by slug', ['bora']);
    expect(deck.projects).toEqual([{ id: boraId, name: 'Bora', slug: 'bora', isBrand: false }]);
    expect(await homes(vera, deck.id, 'pushed by slug')).toEqual(OPEN);
    expect(await homes(ned, deck.id, 'pushed by slug')).toEqual(CLOSED);
    const { rows } = await app.db.pool.query(
      `SELECT project_id FROM presentation_projects WHERE presentation_id = $1`,
      [deck.id]
    );
    expect(rows).toEqual([{ project_id: boraId }]);
  });

  it('the slug and the id of one project in the same push are one link', async () => {
    const deck = await pushed(mia, 'named twice', ['bora', boraId, boraId.toUpperCase()]);
    expect(deck.projects).toHaveLength(1);
  });

  it('a project the caller cannot read and a slug nothing carries answer the same bytes: on a push, a list, a link, an unlink and a brand', async () => {
    const own = await pushed(mia, 'mia’s own deck');
    const same = async (request: (ref: string) => Promise<Response>, status: number) => {
      const hidden = await answer(await request('hidden'));
      const missing = await answer(await request('nowhere'));
      const as = (a: { body: unknown }, ref: string) => JSON.stringify(a.body).replaceAll(ref, '<ref>');
      expect({ hidden: hidden.status, missing: missing.status }).toEqual({ hidden: status, missing: status });
      expect(as(hidden, 'hidden')).toBe(as(missing, 'nowhere'));
      // The id of a project that is not theirs to know never leaves the server.
      expect(JSON.stringify(hidden.body)).not.toContain(hiddenId);
    };
    await same((ref) => push(mia, 'refused', [ref]), 404);
    await same((ref) => call(mia, 'GET', `/presentations?project=${ref}`), 404);
    await same((ref) => call(mia, 'PUT', `/presentations/${own.id}/projects/${ref}`), 404);
    await same((ref) => call(mia, 'DELETE', `/presentations/${own.id}/projects/${ref}`), 404);
    await same((ref) => call(mia, 'GET', `/projects/${ref}/brand`), 404);
    await same((ref) => call(mia, 'PUT', `/projects/${ref}/brand`, { presentationId: own.id }), 404);
    await same((ref) => call(mia, 'DELETE', `/projects/${ref}/brand`), 404);
    // And nobody else's deck is told apart either: a reader who does not administer it.
    const veras = await pushed(vera, 'vera’s deck', ['bora']);
    await same((ref) => call(mia, 'DELETE', `/presentations/${veras.id}/projects/${ref}`), 404);
  });

  it('two references in one request tell nothing either: the first refused is named, missing or unreadable', async () => {
    const template = await dataTemplate(mia);
    const born = {
      push: (refs: string[]) => push(mia, 'refused', refs),
      document: (refs: string[]) =>
        call(mia, 'POST', `/presentations/${template}/instances`, { data: { title: 'Q' }, projectIds: refs })
    };
    for (const make of Object.values(born)) {
      for (const probe of ['hidden', 'nowhere', hiddenId]) {
        for (const refs of [
          [probe, 'zzz-sentinel'],
          ['bora', probe, 'zzz-sentinel']
        ]) {
          const refused = await answer(await make(refs));
          expect(refused).toMatchObject({
            status: 404,
            body: { error: { code: 'project_not_found', details: { projectId: probe } } }
          });
        }
      }
    }
  });

  it('a push waits for an archive in flight, and is refused once it lands', async () => {
    const { id } = await readJson(await call(olga, 'POST', '/projects', { name: 'Race', slug: 'race' }));
    const tx = await app.db.pool.connect();
    try {
      await tx.query('BEGIN');
      await tx.query('UPDATE projects SET archived_at = now() WHERE id = $1', [id]);
      const pushing = push(olga, 'raced', ['race']);
      // The commit is waiting on the project's row: only then does the archive land.
      // Asked on another connection: inside a transaction this view is read once and kept.
      await expect
        .poll(
          async () =>
            (
              await app.db.pool.query(
                `SELECT count(*)::int AS n FROM pg_stat_activity
                  WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%for share%'`
              )
            ).rows[0].n,
          { timeout: 20_000 }
        )
        .toBeGreaterThan(0);
      await tx.query('COMMIT');
      expect((await pushing).status).toBe(404);
    } finally {
      tx.release();
    }
  });

  it('list, link and unlink by slug act on the project the slug names', async () => {
    const deck = await pushed(mia, 'linked later');
    expect((await call(mia, 'PUT', `/presentations/${deck.id}/projects/bora`)).status).toBe(200);
    const listed = await readJson(await call(vera, 'GET', '/presentations?project=bora&limit=100'));
    expect(listed.presentations.map((d: { id: string }) => d.id)).toContain(deck.id);
    const out = await call(mia, 'DELETE', `/presentations/${deck.id}/projects/bora`);
    expect(out.status).toBe(200);
    expect((await readJson(out)).projects).toEqual([]);
    expect(await homes(vera, deck.id, 'linked later')).toEqual(CLOSED);
  });

  it('the brand routes take the slug, and their role stays manager: the team’s editor reads it and does not set it', async () => {
    expect(await answer(await call(mia, 'GET', '/projects/bora/brand'))).toEqual({
      status: 200,
      body: { brand: null }
    });
    const own = await pushed(mia, 'not a brand', ['bora']);
    expect((await call(mia, 'PUT', '/projects/bora/brand', { presentationId: own.id })).status).toBe(403);
    expect((await call(olga, 'PUT', '/projects/bora/brand', { presentationId: own.id })).status).toBe(400);
    expect((await call(olga, 'DELETE', '/projects/bora/brand')).status).toBe(200);
  });

  it('a reference that is neither a slug nor an id is a 400, never a lookup', async () => {
    expect((await call(mia, 'GET', '/presentations?project=Bora%20Bora')).status).toBe(400);
    expect((await push(mia, 'bad ref', ['Bora Bora'])).status).toBe(400);
  });

  it('a slug is the workspace’s own: another workspace’s project of the same slug is not found', async () => {
    const far = await signIn('far-owner', ORG_OLD, 'owner');
    const created = await call(far, 'POST', '/projects', { name: 'Far', slug: 'far' });
    expect(created.status).toBe(201);
    expect((await call(olga, 'GET', '/presentations?project=far')).status).toBe(404);
    expect((await push(olga, 'across', ['far'])).status).toBe(404);
  });
});

describe('the project of a slug is made on demand, for who sits in its team', () => {
  const NOVA = projectTeam(20, 'nova', 'Nova');
  let mia: Person;
  let ned: Person;

  beforeAll(async () => {
    hub.setOrgTeams(ORG, [NOVA]);
    mia = await signIn('mia-demand', ORG, 'member', [NOVA]);
    ned = await signIn('ned-demand', ORG, 'member', []);
  });

  it('who is not seated creates nothing; a commit alone creates nothing either', async () => {
    expect((await call(ned, 'POST', '/projects/ensure', { slug: 'nova' })).status).toBe(404);
    expect((await push(mia, 'too early', ['nova'])).status).toBe(404);
    expect(await projectsOfSlug(mia.workspaceId, 'nova')).toEqual([]);
  });

  it('who is seated gets it created and bound, and pushes to it at once', async () => {
    const ensured = await call(mia, 'POST', '/projects/ensure', { slug: 'nova' });
    expect(ensured.status).toBe(201);
    const { project } = await readJson(ensured);
    expect(project).toMatchObject({ slug: 'nova', name: 'Nova', myRole: 'editor', hubTeamId: NOVA.id });
    const deck = await pushed(mia, 'first of nova', ['nova']);
    expect(deck.projects.map((p) => p.id)).toEqual([project.id]);
    expect(await homes(ned, deck.id, 'first of nova')).toEqual(CLOSED);
  });
});

describe('the MCP tools name a project by its slug, and make it on demand', () => {
  const VEGA = projectTeam(25, 'vega', 'Vega');
  const LYRA = projectTeam(26, 'lyra', 'Lyra');
  const DOCS = projectTeam(27, 'docs', 'Docs');
  let mia: Person;
  let ned: Person;
  const keys = new Map<Person, string>();

  async function tool(p: Person, name: string, args: Record<string, unknown>) {
    const res = await app.app.request('/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'x-forwarded-for': sso.nextIp(),
        authorization: `Bearer ${keys.get(p)!}`
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
    });
    expect(res.status).toBe(200);
    const { result } = await readJson(res);
    const text = result.content[0].text as string;
    return { isError: result.isError === true, text, data: result.isError ? null : JSON.parse(text) };
  }

  beforeAll(async () => {
    hub.setOrgTeams(ORG, [VEGA, LYRA, DOCS]);
    mia = await signIn('mia-mcp', ORG, 'member', [VEGA, LYRA, DOCS]);
    ned = await signIn('ned-mcp', ORG, 'member', []);
    for (const p of [mia, ned]) {
      const minted = await call(p, 'POST', '/api-keys', {
        name: 'mcp',
        scopes: ['presentations:read', 'presentations:write']
      });
      expect(minted.status).toBe(201);
      keys.set(p, (await readJson(minted)).key);
    }
  });

  it('linking a deck that is not the caller’s makes no project: the deck answers first', async () => {
    const neds = await pushed(ned, 'ned’s deck');
    const refused = await tool(mia, 'slideless_link_presentation_to_project', {
      presentationId: neds.id,
      projectId: 'vega'
    });
    expect(refused.isError).toBe(true);
    expect(await projectsOfSlug(mia.workspaceId, 'vega')).toEqual([]);
  });

  it('who is not seated is refused with the sentence, nothing uploaded and nothing made', async () => {
    const html = '<title>ned tries vega</title>';
    const refused = await tool(ned, 'slideless_upload_html_presentation', { html, projectIds: ['vega'] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('project_not_found');
    expect(refused.text).toContain('slideless_list_projects');
    expect(await projectsOfSlug(mia.workspaceId, 'vega')).toEqual([]);
    const { rows } = await app.db.pool.query(`SELECT 1 FROM presentations WHERE title = 'ned tries vega'`);
    expect(rows).toEqual([]);
    const stored = await app.db.pool.query('SELECT 1 FROM files WHERE sha256 = $1', [
      shaOf(Buffer.from(html))
    ]);
    expect(stored.rows).toEqual([]);
  });

  it('a wrong reference beside a slug still to be made makes nothing, whichever comes first', async () => {
    for (const wrong of ['nowhere', '24240000-eeee-4eee-8eee-000000000099']) {
      const refused = await tool(ned, 'slideless_upload_html_presentation', {
        html: '<title>two</title>',
        projectIds: [wrong, 'vega']
      });
      expect(refused.text).toContain(wrong);
    }
    const id = '24240000-eeee-4eee-8eee-000000000099';
    const refused = await tool(mia, 'slideless_upload_html_presentation', {
      html: '<title>two</title>',
      projectIds: ['vega', id]
    });
    expect(refused.text).toContain(id);
    expect(await projectsOfSlug(mia.workspaceId, 'vega')).toEqual([]);
  });

  it('linking makes the project of the slug when only its team exists', async () => {
    const own = await pushed(mia, 'linked first');
    const linked = await tool(mia, 'slideless_link_presentation_to_project', {
      presentationId: own.id,
      projectId: 'lyra'
    });
    expect(linked.isError, linked.text).toBe(false);
    expect(linked.data.projects).toEqual([expect.objectContaining({ slug: 'lyra' })]);
  });

  it('a document makes the project of its slug, and one refused for its data makes none', async () => {
    const templateId = await dataTemplate(mia);
    const make = (data: Record<string, unknown>) =>
      tool(mia, 'slideless_create_document', { templateId, data, projectIds: ['docs'] });
    expect((await make({ title: 3 })).isError).toBe(true);
    expect(await projectsOfSlug(mia.workspaceId, 'docs')).toEqual([]);
    const made = await make({ title: 'Q' });
    expect(made.isError, made.text).toBe(false);
    expect(made.data.presentation.projects).toEqual([expect.objectContaining({ slug: 'docs' })]);
  });

  it('who is seated lands the deck in the project made on the spot; link, list and unlink take the slug', async () => {
    const up = await tool(mia, 'slideless_upload_html_presentation', {
      html: '<title>through mcp</title>',
      projectIds: ['vega']
    });
    expect(up.text).not.toContain('Next:');
    expect(up.data.presentation.projects).toEqual([
      { id: (await projectsOfSlug(mia.workspaceId, 'vega'))[0], name: 'Vega', slug: 'vega', isBrand: false }
    ]);
    const own = await pushed(mia, 'linked through mcp');
    const args = { presentationId: own.id, projectId: 'vega' };
    expect((await tool(mia, 'slideless_link_presentation_to_project', args)).data.projects).toHaveLength(1);
    const listed = await tool(mia, 'slideless_list_presentations', { projectId: 'vega' });
    expect(listed.data.presentations.map((d: { id: string }) => d.id)).toContain(own.id);
    expect((await tool(mia, 'slideless_get_project_brand', { projectId: 'vega' })).data).toEqual({
      brand: null
    });
    expect((await tool(mia, 'slideless_unlink_presentation_from_project', args)).data.projects).toEqual([]);
  });
});

describe('a project Exos stamped and that still waits for its slug', () => {
  const OLD = projectTeam(30, 'legacy', 'Legacy');
  const FREE = projectTeam(31, 'free', 'Free');
  const GONE = projectTeam(32, 'gone', 'Gone');
  let olga: Person;
  let mia: Person;
  let stampedId = '';
  const stamp = (slug: string) => ({ exos: { slug, project: 'x' } });

  beforeAll(async () => {
    hub.setOrgTeams(ORG_STAMP, [OLD, FREE, GONE]);
    olga = await signIn('olga-stamp', ORG_STAMP, 'owner');
    mia = await signIn('mia-stamp', ORG_STAMP, 'member', [OLD, FREE, GONE]);
    const res = await call(olga, 'POST', '/projects', { name: 'Legacy', metadata: stamp('legacy') });
    expect(res.status).toBe(201);
    stampedId = (await readJson(res)).id;
  });

  it('no second project is created for its slug, not even for an owner, and nothing is left behind', async () => {
    expect((await call(mia, 'POST', '/projects/ensure', { slug: 'legacy' })).status).toBe(404);
    expect((await call(olga, 'POST', '/projects/ensure', { slug: 'legacy' })).status).toBe(404);
    expect(await projectsOfSlug(olga.workspaceId, 'legacy')).toEqual([]);
    expect(await projectRow(stampedId)).toEqual({ slug: null, hub_team_id: null });
  });

  it('it holds back its own slug only: another project team’s project is created as usual', async () => {
    expect((await call(mia, 'POST', '/projects/ensure', { slug: 'free' })).status).toBe(201);
  });

  it('a stamp in another workspace holds nothing back here', async () => {
    const elsewhere = projectTeam(33, 'legacy', 'Legacy');
    hub.setOrgTeams(ORG, [elsewhere]);
    const other = await signIn('mia-other', ORG, 'member', [elsewhere]);
    expect((await call(other, 'POST', '/projects/ensure', { slug: 'legacy' })).status).toBe(201);
  });

  it('an archived stamped project waits for nothing', async () => {
    const res = await call(olga, 'POST', '/projects', { name: 'Gone', metadata: stamp('gone') });
    const id = (await readJson(res)).id;
    expect((await call(olga, 'POST', '/projects/ensure', { slug: 'gone' })).status).toBe(404);
    expect((await call(olga, 'POST', `/projects/${id}/archive`)).status).toBe(200);
    expect((await call(olga, 'POST', '/projects/ensure', { slug: 'gone' })).status).toBe(201);
  });

  it('given its slug, the stamped project binds in the same request, and the seated person pushes to it', async () => {
    const res = await call(olga, 'PATCH', `/projects/${stampedId}`, { slug: 'legacy' });
    expect(res.status).toBe(200);
    expect(await projectRow(stampedId)).toEqual({ slug: 'legacy', hub_team_id: OLD.id });
    const deck = await pushed(mia, 'into the stamped one', ['legacy']);
    expect(deck.projects.map((p) => p.id)).toEqual([stampedId]);
  });

  it('a stamped project that was given ANOTHER slug waits for nothing', async () => {
    const HELD = projectTeam(36, 'held', 'Held');
    hub.setOrgTeams(ORG_STAMP, [OLD, FREE, GONE, HELD]);
    await pass(olga);
    const chosen = { name: 'Chosen', slug: 'chosen', metadata: stamp('held') };
    expect((await call(olga, 'POST', '/projects', chosen)).status).toBe(201);
    expect((await call(olga, 'POST', '/projects/ensure', { slug: 'held' })).status).toBe(201);
  });

  it('a check that cannot be read refuses its one project, says so, and the others of the pass still bind', async () => {
    const BROKEN = projectTeam(37, 'broken', 'Broken');
    const NEXT = projectTeam(38, 'next', 'Next');
    // A pass judges the oldest first: the one that fails comes before the other.
    const broken = (await readJson(await call(olga, 'POST', '/projects', { name: 'B', slug: 'broken' }))).id;
    const next = (await readJson(await call(olga, 'POST', '/projects', { name: 'N', slug: 'next' }))).id;
    // The teams are written in the mirror by hand, so the pass below is the first to judge them.
    await app.db.pool.query(
      `INSERT INTO workspace_teams (workspace_id, hub_team_id, name, slug, kind, project_key)
       SELECT $1, t.id, t.key, 'project-' || t.key, 'project', t.key
         FROM unnest($2::text[], $3::text[]) AS t(id, key)`,
      [olga.workspaceId, [BROKEN.id, NEXT.id], ['broken', 'next']]
    );
    /** The same connection, every statement of it a real failure of the database. */
    const failing = (conn: DbConn): DbConn =>
      new Proxy(conn, {
        get(target, key, receiver) {
          if (key === 'execute') return () => target.execute(sql`SELECT 1 / 0`);
          if (key === 'transaction')
            return (run: (tx: DbConn) => Promise<unknown>) => target.transaction((tx) => run(failing(tx)));
          return Reflect.get(target, key, receiver);
        }
      });
    const logged: unknown[][] = [];
    const logger = { error: (...args: unknown[]) => logged.push(args) } as unknown as Logger;
    // Inside a caller's transaction, as when a slug write asks for the binding.
    const report = await app.db.db.transaction((tx) =>
      bindWorkspaceProjects(tx, olga.workspaceId, {
        role: slidelessProjectTeams.role,
        createOnDemand: false,
        guard: (candidate, conn) =>
          slidelessProjectTeams.guard(candidate, {
            db: candidate.projectId === broken ? failing(conn) : conn,
            getTool: () => ({ logger })
          })
      })
    );
    expect(report.refused.map((r) => r.projectId)).toEqual([broken]);
    expect(await projectRow(broken)).toEqual({ slug: 'broken', hub_team_id: null });
    expect(await projectRow(next)).toEqual({ slug: 'next', hub_team_id: NEXT.id });
    const entries = await app.db.pool.query(
      'SELECT project_id, role FROM project_teams WHERE project_id = ANY($1)',
      [[broken, next]]
    );
    expect(entries.rows).toEqual([{ project_id: next, role: 'editor' }]);
    expect(logged).toEqual([
      [
        expect.objectContaining({ projectId: broken, slug: 'broken', err: expect.any(Error) }),
        expect.stringContaining('stays unbound')
      ]
    ]);
  });

  it('two projects stamped alike: the one given the slug binds, the other’s stamp does not hold it back', async () => {
    const TWIN = projectTeam(34, 'twin', 'Twin');
    hub.setOrgTeams(ORG_STAMP, [OLD, FREE, GONE, TWIN]);
    await pass(olga);
    const one = (
      await readJson(await call(olga, 'POST', '/projects', { name: 'Twin 1', metadata: stamp('twin') }))
    ).id;
    await call(olga, 'POST', '/projects', { name: 'Twin 2', metadata: stamp('twin') });
    expect((await call(olga, 'PATCH', `/projects/${one}`, { slug: 'twin' })).status).toBe(200);
    expect(await projectRow(one)).toEqual({ slug: 'twin', hub_team_id: TWIN.id });
  });

  it('a project created by Exos with the slug beside the stamp binds at once', async () => {
    const NEW = projectTeam(35, 'fresh', 'Fresh');
    hub.setOrgTeams(ORG_STAMP, [OLD, FREE, GONE, NEW]);
    await pass(olga);
    const res = await call(olga, 'POST', '/projects', {
      name: 'Fresh',
      slug: 'fresh',
      metadata: stamp('fresh')
    });
    expect(res.status).toBe(201);
    expect(await readJson(res)).toMatchObject({ slug: 'fresh', hubTeamId: NEW.id });
  });
});

describe('a project released from its team (chassis 2.3.0)', () => {
  const KEPT = projectTeam(60, 'kept', 'Kept');
  const MARKED = projectTeam(61, 'marked', 'Marked');
  let olga: Person;
  let mia: Person;

  beforeAll(async () => {
    hub.setOrgTeams(ORG_RELEASE, [KEPT, MARKED]);
    olga = await signIn('olga-release', ORG_RELEASE, 'owner');
    mia = await signIn('mia-release', ORG_RELEASE, 'member', [KEPT, MARKED]);
  });

  async function released(slug: string, metadata = {}) {
    const body = { name: slug, slug, metadata };
    const { id } = await readJson(await call(olga, 'POST', '/projects', body));
    const theirs = await pushed(olga, `olga’s in ${slug}`, [slug]);
    const own = await pushed(mia, `mia’s in ${slug}`, [slug]);
    expect(await homes(mia, theirs.id, `olga’s in ${slug}`)).toEqual(OPEN);
    expect((await call(mia, 'POST', `/projects/${slug}/release`)).status).toBe(403);
    expect((await call(olga, 'POST', `/projects/${slug}/release`)).status).toBe(200);
    expect(await projectRow(id)).toEqual({ slug: null, hub_team_id: null });
    // The decks stay in it: the team's people lose the others' and keep their own.
    expect(await homes(mia, theirs.id, `olga’s in ${slug}`)).toEqual(CLOSED);
    expect((await call(mia, 'GET', `/presentations/${own.id}`)).status).toBe(200);
    const { presentations } = await readJson(await call(olga, 'GET', `/presentations?project=${id}`));
    expect(presentations).toHaveLength(2);
    return id;
  }

  it('its decks stay and close to the team, whose next push to the slug makes a new, empty project', async () => {
    const id = await released('kept');
    const ensured = await call(mia, 'POST', '/projects/ensure', { slug: 'kept' });
    expect(ensured.status).toBe(201);
    expect((await readJson(ensured)).project.id).not.toBe(id);
    expect((await call(olga, 'PATCH', `/projects/${id}`, { slug: 'kept' })).status).toBe(409);
  });

  it('one that carries Exos’s mark is not doubled, and its slug binds it again', async () => {
    const id = await released('marked', { exos: { slug: 'marked' } });
    expect((await call(mia, 'POST', '/projects/ensure', { slug: 'marked' })).status).toBe(404);
    expect(await projectsOfSlug(olga.workspaceId, 'marked')).toEqual([]);
    expect((await call(olga, 'PATCH', `/projects/${id}`, { slug: 'marked' })).status).toBe(200);
    expect(await projectRow(id)).toEqual({ slug: 'marked', hub_team_id: MARKED.id });
    // The mark taken away, a release is for good: the team gets a project of its own.
    expect((await call(olga, 'POST', `/projects/${id}/release`)).status).toBe(200);
    expect((await call(olga, 'PATCH', `/projects/${id}`, { metadata: {} })).status).toBe(200);
    expect((await call(mia, 'POST', '/projects/ensure', { slug: 'marked' })).status).toBe(201);
  });
});

describe('beside the Exos that is live today (0.1.52), which writes no slug', () => {
  // Its calls to the letter (`slideless/client.ts`): the project made with its
  // stamp alone, the hub's `project-<slug>` team put on it by hand, the rename
  // by name. The hub runs the kinds and nobody has marked that team yet.
  const LIVE: FakeHubTeam = {
    id: teamId(50),
    slug: 'project-live',
    name: 'Live',
    kind: 'team',
    projectKey: null
  };

  it('its project is made, pushed to and read by its id as before, and takes its slug from the stamp later', async () => {
    hub.setOrgTeams(ORG_LIVE, [LIVE]);
    const exos = await signIn('exos-live', ORG_LIVE, 'owner');
    const mia = await signIn('mia-live', ORG_LIVE, 'member', [LIVE]);
    const ned = await signIn('ned-live', ORG_LIVE, 'member');

    const created = await call(exos, 'POST', '/projects', {
      name: 'Live',
      metadata: { exos: { slug: 'live' } }
    });
    expect(created.status).toBe(201);
    const { id, slug } = await readJson(created);
    expect(slug).toBeNull();
    const { teams } = await readJson(await call(exos, 'GET', '/teams?limit=100'));
    const team = teams.find((t: { hubTeamId: string }) => t.hubTeamId === LIVE.id);
    const added = await call(exos, 'POST', `/projects/${id}/members`, { teamId: team.id, role: 'editor' });
    expect(added.status).toBe(201);

    // Pushed to and read as today, by the id Exos keeps, and by nobody else.
    const deck = await pushed(mia, 'beside the live one', [id]);
    expect(deck.projects).toEqual([{ id, name: 'Live', slug: null, isBrand: false }]);
    expect(await homes(mia, deck.id, 'beside the live one')).toEqual(OPEN);
    expect(await homes(ned, deck.id, 'beside the live one')).toEqual(CLOSED);
    const listed = await readJson(await call(exos, 'GET', `/presentations?project=${id}&limit=100`));
    expect(listed.presentations.map((d: { id: string }) => d.id)).toEqual([deck.id]);
    const renamed = await call(exos, 'PATCH', `/projects/${id}`, { name: 'Live again' });
    expect(await readJson(renamed)).toMatchObject({ name: 'Live again', slug: null });

    // Nothing binds and nothing is made by the slug meanwhile, not by a pass either.
    await pass(mia);
    expect((await call(mia, 'POST', '/projects/ensure', { slug: 'live' })).status).toBe(404);
    expect((await push(mia, 'too early', ['live'])).status).toBe(404);
    expect(await projectRow(id)).toEqual({ slug: null, hub_team_id: null });

    // The write of `slugs-from-exos --apply`: the slug works at once, the team unmarked.
    expect((await call(exos, 'PATCH', `/projects/${id}`, { slug: 'live' })).status).toBe(200);
    expect((await pushed(mia, 'by its slug', ['live'])).projects.map((p) => p.id)).toEqual([id]);
    expect(await projectRow(id)).toEqual({ slug: 'live', hub_team_id: null });
  });
});

describe('a hub that sends no kind yet', () => {
  it('binds nothing, creates nothing, and a hand-made project works by id and by slug as before', async () => {
    const PLAIN: FakeHubTeam = { id: teamId(40), slug: 'project-zed', name: 'Zed' };
    hub.setOrgTeams(ORG_OLD, [PLAIN]);
    const olga = await signIn('olga-old', ORG_OLD, 'owner');
    const mia = await signIn('mia-old', ORG_OLD, 'member', [PLAIN]);
    expect((await call(mia, 'POST', '/projects/ensure', { slug: 'zed' })).status).toBe(404);
    const zed = await readJson(await call(olga, 'POST', '/projects', { name: 'Zed', slug: 'zed' }));
    await pass(mia);
    expect(await projectRow(zed.id)).toEqual({ slug: 'zed', hub_team_id: null });
    expect((await push(mia, 'not seated here', ['zed'])).status).toBe(404);

    // The grant Exos writes by hand today: the team added to the project, still honoured.
    const { rows } = await app.db.pool.query(`SELECT id FROM workspace_teams WHERE hub_team_id = $1`, [
      PLAIN.id
    ]);
    const added = await call(olga, 'POST', `/projects/${zed.id}/members`, {
      teamId: rows[0].id,
      role: 'editor'
    });
    expect(added.status).toBe(201);
    const deck = await pushed(mia, 'through the hand-made entry', ['zed']);
    expect(deck.projects).toEqual([{ id: zed.id, name: 'Zed', slug: 'zed', isBrand: false }]);

    // The hub starts sending the kind: the same team, the same entry, now the project's own.
    hub.setOrgTeams(ORG_OLD, [{ ...PLAIN, kind: 'project', projectKey: 'zed' }]);
    seat(mia, [{ ...PLAIN, kind: 'project', projectKey: 'zed' }]);
    await pass(mia);
    expect(await projectRow(zed.id)).toEqual({ slug: 'zed', hub_team_id: PLAIN.id });
    const entries = await app.db.pool.query(`SELECT role FROM project_teams WHERE project_id = $1`, [zed.id]);
    expect(entries.rows).toEqual([{ role: 'editor' }]);
    expect(await homes(mia, deck.id, 'through the hand-made entry')).toEqual(OPEN);
  });
});
