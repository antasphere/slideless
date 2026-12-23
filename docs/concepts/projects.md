# Projects

A project is a subgroup of a workspace: a name, a description, a list of members, and the items
linked to it. It is how a team that shares one workspace works on one client, one product or one
campaign and finds what belongs to it in one place.

## What a project holds

- **A name and a description.** The description says what the project is for. Agents read it, so
  write it for a reader who has never seen the project.
- **A slug**, when it has one: the short name it is called by in commands and addresses
  ([A project's slug](#a-projects-slug)).
- **Members**, each with one of three roles.
- **Items**, linked from the item side. An item can sit in several projects at once.

A project belongs to one workspace and never crosses to another.

## The three roles

| Role        | What it can do                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **Viewer**  | Read the project and see which items are in it                                                                                 |
| **Editor**  | Everything a viewer can, plus put items in the project                                                                         |
| **Manager** | Everything an editor can, plus rename and describe the project, archive and unarchive it, add and remove members, change roles |

A workspace's owners and admins act as managers on every project of their workspace, whether or not
they are members of it.

Any member of a workspace creates a project and becomes its first manager. Creating one asks for
nothing else.

## Members come from the workspace

Members are added from the workspace's own member list, by email or by user id, and a team of the
workspace is added the same way ([A team as a member](#a-team-as-a-member)). A project is never a way
into the workspace: nobody is invited from outside through it, and adding a stranger's address
answers `404 member_not_found` until that person is a member of the workspace.

A guest can never be a project member (`403 guest_target`). A guest is someone whose only access is
a grant on one resource ([Workspaces](workspaces.md)); a project is a workspace-level grouping, and
it stays closed to them.

A project grant lasts as long as the membership under it. Remove someone from the project, or from
the workspace, and what the project gave them is gone on the next request.

Project membership is managed inside Slideless on both editions. On cloud, the workspace roster is
managed at Antasphere ([Antasphere account](../getting-started/antasphere-account.md)), but the
projects inside that workspace, and who is in them, stay in Slideless.

## A team as a member

A team of the workspace (a named group of its people, [Workspaces](workspaces.md#a-workspace-holds-teams))
can be a member of a project, and it holds a role like a person does. Its members hold that role
through the team: add someone to the team and they reach the project, remove them from the team and
their access through it ends on the next request. When a person holds a role of their own and roles
through one or more teams, the highest of them wins. Taking a team off a project leaves its people's
own entries as they are. On a workspace managed by the Antasphere account site, the teams come from
there; putting one on a project is still done in Slideless.

A team is added with the same call as a person, `POST /api/v1/projects/{id}/members`, naming the
team instead of a member; its role is changed with `PATCH /api/v1/projects/{id}/teams/{teamId}` and
it is taken off with `DELETE /api/v1/projects/{id}/teams/{teamId}`. A team the workspace does not
have answers `404 team_not_found`; a team already on the project answers `409 already_member`. The
project's member list carries people and teams in one list, each entry saying which it is.

The CLI adds a team with `slideless projects members add <project> --team <team> --role <role>`, and
`role` and `remove` take `--team` the same way ([CLI reference](../agents/cli.md#projects)).

## A project's slug

A project may have a slug: a short name, unique in its workspace, by which the project is called in
an address, a command and an agent call. It is lowercase letters, digits and single hyphens, 60
characters at most, and never shaped like an id. A project has none until someone gives it one.

Every `/api/v1/projects/{id}` route takes the project's id or its slug, and so does every `<project>`
of the CLI and the `projectId` of every project tool of the MCP endpoint. The server tells them apart
by their shape. A slug that names no project you can read answers `404`, like an id.

`POST /api/v1/projects` takes an optional `slug`; `PATCH /api/v1/projects/{id}` sets one, changes it,
or removes it with `null`. A slug another project of the workspace holds answers `409 slug_taken`,
which names that project when you can read it (`details.heldBy`).

Who writes a slug by hand depends on the workspace:

- On a self-hosted instance, and in a workspace Slideless created itself: whoever may create or manage
  the project.
- In a workspace managed by the Antasphere account site: an owner or an admin of the workspace only.
  A member is answered `403 slug_restricted`. There, a slug is a claim on the name of a project team
  ([The project's team](#the-projects-team)): a member who could write one could name a project after
  a team and read what that team later puts in it. A member reaches the project of a team they sit in
  with [`ensure`](#ensure).

## The project's team

On a workspace managed by the Antasphere account site, the account site may have **project teams**:
a team that belongs to one project, named by the project's key. A project whose slug is the key of a
project team that no other project holds is **bound** to that team, by Slideless and without anyone
writing a grant. The binding runs after every pass that reads the organization's teams, and in the
request that writes a slug. On any other workspace, nothing is bound.

- **The managed entry.** A bound project holds one entry for its team, at the editor role: the role
  Slideless declares for a project's team. The people seated in the team on the account site hold that
  role on the project. The entry is marked `managed: true` in the member list, and the project page
  marks it "Project team". Its role cannot be changed and it cannot be removed here: both answer
  `403 managed_by_hub`, to a manager and to an owner alike, with the account site's address in
  `details.manageUrl`. Every pass writes the entry again, role included.
- **Follow on rename.** The binding is by the team's id. When the team's key changes on the account
  site, the project's slug changes with it. The slug of a bound project is therefore not changed by
  hand: a `PATCH` with another slug, or with `null`, answers `403 managed_by_hub`. When the new key is
  the slug of another project of the workspace, the binding stands, the slug stays where it was, and
  every pass tries again until the name is free.
- **Unbind.** When the team is gone from the account site, or is no longer a project team, the project
  is unbound and the managed entry dropped. The project, what it holds, its slug and every person's own
  entry stay. A new project team of the same key binds it again.
- **Release.** An owner or an admin of the workspace takes one bound project back from its team:
  `POST /api/v1/projects/{id}/release`, or `slideless projects release <project>`. The team's entry is
  dropped and the project's slug cleared, so nothing binds it again; the project, what it holds and
  every person's own entry stay, and the team's people keep only the access they hold in their own
  name. Giving the project the slug again binds it again. The team is free once released: when the
  tool creates projects on demand, the slug may be taken by a new project the next time a seated
  person asks for it, and giving it back to the released project then answers `409 slug_taken`. A
  project bound to no team answers `409 project_not_bound`; a reader who is neither owner nor admin
  answers `403 forbidden`.

A person's role on a project is still the highest of their own entry and their teams' entries, a
guest holds nothing through a team, and an owner or an admin acts as a manager everywhere.

Two things to know before you rely on it:

- An owner or an admin who gives a project a slug **before** the team of that key exists has the
  project bound when the team appears. Same name, same thing: that is the rule.
- A project whose team was retired **keeps its slug**. While it does, `ensure` for that slug answers
  that project (to who reads it) and creates nothing. An owner or an admin clears the slug, or a new
  team of that key binds the project again.

## `ensure`

`POST /api/v1/projects/ensure` with `{ "slug": "…" }` answers the project of a slug as
`{ project, created }`:

- **A project of the workspace has the slug.** It is answered (`200`, `created: false`) when you can
  read it, and `404` when you cannot, the same as when there is none.
- **None has it.** One is created (`201`, `created: true`) when the workspace is managed by the
  Antasphere account site and has a project team of that key, and you are an owner or an admin, or sit
  in that team (a guest never does). Slideless allows this: it creates a missing project on demand.
  The new project is named after the team and bound to it at once. It gives you no entry of your own:
  its people are its team's. Anything else answers `404`.

Two callers at once make one project. The CLI verb is `slideless projects ensure <slug>`
([CLI reference](../agents/cli.md#projects)); the SDK call is `client.ensureProject(slug)`, and
`client.resolveProject(ref)` reads a project by its slug or its id.

## A project you are not in answers 404

A project you cannot read answers `404`, never `403`: its name, its roster and what it holds are not
probeable. The same holds for the items list filtered on a project you are not in.

## Archiving

A project is archived, never deleted. Archived, it leaves the default list and becomes read-only:
every change to it and to what it holds through it is refused with `409 project_archived`, except the
unarchive. Nothing cascades onto the items: they stay where they are and keep every other project
they belong to.

## Putting an item in a project

Every member of the workspace reads and writes every item, so a project changes nothing about who
sees an item. It changes where the item is found: the project's page lists the items linked to it,
and every item payload names the projects it sits in that **you** can read.

Linking asks the editor role or more on the project:

```http
PUT /api/v1/items/{id}/projects/{projectId}
```

Unlinking asks the same, because it changes what the project holds too:

```http
DELETE /api/v1/items/{id}/projects/{projectId}
```

Unlinking answers `404 not_linked` when the item was not in the project, and a project you are not
in answers `404` to both routes, so whether an item is in it is not probeable either. A create names
the projects the new item goes in, in the same transaction: one project that does not qualify refuses
the whole create with one `404 project_not_found`, whatever the reason, because a batch is not a
probe.

```json
{
  "projects": [
    { "id": "8c1d…", "name": "Northwind" },
    { "id": "3f7a…", "name": "Q3 campaign" }
  ]
}
```

The CLI has the same verbs (`slideless projects link`, `--project` on `items list` and `items
create`: [CLI reference](../agents/cli.md)), and so does the MCP endpoint
([MCP connector](../agents/mcp-connector.md)).

## The API

| Call                                             | What it does                                                    |
| ------------------------------------------------ | --------------------------------------------------------------- |
| `GET /api/v1/projects`                           | The projects you can read; `?archived=false\|true\|all`         |
| `POST /api/v1/projects`                          | Create one, with an optional `slug`; you become its manager     |
| `POST /api/v1/projects/ensure`                   | The project of a slug, created from its team when it is missing |
| `GET /api/v1/projects/{id}`                      | One project                                                     |
| `PATCH /api/v1/projects/{id}`                    | Rename it, change its description, set or remove its slug       |
| `POST /api/v1/projects/{id}/archive`             | Archive it                                                      |
| `POST /api/v1/projects/{id}/unarchive`           | Bring it back                                                   |
| `POST /api/v1/projects/{id}/release`             | Release it from its project team (workspace owner or admin)     |
| `GET /api/v1/projects/{id}/members`              | The roster                                                      |
| `POST /api/v1/projects/{id}/members`             | Add a workspace member or a team, with a role                   |
| `PATCH /api/v1/projects/{id}/members/{userId}`   | Change a member's role                                          |
| `DELETE /api/v1/projects/{id}/members/{userId}`  | Remove a member                                                 |
| `PATCH /api/v1/projects/{id}/teams/{teamId}`     | Change a team's role                                            |
| `DELETE /api/v1/projects/{id}/teams/{teamId}`    | Take a team off the project                                     |
| `PUT /api/v1/items/{id}/projects/{projectId}`    | Put an item in the project                                      |
| `DELETE /api/v1/items/{id}/projects/{projectId}` | Take an item out of the project                                 |

`?archived=false` is the default, so a plain `GET /api/v1/projects` lists the live ones. Every
`{id}` of a `/api/v1/projects` route is the project's id or its slug; the item routes take its id.

Every project payload carries `slug` and `hubTeamId` (both `null` when the project has no slug or is
bound to no team), and `myRole` and `memberCount`, so a client knows what to show without a
second call. `myRole` is the role you hold, or the manager role you hold by being an admin or an
owner of the workspace.

For API keys and agents: reads need `presentations:read`, writes need `presentations:write`. There is no scope of
their own for projects, because a project is a way of reading and writing items.

## The refusals

| Answer                          | When                                                                                                 |
| ------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `404 not_found`                 | The item is not one you can see                                                                      |
| `404 project_not_found`         | No such project, or one you are not a member of                                                      |
| `404 member_not_found`          | On add: nobody in the workspace matches; on a role change or a removal: not a member of this project |
| `404 team_not_found`            | On add: no team of the workspace matches; on a role change or a removal: not on this project         |
| `403 insufficient_project_role` | Your role in the project does not carry the act                                                      |
| `403 guest_target`              | The person named is a guest of the workspace                                                         |
| `403 guest_forbidden`           | You are a guest of the workspace: no project route answers a guest                                   |
| `409 project_archived`          | The project is archived; unarchive it first                                                          |
| `409 already_member`            | That person or team is already in the project                                                        |
| `409 slug_taken`                | Another project of the workspace has that slug                                                       |
| `403 slug_restricted`           | A member writing a slug in a workspace managed by the Antasphere account site                        |
| `403 managed_by_hub`            | The project's own team, or the slug of a bound project: they are the account site's                  |
| `403 forbidden`                 | On a release: you are neither owner nor admin of the workspace                                       |
| `409 project_not_bound`         | On a release: the project is bound to no team                                                        |
| `404 not_linked`                | The item is not in the project, so there is nothing to unlink                                        |
