import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Command } from 'commander';
import { PlatformApiError } from '@slideless/sdk';
import {
  AGENT_DOC_PATH,
  deckMasterUrl,
  DOWNLOADS_DIR,
  isAttachmentPath,
  isSafeAssetPath,
  type ManifestEntry,
  type PresentationKind,
  type PresentationVersionDetail,
  type ReferenceProvenance,
  type ReferenceType,
  type VersionCommitted
} from '@slideless/contract';
import {
  CliApiRefusal,
  CliUsageError,
  explainProjectRefusal,
  fmtBytes,
  isInteractive,
  openInBrowser,
  printJson,
  table,
  writeContained,
  type CliIo
} from '@antasphere/chassis-cli';
import { sameInstance } from '@antasphere/cli-core';
import { requireApiKey, resolveContext, type CliContext } from '../cli.js';
import { deckRootOf, folderSiteOf, refuseNonHttpSite, resolveFolderContext } from '../folder-site.js';
import {
  detectEntry,
  linkedDeckId,
  readLink,
  scanDeck,
  writeLink,
  LINK_FILENAME,
  type DeckScan
} from '../manifest.js';
import { readCapped, sha256Hex } from '../download.js';
import { startDevServer } from '../devserver.js';
import { LOCAL_STORE_ENV, listLocalVersions, openLocalStore, snapshot } from '../localversions.js';
import { shouldOpenAfterPush } from '../open.js';
import {
  mergeProvenance,
  readReferenceLink,
  REFERENCE_DIR,
  referenceDirFor,
  resolveReference,
  splitRefAtVersion
} from '../references.js';
import { ensuredProjectId, isSlugRef, linkByRef, parseProjectRef } from '../project-refs.js';
import { explainDeckProjectRefusal, projectsLine, projectsOf } from './projects.js';

/**
 * Authoring commands: push (the 3-step upload protocol, answering with the
 * deck's master page and opening it on a first push), open (the master page
 * of the linked deck), pull (byte-exact round trip), pull-annotations,
 * annotation resolve/reopen, and dev (local sandboxed preview).
 */

const UPLOAD_CONCURRENCY = 4;

/** A repeatable option's collector (commander hands it the value and the accumulator). */
const collectOption = (value: string, all: string[] | undefined): string[] => [...(all ?? []), value];

/**
 * The per-file cap the instance documents (`MAX_FILE_SIZE_MB`, 100 by
 * default): the fallback for an instance from before the billing rail,
 * whose discovery carries no `entitlements`.
 */
const DEFAULT_MAX_FILE_SIZE_MB = 100;

/**
 * The instance's per-file cap in bytes, read from discovery's declared
 * limit `files.maxBytes` (the billing rail, PRDCT-2282's ask: the upfront
 * refusal with the right number). On a self-hosted instance, the `oss`
 * value: the operator's cap, the same for everyone. On the cloud, the
 * HIGHEST tier's value, `pro` (`free` when `pro` is absent), never `free`
 * alone (PRDCT-2653): since phase 2 the free value can sit below the paid
 * tier's, and the CLI cannot know the plan of THIS account, so refusing at
 * the free value would stop a file the account's plan allows. What the
 * plan does not allow, the instance refuses itself (403 `plan_required`
 * with the upgrade link) on the declared size, before it reads a byte, so
 * nothing is wasted. null = unlimited. An older instance, or an
 * unreachable one, gets the documented default.
 */
async function resolveFileCapBytes(ctx: CliContext): Promise<number | null> {
  const info = (await ctx.client.instance().catch(() => null)) as {
    edition?: unknown;
    entitlements?: { limits?: Record<string, { oss?: unknown; free?: unknown; pro?: unknown }> };
  } | null;
  const limit = info?.entitlements?.limits?.['files.maxBytes'];
  if (limit) {
    const value = info?.edition === 'cloud' ? (limit.pro !== undefined ? limit.pro : limit.free) : limit.oss;
    if (value === null) return null;
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  }
  return DEFAULT_MAX_FILE_SIZE_MB * 1024 * 1024;
}

/**
 * Refuse a file over the instance cap BEFORE the upload session, the
 * precheck or any upload: the instance answers a refusal to the oversized
 * blob (413 `entitlement_denied` under the operator's cap, 403
 * `plan_required` under the plan's), but only after its bytes have
 * travelled, and after the smaller files of the same push were already
 * stored. Names the file and the cap.
 */
function refuseOverCap(scan: DeckScan, capBytes: number | null): void {
  if (capBytes === null) return;
  const over = scan.files.find((f) => f.sizeBytes > capBytes);
  if (!over) return;
  throw new CliUsageError(
    `${over.path} is ${fmtBytes(over.sizeBytes)}, over this instance's ${fmtBytes(capBytes)} per-file cap ` +
      '— nothing was uploaded. Shrink or drop the file and push again.'
  );
}

/** The attachments of a scan (the `downloads/` entries) and their total size. */
function attachmentsOfScan(scan: DeckScan): { count: number; sizeBytes: number } {
  const files = scan.files.filter((f) => f.attachment);
  return { count: files.length, sizeBytes: files.reduce((sum, f) => sum + f.sizeBytes, 0) };
}

/** The one-line attachments summary printed after a push whose folder carries some. */
function attachmentsLine(a: { count: number; sizeBytes: number }): string {
  return `  Attachments: ${a.count} file${a.count === 1 ? '' : 's'}, ${fmtBytes(a.sizeBytes)} (${DOWNLOADS_DIR}/)\n`;
}

/** One-line nudge printed after a push whose bundle ships no AGENT.md. */
const AGENT_DOC_HINT =
  `  tip: no ${AGENT_DOC_PATH} in this bundle — ship one so agents can brief themselves ` +
  `before rendering (read back with \`slideless agent-doc\`)\n`;

