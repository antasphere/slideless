import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project, ProjectMember, Team } from '@antasphere/chassis-contract';
import { run } from '../src/index.js';
import { ownTeamOf, planSlugs, withAccess } from '../src/commands/project-slugs.js';
import { writeLink } from '../src/manifest.js';
import { DECK, routedHarness, VERSION_ROW, type Route } from './harness.js';

/**
 * PRDCT-6938 on the command line: a project is named by its slug wherever a
 * command takes one, the project of a slug is made on the first deck put in
 * it (`POST /projects/ensure`), and `projects slugs-from-exos` gives the
 * projects Exos stamped their slug, reading only until it is told `--apply`.
 */
const URL_ = 'http://x';
const argv = (...rest: string[]) => [...rest, '--url', URL_, '--api-key', 'slk_k_s'];
const PROJECT = 'aaaaaaaa-2222-4222-8222-222222222222';
const PROJECT_2 = 'bbbbbbbb-2222-4222-8222-222222222222';
const SESSION_ID = '33333333-3333-3333-3333-333333333333';
const ACME = { id: PROJECT, name: 'Acme', slug: 'acme', isBrand: false };
const deckIn = (projects: (typeof ACME)[]) => ({ ...DECK, projects });

const refusal = (status: number, code: string, details?: unknown) => ({
  status,
  body: { error: { code, message: 'terse wire message', ...(details ? { details } : {}) } }
});
const wire = (calls: Array<{ method: string; path: string }>): string[] =>
  calls.map((c) => `${c.method} ${c.path.split('?')[0]}`);

const ensure = (reply: Route['reply']): Route => ({
  method: 'POST',
  path: /\/api\/v1\/projects\/ensure$/,
  reply
});
const ensured = (id = PROJECT, slug = 'acme'): Route =>
  ensure(() => ({ status: 200, body: { project: { id, slug, name: 'Acme' }, created: false } }));
const linkRoute = (reply: Route['reply']): Route => ({
  method: 'PUT',
  path: /\/api\/v1\/presentations\/[^/]+\/projects\/[^/]+$/,
  reply
});

const uploadRoutes = (commit?: Route['reply']): Route[] => [
  { method: 'POST', path: /\/presentations\/precheck$/, reply: () => ({ body: { missing: [] } }) },
  {
    method: 'POST',
    path: /\/presentations\/uploads$/,
    reply: () => ({
      status: 201,
      body: { uploadSession: { id: SESSION_ID, presentationId: DECK.id, expiresAt: 'x', createdAt: 'x' } }
    })
  },
  {
    method: 'POST',
    path: /\/commit$/,
    reply: commit ?? (() => ({ status: 201, body: { presentation: deckIn([ACME]), version: VERSION_ROW } }))
  },
  {
    method: 'GET',
    path: new RegExp(`/api/v1/presentations/${DECK.id}$`),
    reply: () => ({ body: { ...DECK, currentVersion: 3 } })
  },
  {
    method: 'POST',
    path: /\/versions$/,
    reply: () => ({
      status: 201,
      body: { presentation: deckIn([]), version: { ...VERSION_ROW, version: 4 } }
    })
  }
];

async function deckDir(linked = false): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'slideless-slug-'));
  await writeFile(join(dir, 'index.html'), '<html>v1</html>');
  if (linked) await writeLink(dir, { presentationId: DECK.id, baseUrl: URL_ });
  return dir;
}

