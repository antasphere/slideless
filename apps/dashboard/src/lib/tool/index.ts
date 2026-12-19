import Box from '@lucide/svelte/icons/box';
import LayoutGrid from '@lucide/svelte/icons/layout-grid';
import type { ToolContribution } from '$lib/contribution';
import { t } from '$lib/i18n';
import { warmList } from '$lib/stores/pagedList.svelte';
import { ITEMS_LIST, itemsPage } from './items';
import { createItemOverview, type ItemOverview } from './overview.svelte';
import OverviewRecent from './pieces/OverviewRecent.svelte';
import OverviewTile from './pieces/OverviewTile.svelte';
import ProjectItems from './components/projects/ProjectItems.svelte';
import AppsFold from './components/apps/AppsFold.svelte';

/**
 * What the tool gives the shell: the one door into the tool's half
 * (contribution.ts says what each part is for). The words are the other
 * door, `./i18n`. Everything here is about `items`, the template's
 * placeholder resource: a tool replaces it entry by entry with its own.
 */
export const tool: ToolContribution<ItemOverview> = {
  // One section, offered to everyone: a guest opens it too and finds it empty
  // (the server lists a guest no item), without the controls to add one. It
  // sits under the rail's first category (`group`): a tool names its own
  // categories, three or four at most, for its domain (DESIGN.md, "The rail").
  nav: () => [
    {
      id: 'items',
      group: t('nav.groupItems'),
      title: t('nav.items'),
      blurb: t('nav.blurb.items'),
      href: '/items',
      icon: Box,
      pattern: 'diamond'
    }
  ],

  // After the shell's Projects entry: the organization's other tools (the Apps
  // page, `GET /apps`), the last of the tool's entries: Settings follows it.
  // Its fold lists them in the rail. A guest is not offered it.
  navAfter: ({ origin }) =>
    origin === 'guest'
      ? []
      : [
          {
            id: 'apps',
            group: t('nav.groupApps'),
            fold: AppsFold,
            title: t('apps.nav'),
            blurb: t('apps.navBlurb'),
            href: '/apps',
            icon: LayoutGrid,
            pattern: 'crosses'
          }
        ],

  // The phone's thumbs beside the overview: the resource and the shell's Projects; the Menu
  // thumb opens the rest of the rail (DESIGN.md, "Phone").
  phoneTabs: ['items', 'projects'],

  // No Workspace and no System group in the rail: People, API keys, Files and
  // the audit log are tabs of Settings, the rail's last entry, under the
  // Workspace category with Projects (DESIGN.md, "The rail").
  workspaceNav: 'none',

  // No signed-out page.
  gateRoutes: [],

  // The same name and the same call as the items page (stores/warmLists.ts).
  warm() {
    void warmList(ITEMS_LIST, () => itemsPage({}));
  },

  audit: {
    // Kept in step with the `c.set('audit', { action })` calls of apps/server/src/api/items.ts by hand.
    actions: ['item.create', 'item.delete', 'item.project_link', 'item.project_unlink', 'item.update'],
    resourceTypes: ['item'],
    glyphs: [{ test: /\bitem\b/, icon: Box }]
  },

  project: {
    Resources: ProjectItems
  },

  overview: {
    // the overview is about the tool: the shell adds no members or files figures
    shellStats: false,
    create: createItemOverview,
    Recent: OverviewRecent,
    Tile: OverviewTile
  }
};

// The direct upload (./direct-upload.ts): it installs itself on the shared client, and stays the
// streamed upload unless the instance says `features.directUpload` (the operator's FILES_DIRECT_UPLOAD).
// Imported last, on purpose: a line added at the end of this file meets no tool's own edits.
import './direct-upload';
