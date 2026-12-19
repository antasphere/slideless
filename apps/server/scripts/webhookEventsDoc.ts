/**
 * Generates docs/reference/webhook-events.md from the webhook event catalog
 * (PRDCT-3489, ported from Slideless PRDCT-3484): the chassis's own events
 * plus the tool's (`ITEM_WEBHOOK_EVENTS` in @slideless/contract), merged and checked
 * by the same `buildWebhookCatalog` the instance boots on, so the page cannot
 * name an event, a subject or a field the instance does not deliver. The
 * prose names the tool through `IDENTITY` only, so a tool born from the
 * template renders its own page without an edit here.
 *
 * One section per event type: its description, the subjects it carries, the
 * fields of its `data`, and an example envelope whose `data` is built by
 * walking the event's zod schema (a plausible value per field name, one
 * element per array, one key per record). Everything is deterministic: the
 * ids are derived from a name, the dates are fixed, so the page only changes
 * when the catalog does. `test/unit/webhook-events-doc.test.ts` renders it
 * again and compares it with the committed page.
 *
 * Usage:
 *   pnpm --filter @slideless/server docs:webhook-events
 */
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import type { z } from 'zod';
import { buildWebhookCatalog, type WebhookCatalogIndex } from '@antasphere/chassis-server/webhooks';
import { IDENTITY, ITEM_WEBHOOK_EVENTS, ITEM_WEBHOOK_SUBJECTS } from '@slideless/contract';

const here = dirname(fileURLToPath(import.meta.url));

/** Where the page lives, from the repository root's point of view. */
export const WEBHOOK_EVENTS_DOC_PATH = join(here, '../../../docs/reference/webhook-events.md');

/** The command that regenerates the page (the server package's name is the same in every tool). */
const REGENERATE = 'pnpm --filter @slideless/server docs:webhook-events';

/** The catalog an instance of the tool runs on. */
export function toolWebhookCatalog(): WebhookCatalogIndex {
  return buildWebhookCatalog({ subjects: ITEM_WEBHOOK_SUBJECTS, events: ITEM_WEBHOOK_EVENTS });
}

// ── Deterministic example values ─────────────────────────────────────────────

/**
 * A uuid (version 4 layout) derived from a name: the same name, the same id, on
 * every run. The seed names no identity word on purpose: `pnpm instantiate`
 * rewrites the committed page's words but not its ids, and the byte-for-byte
 * test of a born tool compares that page with a fresh render (the instantiate
 * proof of 14 October 2026 went red on a slug-seeded id).
 */