describe('push --project <slug>, a new deck', () => {
  it('asks for the project of the slug first, then commits with its id', async () => {
    const h = routedHarness([ensured(), ...uploadRoutes()]);
    expect(await run(argv('push', await deckDir(), '--project', 'acme', '--no-open'), h.io)).toBe(0);
    expect(h.err()).toBe('');
    // The cap (a public read), then the project, then the upload.
    expect(wire(h.calls).slice(0, 2)).toEqual(['GET /api/v1/instance', 'POST /api/v1/projects/ensure']);
    expect(h.calls[1]!.body).toEqual({ slug: 'acme' });
    const commit = h.calls.find((c) => c.path.endsWith('/commit'))!;
    expect((commit.body as { projectIds: string[] }).projectIds).toEqual([PROJECT]);
  });

  it('the slug and the id of one project are one link, reported under the name typed first', async () => {
    const h = routedHarness([
      ensured(),
      {
        method: 'GET',
        path: /\/api\/v1\/projects\/[^/]+$/,
        reply: () => ({ body: { id: PROJECT, name: 'Acme' } })
      },
      ...uploadRoutes()
    ]);
    const args = argv('push', await deckDir(), '--project', 'acme', '--project', PROJECT, '--json');
    expect(await run(args, h.io)).toBe(0);
    const commit = h.calls.find((c) => c.path.endsWith('/commit'))!;
    expect((commit.body as { projectIds: string[] }).projectIds).toEqual([PROJECT]);
    expect(JSON.parse(h.out()).projectLinks).toEqual([{ project: 'acme', projectId: PROJECT, linked: true }]);
  });

  it('a slug that names nothing for the caller refuses before any upload', async () => {
    const h = routedHarness([ensure(() => refusal(404, 'not_found')), ...uploadRoutes()]);
    expect(await run(argv('push', await deckDir(), '--project', 'acme', '--no-open'), h.io)).toBe(1);
    expect(wire(h.calls)).toEqual(['GET /api/v1/instance', 'POST /api/v1/projects/ensure']);
    expect(h.err()).toContain('--project acme: No project "acme" for you here.');
  });

  it('a refusal of the commit names the project as typed, not the id the server answers', async () => {
    const h = routedHarness([
      ensured(),
      ...uploadRoutes(() => refusal(404, 'project_not_found', { projectId: PROJECT }))
    ]);
    expect(await run(argv('push', await deckDir(), '--project', 'acme', '--no-open'), h.io)).toBe(1);
    expect(h.err()).toContain('--project acme: No such project, or it is not yours to read, or you are not');
  });

  it('a project’s name is refused before any call: it is neither a slug nor an id', async () => {
    const h = routedHarness([ensured(), ...uploadRoutes()]);
    expect(await run(argv('push', await deckDir(), '--project', 'Acme Corp', '--no-open'), h.io)).toBe(1);
    expect(h.calls).toEqual([]);
    expect(h.err()).toContain(`"Acme Corp" is neither a project's slug nor its id.`);
  });

  it('a push refused for its own reasons makes no project: the kind and the file cap come first', async () => {
    const instance = (maxFileBytes: number): Route => ({
      method: 'GET',
      path: /\/api\/v1\/instance$/,
      reply: () => ({ body: { entitlements: { limits: { 'files.maxBytes': { oss: maxFileBytes } } } } })
    });
    const kind = routedHarness([ensured(), instance(10_000_000), ...uploadRoutes()]);
    const bad = argv('push', await deckDir(), '--project', 'acme', '--kind', 'nonsense', '--no-open');
    expect(await run(bad, kind.io)).toBe(1);
    expect(kind.err()).toContain('--kind must be presentation, app, or plan');
    expect(wire(kind.calls)).not.toContain('POST /api/v1/projects/ensure');
    const cap = routedHarness([ensured(), instance(3), ...uploadRoutes()]);
    expect(await run(argv('push', await deckDir(), '--project', 'acme', '--no-open'), cap.io)).toBe(1);
    expect(wire(cap.calls)).not.toContain('POST /api/v1/projects/ensure');
  });

  it('with several, each is read first: a wrong id makes nothing, and only the missing slug is ensured', async () => {
    const read = (there: Record<string, string>): Route => ({
      method: 'GET',
      path: /\/api\/v1\/projects\/[^/]+$/,
      reply: ({ path }) => {
        const id = there[path.split('/').pop()!];
        return id ? { body: { id, name: 'P' } } : refusal(404, 'not_found');
      }
    });
    const wrong = routedHarness([read({}), ensured(), ...uploadRoutes()]);
    const twice = argv('push', await deckDir(), '--project', 'acme', '--project', PROJECT_2, '--no-open');
    expect(await run(twice, wrong.io)).toBe(1);
    expect(wrong.err()).toContain(`--project ${PROJECT_2}: `);
    expect(wire(wrong.calls)).not.toContain('POST /api/v1/projects/ensure');

    const h = routedHarness([read({ beta: PROJECT_2 }), ensured(), ...uploadRoutes()]);
    const both = argv('push', await deckDir(), '--project', 'acme', '--project', 'beta', '--no-open');
    expect(await run(both, h.io)).toBe(0);
    expect(h.calls.filter((c) => c.path.endsWith('/ensure')).map((c) => c.body)).toEqual([{ slug: 'acme' }]);
    const commit = h.calls.find((c) => c.path.endsWith('/commit'))!;
    expect((commit.body as { projectIds: string[] }).projectIds).toEqual([PROJECT, PROJECT_2]);
  });

  it('an instance older than the slugs is said to be one, before any upload', async () => {
    const h = routedHarness([ensure(() => refusal(403, 'endpoint_not_allowed')), ...uploadRoutes()]);
    expect(await run(argv('push', await deckDir(), '--project', 'acme', '--no-open'), h.io)).toBe(1);
    expect(h.err()).toContain('This instance does not name projects by slug yet');
    expect(wire(h.calls)).toEqual(['GET /api/v1/instance', 'POST /api/v1/projects/ensure']);
  });
});

