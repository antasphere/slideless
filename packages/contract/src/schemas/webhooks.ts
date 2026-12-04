import { z } from 'zod';

/**
 * The webhook event catalog of the tool (PRDCT-3489, the worked example): what
 * an item's life tells the outside world, each event with the zod schema of
 * its `data`. The chassis adds its own events (the members, the keys, the
 * projects, the test ping), checks the whole at boot and serves it on
 * `GET /webhooks/events` with the JSON Schema of every payload; the server's
 * `webhooks` slot (`apps/server/src/tool.ts`) hands this list over, and the
 * event reference page (`docs/reference/webhook-events.md`) is generated from
 * it (`apps/server/scripts/webhookEventsDoc.ts`).
 *
 * A tool born from the template renames `item` to its resource and declares
 * its own events here: the ids and the small facts a receiver needs to
 * decide, never a secret and never a person's address. The receiver fetches
 * the rest with a key.
 */

/**
 * The two filterable subjects: an endpoint narrows its subscription to a list
 * of ids per subject. `project` is the chassis's own subject, re-declared
 * here as a LIST under `projectIds`, since an item belongs to several
 * projects; the chassis's project events then write their one id as a list
 * under that field too, so the shape of the field never varies.
 */
export const ITEM_WEBHOOK_SUBJECTS = {
  item: { field: 'itemId', description: 'An item, by id' },
  project: {
    field: 'projectIds',
    description: 'The projects an item belongs to, by id (always a list)',
    list: true
  }
} as const;

const id = z.string();

export interface ItemWebhookEvent {
  type: string;
  description: string;
  subjects: ReadonlyArray<keyof typeof ITEM_WEBHOOK_SUBJECTS>;
  data: z.ZodType;
}

/** The five item events, each emitted INSIDE the transaction of the write it reports (`apps/server/src/items/service.ts`). */
export const ITEM_WEBHOOK_EVENTS: readonly ItemWebhookEvent[] = [
  {
    type: 'item.created',
    description: 'An item was created, in the projects named at creation.',
    subjects: ['item', 'project'],
    data: z.object({ itemId: id, name: z.string(), projectIds: z.array(id), createdBy: id.nullable() })
  },
  {
    type: 'item.updated',
    description: 'An item’s name or note changed; `fields` names which, never their content.',
    subjects: ['item', 'project'],
    data: z.object({ itemId: id, fields: z.array(z.string()) })
  },
  {
    type: 'item.deleted',
    description: 'An item was deleted.',
    subjects: ['item', 'project'],
    data: z.object({ itemId: id, name: z.string() })
  },
  {
    type: 'item.project_linked',
    description: 'An item was put in a project (at creation, or later).',
    subjects: ['item', 'project'],
    data: z.object({ itemId: id, projectId: id })
  },
  {
    type: 'item.project_unlinked',
    description: 'An item was taken out of a project.',
    subjects: ['item', 'project'],
    data: z.object({ itemId: id, projectId: id })
  }
];

/** The event types alone, for the tests that walk the catalog. */
export const ITEM_WEBHOOK_EVENT_TYPES: readonly string[] = ITEM_WEBHOOK_EVENTS.map((e) => e.type);