/** The authoring contract's marker (`<form data-slideless-form="name">`), quoted or bare. */
const FORM_NAME_RE = /data-slideless-form\s*=\s*["']?([A-Za-z0-9._-]{1,64})/gi;

/**
 * Best-effort local scan of the pushed HTML and scripts for embedded forms
 * (ADR 022; scripts too, mirroring the server's commit-time detection —
 * a bundled deck injects its form from `app.js`):
 * the CLI reads the bytes it just pushed and collects the form names so the
 * push output can point at `slideless responses`. Purely a hint; any
 * failure yields an empty list and never breaks the push.
 */
async function detectFormNames(scan: DeckScan): Promise<string[]> {
  try {
    const names = new Set<string>();
    for (const file of scan.files) {
      if (file.contentType !== 'text/html' && file.contentType !== 'text/javascript') continue;
      const html = await readFile(file.absPath, 'utf8');
      for (const match of html.matchAll(FORM_NAME_RE)) names.add(match[1]!);
    }
    return [...names];
  } catch {
    return [];
  }
}

/** The one-line collection pointer printed when a pushed deck embeds forms. */
function formsDetectedLine(names: string[], deckId: string): string {
  return `  Forms detected: ${names.join(', ')}. Collect responses with: slideless responses ${deckId}\n`;
}

function toManifest(scan: DeckScan): ManifestEntry[] {
  return scan.files.map((f) => ({
    path: f.path,
    sha256: f.sha256,
    sizeBytes: f.sizeBytes,
    contentType: f.contentType
  }));
}

/** Upload every blob the server reports missing, a few at a time. */
async function uploadMissing(ctx: CliContext, scan: DeckScan): Promise<number> {
  const shas = [...new Set(scan.files.map((f) => f.sha256))];
  const { missing } = await ctx.client.precheckAssets(shas);
  const missingSet = new Set(missing);
  // One representative file per missing hash (dedupe by content).
  const queue = [
    ...new Map(scan.files.filter((f) => missingSet.has(f.sha256)).map((f) => [f.sha256, f])).values()
  ];
  let index = 0;
  const workers = Array.from({ length: Math.min(UPLOAD_CONCURRENCY, queue.length) }, async () => {
    while (index < queue.length) {
      const file = queue[index++]!;
      const bytes = await readFile(file.absPath);
      await ctx.client.uploadAsset(file.sha256, new Uint8Array(bytes), file.contentType);
    }
  });
  await Promise.all(workers);
  return queue.length;
}

export function registerContentCommands(program: Command, io: CliIo): void {
  program
    .command('push [path]')
    .description(
      'Upload a deck folder (or single HTML file) as a new deck, or as a new version of the deck ' +
        `linked via ${LINK_FILENAME} / --id`
    )
    .option('--title <title>', 'deck title (default: existing title, or the folder name)')
    .option('--entry <path>', 'entry document (default: index.html, or the only .html)')
    .option('--kind <kind>', 'presentation | app | plan (new decks only)', 'presentation')
    .option('--interactive', 'mark the deck as embedding interactive content (new decks only)', false)
    .option('--id <deckId>', 'push a new version of this existing deck')
    .option('--new', `force a NEW deck even when ${LINK_FILENAME} links one`, false)
    .option('--open', "open the deck's page in the browser after the push (default: on the first push only)")
    .option('--no-open', 'never open the browser')
    .option(
      '--brand <ref[@n]>',
      'record the brand this deck follows (id, title or title prefix; @n pins a version, default the latest)'
    )
    .option('--template <ref[@n]>', 'record the template this deck was made from (same forms as --brand)')
    .option(
      '--project <project>',
      'put the deck in this project, by its slug or its id (repeatable; a new deck is linked in the commit, an existing one right after)',
      collectOption
    )
    .action(async (path: string | undefined, opts: PushOptions, cmd: Command) => {
      const target = path ?? '.';
      // The deck's folder decides its site (R6): `--new` and `--id` may still name another one.
      const root = await deckRootOf(target);
      const ctx = resolveFolderContext(cmd, io, root === null ? null : await folderSiteOf(root), {
        verb: 'push',
        freeDeck: opts.new || opts.id !== undefined
      });
      await requireApiKey(ctx);
      const result = await pushDeck(ctx, target, opts);
      printPushResult(ctx, result, opts);
    });

  program
    .command('open [path]')
    .description(`Open the linked deck's page in the browser (reads ${LINK_FILENAME}; --json prints the URL)`)
    .action(async (path: string | undefined, _opts, cmd: Command) => {
      // Backendless like `dev`: the link file carries the instance base URL,
      // so the master URL composes offline — no key, no instance resolution.
      const { json } = resolveContextForDev(cmd, io);
      const rootDir = resolve(path ?? '.');
      const link = await readLink(rootDir);
      if (!link) {
        throw new CliUsageError(
          `No ${LINK_FILENAME} in ${rootDir} — push the folder once (\`slideless push\`) to link it to a deck.`
        );
      }
      // The link file can arrive with a cloned folder, and the platform
      // opener dispatches ANY scheme to its handler (javascript:, file:, a
      // custom protocol). A deck's instance is always http(s); refuse the rest
      // before it reaches the opener (the argv discipline in open.ts covers
      // the shell, not the scheme).
      refuseNonHttpSite(link.baseUrl);
      const url = deckMasterUrl(link.baseUrl, link.presentationId);
      if (json) return printJson(io, { presentationId: link.presentationId, baseUrl: link.baseUrl, url });
      io.out.write(`${url}\n`);
      openInBrowser(io, url);
    });

  program
    .command('agent-doc [id]')
    .description(`Print a deck's ${AGENT_DOC_PATH} briefing (id defaults to the ${LINK_FILENAME} link in .)`)
    .option('--at <version>', 'read this version instead of the latest', (v: string) => parseInt(v, 10))
    .option('--out <file>', 'write to a file instead of stdout')
    .action(async (id: string | undefined, opts: { at?: number; out?: string }, cmd: Command) => {
      // No id: the current folder's link names the deck, and its site (R6).
      const ctx = resolveFolderContext(cmd, io, id === undefined ? await folderSiteOf('.') : null, {
        verb: 'other'
      });
      await requireApiKey(ctx);

      let deckId = id ?? null;
      if (!deckId) {
        const link = await readLink(resolve('.'));
        if (!link) {
          throw new CliUsageError(
            `No deck id given and no ${LINK_FILENAME} found — run \`slideless agent-doc <id>\`.`
          );
        }
        deckId = link.presentationId;
      }

      let content: string;
      try {
        content = await ctx.client.agentDoc(deckId, opts.at);
      } catch (e) {
        if (e instanceof PlatformApiError && e.code === 'agent_doc_not_found') {
          throw new CliUsageError(
            `This deck ships no ${AGENT_DOC_PATH}` +
              `${opts.at !== undefined ? ` at version ${opts.at}` : ''} — add one at the bundle root and push.`
          );
        }
        throw e;
      }

      if (opts.out) {
        const target = resolve(opts.out);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, content);
        if (ctx.json) return printJson(io, { presentationId: deckId, path: target });
        io.out.write(`Wrote ${AGENT_DOC_PATH} of ${deckId} → ${target}\n`);
        return;
      }
      if (ctx.json) return printJson(io, { presentationId: deckId, content });
      io.out.write(content.endsWith('\n') ? content : `${content}\n`);
    });

  program
    .command('pull [id] [path]')
    .description(
      `Download a deck version to a folder (id defaults to the ${LINK_FILENAME} link in the target)`
    )
    .option('--at <version>', 'pull this version instead of the latest', (v: string) => parseInt(v, 10))
    .action(async (id: string | undefined, path: string | undefined, opts: { at?: number }, cmd: Command) => {
      // The destination folder decides the site when it is linked (R6): the path, else `.`
      // with no id, else the folder named for the id.
      const ctx = resolveFolderContext(cmd, io, await folderSiteOf(path ?? id ?? '.'), { verb: 'pull' });
      await requireApiKey(ctx);

      // The link file binds a folder to a deck ON ONE INSTANCE. Pulling with
      // a mismatching baseUrl is the mistake push already refuses (CLI-13):
      // overwriting a folder's contents — and its link — with a same-id deck
      // from a FOREIGN instance. Instances are compared, never strings.
      const linkMismatch = (linked: string): CliUsageError =>
        new CliUsageError(
          `${LINK_FILENAME} links this folder to ${linked}, but you are pulling from ` +
            `${ctx.baseUrl}. Pull into a different folder, or delete ${LINK_FILENAME} first.`
        );

      let deckId = id ?? null;
      let dest = path ?? null;
      if (!deckId) {
        const link = await readLink(resolve(dest ?? '.'));
        if (!link) {
          throw new CliUsageError(
            `No deck id given and no ${LINK_FILENAME} found — run \`slideless pull <id> [path]\`.`
          );
        }
        if (!sameInstance(link.baseUrl, ctx.baseUrl)) throw linkMismatch(link.baseUrl);
        deckId = link.presentationId;
        dest = dest ?? '.';
      }
      dest = dest ?? deckId;
      {
        const link = await readLink(resolve(dest));
        if (link && !sameInstance(link.baseUrl, ctx.baseUrl)) throw linkMismatch(link.baseUrl);
      }

      const deck = await ctx.client.presentation(deckId);
      const version = opts.at ?? deck.currentVersion;
      if (version < 1) throw new CliUsageError('This deck has no committed versions yet.');

      const destRoot = resolve(dest);
      const detail = await downloadVersionInto(ctx, deckId, version, destRoot);
      await writeLink(destRoot, { presentationId: deckId, baseUrl: ctx.baseUrl });
      if (ctx.json) {
        return printJson(io, {
          presentation: deck,
          version: detail,
          path: destRoot,
          files: detail.manifest.length
        });
      }
      const pulledAttachments = detail.manifest.filter((e) => isAttachmentPath(e.path)).length;
      io.out.write(
        `Pulled "${deck.title}" v${version} → ${destRoot} (${detail.manifest.length} files` +
          `${pulledAttachments > 0 ? `, ${pulledAttachments} attachment${pulledAttachments === 1 ? '' : 's'}` : ''})\n`
      );
    });

  program
    .command('pull-annotations [id]')
    .description(`List a deck's annotations (id defaults to the ${LINK_FILENAME} link in .)`)
    .option('--version <n>', 'only notes anchored to this version', (v: string) => parseInt(v, 10))
    .option('--status <status>', 'open | resolved')
    .option('--out <file>', 'write the annotations as JSON to this file')
    .action(
      async (
        id: string | undefined,
        opts: { version?: number; status?: string; out?: string },
        cmd: Command
      ) => {
        // No id: the current folder's link names the deck, and its site (R6).
        const ctx = resolveFolderContext(cmd, io, id === undefined ? await folderSiteOf('.') : null, {
          verb: 'other'
        });
        await requireApiKey(ctx);
        let deckId = id ?? null;
        if (!deckId) {
          const link = await readLink(resolve('.'));
          if (!link) {
            throw new CliUsageError(`No deck id given and no ${LINK_FILENAME} in the current folder.`);
          }
          deckId = link.presentationId;
        }
        if (opts.status && opts.status !== 'open' && opts.status !== 'resolved') {
          throw new CliUsageError('--status must be open or resolved');
        }
        const params = {
          ...(opts.version !== undefined ? { version: opts.version } : {}),
          ...(opts.status ? { status: opts.status as 'open' | 'resolved' } : {})
        };
        const rows = [];
        let cursor: string | null = null;
        do {
          const page = await ctx.client.annotations(deckId, {
            ...params,
            ...(cursor ? { cursor } : {})
          });
          rows.push(...page.annotations);
          cursor = page.nextCursor;
        } while (cursor);

        if (opts.out) {
          await writeFile(resolve(opts.out), `${JSON.stringify(rows, null, 2)}\n`);
        }
        if (ctx.json) return printJson(io, { annotations: rows });
        if (rows.length === 0) {
          io.out.write('No annotations.\n');
          return;
        }
        io.out.write(
          table(
            rows.map((a) => [
              a.id,
              `v${a.version}`,
              a.status,
              a.authorName ?? a.authorUserId ?? 'unknown',
              a.body.length > 60 ? `${a.body.slice(0, 57)}...` : a.body
            ])
          )
        );
        if (opts.out) io.out.write(`Written to ${opts.out}\n`);
      }
    );

  const annotation = program
    .command('annotation')
    .description('Update deck annotations (pull-annotations lists them)');

  annotation
    .command('resolve <id> <annotationId>')
    .description('Mark an annotation resolved')
    .action((id: string, annotationId: string, _opts, cmd: Command) =>
      setAnnotationStatus(cmd, io, id, annotationId, 'resolved')
    );

  annotation
    .command('reopen <id> <annotationId>')
    .description('Reopen a resolved annotation')
    .action((id: string, annotationId: string, _opts, cmd: Command) =>
      setAnnotationStatus(cmd, io, id, annotationId, 'open')
    );

  program
    .command('dev [path]')
    .description(
      'Serve the deck folder locally under a version bar, with the exact viewer sandbox headers + live reload (no backend)'
    )
    .option('--port <n>', 'port to serve on', (v: string) => parseInt(v, 10), 4173)
    .option('--entry <path>', 'entry document (default: index.html, or the only .html)')
    .option(
      '--store <dir>',
      `where local versions are kept (default: $${LOCAL_STORE_ENV}, else the user data folder)`
    )
    .option('--no-open', 'do not open the browser')
    .action(
      async (
        path: string | undefined,
        opts: { port: number; entry?: string; store?: string; open: boolean },
        cmd: Command
      ) => {
        const ctx = resolveContextForDev(cmd, io);
        const target = path ?? '.';
        const scan = await scanDeck(target);
        const entryPath = detectEntry(scan, opts.entry);
        const server = await startDevServer({
          root: scan.rootDir,
          entryPath,
          port: opts.port,
          target,
          ...(opts.store !== undefined ? { store: opts.store } : {}),
          cliVersion: cliVersionOf(cmd)
        });
        if (ctx.json) {
          io.out.write(
            `${JSON.stringify({
              url: server.url,
              entry: entryPath,
              store: server.store,
              storeError: server.storeError,
              cli: cliVersionOf(cmd)
            })}\n`
          );
        } else {
          io.out.write(
            `Serving ${scan.rootDir} at ${server.url} (entry: ${entryPath})\n` +
              'Live reload on; sandbox headers match the public viewer. Ctrl-C to stop.\n' +
              (server.store
                ? `Local versions in ${server.store}; save one from the bar or with \`slideless snapshot\`.\n`
                : `Local versions are off: ${server.storeError ?? 'no store'}\n`)
          );
        }
        if (opts.open) openInBrowser(io, server.url);
        // Serve until the process is interrupted.
        await new Promise<void>((resolvePromise) => {
          const stop = () => {
            void server.close().finally(() => resolvePromise());
          };
          process.once('SIGINT', stop);
          process.once('SIGTERM', stop);
        });
      }
    );

  program
    .command('snapshot [path]')
    .description(
      'Save the folder as a new local version on this machine (no instance, no login); no change, no version'
    )
    .option('--entry <path>', 'entry document (default: index.html, or the only .html)')
    .option(
      '--store <dir>',
      `where local versions are kept (default: $${LOCAL_STORE_ENV}, else the user data folder)`
    )
    .action(async (path: string | undefined, opts: { entry?: string; store?: string }, cmd: Command) => {
      const ctx = resolveContextForDev(cmd, io);
      const result = await snapshot(path ?? '.', {
        ...(opts.entry !== undefined ? { entry: opts.entry } : {}),
        ...(opts.store !== undefined ? { store: opts.store } : {})
      });
      if (ctx.json) {
        io.out.write(`${JSON.stringify(result)}\n`);
        return;
      }
      io.out.write(
        result.created
          ? `Saved ${result.root} as local version ${result.version} (${result.fileCount} file${result.fileCount === 1 ? '' : 's'}, ${formatBytes(result.sizeBytes)})\n`
          : `No change since local version ${result.version} of ${result.root}\n`
      );
    });

  program
    .command('snapshots [path]')
    .description('List the local versions of a folder, oldest first')
    .option(
      '--store <dir>',
      `where local versions are kept (default: $${LOCAL_STORE_ENV}, else the user data folder)`
    )
    .action(async (path: string | undefined, opts: { store?: string }, cmd: Command) => {
      const ctx = resolveContextForDev(cmd, io);
      const { root, store, exists } = await openLocalStore(path ?? '.', opts.store, { create: false });
      const versions = exists ? await listLocalVersions(store, root) : [];
      if (ctx.json) {
        io.out.write(`${JSON.stringify({ root, store, versions })}\n`);
        return;
      }
      if (versions.length === 0) {
        io.out.write(`No local versions of ${root} yet: \`slideless snapshot\` saves one.\n`);
        return;
      }
      for (const v of versions) {
        io.out.write(
          `v${v.version}  ${v.createdAt}  ${v.fileCount} file${v.fileCount === 1 ? '' : 's'}  ${formatBytes(v.sizeBytes)}  ${v.entryPath}\n`
        );
      }
    });
}