describe('push --project <slug>, an existing deck, and projects link', () => {
  it('links by the slug itself: nothing is asked to be made when the project is there', async () => {
    const h = routedHarness([linkRoute(() => ({ body: deckIn([ACME]) })), ...uploadRoutes()]);
    expect(await run(argv('push', await deckDir(true), '--project', 'acme', '--json'), h.io)).toBe(0);
    expect(wire(h.calls)).toContain(`PUT /api/v1/presentations/${DECK.id}/projects/acme`);
    expect(wire(h.calls)).not.toContain('POST /api/v1/projects/ensure');
    expect(JSON.parse(h.out()).projectLinks).toEqual([{ project: 'acme', projectId: PROJECT, linked: true }]);
  });

  it('its slug and its id are one row, under the name typed first', async () => {
    const h = routedHarness([linkRoute(() => ({ body: deckIn([ACME]) })), ...uploadRoutes()]);
    const args = argv('push', await deckDir(true), '--project', 'acme', '--project', PROJECT, '--json');
    expect(await run(args, h.io)).toBe(0);
    expect(JSON.parse(h.out()).projectLinks).toEqual([{ project: 'acme', projectId: PROJECT, linked: true }]);
  });

  it('a slug that names nothing yet goes through ensure, and the link is asked again by id', async () => {
    const h = routedHarness([
      linkRoute(({ path }) =>
        path.endsWith('/acme') ? refusal(404, 'project_not_found') : { body: deckIn([ACME]) }
      ),
      ensured()
    ]);
    expect(await run(argv('projects', 'link', 'acme', DECK.id), h.io)).toBe(0);
    expect(wire(h.calls)).toEqual([
      `PUT /api/v1/presentations/${DECK.id}/projects/acme`,
      'POST /api/v1/projects/ensure',
      `PUT /api/v1/presentations/${DECK.id}/projects/${PROJECT}`
    ]);
    expect(h.out()).toBe('"Test Deck" is in 1 project: Acme\n');
  });

  it('the deck’s own refusal makes no project: ensure is never asked', async () => {
    for (const [status, code] of [
      [403, 'forbidden'],
      [404, 'not_found'],
      [403, 'insufficient_project_role'],
      [409, 'project_archived']
    ] as const) {
      const h = routedHarness([linkRoute(() => refusal(status, code)), ensured()]);
      expect(await run(argv('projects', 'link', 'acme', DECK.id), h.io)).toBe(1);
      expect(wire(h.calls)).toEqual([`PUT /api/v1/presentations/${DECK.id}/projects/acme`]);
    }
  });

  it('an instance older than the slugs is said to be one', async () => {
    const h = routedHarness([
      linkRoute(() => refusal(400, 'validation_error', [{ path: ['projectId'], message: 'Invalid UUID' }])),
      ensured()
    ]);
    expect(await run(argv('projects', 'link', 'acme', DECK.id), h.io)).toBe(1);
    expect(h.err()).toContain('This instance does not name projects by slug yet');
    expect(h.calls).toHaveLength(1);
  });

  it('an id that names nothing is a refusal, never an ensure', async () => {
    const h = routedHarness([linkRoute(() => refusal(404, 'project_not_found')), ensured()]);
    expect(await run(argv('projects', 'link', PROJECT, DECK.id), h.io)).toBe(1);
    expect(h.calls).toHaveLength(1);
    expect(h.err()).toContain('No such project, or it is not yours to read.');
  });

  it('on a push the version lands whatever the project answers, and the row says why', async () => {
    const h = routedHarness([
      linkRoute(() => refusal(404, 'project_not_found')),
      ensure(() => refusal(404, 'not_found')),
      ...uploadRoutes()
    ]);
    expect(await run(argv('push', await deckDir(true), '--project', 'acme', '--no-open'), h.io)).toBe(0);
    expect(h.out()).toContain('version 4');
    expect(h.err()).toContain('project acme: No project "acme" for you here.');
  });
});

