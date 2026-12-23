import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import { PlatformApiError } from '@slideless/sdk';
<<<<<<< HEAD
import type { Presentation, PresentationProjectRef } from '@slideless/contract';
||||||| d6b2b00
import type { Item, ItemProjectRef } from '@slideless/contract';
=======
import type { Item, ItemProjectRef } from '@slideless/contract';
import { isProjectSlug } from '@antasphere/chassis-contract';
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3
import {
  CliApiRefusal,
  CliUsageError,
  explainProjectRefusal,
  printJson,
  resolveProject,
  roleNamedBy,
  type CliIo
} from '@antasphere/chassis-cli';
<<<<<<< HEAD
import { requireApiKey, type CliContext } from '../cli.js';
import { folderSiteOf, resolveFolderContext } from '../folder-site.js';
import { LINK_FILENAME, linkedDeckId } from '../manifest.js';
import { listReferences } from './content.js';
import { registerProjectSlugCommands } from './project-slugs.js';
import { isDeckId, resolveReference } from '../references.js';
import {
  isOlderInstance,
  isSlugRef,
  linkByRef,
  noSuchSlug,
  parseProjectRef,
  refuseOlderInstance
} from '../project-refs.js';
||||||| d6b2b00
import { requireApiKey, resolveContext } from '../cli.js';
=======
import { requireApiKey, resolveContext, type CliContext } from '../cli.js';
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3

/**
 * The DECK's side of the projects (ADR 026). The chassis owns the concept
 * and its commands (`projects list|get|create|update|archive|unarchive`,
 * `projects members *`); what a project HOLDS is the tool's, so these three
 * verbs hang off the same `projects` group:
 *
 *   projects link <project> [deck]     put a deck in the project
 *   projects unlink <project> [deck]   take it back out
 *   projects brand <project> [ref]     read, set or --clear the project's brand
 *
 * `<project>` is the project's slug or its id (`../project-refs.ts`). The deck
 * argument is optional wherever the CLI already has a convention
 * for it: `.slideless.json` in the named folder, or in the current one, names
 * the deck (the same file `push`, `open` and `pull` read).
 *
 * `<project>` here, and `--project` on `items list` and `items create`, is the
 * project's slug or its id (chassis 2.3.0), like every chassis project verb:
 * `projectIdOf` reads a slug through the chassis's `resolveProject` first, and
 * the item routes, which take ids, get the id it answers.
 *
 * Every refusal the server has a code for becomes a sentence; anything else
 * is rethrown and the runner prints it unchanged. `--json` is the API
 * payload verbatim through `printJson`, every human line through the
 * sanitizing sinks the runner installed.
 */

/** The group the chassis registered, found by name on the program. */
function projectsGroup(program: Command): Command {
  const group = program.commands.find((c) => c.name() === 'projects');
  if (!group) {
    // The chassis registers it before the tool's groups (program.ts); a
    // rename there must fail loudly here, not silently drop three commands.
    throw new Error('The chassis `projects` command group is missing — cannot register the deck verbs.');
  }
  return group;
}

/** Whether the argument names a folder on disk (a file or nothing is not one). */
async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The folder whose `.slideless.json` names the deck of `link` / `unlink`, the
 * one `resolveDeck` reads: the current one with no deck, the named one when it
 * is a folder; an id (or anything else) names no folder.
 */
async function deckFolderOf(deck: string | undefined): Promise<string | null> {
  if (deck === undefined) return '.';
  if (isDeckId(deck)) return null;
  return (await isFolder(resolve(deck))) ? deck : null;
}

/** The context of `link` / `unlink`: the deck's folder decides its site (R6). */
async function deckVerbContext(cmd: Command, io: CliIo, deck: string | undefined): Promise<CliContext> {
  const folder = await deckFolderOf(deck);
  return resolveFolderContext(cmd, io, folder === null ? null : await folderSiteOf(folder), {
    verb: 'other'
  });
}

/**
 * The deck a verb acts on: the id as written, else the `.slideless.json` of
 * the named folder (or of the current one), which must name THIS instance.
 * A folder that no push linked is refused here, never sent as an id; the
 * instance check is `linkedDeckId`'s, the one `push` runs.
 */