function uuidFor(name: string): string {
  const h = createHash('sha256').update(`webhook-example:${name}`).digest('hex');
  const variant = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Fields that name the same thing share one id across the whole page. */
const ID_ALIASES: Record<string, string> = {
  userId: 'user',
  ownerUserId: 'user',
  createdBy: 'user',
  sentBy: 'user',
  itemId: 'item',
  projectId: 'project',
  apiKeyId: 'apikey',
  endpointId: 'endpoint',
  workspaceId: 'workspace'
};

const isIdField = (name: string) => name === 'id' || name.endsWith('Id') || name in ID_ALIASES;

/**
 * A nullable field shows its value, except an id that may be null and carries
 * no subject (a person not yet signed up): there the null is the case a
 * receiver must handle. The item's `createdBy` shows a value.
 */
const NULL_IN_EXAMPLE = new Set(['userId']);

/** A date field that should not read as the occurrence itself names its own fixed value here. */
const DATES: Record<string, string> = {};
const OCCURRED_AT = '2026-10-13T09:30:00.000Z';

function stringFor(name: string, eventType: string): string {
  if (isIdField(name)) return uuidFor(ID_ALIASES[name] ?? name);
  if (name.endsWith('At')) return DATES[name] ?? OCCURRED_AT;
  const family = eventType.slice(0, eventType.indexOf('.'));
  switch (name) {
    case 'name':
      if (family === 'project') return 'Atlas';
      return 'Q4 brief';
    case 'email':
      return 'alice@acme.co';
    case 'role':
      return 'member';
    case 'field':
      return 'name';
    default:
      return name;
  }
}

/** A count or a size an event carries gets a plausible value here, by field name (the item's events carry none). */
const NUMBERS: Record<string, number> = {};

function numberFor(name: string): number {
  return NUMBERS[name] ?? 1;
}

/** The name an array's element is shown under: `projectIds` → `projectId`, `fields` → `field`, `categories` → `category`. */
function singular(name: string): string {
  if (name.endsWith('ies')) return `${name.slice(0, -3)}y`;
  if (name.endsWith('s')) return name.slice(0, -1);
  return name;
}

/** The record key an example shows, per record field (`key` otherwise); the item's events carry no record. */
const RECORD_KEYS: Record<string, string> = {};

// The zod 4 internals this walk reads: `def.type` and the few fields of each kind.
interface Def {
  type: string;
  shape?: Record<string, z.ZodType>;
  element?: z.ZodType;
  valueType?: z.ZodType;
  options?: z.ZodType[];
  innerType?: z.ZodType;
  in?: z.ZodType;
}
const defOf = (schema: z.ZodType): Def => (schema as unknown as { def: Def }).def;

/** Walk a schema into an example value; `name` is the field the value sits under. */
function example(schema: z.ZodType, name: string, eventType: string): unknown {
  const def = defOf(schema);
  switch (def.type) {
    case 'object':
      return Object.fromEntries(
        Object.entries(def.shape ?? {}).map(([key, value]) => [key, example(value, key, eventType)])
      );
    case 'string':
      return stringFor(name, eventType);
    case 'number':
    case 'int':
      return numberFor(name);
    case 'boolean':
      return false;
    case 'array':
      return [example(def.element!, singular(name), eventType)];
    case 'record': {
      const key = RECORD_KEYS[name] ?? 'key';
      return { [key]: example(def.valueType!, key, eventType) };
    }
    case 'union':
      return example(def.options![0]!, name, eventType);
    case 'nullable':
      return NULL_IN_EXAMPLE.has(name) ? null : example(def.innerType!, name, eventType);
    case 'optional':
    case 'default':
      return example(def.innerType!, name, eventType);
    case 'pipe':
      return example(def.in!, name, eventType);
    default:
      return null;
  }
}

/** A field's type in words, for the field list. */
function typeOf(schema: z.ZodType): string {
  const def = defOf(schema);
  switch (def.type) {
    case 'object':
      return `object { ${Object.keys(def.shape ?? {}).join(', ')} }`;
    case 'string':
      return 'string';
    case 'number':
    case 'int': {
      const format = (schema as unknown as { format?: string | null }).format;
      return format && format.includes('int') ? 'integer' : 'number';
    }
    case 'boolean':
      return 'boolean';
    case 'array':
      return `list of ${typeOf(def.element!)}`;
    case 'record':
      return `object of ${typeOf(def.valueType!)}`;
    case 'union':
      return def.options!.map(typeOf).join(' or ');
    case 'nullable':
      return `${typeOf(def.innerType!)} or null`;
    case 'optional':
    case 'default':
      return `${typeOf(def.innerType!)} (optional)`;
    case 'pipe':
      return typeOf(def.in!);
    default:
      return 'any';
  }
}

/**
 * The value a subject takes in the envelope, shaped by the catalog's own
 * `list` flag (verifier round 2, MN-R2-1: never guessed from a name): the
 * data's own field when it carries it (`projectIds` on `item.created`), else
 * the data's `<key>Id` (`itemId`, a chassis project event's one `projectId`,
 * an item link's one `projectId`), else a fresh id; a list subject always
 * answers an array.
 */
function subjectValue(key: string, field: string, list: boolean, data: Record<string, unknown>): unknown {
  const raw = data[field] !== undefined ? data[field] : (data[`${key}Id`] ?? uuidFor(key));
  if (list) return Array.isArray(raw) ? raw : [raw];
  return Array.isArray(raw) ? raw[0] : raw;
}

// ── The page ─────────────────────────────────────────────────────────────────

const familyOf = (type: string) => type.slice(0, type.indexOf('.'));

/** The page as markdown, formatted the way the repository's prettier formats it. */
export async function renderWebhookEventsDoc(): Promise<string> {
  const catalog = toolWebhookCatalog();
  const events = [...catalog.events.values()];
  const subjects = Object.entries(catalog.subjects);
  const lines: string[] = [];
  const push = (...l: string[]) => lines.push(...l);

  push(
    '# Webhook events',
    '',
    `Every event type an instance of ${IDENTITY.displayName} delivers to a [webhook](../concepts/webhooks.md), with the subjects`,
    'it carries, the fields of its `data`, and an example delivery. The same catalog is served live, with the',
    `JSON Schema of every \`data\`, on \`GET /api/v1/webhooks/events\`, by \`${IDENTITY.cli.bin} webhooks events\` and by the`,
    `\`${IDENTITY.mcp.toolPrefix}webhook_events\` MCP tool: an agent can discover the types without this page.`,
    '',
    'This page is generated from the catalog the instance boots on; do not edit it by hand. After changing an',
    `event, run \`${REGENERATE}\`.`,
    '',
    '## The envelope',
    '',
    'Every delivery is one JSON object, the same for every type:',
    '',
    '| Field         | What it is                                                                                                 |',
    '| ------------- | ---------------------------------------------------------------------------------------------------------- |',
    '| `id`          | The event id: the same on every attempt and on a redelivery. Deduplicate on it                             |',
    '| `type`        | The event type, below                                                                                      |',
    '| `occurredAt`  | When it happened (ISO 8601)                                                                                |',
    '| `workspaceId` | The workspace it happened in                                                                               |',
    "| `subjects`    | What the event is about, under each subject's field (below); the keys a filter matches on                  |",
    "| `data`        | The event's facts, per type below                                                                          |",
    '| `attempt`     | Which attempt this is, from 1                                                                              |',
    '',
    'The ids in the examples are made up; the dates are fixed.',
    '',
    '## Subjects',
    '',
    "A subject is what an event is about. An endpoint's filters name a subject by its key and list the ids it",
    "accepts; the envelope carries the subject's value under its field. A subject's shape never varies:",
    '`itemId` holds one id, `projectIds` always holds a list, on every event that carries it.',
    '',
    '| Key | Envelope field | What it is |',
    '| --- | -------------- | ---------- |',
    ...subjects.map(([key, s]) => `| \`${key}\` | \`subjects.${s.field}\` | ${s.description} |`),
    '',
    'An event that does not carry a subject never matches a filter on it: an endpoint filtered on an item',
    'receives no `member.joined`.',
    '',
    '## Every type',
    '',
    '| Type | Subjects | What happened |',
    '| ---- | -------- | ------------- |',
    ...events.map(
      (e) =>
        `| \`${e.type}\` | ${e.subjects.map((s) => `\`${s}\``).join(', ') || 'none'} | ${e.description} |`
    ),
    ''
  );

  let family = '';
  for (const event of events) {
    if (familyOf(event.type) !== family) {
      family = familyOf(event.type);
      push(`## \`${family}.*\``, '');
    }
    const data = example(event.data, 'data', event.type) as Record<string, unknown>;
    const envelopeSubjects = Object.fromEntries(
      event.subjects.map((key) => {
        const subject = catalog.subjects[key]!;
        return [subject.field, subjectValue(key, subject.field, subject.list === true, data)];
      })
    );
    const envelope = {
      id: uuidFor(`event:${event.type}`),
      type: event.type,
      occurredAt: OCCURRED_AT,
      workspaceId: uuidFor('workspace'),
      subjects: envelopeSubjects,
      data,
      attempt: 1
    };
    const shape = defOf(event.data).shape ?? {};
    push(
      `### \`${event.type}\``,
      '',
      event.description,
      '',
      event.subjects.length > 0
        ? `Subjects: ${event.subjects.map((key) => `\`${key}\` (\`subjects.${catalog.subjects[key]!.field}\`)`).join(', ')}.`
        : 'Subjects: none. A filter on any subject excludes it.',
      '',
      '| Field | Type |',
      '| ----- | ---- |',
      ...Object.entries(shape).map(([key, value]) => `| \`${key}\` | ${typeOf(value)} |`),
      '',
      '```json',
      JSON.stringify(envelope, null, 2),
      '```',
      ''
    );
  }

  // The repository's settings without its plugins (svelte only): the page reads as `pnpm format` leaves it.
  const {
    plugins: _plugins,
    overrides: _overrides,
    ...options
  } = ((await resolveConfig(WEBHOOK_EVENTS_DOC_PATH)) ?? {}) as Record<string, unknown>;
  return format(lines.join('\n'), { ...options, parser: 'markdown' });
}

async function main(): Promise<void> {
  const page = await renderWebhookEventsDoc();
  const before = await readFile(WEBHOOK_EVENTS_DOC_PATH, 'utf8').catch(() => '');
  await writeFile(WEBHOOK_EVENTS_DOC_PATH, page);
  const count = toolWebhookCatalog().events.size;
  console.log(
    `webhook events reference ${before === page ? 'unchanged' : 'written'}: ${count} event types (docs/reference/webhook-events.md)`
  );
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  await main();
}
