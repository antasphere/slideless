# Webhook events

Every event type an instance of Slideless delivers to a [webhook](../concepts/webhooks.md), with the subjects
it carries, the fields of its `data`, and an example delivery. The same catalog is served live, with the
JSON Schema of every `data`, on `GET /api/v1/webhooks/events`, by `slideless webhooks events` and by the
`slideless_webhook_events` MCP tool: an agent can discover the types without this page.

This page is generated from the catalog the instance boots on; do not edit it by hand. After changing an
event, run `pnpm --filter @slideless/server docs:webhook-events`.

## The envelope

Every delivery is one JSON object, the same for every type:

| Field         | What it is                                                                                |
| ------------- | ----------------------------------------------------------------------------------------- |
| `id`          | The event id: the same on every attempt and on a redelivery. Deduplicate on it            |
| `type`        | The event type, below                                                                     |
| `occurredAt`  | When it happened (ISO 8601)                                                               |
| `workspaceId` | The workspace it happened in                                                              |
| `subjects`    | What the event is about, under each subject's field (below); the keys a filter matches on |
| `data`        | The event's facts, per type below                                                         |
| `attempt`     | Which attempt this is, from 1                                                             |

The ids in the examples are made up; the dates are fixed.

## Subjects

A subject is what an event is about. An endpoint's filters name a subject by its key and list the ids it
accepts; the envelope carries the subject's value under its field. A subject's shape never varies:
`itemId` holds one id, `projectIds` always holds a list, on every event that carries it.

| Key       | Envelope field        | What it is                                             |
| --------- | --------------------- | ------------------------------------------------------ |
| `project` | `subjects.projectIds` | The projects an item belongs to, by id (always a list) |
| `item`    | `subjects.itemId`     | An item, by id                                         |

An event that does not carry a subject never matches a filter on it: an endpoint filtered on an item
receives no `member.joined`.

## Every type

| Type                    | Subjects          | What happened                                                                                                            |
| ----------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `webhook.ping`          | none              | A test delivery, sent on request from the endpoint page or the API.                                                      |
| `member.joined`         | none              | A person joined the workspace by accepting an invitation.                                                                |
| `member.removed`        | none              | A person was removed from the workspace by an owner or an admin.                                                         |
| `workspace.created`     | none              | A workspace was created from inside the product.                                                                         |
| `apikey.created`        | none              | An API key was created on the API keys page or through the API (not the command line’s own sign-in key).                 |
| `apikey.revoked`        | none              | An API key of the workspace was revoked from the API keys page or through the API (not a key revoking itself at logout). |
| `project.created`       | `project`         | A project was created in the workspace.                                                                                  |
| `project.archived`      | `project`         | A project of the workspace was archived.                                                                                 |
| `item.created`          | `item`, `project` | An item was created, in the projects named at creation.                                                                  |
| `item.updated`          | `item`, `project` | An item’s name or note changed; `fields` names which, never their content.                                               |
| `item.deleted`          | `item`, `project` | An item was deleted.                                                                                                     |
| `item.project_linked`   | `item`, `project` | An item was put in a project (at creation, or later).                                                                    |
| `item.project_unlinked` | `item`, `project` | An item was taken out of a project.                                                                                      |

## `webhook.*`

### `webhook.ping`

A test delivery, sent on request from the endpoint page or the API.

Subjects: none. A filter on any subject excludes it.

| Field        | Type           |
| ------------ | -------------- |
| `endpointId` | string         |
| `sentBy`     | string or null |

```json
{
  "id": "c506944f-4378-4208-9357-c5cf94e01039",
  "type": "webhook.ping",
  "occurredAt": "2026-10-13T09:30:00.000Z",
  "workspaceId": "5506011d-6418-4304-95e2-d8fa6533d6ce",
  "subjects": {},
  "data": {
    "endpointId": "e356db5f-2e38-4720-af5b-4a1563af845d",
    "sentBy": "15ad9398-e0be-4786-a2dc-1a3770890146"
  },
  "attempt": 1
}
```

## `member.*`

### `member.joined`

A person joined the workspace by accepting an invitation.

Subjects: none. A filter on any subject excludes it.

| Field    | Type   |
| -------- | ------ |
| `userId` | string |
| `role`   | string |

```json
{
  "id": "fb0334f3-5a92-4c0a-8bf2-f2aa64623eea",
  "type": "member.joined",
  "occurredAt": "2026-10-13T09:30:00.000Z",
  "workspaceId": "5506011d-6418-4304-95e2-d8fa6533d6ce",
  "subjects": {},
  "data": {
    "userId": "15ad9398-e0be-4786-a2dc-1a3770890146",
    "role": "member"
  },
  "attempt": 1
}
```

