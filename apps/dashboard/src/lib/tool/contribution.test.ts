import { beforeEach, describe, expect, it, vi } from 'vitest';
import Box from '@lucide/svelte/icons/box';

// Plain vitest has no SvelteKit runtime; the components the contribution carries may import it.
vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/'), params: {} } }));
vi.mock('$app/navigation', () => ({ goto: vi.fn(), invalidateAll: vi.fn(), onNavigate: vi.fn() }));
vi.mock('$app/environment', () => ({ browser: false, dev: false, building: false }));

const items = vi.fn();
const projects = vi.fn();
vi.mock('$lib/api', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  api: { items, projects }
}));

const { tool } = await import('./index');
const { default: ProjectItems } = await import('./components/projects/ProjectItems.svelte');
const { PHONE_TOOL_TABS_MAX, behindWorkspace, buildNav, phoneTabs } = await import('$lib/nav');
const { actionFamilies } = await import('$lib/components/audit/audit-filters');
const { createItemOverview } = await import('./overview.svelte');
const { listScope } = await import('$lib/stores/pagedList.svelte');
const { page } = await import('$app/state');

/**
 * What the tool hands the shell. The boundary test holds the shape of the
 * split; this one holds its content: an entry, a tab, a route or an action
 * dropped from the contribution changes a page and nothing else would say so.
 */
describe('the menu', () => {
  it('a member gets items under its category, the shell’s Projects and Settings under the workspace’s, Apps under Antasphere; no Workspace and no System group', () => {
    const nav = buildNav({ role: 'member', origin: 'local' });
    expect(nav.primary.map((i) => [i.id, i.href, i.pattern])).toEqual([
      ['overview', '/', 'rings'],
      ['items', '/items', 'diamond'],
      ['projects', '/projects', 'truss'],
      ['apps', '/apps', 'crosses'],
      ['settings', '/settings', 'weave']
    ]);
    expect(nav.primary[1].icon).toBe(Box);
    for (const item of nav.primary.slice(1)) expect(item.title && item.blurb).toBeTruthy();
    // the categories: the overview unlabelled, the resource under its own, the shell's two under the
    // workspace's, the organization's other tools under Antasphere
    expect(nav.primary.map((i) => i.group)).toEqual([
      undefined,
      'Items',
      'Workspace',
      'Antasphere',
      'Workspace'
    ]);
    // the administration is a set of Settings tabs, not entries of the rail (workspaceNav: 'none')
    expect(tool.workspaceNav).toBe('none');
    expect(nav.workspace).toEqual([]);
    expect(nav.system).toEqual([]);
    expect(nav.primary.at(-1)?.also).toEqual([
      '/account',
      '/members',
      '/invitations',
      '/teams',
      '/api-keys',
      '/webhooks',
      '/connections',
      '/files',
      '/audit'
    ]);
    expect(buildNav({ role: 'owner', origin: 'local' }).system).toEqual([]);
  });

  it('after the projects comes the Apps entry, with its fold; a guest is not offered it', () => {
    const after = tool.navAfter({ role: 'member', origin: 'local' });
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      id: 'apps',
      group: 'Antasphere',
      title: 'Apps',
      href: '/apps',
      pattern: 'crosses'
    });
    expect(after[0].fold).toBeTruthy();
    expect(tool.navAfter({ role: 'member', origin: 'guest' })).toEqual([]);
  });

  it('the template has no connection, so it names no Settings tab of its own', () => {
    expect(tool.settingsTabs).toBeUndefined();
  });

  it('a guest gets the same entry, and no projects: the page opens for them, empty and without its controls', () => {
    expect(tool.nav({ role: 'member', origin: 'guest' }).map((i) => [i.id, i.href])).toEqual([
      ['items', '/items']
    ]);
    expect(buildNav({ role: 'member', origin: 'guest' }).primary.map((i) => i.id)).toEqual([
      'overview',
      'items',
      'settings'
    ]);
  });

  it('a phone keeps items and projects as thumbs beside the overview, four at most; the Menu thumb opens the rest', () => {
    expect(tool.phoneTabs).toEqual(['items', 'projects']);
    expect(tool.phoneTabs.length).toBeLessThanOrEqual(PHONE_TOOL_TABS_MAX);
    const nav = buildNav({ role: 'owner', origin: 'local' });
    const tabs = phoneTabs(nav);
    expect(tabs.map((i) => i.id)).toEqual(['overview', 'items', 'projects']);
    expect(tabs.length).toBeLessThanOrEqual(PHONE_TOOL_TABS_MAX + 1);
    // what the bar has no room for, as the workspace page lists it: the drawer shows the whole rail
    expect(behindWorkspace(nav).map((i) => i.id)).toEqual(['apps', 'settings']);
  });
});