describe('a slug on the reads', () => {
  const list = (reply: Route['reply']): Route => ({
    method: 'GET',
    path: /\/api\/v1\/presentations$/,
    reply
  });

  it('list and brand list send the slug as it is, and make nothing', async () => {
    const h = routedHarness([list(() => ({ body: { presentations: [], nextCursor: null } }))]);
    expect(await run(argv('list', '--project', 'acme'), h.io)).toBe(0);
    expect(await run(argv('brand', 'list', '--project', 'acme'), h.io)).toBe(0);
    expect(h.calls.map((c) => c.path)).toEqual([
      '/api/v1/presentations?project=acme',
      '/api/v1/presentations?type=brand&project=acme'
    ]);
  });

  it('a 404 names the slug; an older instance’s 400 says to use the id', async () => {
    const h = routedHarness([list(() => refusal(404, 'project_not_found'))]);
    expect(await run(argv('list', '--project', 'acme'), h.io)).toBe(1);
    expect(h.err()).toContain('No project "acme" for you here.');
    const old = routedHarness([
      list(() => refusal(400, 'validation_error', [{ path: ['project'], message: 'Invalid UUID' }]))
    ]);
    expect(await run(argv('list', '--project', 'acme'), old.io)).toBe(1);
    expect(old.err()).toContain('Name the project by its id');
  });

  it('any other validation error, on a current instance, is never read as an older one', async () => {
    const h = routedHarness([
      list(() => refusal(400, 'validation_error', [{ path: ['limit'], message: 'Too big' }]))
    ]);
    expect(await run(argv('list', '--project', 'acme', '--limit', '500'), h.io)).toBe(1);
    expect(h.err()).not.toContain('does not name projects by slug');
    expect(h.err()).toContain('terse wire message');
  });

  it('the brand of a slug, on an instance whose allowlist only knows ids there, says to use the id', async () => {
    const h = routedHarness([
      { method: 'GET', path: /\/projects\/acme\/brand$/, reply: () => refusal(403, 'endpoint_not_allowed') }
    ]);
    expect(await run(argv('projects', 'brand', 'acme'), h.io)).toBe(1);
    expect(h.err()).toContain('This instance does not name projects by slug yet');
  });

  it('unlink and brand send the slug in the path', async () => {
    const h = routedHarness([
      {
        method: 'DELETE',
        path: /\/presentations\/[^/]+\/projects\/acme$/,
        reply: () => ({ body: deckIn([]) })
      },
      { method: 'GET', path: /\/projects\/acme\/brand$/, reply: () => ({ body: { brand: null } }) }
    ]);
    expect(await run(argv('projects', 'unlink', 'acme', DECK.id), h.io)).toBe(0);
    expect(await run(argv('projects', 'brand', 'acme'), h.io)).toBe(0);
    expect(h.err()).toBe('');
  });
});