### `member.removed`

A person was removed from the workspace by an owner or an admin.

Subjects: none. A filter on any subject excludes it.

| Field    | Type   |
| -------- | ------ |
| `userId` | string |

```json
{
  "id": "dcddc520-8985-46e0-b110-a02d412d727f",
  "type": "member.removed",
  "occurredAt": "2026-10-13T09:30:00.000Z",
  "workspaceId": "5506011d-6418-4304-95e2-d8fa6533d6ce",
  "subjects": {},
  "data": {
    "userId": "15ad9398-e0be-4786-a2dc-1a3770890146"
  },
  "attempt": 1
}
```

## `workspace.*`

### `workspace.created`

A workspace was created from inside the product.

Subjects: none. A filter on any subject excludes it.

| Field         | Type   |
| ------------- | ------ |
| `ownerUserId` | string |

```json
{
  "id": "1854e9fe-b08b-48ec-b199-e396044d4c36",
  "type": "workspace.created",
  "occurredAt": "2026-10-13T09:30:00.000Z",
  "workspaceId": "5506011d-6418-4304-95e2-d8fa6533d6ce",
  "subjects": {},
  "data": {
    "ownerUserId": "15ad9398-e0be-4786-a2dc-1a3770890146"
  },
  "attempt": 1
}
```

## `apikey.*`

### `apikey.created`

An API key was created on the API keys page or through the API (not the command line’s own sign-in key).

Subjects: none. A filter on any subject excludes it.

| Field      | Type   |
| ---------- | ------ |
| `apiKeyId` | string |

```json
{
  "id": "4ecbecb9-8151-4f72-8fa0-c931a4d8f300",
  "type": "apikey.created",
  "occurredAt": "2026-10-13T09:30:00.000Z",
  "workspaceId": "5506011d-6418-4304-95e2-d8fa6533d6ce",
  "subjects": {},
  "data": {
    "apiKeyId": "be6c182b-ca3c-400b-b82b-9c73f9091f32"
  },
  "attempt": 1
}
```

### `apikey.revoked`

An API key of the workspace was revoked from the API keys page or through the API (not a key revoking itself at logout).

Subjects: none. A filter on any subject excludes it.

| Field      | Type   |
| ---------- | ------ |
| `apiKeyId` | string |

```json
{
  "id": "616737b9-a051-41f6-8c53-069aa35689e4",
  "type": "apikey.revoked",
  "occurredAt": "2026-10-13T09:30:00.000Z",
  "workspaceId": "5506011d-6418-4304-95e2-d8fa6533d6ce",
  "subjects": {},
  "data": {
    "apiKeyId": "be6c182b-ca3c-400b-b82b-9c73f9091f32"
  },
  "attempt": 1
}
```

## `project.*`

### `project.created`

A project was created in the workspace.

Subjects: `project` (`subjects.projectIds`).

| Field       | Type   |
| ----------- | ------ |
| `projectId` | string |
| `name`      | string |
| `createdBy` | string |

```json
{
  "id": "19ee0a2d-95db-4aae-bdd1-c878c349d42c",
  "type": "project.created",
  "occurredAt": "2026-10-13T09:30:00.000Z",
  "workspaceId": "5506011d-6418-4304-95e2-d8fa6533d6ce",
  "subjects": {
    "projectIds": ["6f182823-207a-47bb-8d47-4687236a8c13"]
  },
  "data": {
    "projectId": "6f182823-207a-47bb-8d47-4687236a8c13",
    "name": "Atlas",
    "createdBy": "15ad9398-e0be-4786-a2dc-1a3770890146"
  },
  "attempt": 1
}
```

### `project.archived`

A project of the workspace was archived.

Subjects: `project` (`subjects.projectIds`).

| Field       | Type   |
| ----------- | ------ |
| `projectId` | string |
| `name`      | string |

```json
{
  "id": "7f23b072-5171-4570-89d2-408116626972",
  "type": "project.archived",
  "occurredAt": "2026-10-13T09:30:00.000Z",
  "workspaceId": "5506011d-6418-4304-95e2-d8fa6533d6ce",
  "subjects": {
    "projectIds": ["6f182823-207a-47bb-8d47-4687236a8c13"]
  },
  "data": {
    "projectId": "6f182823-207a-47bb-8d47-4687236a8c13",
    "name": "Atlas"
  },
  "attempt": 1
}
```

## `item.*`

### `item.created`

An item was created, in the projects named at creation.

Subjects: `item` (`subjects.itemId`), `project` (`subjects.projectIds`).