describe('the gate', () => {
  it('the tool has no signed-out page', () => {
    expect(tool.gateRoutes).toEqual([]);
  });
});

describe('the project page', () => {
  it('gives the shell a piece for what a project holds here: its items', () => {
    expect(tool.project.Resources).toBe(ProjectItems);
  });
});

describe('the audit vocabulary', () => {
  it('names the five actions the items routes write, as the server writes them, sorted', () => {
    expect(tool.audit.actions).toEqual([
      'item.create',
      'item.delete',
      'item.project_link',
      'item.project_unlink',
      'item.update'
    ]);
    expect(tool.audit.actions).toEqual([...tool.audit.actions].sort());
  });

  it('the filter panel offers the item family before a single row has loaded', () => {
    const families = actionFamilies([...tool.audit.actions]);
    expect(families.find((f) => f.family === 'item')?.actions).toEqual([
      'item.create',
      'item.delete',
      'item.project_link',
      'item.project_unlink',
      'item.update'
    ]);
  });

  it('names its resource type', () => {
    expect(tool.audit.resourceTypes).toEqual(['item']);
  });

  it('draws an item line with the menu entry’s icon, and no other line', () => {
    const glyph = (kind: string) => tool.audit.glyphs.find((g) => g.test.test(kind))?.icon;
    expect(glyph('item item.create')).toBe(Box);
    expect(glyph('item item.delete')).toBe(Box);
    expect(glyph('workspace workspace.update')).toBeUndefined();
    expect(glyph('file file.upload')).toBeUndefined();
  });
});

describe('the list to warm', () => {
  beforeEach(() => {
    items.mockReset();
    projects.mockReset();
  });

  it('asks for the first page of items, the call the items page remembers, and nothing else', () => {
    items.mockResolvedValue({ items: [], nextCursor: null });
    tool.warm();
    expect(items).toHaveBeenCalledTimes(1);
    expect(items).toHaveBeenCalledWith({});
    expect(projects).not.toHaveBeenCalled();
  });
});

