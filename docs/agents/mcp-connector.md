# The MCP connector

Every instance is MCP-capable at boot: every instance serves a streamable-HTTP
MCP endpoint at `/mcp`, protected by the instance's own built-in OAuth 2.1
authorization server. No companion service, no shared secrets, no
`aud`/resource URL to keep in sync — the resource identifier is derived at
boot as `PUBLIC_BASE_URL + '/mcp'`.

## claude.ai / Claude Desktop (OAuth)

Add a custom connector with the URL:

```
https://slideless.example.com/mcp
```

The client discovers everything itself: the 401 challenge points at the RFC
9728 resource metadata, which points at this instance as the authorization
server; the client self-registers (RFC 7591), the member signs in and
approves the consent screen, and the connector holds a 15-minute access
token with a rotating refresh token. Deactivating the member kills the
connector instantly (tokens are re-checked against the live membership on
every call).

**The grant is user-scoped, not workspace-scoped.** A connected client acts
as you in every workspace you belong to: consent binds no workspace and there
is no per-workspace consent. Each tool takes an optional `workspace` id and
defaults to your default workspace. Connect a client only where you would
trust it with all of them.

## Claude Code / CLIs (API key)

`/mcp` also accepts the instance's API keys directly — no OAuth dance:

```bash
claude mcp add --transport http slideless https://slideless.example.com/mcp \
  --header "Authorization: Bearer slk_..."
```

Mint keys in the dashboard (API keys → Create key). Scopes gate what tools can do:
`presentations:read` for reads, `presentations:write` for mutations, `webhooks:manage` for the
webhook tools (the key `slideless login` mints carries all three).

## Verify an instance

```bash
curl -s https://slideless.example.com/.well-known/oauth-protected-resource/mcp | jq
npx @modelcontextprotocol/inspector   # connect → OAuth dance → call get_me
```

`get_me` returning your identity proves discovery, registration, login,
consent, token exchange, JWKS verification, and the live membership check in
one call.

## The tool set

The endpoint lists 34 tools: the two every instance of the platform serves
(`get_me`, `list_files`) and the 32 under the tool's prefix: `slideless_whoami`
(registered by the platform under that prefix), the eleven project tools and the
two team reads every Antasphere tool serves (registered by the platform too: a
project is a subgroup of the workspace, see [Projects](../concepts/projects.md),
and a team is a named group of its members), the eleven webhook tools the
platform registers because the tool's MCP definition names a `webhooks` scope (see
[Webhooks](../concepts/webhooks.md)), the five item tools and the two that put
an item in a project and take it out. All act as the connected user: identity
always comes from the verified credential (OAuth token or API key), never from a
tool parameter. A read tool needs `presentations:read`, a write tool `presentations:write`, and
the webhook tools `webhooks:manage` (the event catalog, `slideless_webhook_events`,
is a read); the API's fail-closed allowlist applies unchanged. `webhooks:manage`
opens the family on an owner's or an admin's key only (a plain member's key
holding it is still refused), the family stays closed to every key without it,
and the catalog is open to every key that reads.
Start with `slideless_whoami`.