describe('document create --project <slug>', () => {
  const TEMPLATE = { ...DECK, reference: { type: 'template', title: 'T' } };
  const list: Route = {
    method: 'GET',
    path: /\/api\/v1\/presentations$/,
    reply: () => ({ body: { presentations: [TEMPLATE], nextCursor: null } })
  };
  const instances = (reply: Route['reply']): Route => ({ method: 'POST', path: /\/instances$/, reply });
  const made = {
    status: 201,
    body: { presentation: DECK, version: VERSION_ROW, data: { template: { templateVersion: 1 } } }
  };
  const sent = (calls: Array<{ path: string; body?: unknown }>) =>
    calls
      .filter((c) => c.path.endsWith('/instances'))
      .map((c) => (c.body as { projectIds: string[] }).projectIds);
  async function create(routes: Route[]) {
    const file = join(await mkdtemp(join(tmpdir(), 'slideless-doc-')), 'data.json');
    await writeFile(file, '{}');
    const h = routedHarness([list, ...routes]);
    const from = ['--from', DECK.id, '--data', file];
    const rc = await run(
      argv('document', 'create', ...from, '--project', 'acme', '--project', PROJECT_2),
      h.io
    );
    return { rc, h };
  }

  it('sends the names as typed, and makes nothing when the projects are there', async () => {
    const { rc, h } = await create([instances(() => made), ensured()]);
    expect(rc).toBe(0);
    expect(sent(h.calls)).toEqual([['acme', PROJECT_2]]);
    expect(wire(h.calls)).not.toContain('POST /api/v1/projects/ensure');
  });

  it('makes the project of a slug the server does not find, then asks again with its id', async () => {
    const { rc, h } = await create([
      instances(({ body }) =>
        (body as { projectIds: string[] }).projectIds.includes('acme')
          ? refusal(404, 'project_not_found', { projectId: 'acme' })
          : made
      ),
      ensured()
    ]);
    expect(rc).toBe(0);
    expect(sent(h.calls)).toEqual([
      ['acme', PROJECT_2],
      [PROJECT, PROJECT_2]
    ]);
  });

  it('an instance older than the slugs is said to be one, and nothing is made', async () => {
    const old = refusal(400, 'validation_error', [{ path: ['projectIds', 0], message: 'Invalid UUID' }]);
    const { rc, h } = await create([instances(() => old), ensured()]);
    expect(rc).toBe(1);
    expect(h.err()).toContain('This instance does not name projects by slug yet');
    expect(sent(h.calls)).toHaveLength(1);
  });

  it('a document refused for its data makes no project; a refused id is not ensured, and never loops', async () => {
    for (const answer of [
      refusal(422, 'data_invalid', { issues: [] }),
      refusal(404, 'project_not_found', { projectId: PROJECT_2 })
    ]) {
      const { rc, h } = await create([instances(() => answer), ensured()]);
      expect(rc).toBe(1);
      expect(sent(h.calls)).toHaveLength(1);
      expect(wire(h.calls)).not.toContain('POST /api/v1/projects/ensure');
    }
    const stubborn = await create([
      instances(() => refusal(404, 'project_not_found', { projectId: 'acme' })),
      ensured()
    ]);
    expect(stubborn.rc).toBe(1);
    expect(sent(stubborn.h.calls)).toHaveLength(2);
  });
});

// ── projects slugs-from-exos ─────────────────────────────────────────────────

const project = (n: number, over: Partial<Project> & { stamp?: unknown }): Project => {
  const { stamp, ...rest } = over;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    name: `P${n}`,
    slug: null,
    hubTeamId: null,
    description: '',
    archivedAt: null,
    metadata: stamp === undefined ? {} : { exos: { slug: stamp } },
    ...rest
  } as unknown as Project;
};
const team = (key: string, membersCount: number, kind: 'project' | 'team' = 'project'): Team =>
  ({
    id: `t-${key}`,
    slug: `project-${key}`,
    name: key.toUpperCase(),
    kind,
    projectKey: kind === 'project' ? key : null,
    membersCount
  }) as unknown as Team;

describe('the plan of slugs-from-exos', () => {
  const statusOf = (projects: Project[], teams: Team[] = []) =>
    planSlugs(projects, teams).map((r) => `${r.name} ${r.status}`);

  it('takes the stamped projects alone, and says what each comes to', () => {
    expect(
      statusOf([
        project(1, { stamp: 'acme' }),
        project(2, {}),
        project(3, { stamp: 'done', slug: 'done' }),
        project(4, { stamp: 'mine', slug: 'chosen' }),
        project(5, { stamp: 'Not A Slug' }),
        project(6, { stamp: 'old', archivedAt: '2026-01-01T00:00:00.000Z' })
      ])
    ).toEqual(['P1 set', 'P3 already', 'P4 other_slug', 'P5 malformed', 'P6 archived']);
  });

  it('two live projects with one stamp are both left alone, each naming the other', () => {
    const plan = planSlugs([project(1, { stamp: 'twin' }), project(2, { stamp: 'twin' })], []);
    expect(plan.map((r) => [r.status, r.conflictsWith.map((c) => c.name)])).toEqual([
      ['collision', ['P2']],
      ['collision', ['P1']]
    ]);
  });

  it('a slug another project holds, stamped or not, archived or not, is a collision', () => {
    expect(statusOf([project(1, { stamp: 'held' }), project(2, { slug: 'held' })])).toEqual(['P1 collision']);
    expect(
      statusOf([
        project(1, { stamp: 'held' }),
        project(2, { slug: 'held', archivedAt: '2026-01-01T00:00:00.000Z' })
      ])
    ).toEqual(['P1 collision']);
  });

  it('an archived project waits for nothing, so its stamp stops nobody', () => {
    expect(
      statusOf([
        project(1, { stamp: 'acme' }),
        project(2, { stamp: 'acme', archivedAt: '2026-01-01T00:00:00.000Z' })
      ])
    ).toEqual(['P1 set', 'P2 archived']);
  });

  it('a stamp that is not text is no stamp', () => {
    for (const metadata of [
      { exos: 'acme' },
      { exos: null },
      { exos: [] },
      { exos: { slug: 3 } },
      { exos: {} }
    ]) {
      expect(planSlugs([project(1, { metadata })], [])).toEqual([]);
    }
  });

  it('names the project team that would gain editor, never an ordinary team of that name', () => {
    const [row] = planSlugs([project(1, { stamp: 'acme' })], [team('acme', 3)]);
    expect(row!.team).toEqual({ teamId: 't-acme', name: 'ACME', membersCount: 3 });
    const [none] = planSlugs([project(1, { stamp: 'acme' })], [team('acme', 3, 'team')]);
    expect(none!.team).toBeNull();
  });
});