describe('the overview’s item pieces', () => {
  const DAY = 86_400_000;
  const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
  const item = (id: string, updatedAt: string, createdBy: string | null = 'u1') => ({
    id,
    name: id,
    note: '',
    createdBy,
    projects: [],
    createdAt: updatedAt,
    updatedAt
  });
  const facts = (isGuest = false) => ({ isGuest: () => isGuest, workspaceName: () => 'Northwind' });
  // the person signed in, as the page's data carries it (the mock of $app/state has no data of its own)
  const signedIn = page as unknown as { data?: unknown };

  let scope = 0;
  beforeEach(() => {
    items.mockReset();
    projects.mockReset();
    projects.mockResolvedValue({ projects: [{ id: 'p1' }, { id: 'p2' }], nextCursor: null });
    signedIn.data = { me: { user: { id: 'u1' } } };
    // the store remembers a list under its name for the next visit: a new scope forgets it
    listScope(`overview-test-${++scope}`);
  });

  it('loading: says nothing, so the shell says its own sentence, and the four figures wait', () => {
    items.mockReturnValue(new Promise(() => {}));
    projects.mockReturnValue(new Promise(() => {}));
    const model = createItemOverview(facts());
    model.load();
    expect(model.lede).toBeNull();
    expect(model.stats.map((s) => [s.id, s.value, s.href, s.drawing])).toEqual([
      ['items', null, '/items', 'decks'],
      ['thisWeek', null, '/items', 'updated'],
      ['mine', null, '/items', 'owner'],
      ['projects', null, '/projects', 'fresh']
    ]);
    expect(model.latestItems).toEqual([]);
    expect(model.itemCount).toBeNull();
  });

  it('loaded: counts the items, those changed this week, the person’s own and their projects, and keeps the four changed last', async () => {
    items.mockResolvedValue({
      items: [
        item('a', ago(30)),
        item('b', ago(1), 'u2'),
        item('c', ago(10)),
        item('d', ago(3), null),
        item('e', ago(0.5))
      ],
      nextCursor: null
    });
    const model = createItemOverview(facts());
    model.load();
    await vi.waitFor(() => expect(model.stats.every((s) => s.value !== null)).toBe(true));
    expect(items).toHaveBeenCalledWith({ limit: 100 });
    expect(projects).toHaveBeenCalledWith({ limit: 100 });
    expect(model.lede).toBe('5 items in Northwind.');
    expect(model.stats.map((s) => [s.id, s.label, s.value])).toEqual([
      ['items', 'Items', '5'],
      ['thisWeek', 'This week', '3'],
      ['mine', 'Yours', '3'],
      ['projects', 'Projects', '2']
    ]);
    expect(model.latestItems.map((i) => i.id)).toEqual(['e', 'b', 'd', 'c']);
    expect(model.itemCount).toBe('5');
  });

  it('a list that goes on past its first page is counted with a "+", never guessed, filtered or not', async () => {
    items.mockResolvedValue({ items: [item('a', ago(1)), item('b', ago(20), 'u2')], nextCursor: 'next' });
    projects.mockResolvedValue({ projects: [{ id: 'p1' }], nextCursor: 'more' });
    const model = createItemOverview(facts());
    model.load();
    await vi.waitFor(() => expect(model.stats.every((s) => s.value !== null)).toBe(true));
    expect(model.stats.map((s) => s.value)).toEqual(['2+', '1+', '1+', '1+']);
    expect(model.lede).toBe('2+ items in Northwind.');
  });

  it('without the person’s id, “Yours” waits rather than says 0', async () => {
    signedIn.data = undefined;
    items.mockResolvedValue({ items: [item('a', ago(1))], nextCursor: null });
    const model = createItemOverview(facts());
    model.load();
    await vi.waitFor(() => expect(model.stats[0].value).toBe('1'));
    expect(model.stats.find((s) => s.id === 'mine')?.value).toBeNull();
  });

  it('one item is said in the singular', async () => {
    items.mockResolvedValue({ items: [item('a', ago(1))], nextCursor: null });
    const model = createItemOverview(facts());
    model.load();
    await vi.waitFor(() => expect(model.lede).not.toBeNull());
    expect(model.lede).toBe('1 item in Northwind.');
  });

  it('empty: a member gets the invitation to add one', async () => {
    items.mockResolvedValue({ items: [], nextCursor: null });
    const model = createItemOverview(facts());
    model.load();
    await vi.waitFor(() => expect(model.lede).not.toBeNull());
    expect(model.lede).toBe('Nothing here yet. Your first item is one click away.');
    expect(model.stats[0].value).toBe('0');
    expect(model.latestItems).toEqual([]);
    expect(model.isGuest).toBe(false);
  });

  it('a guest’s overview asks for nothing, shows no figure and says nothing of the tool', () => {
    const model = createItemOverview(facts(true));
    model.load();
    expect(items).not.toHaveBeenCalled();
    expect(projects).not.toHaveBeenCalled();
    expect(model.stats).toEqual([]);
    expect(model.lede).toBeNull();
    expect(model.isGuest).toBe(true);
  });
});
