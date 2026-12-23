import type { Component } from 'svelte';
import type { StatDrawingKind } from '$lib/components/brand/StatDrawing.svelte';
import type { MemberMe } from '$lib/member-guard';
import type { NavFacts, NavItem } from '$lib/nav';
import type { Project } from '$lib/projects/types';

/**
 * What the tool gives the shell (PRDCT-2532). The dashboard is two halves:
 * the shell every Antasphere tool shares, and the tool's own half under
 * `src/lib/tool` and its route folders. The shell never imports the tool's
 * half, with two doors: `$lib/tool` (the one object of this shape) and
 * `$lib/tool/i18n` (the tool's words, merged into the catalogs). Everything
 * else the tool owns stays behind them; `boundary.test.ts` holds the line.
 *
 * It is a plain typed object the shell imports, on purpose: no registry,
 * nothing registered at run time, no layer over the components.
 */
export interface ToolContribution<M extends ToolOverview = ToolOverview> {
  /** The tool's sections of the menu, after the overview: the everyday ones. */
  nav(facts: Required<NavFacts>): NavItem[];
  /** Its sections that come after the shell's Projects entry: what the everyday ones are made from. */
  navAfter(facts: Required<NavFacts>): NavItem[];
  /**
   * The ids of its sections a phone keeps as thumb tabs beside the overview, in the rail's
   * order, three at most (the bar holds the overview, these and the Menu thumb that opens
   * the whole rail as a drawer; DESIGN.md, "Phone"). The shell's Projects entry is a thumb
   * only when it is named here.
   */
  phoneTabs: string[];
  /**
   * The tool's own tabs of the Settings section (a connection, an integration): listed after
   * the workspace's Files tab, lighting the Settings entry of the rail. Absent, none.
   */
  settingsTabs?: () => { href: string; label: string }[];
  /**
   * Who sees the workspace's administration (People, API keys, Files) in the rail: `everyone`
   * (the default), `admins` (owners and admins; everyone else reaches them as Settings tabs), or
   * `none`. Settings always carries them as tabs.
   */
  workspaceNav?: 'everyone' | 'admins' | 'none';
  /** First path segments of its signed-out pages, which turn like the gate's own. */
  gateRoutes: string[];
  /** Its lists the shell warms once the app is idle (see stores/warmLists.ts). */
  warm(): void;
  audit: {
    /** The actions its server routes write, for the filter panel's vocabulary. */
    actions: string[];
    resourceTypes: string[];
    /** Which drawing a line of its own gets, tried after people and before files. */
    glyphs: { test: RegExp; icon: Component }[];
  };
  project: {
    /**
     * What a project holds in this tool, on the project's page under its
     * members (PRDCT-2582). The shell owns the project, its members and their
     * roles; the tool shows what it links to one. The project carries the
     * reader's own role and whether it is archived (`$lib/projects/can`), so
     * the piece shows a control only to who may use it.
     */
    Resources: Component<{ project: Project }>;
    /**
     * `false` on a tool whose server declares `projectTeams: false` (chassis
     * 2.3.0): no project binds to a team there, a slug is a name and nothing
     * else, and the edit leaves its field open to every manager. Left out,
     * the shell reads the rule of a tool that binds: in a workspace the
     * account site manages, an owner or an admin sets a slug by hand. Kept
     * in step with the server's tool definition by hand.
     */
    teams?: boolean;
  };
  /** Optional: a tool with nothing to keep on screen leaves it out. */
  chrome?: {
    /**
     * The tool's piece of the app's top bar, on every page: the shell renders
     * it at the bar's right (the sidebar's toggle and the path stay left), and
     * in the phone's header with `compact` set, where it keeps its essentials
     * (a status, a notifications bell). It holds its own status labels and
     * quick actions; the shell gives it the signed-in member.
     */
    TopBar?: Component<{ me: MemberMe; compact?: boolean }>;
  };
  overview: {
    /**
     * One model for the page's life; the pieces below read it. `M` is the
     * tool's own model: the shell reads the ToolOverview part, the tool's two
     * pieces may read more, and the type ties them to what `create` returns.
     */
    create(facts: OverviewFacts): M;
    /** Under the figures: what the tool has to show of late. */
    Recent: Component<{ model: M }>;
    /** The first of the two lower tiles. */
    Tile: Component<{ model: M }>;
    /**
     * Whether the shell adds its own figures (the active members, the files) after the
     * tool's. A tool whose overview is about its own domain alone says `false`; absent, the
     * shell adds them.
     */
    shellStats?: boolean;
  };
}

export interface OverviewFacts {
  isGuest: () => boolean;
  workspaceName: () => string;
}

export interface OverviewStat {
  id: string;
  label: string;
  /** null while it loads. */
  value: string | null;
  href: string;
  hint: string;
  drawing: StatDrawingKind;
  color: string;
}

export interface ToolOverview {
  load(): void;
  /** The hero's sentence, or null while the tool has nothing to say yet (the shell says its own). */
  readonly lede: string | null;
  /** The tool's figures, shown before the shell's. */
  readonly stats: OverviewStat[];
}