async function resolveDeck(ctx: CliContext, deck: string | undefined): Promise<string> {
  if (deck !== undefined) {
    if (isDeckId(deck)) return deck;
    if (!(await isFolder(resolve(deck)))) {
      throw new CliUsageError(
        `${deck} is neither a deck id nor a folder. Name the deck by id, or by a folder a push linked.`
      );
    }
    const linked = await linkedDeckId(ctx, resolve(deck), 'Name the deck by id instead.');
    if (!linked) {
      throw new CliUsageError(
        `No ${LINK_FILENAME} in ${deck} — push that folder first, or name the deck by id.`
      );
    }
    return linked;
  }
  const linked = await linkedDeckId(ctx, resolve('.'), 'Name the deck by id instead.');
  if (!linked) {
    throw new CliUsageError(
      `No deck given and no ${LINK_FILENAME} in the current folder — name the deck by id, or run this ` +
        'from a folder a push linked.'
    );
  }
  return linked;
}

/**
 * The link/unlink/brand refusals as sentences. The chassis has the project
 * ones (`explainProjectRefusal`); these are the codes the deck side adds,
 * where the same code means something different depending on the verb.
 */
export type DeckProjectVerb = 'link' | 'unlink' | 'brand' | 'list' | 'push';

export function explainDeckProjectRefusal(e: PlatformApiError, verb: DeckProjectVerb): string | null {
  switch (e.code) {
    case 'project_not_found':
      return verb === 'push'
        ? 'No such project, or it is not yours to read, or you are not an editor of it, or it is archived: a new deck goes into a project you may link into.'
        : 'No such project, or it is not yours to read. (A project you are not a member of answers the same way: its existence is not probeable.)';
    case 'not_found':
      return verb === 'brand'
        ? 'No such project or deck, or it is not yours to read.'
        : 'No such deck, or it is not yours to read.';
    case 'not_linked':
      return verb === 'brand'
        ? 'That deck is not in this project. Link it first (`slideless projects link <project> <deck>`).'
        : 'That deck is not in this project, so there is nothing to unlink.';
    case 'not_a_brand':
      return 'That deck is not a brand reference: its AGENT.md frontmatter names no `type: brand`. Push it as a brand first (`slideless brand push`).';
    case 'insufficient_project_role': {
      // The wire names the role the route gates on, read where the chassis
      // reads it; the verb only says what the role would have allowed.
      const role = roleNamedBy(e) ?? (verb === 'brand' ? 'manager' : 'editor');
      const act =
        verb === 'brand'
          ? 'to change its brand'
          : verb === 'unlink'
            ? 'to take a deck out of it'
            : verb === 'list'
              ? 'for this listing'
              : 'to put a deck in it';
      return `You need the ${role} role on this project ${act}.`;
    }
    case 'project_archived':
      return 'This project is archived and read-only. Unarchive it first to change what it holds.';
    case 'guest_forbidden':
      return 'You are a guest of this workspace, and guests do not take part in projects.';
    case 'forbidden':
      return verb === 'unlink'
        ? 'Only the deck administrator (its owner, or a workspace admin or owner) or a manager of the project takes a deck out of it.'
        : verb === 'list'
          ? 'This listing is not yours to read.'
          : 'Only the deck administrator — its owner, or a workspace admin or owner — puts a deck in a project.';
    default:
      return explainProjectRefusal(e, 'project');
  }
}

/**
 * A listing with `--project`: a project the caller cannot read answers 404
 * like the project itself, and without the sentence it reads as "no such
 * listing". Without the flag the call runs as it always has.
 */
export function withProjectRefusal<T>(project: string | undefined, run: () => Promise<T>): Promise<T> {
  return project === undefined ? run() : explainedDeckProject('list', run, project);
}

/**
 * Run a deck-side project call, turning the known refusals into sentences.
 * `ref` is the project as typed: a slug's 404 names it, and an instance older
 * than the slugs is told apart from a project that is not there.
 */