/** The CLI's own version, as the program declares it (commander's `.version()`). */
function cliVersionOf(cmd: Command): string | undefined {
  let top: Command = cmd;
  while (top.parent) top = top.parent;
  return top.version();
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// ── The push routine, shared by `push` and `reference push` ─────────────────

export interface PushOptions {
  title?: string;
  entry?: string;
  kind: string;
  interactive: boolean;
  id?: string;
  new: boolean;
  /** --open → true, --no-open → false, neither → undefined. */
  open?: boolean;
  /** `<ref>[@n]`: the brand to record on the deck (PRDCT-2420). */
  brand?: string;
  /** `<ref>[@n]`: the template to record on the deck. */
  template?: string;
  /**
   * `--project <project>`, repeatable (ADR 026): the projects this deck goes
   * in, each by its slug or its id.
   * Named `project` because that is the flag commander stores it under. A
   * NEW deck carries them in the commit (one transaction, one refusal); an
   * EXISTING one is linked by the link route after the version is
   * committed, one call per project, each outcome reported. Absent from a
   * `reference push`, which never registers the flag.
   */
  project?: string[];
  /**
   * The title of a NEW deck when `--title` is not given, instead of the
   * folder name (`reference push` passes the frontmatter's `title`). A
   * version push keeps the deck's title either way.
   */
  defaultTitle?: string;
}

export interface PushResult {
  committed: VersionCommitted;
  /** Whether this push created the deck (a first push) rather than a version of it. */
  created: boolean;
  scan: DeckScan;
  url: string;
  uploaded: number;
  totalBytes: number;
  attachments: { count: number; sizeBytes: number };
  formNames: string[];
  /** The references recorded on the deck by this push (`metadata.references`), in the order written. */
  references: ReferenceProvenance[];
  /**
   * One row per `--project` the push asked for, in the order given: whether
   * the deck went in, and the sentence when it did not. A new deck's
   * projects are the commit's own, so they all read `linked: true` (the
   * commit refuses as a whole); an existing deck's are linked one by one,
   * and one refusal never hides the others.
   */
  projectLinks: ProjectLinkOutcome[];
}

/** What one `--project <project>` of a push came to. */
export interface ProjectLinkOutcome {
  /** The project as the person named it: its slug or its id. */
  project: string;
  /** The project's id; the name as typed when nothing resolved it. */
  projectId: string;
  linked: boolean;
  /** The refusal as a sentence, present exactly when `linked` is false. */
  error?: string;
}

/**
 * The 3-step upload protocol (scan → precheck → upload the missing blobs →
 * commit) for a folder or a single HTML file, as a new deck or a new version
 * of the linked one, then the provenance write (PRDCT-2420). One routine
 * behind `push` and `reference push`: the second only adds a refusal before
 * the first byte leaves and a sentence after the commit. The caller has
 * already resolved the key (`requireApiKey`).
 */
export async function pushDeck(ctx: CliContext, target: string, opts: PushOptions): Promise<PushResult> {
  const scan = await scanDeck(target);
  const entryPath = detectEntry(scan, opts.entry);
  const manifest = toManifest(scan);
  const totalBytes = scan.files.reduce((sum, f) => sum + f.sizeBytes, 0);
  const attachments = attachmentsOfScan(scan);

  // New deck vs new version: --id wins, then the link file (which must
  // point at THIS instance), then a fresh deck.
  const link = await readLink(scan.rootDir);
  let existingId: string | null = opts.id ?? null;
  if (!existingId && !opts.new && link) {
    existingId = await linkedDeckId(
      ctx,
      scan.rootDir,
      'Pass --new to create a fresh deck here, or --id <deckId> to target one explicitly.'
    );
  }

  // The references to record, resolved BEFORE any upload: a wrong `--brand`
  // is a usage error that must cost nothing.
  const references = await resolveProvenance(ctx, scan.rootDir, opts);

  // `--project` given twice is one link, not two: the commit's `projectIds`
  // would be a duplicate and the link route a second no-op call. Order is the
  // one the person wrote. A text that can name no project is refused here.
  const wantedProjects = [...new Set((opts.project ?? []).map(parseProjectRef))];
  // On a NEW deck the projects ride in the commit, which refuses the whole
  // push over one of them: each is resolved once BEFORE any upload, like
  // `--brand`, so a wrong or unreadable `--project` costs nothing, and the
  // sentence names the project it was about. An existing deck commits its
  // version first and links after, one call each, so its link loop is the
  // one reporter (a refused project is a `linked: false` row, never an abort).
  // The map is id → the name typed: a slug and the id of the same project are
  // one link too. It comes LAST of the pre-flight: it is the one step that can
  // write (the project of a slug is made from its team), so what this command
  // refuses by itself has already been asked. What only the server judges (the
  // title, the deck's schema, a second project) can still refuse after it, and
  // leaves the project its team's next push will use.
  if (!existingId && !['presentation', 'app', 'plan'].includes(opts.kind as string)) {
    throw new CliUsageError('--kind must be presentation, app, or plan');
  }
  // The cap (discovery is a public read): a refusal here costs no upload.
  refuseOverCap(scan, await resolveFileCapBytes(ctx));
  const newDeckProjects = existingId
    ? new Map<string, string>()
    : await resolveForNewDeck(ctx, wantedProjects);

  let committed: VersionCommitted;
  let created: boolean;
  let uploaded: number;
  if (existingId) {
    const deck = await ctx.client.presentation(existingId);
    uploaded = await uploadMissing(ctx, scan);
    try {
      committed = await ctx.client.commitVersion(existingId, {
        expectedBaseVersion: deck.currentVersion,
        entryPath,
        manifest,
        ...(opts.title ? { title: opts.title } : {})
      });
    } catch (e) {
      if (e instanceof PlatformApiError && e.code === 'version_conflict') {
        throw new CliUsageError(
          'Someone pushed a new version while this push was running — rerun to retry on top of it.'
        );
      }
      throw e;
    }
    created = false;
  } else {
    const kind = opts.kind as PresentationKind;
    const title =
      opts.title ?? opts.defaultTitle ?? scan.rootDir.split('/').filter(Boolean).pop() ?? 'Untitled deck';
    const { uploadSession } = await ctx.client.createUploadSession();
    uploaded = await uploadMissing(ctx, scan);
    try {
      committed = await ctx.client.commitUploadSession(uploadSession.id, {
        title,
        kind,
        interactive: opts.interactive,
        entryPath,
        manifest,
        // The deck the caller is creating is theirs, so the only question is
        // the project side: editor or more, none archived. One that does not
        // qualify refuses the WHOLE commit, which is what a new deck wants —
        // nothing half-placed.
        ...(newDeckProjects.size > 0 ? { projectIds: [...newDeckProjects.keys()] } : {})
      });
    } catch (e) {
      // The pre-flight read every project; what refuses HERE is the role or
      // the archive, and the server names the project in `details`.
      if (e instanceof PlatformApiError && e.code === 'project_not_found') {
        const refused = (e.details as { projectId?: string } | undefined)?.projectId;
        const named = refused === undefined ? undefined : (newDeckProjects.get(refused) ?? refused);
        throw new CliUsageError(
          `--project${named ? ` ${named}` : ''}: ${explainDeckProjectRefusal(e, 'push') ?? e.message}`
        );
      }
      throw e;
    }
    created = true;
  }
  // A pulled REFERENCE folder's link carries a `reference` block (its type
  // and the version pulled). A push from that folder (its owner fixing the
  // brand) must keep the block, with the version it just pushed: the folder
  // now holds that version, and the deck beside it records the brand from
  // this block. A wholesale rewrite here silently ended that record.
  const pulled = await readReferenceLink(scan.rootDir);
  const keepsBlock =
    pulled !== null &&
    pulled.presentationId === committed.presentation.id &&
    sameInstance(pulled.baseUrl, ctx.baseUrl);
  await writeLink(scan.rootDir, {
    presentationId: committed.presentation.id,
    baseUrl: ctx.baseUrl,
    ...(keepsBlock ? { reference: { type: pulled.reference.type, version: committed.version.version } } : {})
  });

  // Provenance: read (the commit's answer carries the metadata as it now
  // stands), merge, PATCH — never a wholesale replace of the owner's keys.
  if (references.length > 0) {
    const metadata = mergeProvenance(committed.presentation.metadata, references);
    const updated = await ctx.client.updatePresentation(committed.presentation.id, { metadata });
    committed = { ...committed, presentation: updated };
  }

  // The projects of an EXISTING deck: the version is already committed and
  // is the point of the push, so a project that refuses must not undo it.
  // One link call per project, each outcome kept, the run still a success —
  // the summary says which went in and which did not, and why.
  const projectLinks: ProjectLinkOutcome[] = [...newDeckProjects].map(([projectId, project]) => ({
    project,
    projectId,
    linked: true
  }));
  if (!created) {
    for (const project of wantedProjects) {
      try {
        const { presentation, projectId } = await linkByRef(ctx, committed.presentation.id, project);
        committed = { ...committed, presentation };
        // Its slug and its id are one project, so one row, under the first name typed.
        if (!projectLinks.some((l) => l.linked && l.projectId === projectId)) {
          projectLinks.push({ project, projectId, linked: true });
        }
      } catch (e) {
        if (!(e instanceof PlatformApiError) && !(e instanceof CliApiRefusal)) throw e;
        projectLinks.push({
          project,
          projectId: project,
          linked: false,
          error: e instanceof CliApiRefusal ? e.message : (explainDeckProjectRefusal(e, 'link') ?? e.message)
        });
      }
    }
  }

  const formNames = await detectFormNames(scan);
  const url = deckMasterUrl(ctx.baseUrl, committed.presentation.id);
  return {
    committed,
    created,
    scan,
    url,
    uploaded,
    totalBytes,
    attachments,
    formNames,
    references,
    projectLinks
  };
}

/**
 * The projects a NEW deck is born in, id → the name the person typed, each
 * settled before the first byte leaves: a slug through `ensure` (which makes
 * the project when only its team exists), an id by reading it.
 *
 * With several, every one is READ first and only the slugs nothing answered
 * to are ensured, so a wrong id makes nothing. Two slugs that both have to be
 * made are asked one after the other: when the second is refused, the first
 * project stays, empty, as its team's people would have made it anyway.
 */
async function resolveForNewDeck(ctx: CliContext, wanted: readonly string[]): Promise<Map<string, string>> {
  const idOf = new Map<string, string>();
  const settle = async (ref: string, idFor: () => Promise<string>): Promise<void> => {
    try {
      idOf.set(ref, await idFor());
    } catch (e) {
      if (e instanceof CliApiRefusal) throw new CliApiRefusal(`--project ${ref}: ${e.message}`, e.status);
      if (!(e instanceof PlatformApiError)) throw e;
      // A key with the write scope alone cannot read a project, and the
      // commit never needed it to: the commit answers such a key.
      if (e.code === 'insufficient_scope' || e.code === 'endpoint_not_allowed') {
        idOf.set(ref, ref);
        return;
      }
      // The project route's own 404 says what a read can say (no such
      // project, or not yours to read); the role and the archive are the
      // commit's to refuse, so its sentence is not borrowed here.
      const line =
        e.code === 'not_found'
          ? explainProjectRefusal(e, 'project')
          : (explainDeckProjectRefusal(e, 'push') ?? e.message);
      throw new CliApiRefusal(`--project ${ref}: ${line}`, e.status);
    }
  };
  for (const ref of wanted) {
    if (isSlugRef(ref)) {
      if (wanted.length === 1) continue;
      // A slug nothing answers to, for any reason, is `ensure`'s to settle below.
      const there = await ctx.client.project(ref).catch((e: unknown) => {
        if (e instanceof PlatformApiError) return null;
        throw e;
      });
      if (there) idOf.set(ref, there.id);
      continue;
    }
    await settle(ref, async () => {
      await ctx.client.project(ref);
      return ref.toLowerCase();
    });
  }
  for (const ref of wanted) {
    if (!idOf.has(ref)) await settle(ref, () => ensuredProjectId(ctx, ref));
  }
  const byId = new Map<string, string>();
  for (const ref of wanted) {
    const id = idOf.get(ref)!;
    if (!byId.has(id)) byId.set(id, ref);
  }
  return byId;
}

/**
 * Which references this push records: `--brand` / `--template` first
 * (resolved among the references the caller can read, the version pinned
 * by `@n` or the reference's latest), else the link file of a pulled
 * reference in `.slideless/<type>/` beside the deck, when it was pulled
 * from THIS instance (a reference from another instance means nothing
 * here and is said on stderr, never recorded).
 */
async function resolveProvenance(
  ctx: CliContext,
  rootDir: string,
  opts: PushOptions
): Promise<ReferenceProvenance[]> {
  const out: ReferenceProvenance[] = [];
  for (const type of ['brand', 'template'] as const) {
    const flag = opts[type];
    if (flag !== undefined) {
      const candidates = await listReferences(ctx, type);
      const { match, version } = pickPinned(candidates, flag, type, (line) => ctx.io.err.write(line));
      const pinned = version ?? match.currentVersion;
      if (pinned > match.currentVersion) {
        throw new CliUsageError(
          `--${type} ${flag}: "${match.title}" is at version ${match.currentVersion}, there is no version ${pinned}.`
        );
      }
      out.push({ type, id: match.id, version: pinned });
      continue;
    }
    const link = await readReferenceLink(referenceDirFor(rootDir, type));
    if (!link) continue;
    if (link.reference.type !== type) {
      ctx.io.err.write(
        `Note: the folder ${REFERENCE_DIR}/${type}/ holds a ${link.reference.type}, not a ${type}; ` +
          'it is not recorded on this deck.\n'
      );
      continue;
    }
    if (!sameInstance(link.baseUrl, ctx.baseUrl)) {
      ctx.io.err.write(
        `Note: the ${type} in ${REFERENCE_DIR}/${type}/ was pulled from ${link.baseUrl}, not ${ctx.baseUrl}; ` +
          'it is not recorded on this deck.\n'
      );
      continue;
    }
    out.push({ type, id: link.presentationId, version: link.reference.version });
  }
  return out;
}

/**
 * `<ref>[@n]` resolved: the WHOLE value first, so a reference whose title
 * ends in `@<digits>` (an id never does) is named as written; only when
 * nothing matches the whole value is a trailing `@n` read as the version.
 */
export function pickPinned(
  candidates: readonly VersionCommitted['presentation'][],
  flag: string,
  what: string,
  note: (line: string) => void = () => undefined
): { match: VersionCommitted['presentation']; version: number | undefined } {
  const { ref, version } = splitRefAtVersion(flag);
  if (version !== undefined) {
    const whole = candidates.find(
      (r) => r.id.toLowerCase() === flag.trim().toLowerCase() || r.title.trim() === flag.trim()
    );
    if (whole) {
      // The other reading may be real too: say which one won and how to
      // name the other, since a silent choice here writes the wrong
      // provenance without a word.
      let other: VersionCommitted['presentation'] | null = null;
      try {
        other = resolveReference(candidates, ref, what);
      } catch {
        other = null;
      }
      if (other && other.id !== whole.id && version <= other.currentVersion) {
        note(
          `Note: "${flag}" is the title of ${whole.id}, recorded at its latest version; to record ` +
            `"${other.title}" at version ${version} instead, name it by id: --${what} ${other.id}@${version}.\n`
        );
      }
      return { match: whole, version: undefined };
    }
  }
  return { match: resolveReference(candidates, ref, what), version };
}

/** Every reference of a type the caller can read (the list, all pages). */
export async function listReferences(
  ctx: CliContext,
  type: ReferenceType | undefined
): Promise<VersionCommitted['presentation'][]> {
  const rows: VersionCommitted['presentation'][] = [];
  let cursor: string | null = null;
  do {
    const page = await ctx.client.references({
      ...(type ? { type } : {}),
      limit: 100,
      ...(cursor ? { cursor } : {})
    });
    rows.push(...page.presentations);
    cursor = page.nextCursor;
  } while (cursor);
  return rows;
}

/** One line per recorded reference, as the human summary and `get` print them. */
export function provenanceLine(references: readonly ReferenceProvenance[]): string {
  return references.map((r) => `${r.type} ${r.id}@${r.version}`).join(', ');
}

/** The one line a push prints about the deck's classification: the reference it became, or the warning. */
export function classificationLines(committed: VersionCommitted): string {
  const { version, presentation } = committed;
  let out = '';
  if (version.reference) {
    const title = typeof version.reference.title === 'string' ? ` "${version.reference.title}"` : '';
    out += `  reference: ${version.reference.type}${title}`;
    out += presentation.audience === 'workspace' ? ' · published to the workspace' : ' · private';
    if (presentation.defaultReference) out += ' · the workspace default';
    out += '\n';
  }
  if (version.referenceWarning) out += `  warning: ${version.referenceWarning}\n`;
  return out;
}

/**
 * The push's summary, human or `--json`. The JSON is the commit's answer
 * plus `url`, `attachments`, `formsDetected` when any, and `references`
 * when this push recorded some.
 */
export function printPushResult(ctx: CliContext, result: PushResult, opts: Pick<PushOptions, 'open'>): void {
  const { io } = ctx;
  const {
    committed,
    created,
    scan,
    url,
    uploaded,
    totalBytes,
    attachments,
    formNames,
    references,
    projectLinks
  } = result;
  if (ctx.json) {
    return printJson(io, {
      ...committed,
      url,
      attachments,
      ...(formNames.length > 0 ? { formsDetected: formNames } : {}),
      ...(references.length > 0 ? { references } : {}),
      ...(projectLinks.length > 0 ? { projectLinks } : {})
    });
  }
  io.out.write(
    created
      ? `Created "${committed.presentation.title}" at version 1 ` +
          `(${scan.files.length} files, ${fmtBytes(totalBytes)}, ${uploaded} uploaded)\n` +
          `  id: ${committed.presentation.id}\n` +
          `  url: ${url}\n` +
          `  linked: ${join(scan.rootDir, LINK_FILENAME)}\n`
      : `Pushed "${committed.presentation.title}" → version ${committed.version.version} ` +
          `(${scan.files.length} files, ${fmtBytes(totalBytes)}, ${uploaded} uploaded)\n` +
          `  id: ${committed.presentation.id}\n` +
          `  url: ${url}\n`
  );
  if (attachments.count > 0) io.out.write(attachmentsLine(attachments));
  if (formNames.length > 0) io.out.write(formsDetectedLine(formNames, committed.presentation.id));
  io.out.write(classificationLines(committed));
  if (references.length > 0) io.out.write(`  references: ${provenanceLine(references)}\n`);
  const inProjects = projectsOf(committed.presentation);
  if (inProjects.length > 0) io.out.write(`  projects: ${projectsLine(inProjects)}\n`);
  // A refused link is not a failed push: the version is committed and the
  // url above is real. Say what did not go in, by project, on stderr.
  for (const link of projectLinks) {
    if (!link.linked) ctx.io.err.write(`  project ${link.project}: ${link.error}\n`);
  }
  if (!committed.version.hasAgentDoc) io.out.write(AGENT_DOC_HINT);
  openAfterPush(ctx, url, { created, flag: opts.open });
}

// ── The pull routine, shared by `pull`, `reference pull` and `start` ────────

/**
 * Downloads one version's files into `destRoot` (created if needed). Every
 * manifest path is re-validated locally (the instance may be older than
 * this CLI, or hostile), every blob is size-capped and hash-verified
 * against the manifest BEFORE it touches the disk, and every write is
 * symlink-refusing + contained (safe-write.ts). The link file is the
 * caller's to write: `pull` binds the folder to the deck, `reference pull`
 * adds the reference's type and version, `start` writes none.
 */
export async function downloadVersionInto(
  ctx: CliContext,
  deckId: string,
  version: number,
  destRoot: string
): Promise<PresentationVersionDetail> {
  const detail = await ctx.client.presentationVersion(deckId, version);
  await mkdir(destRoot, { recursive: true });
  for (const entry of detail.manifest) {
    if (!isSafeAssetPath(entry.path)) {
      throw new Error(`Refusing to write unsafe manifest path: ${entry.path}`);
    }
    const res = await ctx.client.downloadPresentationAsset(deckId, entry.sha256);
    const bytes = await readCapped(res, entry.sizeBytes, entry.path);
    const digest = sha256Hex(bytes);
    if (digest !== entry.sha256) {
      throw new Error(
        `Refusing ${entry.path}: the downloaded bytes hash to ${digest}, but the manifest ` +
          `claims ${entry.sha256}.`
      );
    }
    await writeContained(destRoot, entry.path, bytes);
  }
  return detail;
}

/**
 * The push's browser open (open.ts has the matrix): a first push opens the
 * master page, a later push prints it, `--open` / `--no-open` decide, and a
 * `--json` or piped run never opens. The human line says what happened so
 * a person who did not expect a browser knows which flag turns it off.
 */
function openAfterPush(
  ctx: CliContext,
  url: string,
  input: { created: boolean; flag: boolean | undefined }
): void {
  if (!shouldOpenAfterPush({ ...input, json: ctx.json, interactive: isInteractive(ctx.io) })) return;
  ctx.io.out.write('  opened in your browser (--no-open to skip)\n');
  openInBrowser(ctx.io, url);
}

/** One PATCH behind both status verbs: `annotation resolve` / `annotation reopen`. */
async function setAnnotationStatus(
  cmd: Command,
  io: CliIo,
  id: string,
  annotationId: string,
  status: 'open' | 'resolved'
): Promise<void> {
  const ctx = resolveContext(cmd, io);
  await requireApiKey(ctx);
  const updated = await ctx.client.updateAnnotation(id, annotationId, { status });
  if (ctx.json) return printJson(io, updated);
  io.out.write(`Annotation ${updated.id} ${status === 'resolved' ? 'resolved' : 'reopened'}.\n`);
}

/** `dev` is backendless: only the --json flag matters, never URL/key. */
function resolveContextForDev(cmd: Command, _io: CliIo): { json: boolean } {
  const opts = cmd.optsWithGlobals() as { json?: boolean };
  return { json: Boolean(opts.json) };
}