const person = (userId: string, role = 'manager') =>
  ({ kind: 'person', userId, name: userId, email: `${userId}@x.co`, role }) as unknown as ProjectMember;
const seatOf = (t: Team, role = 'editor') =>
  ({
    kind: 'team',
    teamId: t.id,
    slug: t.slug,
    name: t.name,
    role,
    managed: false
  }) as unknown as ProjectMember;

describe('who is on a project before it gets its slug', () => {
  const [row] = planSlugs([project(1, { stamp: 'acme' })], [team('acme', 1)]);
  const held = (members: ProjectMember[]) =>
    withAccess(row!, {
      members,
      ownTeam: team('acme', 1),
      ownPeople: new Set(['lena']),
      admins: new Set(['camille'])
    });

  it('its own team, that team’s people and the owners stop nothing', () => {
    const r = held([person('camille'), person('lena'), seatOf(team('acme', 1), 'viewer')]);
    expect([r.status, r.outsiders, r.teamRole]).toEqual(['set', [], 'viewer']);
  });

  it('anyone else does, a person or a team, whatever their role', () => {
    const r = held([person('marc', 'viewer'), seatOf(team('design', 4, 'team'))]);
    expect(r.status).toBe('outsiders');
    expect(r.outsiders.map((o) => [o.kind, o.name, o.role])).toEqual([
      ['person', 'marc', 'viewer'],
      ['team', 'DESIGN', 'editor']
    ]);
  });

  it('its own team is the project team of the slug, else the hub team Exos named after it', () => {
    const marked = team('acme', 1);
    const plain = { ...team('acme', 1, 'team'), id: 't-plain', hubTeamId: 'h1' } as Team;
    expect(ownTeamOf('acme', [plain, marked])).toBe(marked);
    expect(ownTeamOf('acme', [plain])).toBe(plain);
    // a team made HERE under that name is anybody's, not the account site's
    expect(ownTeamOf('acme', [{ ...plain, hubTeamId: null } as Team])).toBeUndefined();
  });
});