export async function explainedDeckProject<T>(
  verb: DeckProjectVerb,
  run: () => Promise<T>,
  ref?: string
): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof PlatformApiError) {
      if (ref !== undefined && isSlugRef(ref)) {
        if (isOlderInstance(e, ref)) refuseOlderInstance(e, ref);
        if (e.code === 'project_not_found') throw new CliApiRefusal(noSuchSlug(ref), e.status);
      }
      const line = explainDeckProjectRefusal(e, verb);
      if (line) throw new CliApiRefusal(line, e.status);
    }
    throw e;
  }
}

/**
<<<<<<< HEAD
 * The projects of a deck payload. The field is in the contract, but an
||||||| d6b2b00
 * The projects of an item payload. The field is in the contract, but an
=======
 * The id of the project a reference names. An id goes to the item routes as it
 * was given, so the server's own refusal reads as it always did; a slug is
 * read first through the chassis's `resolveProject` (one `GET /projects/<slug>`),
 * which prints the chassis's sentence when it names nothing the caller reads.
 */
export async function projectIdOf(ctx: CliContext, ref: string): Promise<string> {
  return isProjectSlug(ref) ? (await resolveProject(ctx.client, ref)).id : ref;
}

/**
 * The projects of an item payload. The field is in the contract, but an
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3
 * instance older than this CLI answers without it, and the CLI treats the
 * instance's answer as untrusted input everywhere else: a missing or
 * malformed field reads as "no projects", never as a crash mid-push.
 */
export function projectsOf(deck: { projects?: readonly PresentationProjectRef[] }): PresentationProjectRef[] {
  return Array.isArray(deck.projects) ? [...deck.projects] : [];
}

/** The projects of a deck, as a human line: `Atlas (brand), Borealis`, or nothing. */
export function projectsLine(projects: readonly PresentationProjectRef[]): string {
  return projects.map((p) => `${p.name}${p.isBrand ? ' (brand)' : ''}`).join(', ');
}