Every project tool names its project in `projectId`, which takes the project's id
or its slug: the short name, unique in the workspace, that a project may carry
(see [A project's slug](../concepts/projects.md#a-projects-slug)). The item tools
take the project's id.

| Tool                                 | Scope                 | Does                                                                                                                                                                                                                                                                                             |
| ------------------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `get_me`                             | `presentations:read`  | The connected user (`id`, `email`, `name`), the workspace the call resolved to, the role, how the caller signed in, the scopes, and every workspace (an alias of `slideless_whoami`)                                                                                                             |
| `list_files`                         | `presentations:read`  | A workspace's files, newest first, with a `nextCursor` for the next page. `limit` is 1 to 100, 50 by default                                                                                                                                                                                     |
| `slideless_whoami`                   | `presentations:read`  | Who is connected, the scopes, and every organization the user can name in the `workspace` argument, with role and default flag                                                                                                                                                                   |
| `slideless_list_projects`            | `presentations:read`  | The projects you belong to, newest first, each with your own `myRole` and its `slug` (null when it has none); `archived` lists the archived ones or both. See [Projects](../concepts/projects.md)                                                                                                |
| `slideless_get_project`              | `presentations:read`  | One project, named by its id or its slug, with your own role on it (a project you are not on answers `not_found`, never a refusal)                                                                                                                                                               |
| `slideless_list_project_members`     | `presentations:read`  | A project's members and their roles (`viewer` < `editor` < `manager`), with a `nextCursor`. Each entry carries `kind`: `person` or `team`; the project's own team is marked `managed: true`. The project is named by its id or its slug                                                          |
| `slideless_create_project`           | `presentations:write` | Creates a project, with an optional `slug`; you become its first manager. Confirm-first                                                                                                                                                                                                          |
| `slideless_update_project`           | `presentations:write` | Renames a project, gives it a `slug` or changes it (`null` removes it), changes its description or replaces its `metadata` object (manager). The project is named by its id or its slug. Confirm-first                                                                                           |
| `slideless_archive_project`          | `presentations:write` | Archives a project, out of the default list and read-only, or brings one back with `archived: false` (manager). A project is never deleted. The project is named by its id or its slug. Confirm-first                                                                                            |
| `slideless_add_project_member`       | `presentations:write` | Puts one of the workspace's own active members on a project by `userId` or `email`, or one of its teams by `teamId` (every member of the team then holds the role), with a role (manager). Invites nobody, mints no account. The project is named by its id or its slug. Confirm-first           |
| `slideless_set_project_member_role`  | `presentations:write` | Changes a project member's role (manager). The project is named by its id or its slug. Confirm-first                                                                                                                                                                                             |
| `slideless_remove_project_member`    | `presentations:write` | Takes someone off a project (manager; anyone may remove themselves). They stay a workspace member. The project is named by its id or its slug. Destructive, confirm-first                                                                                                                        |
| `slideless_set_project_team_role`    | `presentations:write` | Changes the role a team holds on a project (manager); the project's own team is refused with `managed_by_hub`. The project is named by its id or its slug. Confirm-first                                                                                                                         |
| `slideless_remove_project_team`      | `presentations:write` | Takes a team off a project (manager). Its people keep their own entries; the team stays in the workspace; the project's own team is refused with `managed_by_hub`. The project is named by its id or its slug. Destructive, confirm-first                                                        |
| `slideless_list_teams`               | `presentations:read`  | The workspace's teams (named groups of its members), with a `nextCursor`. On a workspace managed by the Antasphere account site they come from there, and a project's team carries `kind: project` and its `projectKey`; teams are shaped on the People page or the account site, never over MCP |
| `slideless_list_team_members`        | `presentations:read`  | One team's members, with a `nextCursor` (`role` is their workspace role)                                                                                                                                                                                                                         |
| `slideless_webhook_events`           | `presentations:read`  | The event catalog: every event type the instance delivers, the subjects it carries (what a filter matches on) and the JSON Schema of its `data`. Every member, guests excepted, reads it. See [Webhooks](../concepts/webhooks.md) and [Webhook events](../reference/webhook-events.md)           |
| `slideless_list_webhooks`            | `webhooks:manage`     | The workspace's webhook endpoints, cursor-paginated, never with a secret; `disabledAt` is set on one the instance switched off after failing too long (owner or admin, reads included)                                                                                                           |
| `slideless_create_webhook`           | `webhooks:manage`     | Register an endpoint: `url`, `events` (a type, a family `item.*`, or `*`), optional `filters`, `description`, `enabled`. Answers the signing `secret` (`whsec_…`) once (owner or admin)                                                                                                          |
| `slideless_get_webhook`              | `webhooks:manage`     | One endpoint, without its secret (owner or admin)                                                                                                                                                                                                                                                |
| `slideless_update_webhook`           | `webhooks:manage`     | Change the URL, description, events, filters or the enabled switch; `events` and `filters` replace the whole value; `enabled: true` resumes an endpoint the instance switched off (owner or admin)                                                                                               |
| `slideless_delete_webhook`           | `webhooks:manage`     | Delete an endpoint and its delivery history (destructive; owner or admin)                                                                                                                                                                                                                        |
| `slideless_rotate_webhook_secret`    | `webhooks:manage`     | A new signing secret, answered once; the previous one keeps signing until `previousSecretExpiresAt`, 24 hours later (owner or admin)                                                                                                                                                             |
| `slideless_test_webhook`             | `webhooks:manage`     | Send a signed `webhook.ping` now, once, and answer the delivery: `delivered` on a 2xx, `failed` with the status code and the error otherwise. Never retried                                                                                                                                      |
| `slideless_list_webhook_deliveries`  | `webhooks:manage`     | An endpoint's deliveries, newest first, by `status` (`pending`, `delivered`, `failed`, `held`), each with its `eventId` (the receiver's dedupe key) and the payload as sent                                                                                                                      |
| `slideless_get_webhook_delivery`     | `webhooks:manage`     | One delivery: the payload as sent, the latest attempt's status code and error                                                                                                                                                                                                                    |
| `slideless_redeliver_webhook`        | `webhooks:manage`     | Queue a delivery's event again as a new delivery, the same `eventId` and payload (owner or admin)                                                                                                                                                                                                |
| `slideless_list_items`               | `presentations:read`  | The items of the workspace, newest first, with a `nextCursor` for the next page; `projectId` keeps the items in one project. Every item carries `projects: [{ id, name }]`, the ones you can read. `limit` is 1 to 100, 50 by default                                                            |
| `slideless_get_item`                 | `presentations:read`  | One item by id, its `projects` included. `not_found` for an id that is not in this workspace                                                                                                                                                                                                     |
| `slideless_create_item`              | `presentations:write` | Creates an item: a `name` (1 to 200 characters) and an optional `note` (up to 2000); `projectIds` puts it in those projects in the same transaction (editor or manager of each, none archived, else the whole create is refused). Confirm-first                                                  |
| `slideless_update_item`              | `presentations:write` | Changes the `name` and/or the `note`; refuses a call with neither. Confirm-first                                                                                                                                                                                                                 |
| `slideless_delete_item`              | `presentations:write` | Deletes an item and answers its final snapshot. Destructive, confirm-first                                                                                                                                                                                                                       |
| `slideless_link_item_to_project`     | `presentations:write` | Puts an item in a project so its members find it there (the editor or manager role on the project; not found / refused / archived, in that order). Confirm-first                                                                                                                                 |
| `slideless_unlink_item_from_project` | `presentations:write` | Takes an item out of a project (the editor or manager role on the project; not found / refused / archived, in that order); `not_linked` when it was not in it. Destructive, confirm-first                                                                                                        |

A guest of a workspace lists no item, reads `not_found`, and is refused the
write tools and every project tool, exactly as through the API.

Each tool takes an optional `workspace` id and defaults to your default
workspace. No tool uploads or downloads a file: that happens through the API
or the CLI ([CLI reference](cli.md)). The `/mcp` transport caps request
bodies at 1 MiB.

## How the tools are built

The first three tools (`get_me`, `list_files`, `slideless_whoami`), the eleven project tools, the two team reads and
the eleven webhook tools are registered by `@antasphere/chassis-server/src/mcp/server.ts`, all but the first two
under the prefix of the tool's identity. The tool's own
set is declared in `apps/server/src/mcp/tools.ts`. Conventions: reads declare `readOnlyHint` and check `presentations:read`;
writes describe themselves as confirm-first and check `presentations:write`
(tool-level checks are UX — the API's fail-closed allowlist in
`middleware/scopes.ts` is the enforcement point); tools call the instance's
own API in-process forwarding the caller's bearer (MCP is just another API
client — never a privileged path); the acting user is NEVER a tool
parameter (identity comes from the verified credential); map domain error
codes to model-readable hints (the constant `ITEM_ERROR_HINTS` in
`apps/server/src/mcp/tools.ts`, which fills the chassis's `errorHints` slot).
New behavior lands in the API first — the MCP tool is a thin projection of it.
