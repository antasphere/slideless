# Projects

A project is a subgroup of a workspace: a name, a description, a list of members, and the decks
linked to it. It is how a team that shares one workspace works on one client, one product or one
campaign without opening every deck to everybody.

A workspace membership is not a grant on its decks ([Workspaces](workspaces.md)). A project is the
grant. Someone you add to a project reads the decks linked to that project, and nothing else.

## What a project holds

- **A slug**, once it is given one: the short name commands and agents call it by
  ([below](#the-slug-the-name-commands-use)).
- **A name and a description.** The description says what the project is for. Agents read it, so
  write it for a reader who has never seen the project.
- **Members**, each with one of three roles.
- **Decks**, linked from the deck side. A deck can sit in several projects at once.
- **A brand**, at most one, chosen among the [references](references.md) linked to the project.

A project belongs to one workspace and never crosses to another.

## The slug: the name commands use

A project's name is for people. Its **slug** is for commands: lowercase letters, digits and single
hyphens, at most 60 characters, unique in the workspace. Wherever something takes a project, the slug
and the id say the same thing:

```bash
slideless push ./deck --project northwind
slideless list --project northwind
```

```http
GET /api/v1/projects/northwind
GET /api/v1/presentations?project=northwind
PUT /api/v1/presentations/{id}/projects/northwind
```

A project's name is neither: `--project "Northwind Ltd"` is refused, because two projects may share a
name. A project that has no slug yet answers to its id, which `slideless projects list` prints beside
the slug.

Whoever may create a project gives it a slug (`slideless projects create "Northwind" --slug
northwind`), and a manager changes it. In a workspace managed by an Antasphere account site, only an
owner or an admin writes a slug by hand (`403 slug_restricted`), because there a slug opens the
project to a team: the next section.

In the console the slug is a field of the project's **Edit** dialog, read-only for whoever may not
write one, with the reason. A slug that is refused does not cost the rest of the edit: the name and
the description are saved, and the dialog stays open on what the slug was refused for.

## A project of your organization reaches its people by itself

On an Antasphere account site, a project of the organization has a team of its own, its **project
team**, under the project's slug. The Slideless project of that slug belongs to it:

- **The people of the project's team are editors of the Slideless project.** They read its decks and
  push to it. Nobody adds them in Slideless. The project's member list shows the team's entry as
  managed: its role and its removal are refused there (`403 managed_by_hub`), and the answer says
  where the team is managed.
- **The first push makes the project.** `slideless push --project northwind` by someone who sits in
  that team, or by an owner or an admin of the workspace, creates the Slideless project when there is
  none, named after the team. Anyone else gets the answer of a project that does not exist, and
  nothing is made.
- **A rename follows.** When the project's slug changes at the account site, it changes here on the
  next refresh. The old slug names nothing any more. The decks do not move.
- **A project closed at the account site gives up its team here.** Its people lose the access they held
  through it. The project, its decks and everyone added by name stay.

A change at the account site reaches a person at most a few minutes later, or at their next sign-in.

What a deck grants by itself is a separate matter and none of this touches it: the deck's owner, its
[collaborators](workspaces.md) and its [share links](links.md) are the same before, during and after.

You still add people and other teams to such a project by hand, with the role you choose: a colleague
who only needs to read is added as a viewer.

A workspace no account site manages (a self-hosted instance, say) has the slugs and none of the rest:
its projects open to the people and teams you add.

### Take a project back from its team

An owner or an admin of the workspace releases one project from its team, when it should not be open
to that team any more:

```bash
slideless projects release northwind         # which team would lose its way in; changes nothing
slideless projects release northwind --yes
```

The team's entry on the project goes and the slug is cleared. The project, its decks and everyone who
is on it in their own name stay; the team's people keep only the decks they own, were invited to, or
reach by their own place on the project. The API call is `POST /api/v1/projects/{id}/release`.

The release closes this project, not the team's name. The next push to `northwind` by somebody of the
team makes a **new, empty** project, and that one is the team's from then on. To keep a team out for
good, close it or rename it at the account site.

A project Exos made carries Exos's mark, and the mark changes this: Slideless makes no second project
beside a marked one, so a push to the slug is refused, and the command of the next section offers the
project its slug again, which gives it back to the team. To release such a project for good, take its
mark away: `slideless projects update <project id> --metadata '{}'`. That empties the project's whole
metadata: when `slideless projects get <project id> --json` shows other keys in it, pass those back
without `exos`.

### Projects that existed before the slugs

A project made before Slideless had slugs has none, so it answers to its id and no project team
reaches it until an owner or an admin gives it one:

```bash
slideless projects update <project id> --slug northwind
```

For the projects Exos created here, which already carry their slug in their metadata, one command
does them all. Without `--apply` it writes nothing and prints, project by project, the slug it would
give and the team that would gain access:

```bash
slideless projects slugs-from-exos
slideless projects slugs-from-exos --apply
```

It leaves alone, and names, a project that already has another slug, two projects that carry the same
one, a slug another project holds, and an archived project. It leaves alone too a project that somebody
outside its project team is on, because they would read what the team puts there: it names them, and
you give that project its slug by hand once you know they belong. (You do not count, nor
does an owner or an admin one of the workspace's teams lists: they read every project anyway.) If the project is not the
team's, archive it, and the team's next push makes its own.

The plan names, too, whoever is on a project in their own name before it gives it its slug: they keep
their place on it. Read those names. Slideless learns that somebody was taken off a team when that
person next comes back, so the team's list may still count them.

Until a project Exos made has its slug, Slideless
refuses to make a second project under it: a push to that slug answers that there is no such project,
rather than landing the deck beside the others.

An archived project waits for nothing. Give a project its slug **before** you archive it: while it is
archived without one, a push to the slug makes a new project, and the archived one can no longer take
the slug when you bring it back.

## The three roles

| Role        | What it can do                                                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Viewer**  | Read the project and every deck linked to it: the deck page, its versions, its files                                                                    |
| **Editor**  | Everything a viewer can, plus push new versions of the project's decks and add decks of their own                                                       |
| **Manager** | Everything an editor can, plus rename and describe the project, archive and unarchive it, add and remove members, change roles, set the project's brand |

A workspace's owners and admins act as managers on every project of their workspace, whether or not
they are members of it.

Any member of a workspace creates a project and becomes its first manager. Creating one asks for
nothing else.

## Members come from the workspace

Members are added from the workspace's own member list, by email or by user id. A project is never a
way into the workspace: nobody is invited from outside through it, and adding a stranger's address
answers `404 member_not_found` until that person is a member of the workspace.

A per-deck guest can never be a project member (`403 guest_target`). A guest is someone whose only
access is a collaborator invitation on one deck ([Workspaces](workspaces.md)); a project is a
workspace-level grouping, and it stays closed to them.

A project grant lasts as long as the membership under it. Remove someone from the project, or from
the workspace, and their access to the project's decks is gone on the next request.

The entries you add are managed inside Slideless on both editions. On cloud, the workspace roster is
managed at Antasphere ([Antasphere account](../getting-started/antasphere-account.md)), and so is the
one entry a project's own team holds
([above](#a-project-of-your-organization-reaches-its-people-by-itself)).

## A team as a member

A team of the workspace ([a named group of its people](workspaces.md#a-workspace-holds-teams)) can be a member of a project, and it holds a
role like a person does. Its members hold that role through the team: add someone to the team and
they reach the project, remove them from the team and their access through it ends on the next
request. When a person holds a role of their own and roles through one or more teams, the highest of
them wins. Taking a team off a project leaves its people's own entries as they are. On a workspace
managed by the Antasphere account site, the teams come from there. A project's own team is on its
project by itself; any other team is put on a project here.

## Linking a deck to a project

Linking a deck widens who reads it, so it is the deck's own act: the deck's owner does it, or a
workspace admin or owner. Being a manager of the project is not enough to pull somebody else's deck
into it.

```http
PUT /api/v1/presentations/{id}/projects/{projectId}
```

Unlinking is looser, because it only narrows: the deck's owner does it, and so does a manager of the
project.

```http
DELETE /api/v1/presentations/{id}/projects/{projectId}
```

Unlinking a deck answers `404 not_linked` when the deck was not in the project. A deck that leaves a
project keeps every other project it belongs to.

A push lands a deck in a project directly. Name the projects on the push and the new deck, or the new
version, is in them when the push answers. The pusher must be an editor or a manager of each project
named. A push from the command line makes the project of a slug when only its team exists; the API
call itself never creates one, `POST /api/v1/projects/ensure` is that act.

Every deck payload carries the projects it belongs to:

```json
{
  "projects": [
    { "id": "8c1d…", "name": "Northwind", "slug": "northwind", "isBrand": false },
    { "id": "3f7a…", "name": "Q3 campaign", "slug": null, "isBrand": true }
  ]
}
```

The list holds only the projects the caller can read, so two people looking at the same deck can see
different lists. That is the point: a project you are not in is not something a deck tells you about.

To list one project's decks:

```http
GET /api/v1/presentations?project=<slug or id>
```

## The project's brand

A project can name one of its decks as its brand. The deck must be a reference of type `brand`
([References](references.md)) and it must be linked to the project. Agents read it before they author
a deck for that project, the same way they read the workspace's default brand.

```http
PUT /api/v1/projects/{id}/brand
GET /api/v1/projects/{id}/brand
DELETE /api/v1/projects/{id}/brand
```

Setting it is a manager's act. A deck that is not a brand reference answers `400 not_a_brand`, and a
deck that is not linked to the project answers `409 not_linked`.

The link is live. A reference stops being a brand when a push removes the `type: Brand` line from its
`AGENT.md`, and at that moment it stops being the project's brand too. The project is then without a
brand until a manager names another one. Nothing is restyled, here as everywhere: a brand is content
an agent reads ([References](references.md)).

## Archiving

A project is archived, never deleted. Archiving is a manager's act, and it is reversible.

An archived project:

- leaves the default list, and comes back with `?archived=true` or `?archived=all`;
- is read-only. Its name, its description, its members and its brand are frozen;
- keeps its decks readable. Its members still open them, and every share link minted from them keeps
  working;
- accepts no push through it. A deck's own owner still pushes to their deck; what stops is pushing
  through the project's grant.

Anything an archived project refuses answers `409 project_archived`. Unarchive it and the same call
goes through.

```http
POST /api/v1/projects/{id}/archive
POST /api/v1/projects/{id}/unarchive
```

## A project you are not in does not exist

Someone who is not a member of a project, and is not an admin or an owner of its workspace, cannot
tell it exists. Every read of it answers `404`, never `403`: a name, a member list or a deck count is
not something a colleague can probe. The same rule the decks follow ([Decks](artifact.md)).

## The API

`{id}` of a project, and `projectId`, are its slug or its id everywhere.

| Call                                            | What it does                                                         |
| ----------------------------------------------- | -------------------------------------------------------------------- |
| `GET /api/v1/projects`                          | The projects you can read; `?archived=false\|true\|all`              |
| `POST /api/v1/projects`                         | Create one; you become its manager                                   |
| `POST /api/v1/projects/ensure`                  | The project of a slug, made from its project team when it is missing |
| `GET /api/v1/projects/{id}`                     | One project                                                          |
| `PATCH /api/v1/projects/{id}`                   | Rename it, change its description or its slug                        |
| `POST /api/v1/projects/{id}/archive`            | Archive it                                                           |
| `POST /api/v1/projects/{id}/unarchive`          | Bring it back                                                        |
| `POST /api/v1/projects/{id}/release`            | Take it back from its project team (workspace owner or admin)        |
| `GET /api/v1/projects/{id}/members`             | The roster                                                           |
| `POST /api/v1/projects/{id}/members`            | Add a workspace member or a team, with a role                        |
| `PATCH /api/v1/projects/{id}/members/{userId}`  | Change a member's role                                               |
| `DELETE /api/v1/projects/{id}/members/{userId}` | Remove a member                                                      |
| `PATCH /api/v1/projects/{id}/teams/{teamId}`    | Change a team's role                                                 |
| `DELETE /api/v1/projects/{id}/teams/{teamId}`   | Take a team off the project                                          |
| `GET\|PUT\|DELETE /api/v1/projects/{id}/brand`  | Read, set or clear the project's brand                               |

`?archived=false` is the default, so a plain `GET /api/v1/projects` lists the live ones.

Every project payload carries `myRole` and `memberCount`, so a client knows what to show without a
second call. `myRole` is the role you hold, or the manager role you hold by being an admin or an
owner of the workspace.

For API keys and agents: reads need `presentations:read`, writes need `presentations:write`. There is
no scope of their own for projects, because a project is a way of reading and writing decks.

## The refusals

| Answer                          | When                                                                                                 |
| ------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `404 not_found`                 | The deck or the member is not one you can see                                                        |
| `404 project_not_found`         | No such project, or one you are not a member of                                                      |
| `404 member_not_found`          | On add: nobody in the workspace matches; on a role change or a removal: not a member of this project |
| `403 insufficient_project_role` | Your role in the project does not carry the act                                                      |
| `403 guest_target`              | The person named is a per-deck guest                                                                 |
| `403 slug_restricted`           | Only an owner or an admin writes a slug by hand in a workspace an account site manages               |
| `403 managed_by_hub`            | The entry of the project's own team, or the slug that follows it, is managed at the account site     |
| `409 project_not_bound`         | On a release: the project belongs to no team                                                         |
| `409 slug_taken`                | Another project of the workspace has that slug                                                       |
| `409 project_archived`          | The project is archived; unarchive it first                                                          |
| `409 already_member`            | That person or team is already in the project                                                        |
| `404 team_not_found`            | On add: no team of the workspace matches; on a role change or a removal: not on this project         |
| `404 not_linked`                | The deck is not in the project, so there is nothing to unlink                                        |
| `409 not_linked`                | The deck named as the brand is not linked to the project yet                                         |
| `400 not_a_brand`               | The deck named as the brand is not a brand reference                                                 |
