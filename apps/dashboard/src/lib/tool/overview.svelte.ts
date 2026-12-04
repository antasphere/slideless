import { page } from '$app/state';
import { THEMES } from '$lib/brand/recipe.js';
import { api } from '$lib/api';
import { createPagedList, type Page } from '$lib/stores/pagedList.svelte';
import { t } from '$lib/i18n';
import type { Item } from '@slideless/contract';
import type { Project } from '$lib/projects/types';
import type { OverviewFacts, OverviewStat, ToolOverview } from '$lib/contribution';
import { itemsPage, latestItems } from './items';

/** What the overview page shows of the items: the model its pieces read. */
export interface ItemOverview extends ToolOverview {
  /** The four items changed last, the latest first. */
  readonly latestItems: Item[];
  /** How many items the first page holds, `N+` when more follow; null while it loads. */
  readonly itemCount: string | null;
  readonly isGuest: boolean;
}

const DAY = 86_400_000;
/** One page of each list: the figures count it (a full page with more behind says `100+`). */
const PAGE = 100;

/** The projects the person can read: the first page. */
export async function myProjectsPage(): Promise<Page<Project>> {
  const { projects, nextCursor } = await api.projects({ limit: PAGE });
  return { items: projects, nextCursor };
}

/**
 * A count of the rows of a first page that pass `keep`; `N+` whenever more
 * rows follow (a cursor remains), whatever the filter kept: the rest were not
 * read, so any of them may pass too.
 */
export function countOf<T>(
  page: { items: T[]; nextCursor: string | null },
  keep: (row: T) => boolean
): string {
  const kept = page.items.filter(keep).length;
  return page.nextCursor !== null ? `${kept}+` : String(kept);
}

/** The person signed in, from the page's data (the shell's facts do not carry it). */
function myUserId(): string | null {
  const data = page.data as { me?: { user?: { id?: string } } } | undefined;
  return data?.me?.user?.id ?? null;
}

/**
 * The figures of the overview, all the tool's own: the items, those changed
 * this week, those the person made, and the projects they can read; under
 * them the four items changed last. The items ride the overview's remembered
 * first page (limit 100), the projects are read once per visit. A guest lists
 * no item and may add none (the server lists a guest nothing), so a guest's
 * overview asks for nothing and the shell says its own sentence.
 */
export function createItemOverview(facts: OverviewFacts): ItemOverview {
  const list = createPagedList<Item>(itemsPage, { limit: PAGE, remember: 'overview.itemsList' });
  const projects = createPagedList<Project>(myProjectsPage);

  /** null while a list loads (or failed with nothing to show). */
  const ready = (l: { loading: boolean; error: string | null; items: unknown[] }) =>
    !(l.loading || (l.error && !l.items.length));

  // The API gives no total: the figure is the length of ONE page (limit 100),
  // and a trailing "+" keeps it honest when the list goes on.
  const count = $derived(ready(list) ? countOf(list, () => true) : null);
  const thisWeek = $derived.by(() => {
    if (!ready(list)) return null;
    const since = Date.now() - 7 * DAY;
    return countOf(list, (i) => Date.parse(i.updatedAt) >= since);
  });
  const mine = $derived.by(() => {
    if (!ready(list)) return null;
    const me = myUserId();
    if (!me) return null;
    return countOf(list, (i) => i.createdBy === me);
  });
  const projectCount = $derived(ready(projects) ? countOf(projects, () => true) : null);

  const latest = $derived(latestItems(list.items, 4));

  const lede = $derived(
    count === null || facts.isGuest()
      ? null
      : !list.items.length
        ? t('items.overviewLedeEmpty')
        : count === '1'
          ? t('items.overviewLedeOne', { workspace: facts.workspaceName() })
          : t('items.overviewLede', { n: count, workspace: facts.workspaceName() })
  );

  // the shell's drawings are a closed set (StatDrawing.svelte): each one says
  // no more than its figure, one theme colour per figure
  const stats = $derived<OverviewStat[]>(
    facts.isGuest()
      ? []
      : [
          {
            id: 'items',
            label: t('home.items'),
            value: count,
            href: '/items',
            hint: t('home.itemsHint'),
            drawing: 'decks',
            color: THEMES.dawn.accent
          },
          {
            id: 'thisWeek',
            label: t('home.thisWeek'),
            value: thisWeek,
            href: '/items',
            hint: t('home.thisWeekHint'),
            drawing: 'updated',
            color: THEMES.reef.accent
          },
          {
            id: 'mine',
            label: t('home.mine'),
            value: mine,
            href: '/items',
            hint: t('home.mineHint'),
            drawing: 'owner',
            color: THEMES.glacier.accent
          },
          {
            id: 'projects',
            label: t('home.projects'),
            value: projectCount,
            href: '/projects',
            hint: t('home.projectsHint'),
            drawing: 'fresh',
            color: THEMES.iris.accent
          }
        ]
  );

  return {
    load() {
      if (facts.isGuest()) return;
      void list.load();
      void projects.load();
    },
    get lede() {
      return lede;
    },
    get stats() {
      return stats;
    },
    get latestItems() {
      return latest;
    },
    get itemCount() {
      return count;
    },
    get isGuest() {
      return facts.isGuest();
    }
  };
}