| Field        | Type           |
| ------------ | -------------- |
| `itemId`     | string         |
| `name`       | string         |
| `projectIds` | list of string |
| `createdBy`  | string or null |

```json
{
  "id": "ac7f2fca-27b9-4e30-ac97-dd5688c81925",
  "type": "item.created",
  "occurredAt": "2026-10-13T09:30:00.000Z",
  "workspaceId": "5506011d-6418-4304-95e2-d8fa6533d6ce",
  "subjects": {
    "itemId": "d79013aa-b305-4dba-a932-259fc40df0d5",
    "projectIds": ["6f182823-207a-47bb-8d47-4687236a8c13"]
  },
  "data": {
    "itemId": "d79013aa-b305-4dba-a932-259fc40df0d5",
    "name": "Q4 brief",
    "projectIds": ["6f182823-207a-47bb-8d47-4687236a8c13"],
    "createdBy": "15ad9398-e0be-4786-a2dc-1a3770890146"
  },
  "attempt": 1
}
```

### `item.updated`

An item’s name or note changed; `fields` names which, never their content.

Subjects: `item` (`subjects.itemId`), `project` (`subjects.projectIds`).

| Field    | Type           |
| -------- | -------------- |
| `itemId` | string         |
| `fields` | list of string |

```json
{
  "id": "f7823a38-ae34-45d5-bfdc-aa24d2b53561",
  "type": "item.updated",
  "occurredAt": "2026-10-13T09:30:00.000Z",
  "workspaceId": "5506011d-6418-4304-95e2-d8fa6533d6ce",
  "subjects": {
    "itemId": "d79013aa-b305-4dba-a932-259fc40df0d5",
    "projectIds": ["6f182823-207a-47bb-8d47-4687236a8c13"]
  },
  "data": {
    "itemId": "d79013aa-b305-4dba-a932-259fc40df0d5",
    "fields": ["name"]
  },
  "attempt": 1
}
```

### `item.deleted`

An item was deleted.

Subjects: `item` (`subjects.itemId`), `project` (`subjects.projectIds`).

| Field    | Type   |
| -------- | ------ |
| `itemId` | string |
| `name`   | string |

```json
{
  "id": "4626199a-5a5a-4a82-9c5d-2a635eb4e43f",
  "type": "item.deleted",
  "occurredAt": "2026-10-13T09:30:00.000Z",
  "workspaceId": "5506011d-6418-4304-95e2-d8fa6533d6ce",
  "subjects": {
    "itemId": "d79013aa-b305-4dba-a932-259fc40df0d5",
    "projectIds": ["6f182823-207a-47bb-8d47-4687236a8c13"]
  },
  "data": {
    "itemId": "d79013aa-b305-4dba-a932-259fc40df0d5",
    "name": "Q4 brief"
  },
  "attempt": 1
}
```

### `item.project_linked`

An item was put in a project (at creation, or later).

Subjects: `item` (`subjects.itemId`), `project` (`subjects.projectIds`).

| Field       | Type   |
| ----------- | ------ |
| `itemId`    | string |
| `projectId` | string |

```json
{
  "id": "d93535e0-3607-4d82-bcc7-42700d1bb6fa",
  "type": "item.project_linked",
  "occurredAt": "2026-10-13T09:30:00.000Z",
  "workspaceId": "5506011d-6418-4304-95e2-d8fa6533d6ce",
  "subjects": {
    "itemId": "d79013aa-b305-4dba-a932-259fc40df0d5",
    "projectIds": ["6f182823-207a-47bb-8d47-4687236a8c13"]
  },
  "data": {
    "itemId": "d79013aa-b305-4dba-a932-259fc40df0d5",
    "projectId": "6f182823-207a-47bb-8d47-4687236a8c13"
  },
  "attempt": 1
}
```

### `item.project_unlinked`

An item was taken out of a project.

Subjects: `item` (`subjects.itemId`), `project` (`subjects.projectIds`).

| Field       | Type   |
| ----------- | ------ |
| `itemId`    | string |
| `projectId` | string |

```json
{
  "id": "c4be78d1-9c4f-40fd-b858-afa5cf1df131",
  "type": "item.project_unlinked",
  "occurredAt": "2026-10-13T09:30:00.000Z",
  "workspaceId": "5506011d-6418-4304-95e2-d8fa6533d6ce",
  "subjects": {
    "itemId": "d79013aa-b305-4dba-a932-259fc40df0d5",
    "projectIds": ["6f182823-207a-47bb-8d47-4687236a8c13"]
  },
  "data": {
    "itemId": "d79013aa-b305-4dba-a932-259fc40df0d5",
    "projectId": "6f182823-207a-47bb-8d47-4687236a8c13"
  },
  "attempt": 1
}
```