describe('projects slugs-from-exos', () => {
  const me = (role: string): Route => ({
    method: 'GET',
    path: /\/api\/v1\/me$/,
    reply: () => ({
      body: { user: { id: 'camille' }, role, workspace: { id: 'w1', name: 'Antasphere' }, workspaces: [] }
    })
  });
  const paged = (path: RegExp, key: string, rows: unknown[]): Route => ({
    method: 'GET',
    path,
    reply: ({ path: asked }) =>
      asked.includes('cursor=')
        ? { body: { [key]: rows.slice(1), nextCursor: null } }
        : { body: { [key]: rows.slice(0, 1), nextCursor: rows.length > 1 ? 'c2' : null } }
  });
  const lists = (
    projects: unknown[],
    teams: unknown[] = [],
    on: ProjectMember[] = [person('camille')],
    seated: unknown[] = []
  ): Route[] => [
    paged(/\/api\/v1\/projects\/[^/]+\/members$/, 'members', on),
    paged(/\/api\/v1\/teams\/[^/]+\/members$/, 'members', seated),
    paged(/\/api\/v1\/teams$/, 'teams', teams),
    // Two pages: the plan is over the whole workspace, never its first page.
    {
      method: 'GET',
      path: /\/api\/v1\/projects$/,
      reply: ({ path }) =>
        path.includes('cursor=')
          ? { body: { projects: projects.slice(1), nextCursor: null } }
          : { body: { projects: projects.slice(0, 1), nextCursor: projects.length > 1 ? 'c2' : null } }
    }
  ];
  const patch = (reply: Route['reply']): Route => ({
    method: 'PATCH',
    path: /\/api\/v1\/projects\/[^/]+$/,
    reply
  });
  const ONE = project(1, { name: 'Acme', stamp: 'acme' });
  const TWO = project(2, { name: 'Beta', stamp: 'beta' });
  const HELD = project(3, { name: 'Gamma', stamp: 'gamma', slug: 'gamma' });

  it('without --apply it reads and writes nothing: only GETs, archived projects included', async () => {
    const h = routedHarness([
      me('owner'),
      ...lists([ONE, TWO, HELD], [team('acme', 2)]),
      patch(() => ({ body: {} }))
    ]);
    expect(await run(argv('projects', 'slugs-from-exos'), h.io)).toBe(0);
    expect(new Set(h.calls.map((c) => c.method))).toEqual(new Set(['GET']));
    expect(
      h.calls
        .filter((c) => c.path.startsWith('/api/v1/projects?'))
        .every((c) => c.path.includes('archived=all'))
    ).toBe(true);
    expect(h.out()).toContain('Antasphere: 3 projects, 3 stamped by Exos.');
    expect(h.out()).toContain('would be given the slug; its team ("ACME", 2 people) becomes editor of it');
    expect(h.out()).toContain('no project team has this slug yet, so nobody gains access');
    expect(h.out()).toContain('2 slugs to write, 1 already had it, 0 left alone. Nothing was written');
  });

  it('--apply writes the slugs of the plan and nothing else on the project', async () => {
    const h = routedHarness([
      me('admin'),
      ...lists([ONE, TWO, HELD]),
      patch(({ body }) => ({ body: { ...ONE, slug: (body as { slug: string }).slug } }))
    ]);
    expect(await run(argv('projects', 'slugs-from-exos', '--apply'), h.io)).toBe(0);
    expect(h.calls.filter((c) => c.method !== 'GET').map((c) => [c.method, c.path, c.body])).toEqual([
      ['PATCH', `/api/v1/projects/${ONE.id}`, { slug: 'acme' }],
      ['PATCH', `/api/v1/projects/${TWO.id}`, { slug: 'beta' }]
    ]);
    expect(h.out()).toContain('2 slugs written, 0 refused, 1 already had it, 0 left alone.');
  });

  it('--apply writes over no chosen slug, no side of a collision, and no other row left alone', async () => {
    const h = routedHarness([
      me('owner'),
      ...lists([
        project(4, { stamp: 'mine', slug: 'chosen' }),
        project(5, { stamp: 'twin' }),
        project(6, { stamp: 'twin' }),
        project(7, { stamp: 'Not A Slug' }),
        project(8, { stamp: 'old', archivedAt: '2026-01-01T00:00:00.000Z' })
      ]),
      patch(({ body }) => ({ body: { slug: (body as { slug: string }).slug } }))
    ]);
    expect(await run(argv('projects', 'slugs-from-exos', '--apply'), h.io)).toBe(0);
    expect(h.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    expect(h.out()).toContain('0 slugs written, 0 refused, 0 already had it, 5 left alone.');
  });

  it('a project somebody outside its team is on is named and not written, on every page of people', async () => {
    const h = routedHarness([
      me('owner'),
      // the team is on the second page of teams, the outsider on the second page of members
      ...lists([ONE], [team('other', 1), team('acme', 1)], [person('camille'), person('marc')], []),
      patch(() => ({ body: { ...ONE, slug: 'acme' } }))
    ]);
    expect(await run(argv('projects', 'slugs-from-exos', '--apply'), h.io)).toBe(0);
    expect(h.calls.some((c) => c.method === 'PATCH')).toBe(false);
    expect(h.out()).toContain('left alone: marc <marc@x.co> (manager) is on it and not in its project team');
    expect(h.out()).toContain(`slideless projects update ${ONE.id} --slug acme`);
    expect(h.out()).toContain(`slideless projects archive ${ONE.id}`);
  });

  it('sitting in ANOTHER team of the workspace makes nobody an insider, nor an owner', async () => {
    const h = routedHarness([
      me('owner'),
      {
        method: 'GET',
        path: /\/teams\/t-design\/members$/,
        reply: () => ({ body: { members: [{ userId: 'marc', role: 'member' }], nextCursor: null } })
      },
      ...lists([ONE], [team('acme', 1), team('design', 1, 'team')], [person('marc')], [{ userId: 'lena' }]),
      patch(() => ({ body: { ...ONE, slug: 'acme' } }))
    ]);
    expect(await run(argv('projects', 'slugs-from-exos', '--apply'), h.io)).toBe(0);
    expect(h.calls.some((c) => c.method === 'PATCH')).toBe(false);
    expect(h.out()).toContain('left alone: marc <marc@x.co> (manager)');
  });

  // The team's list here is as old as its people's last visit: who was taken off
  // it at the account site is still on it, so the person who runs this is told.
  it('a row that will be written says who is on the project in their own name, insiders included', async () => {
    const h = routedHarness([
      me('owner'),
      ...lists([ONE], [team('acme', 1)], [person('camille'), person('marc')], [{ userId: 'marc' }])
    ]);
    expect(await run(argv('projects', 'slugs-from-exos'), h.io)).toBe(0);
    expect(h.out()).toContain(
      'becomes editor of it; on it in their own name: camille <camille@x.co> (manager), marc <marc@x.co> (manager)'
    );
  });

  it('the team’s own people are found on every page, and the plan says the role the team loses', async () => {
    const h = routedHarness([
      me('owner'),
      ...lists(
        [ONE],
        [team('other', 1), team('acme', 2)],
        [person('marc'), seatOf(team('acme', 2), 'manager')],
        [{ userId: 'lena' }, { userId: 'marc' }]
      ),
      patch(() => ({ body: {} }))
    ]);
    expect(await run(argv('projects', 'slugs-from-exos'), h.io)).toBe(0);
    expect(h.out()).toContain('its team ("ACME", 2 people) becomes editor of it (it is manager today)');
  });

  it('another owner or admin is known by any team’s list, on any page; the workspace’s own is never asked', async () => {
    const seated = [
      { userId: 'lena', role: 'member' },
      { userId: 'olga', role: 'admin' }
    ];
    const rows: Route[] = lists([ONE], [team('founders', 2, 'team')], [person('olga')], seated);
    const h = routedHarness([me('owner'), ...rows]);
    expect(await run(argv('projects', 'slugs-from-exos'), h.io)).toBe(0);
    expect(h.out()).toContain('1 slug to write');
    // No key reads `/members`: asked, the server refuses the whole command.
    expect(h.calls.some((c) => c.path.startsWith('/api/v1/members'))).toBe(false);
  });

  it('one refusal stops nothing, is said, and the command fails', async () => {
    const h = routedHarness([
      me('owner'),
      ...lists([ONE, TWO]),
      patch(({ path }) =>
        path.endsWith(ONE.id) ? refusal(409, 'slug_taken') : { body: { ...TWO, slug: 'beta' } }
      )
    ]);
    expect(await run(argv('projects', 'slugs-from-exos', '--apply', '--json'), h.io)).toBe(1);
    const report = JSON.parse(h.out());
    expect(
      report.projects.map((p: { name: string; written: boolean; error: string | null }) => [
        p.name,
        p.written,
        p.error
      ])
    ).toEqual([
      ['Acme', false, 'Another project of this workspace already has that slug.'],
      ['Beta', true, null]
    ]);
    expect(h.err()).toContain('1 slug was refused');
  });

  it('an answer that does not carry the slug is a refusal, never a success', async () => {
    const h = routedHarness([me('owner'), ...lists([ONE]), patch(() => ({ body: ONE }))]);
    expect(await run(argv('projects', 'slugs-from-exos', '--apply'), h.io)).toBe(1);
    expect(h.out()).toContain('NOT written');
  });

  it('a member is refused before the workspace is read', async () => {
    const h = routedHarness([me('member'), ...lists([ONE])]);
    expect(await run(argv('projects', 'slugs-from-exos', '--apply'), h.io)).toBe(1);
    expect(wire(h.calls)).toEqual(['GET /api/v1/me']);
  });

  it('an instance whose projects carry no slug field is said to be older, and nothing is written', async () => {
    const { slug: _slug, ...older } = ONE;
    const h = routedHarness([me('owner'), ...lists([older]), patch(() => ({ body: {} }))]);
    expect(await run(argv('projects', 'slugs-from-exos', '--apply'), h.io)).toBe(1);
    expect(h.calls.some((c) => c.method === 'PATCH')).toBe(false);
    expect(h.err()).toContain('older than the project slugs');
  });
});