export function registerProjectDeckCommands(program: Command, io: CliIo): void {
  const projects = projectsGroup(program);

  // ── projects link ─────────────────────────────────────────────────────────
  projects
<<<<<<< HEAD
    .command('link <project> [deck]')
    .description(
      `Put a deck in a project: its members read it from then on (deck administrator + project editor). ` +
        `No deck: the ${LINK_FILENAME} of the current folder`
    )
    .action(async (project: string, deck: string | undefined, _opts, cmd: Command) => {
      parseProjectRef(project);
      const ctx = await deckVerbContext(cmd, io, deck);
||||||| d6b2b00
    .command('link <project> <item>')
    .description('Put an item in a project (the editor role or more on the project)')
    .action(async (project: string, item: string, _opts, cmd: Command) => {
      const ctx = resolveContext(cmd, io);
=======
    .command('link <project> <item>')
    .description(
      'Put an item in a project, named by its slug or its id (the editor role or more on the project)'
    )
    .action(async (project: string, item: string, _opts, cmd: Command) => {
      const ctx = resolveContext(cmd, io);
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3
      await requireApiKey(ctx);
<<<<<<< HEAD
      const deckId = await resolveDeck(ctx, deck);
      const { presentation: updated } = await explainedDeckProject(
        'link',
        () => linkByRef(ctx, deckId, project),
        project
      );
||||||| d6b2b00
      const updated = await explainedItemProject('link', () => ctx.client.linkItemProject(item, project));
=======
      const projectId = await projectIdOf(ctx, project);
      const updated = await explainedItemProject('link', () => ctx.client.linkItemProject(item, projectId));
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3
      if (ctx.json) return printJson(io, updated);
      const now = projectsOf(updated);
      io.out.write(
        `"${updated.title}" is in ${now.length} project${now.length === 1 ? '' : 's'}: ${projectsLine(now)}\n`
      );
    });

  // ── projects unlink ───────────────────────────────────────────────────────
  projects
<<<<<<< HEAD
    .command('unlink <project> [deck]')
    .description(
      `Take a deck out of a project (the deck administrator, or a project manager). ` +
        `No deck: the ${LINK_FILENAME} of the current folder`
    )
    .action(async (project: string, deck: string | undefined, _opts, cmd: Command) => {
      parseProjectRef(project);
      const ctx = await deckVerbContext(cmd, io, deck);
||||||| d6b2b00
    .command('unlink <project> <item>')
    .description('Take an item out of a project (the editor role or more on the project)')
    .action(async (project: string, item: string, _opts, cmd: Command) => {
      const ctx = resolveContext(cmd, io);
=======
    .command('unlink <project> <item>')
    .description(
      'Take an item out of a project, named by its slug or its id (the editor role or more on the project)'
    )
    .action(async (project: string, item: string, _opts, cmd: Command) => {
      const ctx = resolveContext(cmd, io);
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3
      await requireApiKey(ctx);
<<<<<<< HEAD
      const deckId = await resolveDeck(ctx, deck);
      const updated = await explainedDeckProject(
        'unlink',
        () => ctx.client.unlinkPresentationProject(deckId, project),
        project
||||||| d6b2b00
      const updated = await explainedItemProject('unlink', () => ctx.client.unlinkItemProject(item, project));
=======
      const projectId = await projectIdOf(ctx, project);
      const updated = await explainedItemProject('unlink', () =>
        ctx.client.unlinkItemProject(item, projectId)
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3
      );
      if (ctx.json) return printJson(io, updated);
      const left = projectsOf(updated);
      io.out.write(
        left.length === 0
          ? `"${updated.title}" is in no project.\n`
          : `"${updated.title}" is in ${left.length} project${left.length === 1 ? '' : 's'}: ${projectsLine(left)}\n`
      );
    });

  // ── projects brand ────────────────────────────────────────────────────────
  projects
    .command('brand <project> [ref]')
    .description(
      "Show the project's brand; with a deck, make that linked brand reference its brand (project manager)"
    )
    .option('--clear', "clear the project's brand; the deck and its link stay", false)
    .action(async (project: string, ref: string | undefined, opts: { clear: boolean }, cmd: Command) => {
      parseProjectRef(project);
      if (ref !== undefined && opts.clear) {
        throw new CliUsageError('Name the brand to set, or pass --clear, not both.');
      }
      // A brand named by a linked folder: the folder decides the site (R6).
      const folder = ref !== undefined && (await isFolder(resolve(ref))) ? ref : null;
      const ctx = resolveFolderContext(cmd, io, folder === null ? null : await folderSiteOf(folder), {
        verb: 'other'
      });
      await requireApiKey(ctx);

      if (opts.clear) {
        const cleared = await explainedDeckProject(
          'brand',
          () => ctx.client.clearProjectBrand(project),
          project
        );
        if (ctx.json) return printJson(io, cleared);
        io.out.write('This project has no brand now; the deck and its link stay.\n');
        return;
      }

      if (ref === undefined) {
        const current = await explainedDeckProject('brand', () => ctx.client.projectBrand(project), project);
        if (ctx.json) return printJson(io, current);
        if (!current.brand) {
          io.out.write(
            'This project has no brand. Link a brand reference to it and set it ' +
              '(`slideless projects brand <project> <ref>`).\n'
          );
          return;
        }
        io.out.write(brandLines(current.brand));
        return;
      }

      // A brand is named the way every reference ref is (`--brand`, `pull`):
      // its id, its title or the start of its title, among the brands the
      // caller can read; a folder a push linked counts too, and only a folder
      // is read as one (a title that happens to match a folder's name is a title).
      const linked = (await isFolder(resolve(ref)))
        ? await linkedDeckId(ctx, resolve(ref), 'Name the brand by id or title instead.')
        : null;
      const deckId = linked ?? resolveReference(await listReferences(ctx, 'brand'), ref, 'brand').id;
      const set = await explainedDeckProject(
        'brand',
        () => ctx.client.setProjectBrand(project, deckId),
        project
      );
      if (ctx.json) return printJson(io, set);
      io.out.write(
        set.brand
          ? `The project's brand is now:\n${brandLines(set.brand)}`
          : "The project's brand is now unset.\n"
      );
    });

  // ── projects slugs-from-exos ──────────────────────────────────────────────
  registerProjectSlugCommands(projects, io);
}

/** The brand deck, as the human sees it. */
function brandLines(brand: Presentation): string {
  return `${brand.title}\n  id:      ${brand.id}\n  version: ${brand.currentVersion}\n`;
}
