# The template sync

Every tool made from the tool template (`antasphere/tool-template`) is a fork of it. The template's later
changes reach the tool by a pull request, the **sync pull request**, opened on the tool by a script of the
template. This is the page to read when one arrives: what the sync is, what it settled by itself, what it
leaves to you, and how to finish it. The same page is in the template and in every tool.

## What a fork is here

A tool's repository shares no history with the template: it was made from a copy of the template's tree,
then renamed. The sync gives git that history in three pieces.

- **The carrier** is a branch named `tool-template` in the tool's repository. Each of its commits is the
  template's tree at one template commit, renamed to the tool by the template's own `scripts/instantiate.mjs`
  at that commit, with the choices the tool recorded in its `.instantiate.json` (`--hosting`, `--workspaces`;
  the default of a choice it did not record), minus what the tool never takes (below). Its commits carry a `Template-Commit: <sha>`
  trailer naming the template commit, and are made under one fixed author, so two machines make the same
  commit from the same inputs. The carrier never goes back to an older template commit.
- **The join** is one merge, made once: `git merge -s ours --allow-unrelated-histories` of the carrier
  commit made at the tool's **birth**, the template commit the tool was made from. It changes no file. It
  gives git a common ancestor between the tool and the template.
- **A sync** is one new carrier commit at the template's head, merged with a merge commit into the standing
  branch `sync/tool-template`, and proposed as a pull request into the tool's base branch (`dev`).

**The join is made at the tool's birth, never later.** A common ancestor later than the birth makes git
count the template's changes between the birth and that commit as already merged: they are lost in
silence. A common ancestor too early only costs conflicts. So the birth is found from the tool's own first
commit (below), and never moved forward by hand.

The tool's record of all this is `.template-sync.json`, at its root:

```json
{
  "template": "antasphere/tool-template",
  "base": "dev",
  "birth": "<the template commit the tool was made from>",
  "synced": "<the template commit of the last sync merged into this tree>",
  "drop": ["path/one", "path/two"],
  "unresolved": []
}
```

`synced` is the birth until the first sync is merged. `drop` is the tool's own list of template paths it
never takes. `unresolved` names the conflicts the runner could not commit as markers and left for a person
(absent or empty when there is none; "What it leaves to you"). The sync writes the record; `drop` and
`unresolved` are the keys a person edits ("Stop taking a path", "Finishing a sync pull request that has
conflicts"). Two more keys exist for a tool that needs them, and only there ("A tool with its own spelling,
or a public repository").

`pnpm fork:check` (`scripts/check-fork.mjs`) holds the link. In a joined tool it fails on a record of the
wrong shape, on a `drop` entry that names every file of the tree (judged by the files git finds for it, the
way the sync reads it: `**`, `**/?*` or `.` among others), on a path still named in `unresolved`, on a
template-only file still in the tree, on a root `package.json` command only the template carries (or one
that runs a file only the template carries), on a conflict marker in a tracked file (the base section of a
three-way conflict included), and, in a clone with its whole history, when the carrier commit of `synced`
is not an ancestor of `HEAD`. CI's `checks` job fetches the whole history for that last check. A tool whose
record was deleted, but whose history holds a carrier commit, fails too: restore the file from git. In the
template, and in a tool not joined yet, it says so and passes.

## Merge with a merge commit, never squash or rebase

The first line of every sync pull request says it: **merge with a merge commit, never squash or rebase**.
The next sync must find this one in the history. A squash or a rebase leaves the tool's tree right but
drops the carrier commit from its history, and the next sync would bring the same changes again, as
conflicts.

When it happened anyway, the next run repairs it, in one of two ways, and says so in the pull request.
Each repair is a merge that changes no file (`git merge -s ours`); only then does the run merge the new
carrier commit, so the sync brings only what is new.

- **The branch `sync/tool-template` was deleted after the squash.** The script checks, before every sync,
  that the carrier commit of `synced` is an ancestor of the base. When it is not, it finds exactly that
  commit on the carrier branch, never a newer one, and merges it ("Repair the join after a squash: the
  template at … is already in this tree"). When the commit cannot be found, the run stops.
- **The branch still stands** (GitHub keeps a merged branch unless the repository deletes it). A
  `sync/tool-template` that is not an ancestor of the base is either a pull request still waiting or one
  merged by a squash or a rebase. The script tells them apart by the carrier commits the branch holds,
  never by its record (a person may set the record back while resolving a conflict): when the newest
  carrier commit among the branch's ancestors is the carrier of the base's `synced`, the branch holds no
  template change the base lacks, and it was merged. The script then starts again from the base and merges
  that old branch head, which holds the carrier commit: the ancestry is back, and the push stays a
  fast-forward of the remote branch, never a force. Otherwise the branch is a pull request still waiting,
  and the run continues it.
- **Work pushed on the branch after its squash** would be thrown away by that repair. When merging the
  squashed branch into its squash commit would change that commit's tree (the branch holds a change the
  base lacks), the run stops before the repair and names those commits: a person decides what to keep, and
  nothing is thrown away. A base that moved while the pull request waited (a teammate's edit of a file the
  sync also changed) is not such work: the run goes on and repairs.

Until the next sync, `pnpm fork:check` fails on the squashed tree and says the same, in CI as well.

## What never arrives

- **The template's migrations** (`packages/db/drizzle/**`). A tool's migrations are its own history, so
  the carrier never holds the folder. When the range of a sync changed a file there, the pull request names
  it under the template migrations to carry by hand, and says first to check the tool's own chain: it may
  already carry the same migration under another number.
- **The lockfile** (`pnpm-lock.yaml`). It is never merged: after the merge, when a `package.json` differs
  from the base, the script runs `pnpm install --lockfile-only` in the tool and commits the result as
  "Lockfile after the template sync".
- **The template's own tests of its placeholder**: an integration test of the server that asks its
  questions through the placeholder resource `items` (the template's `ALWAYS_DROP`, in
  `scripts/template-sync.mjs`). A joined tool never receives it, because it calls the routes a tool replaces.
  A tool made by `pnpm instantiate` keeps the copy it was born with, frozen: its syncs keep the file out
  too, so no later change of it arrives. When the range of a sync changed it, the pull request lists it
  under "Kept out by the drop list", as the template's own (counted, never named, for a tool whose messages
  are neutral).
- **What only the template carries**: the files, the blocks and the root `package.json` commands listed in
  table 3 of `scripts/instantiate.mjs` (`TEMPLATE_ONLY_FILES`, `TEMPLATE_ONLY_BLOCKS`,
  `TEMPLATE_ONLY_SCRIPTS`). A template file listed there never reaches a tool. After the merge, every such
  file still in the tool's tree is removed, a copy the tool once made by hand included, and so is every
  such command still in the root `package.json`. When that `package.json` was conflicted, the commands leave
  it once it is merged: in the same run when the script settles it key by key, else in the run after a
  person resolved it, which says so in the pull request.
- **The paths of the tool's `drop` list.** What an entry keeps out is named in the pull request ("Stop
  taking a path").
- **The function profile, to a tool on container.** A tool whose `.instantiate.json` records the hosting
  `container`, or no hosting at all (every tool made before the choice existed), has its carrier made
  with `--hosting container`: the files of `FUNCTION_FILES` (table 6 of `scripts/instantiate.mjs`), the
  docs menu's line of their page, their blocks of `.gitignore` and `pnpm-workspace.yaml` and their Node
  version in the root `package.json` are taken out of it, as at the tool's birth. None of them reaches the tool, nor any later
  change of them, and `.github/workflows/functions.yml` among them. A tool on `functions` receives them.

### Carrying a template migration by hand

The pull request lists the template's migration files the range changed. For each one, first look for it
in the tool's own chain: a tool may already carry the same migration under another number, and then there
is nothing to carry. Otherwise read what it does in the template and land the same change as the next entry
of the tool's own chain, the way UPGRADING.md
lands a chassis table (item 3): one additive entry after the tool's last one, the baseline never edited,
then the two tests that pin the chain (`packages/db/test/migrations-journal.test.ts` and
`packages/db/test/migration-status.test.ts`).

## What the sync settles by itself

Each of these is listed in the pull request under what the script settled.

- **A file the tool deleted, which the template changed**: it stays deleted, and its path joins `drop`.
- **A file or a command only the template carries, still in the tool** (table 3 of
  `scripts/instantiate.mjs`): removed ("only the template carries it: removed").
- **A path the tool added to `drop`**: the tool's copy stays, changed or not ("Stop taking a path").
- **A file of the tool that git pairs with a path the drop list gained.** When the carrier stops holding a
  path because `drop` now names it (a sample removed after the join), git reads its deletion, and when the
  tool holds a file of like content elsewhere (its own version of the sample, or the same file moved), git
  takes that file for the path moved and leaves a conflict there. The deletion is the drop list's, which
  never touches the tool: the tool's file stays as it is ("git paired that with this file of the tool").
  The other way round, a file new in the template that git pairs with such a path arrives. A deletion git
  pairs with a file the tool moved, of a path no entry names, stays a conflict, and says what the template
  deleted and whether the tool changed the file or only moved it.
- **A conflicted `package.json`**, at any depth: merged key by key from the three versions (the tool's key
  order kept, a new key placed after the key it follows in the template). When every key settles, the file
  is written and staged.
- **A workflow the tool switched on stays on.** The template ships its publishing jobs switched off
  (`if: ${{ false }} # disabled in the template; was: <expression>`). In a workflow the tool had switched
  on (no such line before the merge), each such line the merge brings becomes `if: <expression>` again, and
  one without `was:` is removed.

Every file the tool loses in a sync pull request is named in it: under "Files that leave" when the template
removed or renamed it in the range, and under what the script settled when only the template carries it
(whether the merge deleted it or the script did) or when a person removed it in a commit of their own on
the sync branch's own line (never one of the script's merges or carrier commits) and added it to `drop`
("removed on the sync branch, in the drop list"). A loss by any other
route stops the run with exit 2 before anything is pushed, naming the path and any conflicts the merge left,
and the clone is put back as the run found it: nothing leaves the tool without a word.

When the template changed nothing this tool receives (the carrier's tree at the target is the tree it
already had), the run makes nothing: no carrier commit, no merge, no pull request, and `synced` stays. It
says "nothing for this tool between … and …". Two cases still open a pull request with no file of the tool
changed: a range that changed only template migrations (they never arrive, so the pull request is what names
them; it moves `synced` alone), and a run that repaired a squashed sync (the pull request holds the repair,
and its body says exactly that).

## What it leaves to you

- **A conflict in a file both sides changed.** A deletion by the template of a file the tool changed is one
  too: the tool's work is never deleted in silence.
- **What the runner cannot commit as markers.** The runner commits most conflicts as markers ("Finishing a
  sync pull request that has conflicts"), but three kinds keep the tool's version instead: a conflicted file
  under `.github/workflows/` (markers there would make the workflow invalid, and then no CI runs to refuse
  them), a file the template deleted and the tool changed (there is nothing to mark), and a conflicted file
  that cannot hold a marker (a binary file: git leaves the tool's bytes). Each such path is written in the
  record's `unresolved`, named in the pull request with the command that shows what the template changed,
  and counted in the title's "(n conflict(s) to resolve)". That command is
  `git diff <carrier of the last sync> <carrier of this one> -- <path>`, the two carrier commits named in
  the pull request. They are on the `tool-template` branch: in a clone that does not hold it (a shallow or
  single-branch one), `git fetch origin tool-template` first. `pnpm fork:check` fails while `unresolved`
  names a path.
- **A key of a `package.json` both sides changed differently.** The file stays conflicted, and the pull
  request names each such key with its three values. A chassis pin that moved on both sides is real work:
  follow UPGRADING.md, never pick a side by a click.
- **The jobs that arrive switched off**: a new workflow file, or a workflow the tool kept switched off,
  arrives as it is, and the pull request names it. Switch a job on as README.md says ("CI and releases in
  the template").
- **A chassis pin that moved in the range**: the pull request says so; follow UPGRADING.md.

## Files that arrive new

Every sync pull request lists the paths the merge adds to the tool (60 at most, then a count). On the
tool's first sync, the one that joins it, the list holds every file added to the template after the tool
was born. Read it: a file that is the template's sample of something the tool replaced with its own (a
component, a page, a service of the placeholder `items`) is removed in a follow-up commit on the sync branch, and its
path added to `drop`, so the next syncs do not bring it back.

## Finishing a sync pull request that has conflicts

The runner commits the conflicts it cannot settle as conflict markers, and opens the pull request as a
draft (as an ordinary pull request where the repository has no drafts; its title then says how many
conflicts are left). The pull request lists each conflict with its path and its kind.

1. Check out the branch: `git fetch origin` and `git checkout sync/tool-template` (or a worktree on it).
2. Resolve each listed file: keep what the tool needs from both sides, and remove every marker.
3. For each path of `unresolved` in `.template-sync.json`: read what the template changed with the command
   the pull request gives beside it (`git diff <carrier of the last sync> <carrier of this one> -- <path>`;
   `git fetch origin tool-template` first when the clone lacks that branch), carry what the tool needs into
   the tool's version (for a binary file, take the template's version or keep the tool's; or delete the file,
   when the template deleted it and the tool no longer needs it), then remove the path from `unresolved`.
4. `pnpm install --lockfile-only`, so the lockfile follows the merged `package.json` files.
5. Commit, then push `sync/tool-template`. Never force-push it: the branch only moves forward.
6. Run the gates of AGENTS.md ("Gates"), `pnpm fork:check` first: it fails on any marker left and on any
   path still in `unresolved`.
7. Mark the pull request ready, and merge it with a merge commit.

A sync run by hand without `--commit-conflicts` leaves the merge in progress instead, prints the conflicts
and exits 3. Resolve them, `git add` the files and commit the merge (its message is prepared). Then run the
same command again: it sees the carrier commit is already in `sync/tool-template`, does not merge twice,
and does the lockfile, the push and the pull request.

The script's own merge never replays resolutions git recorded for you (`rerere`), and it records none
either, so every conflict stops the run and is named. To rehearse a sync, run
`git -c rerere.enabled=true rerere` at the rehearsal's stop BEFORE you resolve anything (git records each
conflict), and the same line again once it is resolved, before you commit (git records the resolution).
The records live in that clone's `.git/rr-cache`: run the real sync in the same clone, or copy that folder
into the clone it runs in. In the real run's stopped merge, replay them, then finish the rest by hand,
commit and run again (the pull request lists them as resolved by hand):

    git -c rerere.enabled=true -c rerere.autoUpdate=true rerere   # writes and stages each recorded resolution
    git diff --name-only --diff-filter=U                          # the conflicts still left to resolve

## Stop taking a path

Add the path (a git glob pathspec, such as `docs/guides/**`) to `drop` in `.template-sync.json`, in a commit
on the base branch. From the next sync on, the carrier no longer holds it. Git reads that as the template
deleting the path, once, and the script settles it: the tool's copy stays, changed or not, and the pull
request lists it under what the script settled. After that, the path is the tool's alone. A path the tool
moved is better left out of `drop`: the template's later changes follow the moved file. The sync merges
with git's file rename detection on for that reason (a template change of a file the tool moved lands in
the moved file), and it carries a file the template renames to its new path with the tool's edits.

**Nothing is kept out in silence.** Every sync pull request lists, under "Kept out by the drop list", each
file the template added or changed in its range that an entry keeps out, and says which ones are new in
the template. A file new in the template does not stop the sync: an entry is the tool's standing decision
about a path, not about one version of one file ("never takes", "the path is the tool's alone" above), and
a folder or a glob (`docs/guides/**`) is written precisely to cover the files the template adds there
later. A stop would hold back every other change of the template until a person edits the list. So the
pull request names the new file, and a person who wants it removes or narrows the entry on the base
branch; the next sync brings it. When the range brings nothing else to the tool, no pull request is
opened (the run's output names the file), and `synced` stays, so the next sync pull request names it.

An entry is a git glob pathspec, and git itself reads it wherever it is used: the sync and `pnpm fork:check`
hand git the same pathspec (`scripts/lib/drop.mjs`). A folder (`docs/guides`) names every file under it;
`**` crosses folders, `*` and `?` stay in one, a backslash escapes the next character. An entry's brackets
are literal characters, so `routes/invite/[token]/+page.ts` names that route and never a sibling such as
`routes/invite/t/+page.ts`: `drop` has no character class. An entry
that matches no file of the tool and none of the template is named in the pull request ("Drop entries that
match nothing"): it keeps nothing, so check its spelling, or remove it when the template no longer has the
file. An entry the join wrote (the same entry stands in the record the join committed, "Record the join
with the tool template") that matches no file of the tool and none of the template at the sync's target
protects nothing: the sync removes it from the record, and the pull request lists it once, under "Drop
entries removed: they protected nothing". A file the template adds later at that path then arrives. An
entry a person wrote is never removed this way, and nothing is removed from a tool whose history does not
hold the join's commit of its record.

## Joining a tool

A tool is joined by its first sync pull request: the join sits at the bottom of it, and its title ends with
", and the join". The runner skips a repository whose base holds no `.template-sync.json`, unless its branch
`sync/tool-template` holds one (its first pull request is open: the runner keeps it current). A person joins
a tool with a manual run of the runner (below) with `join` set, or from a checkout of the template with its
dependencies installed:

```bash
node scripts/template-sync.mjs sync --tool <the tool's checkout> --join [--birth <template commit>]
```

`scripts/template-sync.mjs` is the template's: a tool does not carry it. A tool made with
`pnpm instantiate --template-commit <sha>` holds its birth record: `template` and `birth` in its
`.instantiate.json`, the template's name and the commit it was cloned at. The join takes that commit and
searches nothing; it stops when the record names another template, a commit the template checkout does not
hold, or a commit whose tree is not the tree of the tool's first commit (`--birth` still decides). The birth
record does not join a tool: the runner and the fork check take a tool for joined by its `.template-sync.json`
alone, so a tool holding only its birth record is « not joined yet ». A tool without the record (every tool made
before 19 December 2026): the script finds the birth by
itself, the template commit whose tree is exactly the tree of the tool's first commit. That is why a tool's
first commit holds the template's tree as it was, before any rename. Several matches (a pull request's last
commit and its squash on `main` hold one tree): the commits the target of the sync contains come first, and
among them the oldest. None: the run stops and asks for `--birth`. The drop list starts as the paths the tool removed since its birth
that the template still holds at the sync's target: a path the template removed too protects nothing, and
no entry is written for it (the pull request says how many). A file the tool moved is not dropped, so the
template's later changes follow it into the moved file.

## A tool with its own spelling, or a public repository

Two optional keys of the record change how the carrier is made. A tool made by `pnpm instantiate` has
neither, and its carrier is the commit it always was. Both are given once, at the join, and the record
carries them from then on (`scripts/lib/rewrite.mjs` holds their shape; `pnpm fork:check` checks it):

```bash
node scripts/template-sync.mjs sync --tool <the tool's checkout> --join --birth <template commit> \
  --rewrite-file <json file> --neutral-messages
```

- **`rewrite`**, a list of `{ "from": "<text>", "to": "<text>" }`: plain text (never a pattern), replaced in
  order in every text file of the carrier the instantiate script may write, after the identity. It is for a
  tool that spells something the template does not treat as identity. Slideless, where the dashboard came
  from, kept its own workspace scope where every tool took the template's: its record holds that one pair
  (the template's scope, with its slash, to its own), so a template change to a file that imports a
  workspace package reaches it in its own scope instead of as a conflict on the import lines. Keep the list
  to what the tool really spells otherwise: a rewrite changes every file that holds the text, this page
  included (which is why it never spells the template's scope with its slash).
- **`messages: "neutral"`**, for a tool whose repository is public while the template is private. Its carrier
  commits then say `Template sync: <day of the template commit>` and the two trailers, and the sync's merge
  message and pull request name the template's commits by their ids, never by their subjects. The message
  is still made from the template commit alone, so the carrier stays deterministic. The trailers still name
  the template's commit ids. The pull request's « Kept out by the drop list » gives a count, never a path, and
  a file the template moves into a path the tool does not take leaves without the new path named. Its
  « Template migrations to carry by hand » gives a count too, never a name. The run's output names both
  lists, marked, and the runner prints those paths in its job log (the private template's Actions), never in
  its summary.

A tool that holds some template paths in its own form (Slideless's guides: its `AGENTS.md`, `README.md`,
`LESSONS.md`) can name them at the join with `--drop-file <json file>` (a list of `drop` entries): no
carrier commit holds them, the join's included. They are a person's entries: the join commits them after
its own record, in a commit of their own ("Add the drop entries a person named at the join"), so the
record the join committed never holds them, and no later sync removes one, even one that matches nothing. A
folder named this way covers the files under it: no commit of the record lists them one by one.

Changing either key later is an edit of the record, in a commit on the base branch, like `drop`: the next
carrier is made with the new value, and the sync brings the difference as a change of the template.

## A fork that is a template itself

A third optional key, **`carrier: "neutral"`**, is for a fork that makes tools or products in its turn: it
is carried the same way, by the same script, with another carrier. Each of its carrier commits is the
template's NEUTRAL tree at one template commit, built by that commit's own `scripts/neutral.mjs` (`pnpm
neutral`: the template with our layer stripped, the strip's own files gone), then prettier on what the
strip changed. Nothing is renamed, and nothing is kept out but the fork's own drop list: the fork keeps the
files and commands only a template carries, its migrations and its lockfile, so `pnpm fork:check` does not
ask for them to leave, and its pull request has no migrations to carry by hand. A file of our layer the
template still holds leaves the fork once, under « Settled by the script » (« the template's neutral tree
does not hold it »). A template commit whose neutral tree is not neutral, or that has no builder of it, is
refused: the template's CI refuses such a commit first.

Its join is made at the RAW template tree of its birth, the tree such a fork was copied from, with
`--neutral-carrier` (never with a rewrite: such a fork is never renamed):

```bash
node scripts/template-sync.mjs sync --tool <the fork's checkout> --base main --join --birth <template commit> \
  --neutral-carrier
```

A join at a neutral tree would claim a strip the fork never had, and the merges after it would then never
bring that strip. From the join on, every sync is the ordinary merge of the next neutral carrier.

## The runner and its App

`.github/workflows/template-sync.yml`, in the template only, runs the sync on a push to the template's
`main`, and by hand (`workflow_dispatch`) for one repository, a target commit, a base branch, or a join with
an optional birth. For each repository the GitHub App is installed on, it clones the tool and runs
`node scripts/template-sync.mjs sync --tool <clone> --commit-conflicts --push --pr`. An archived repository is
skipped with a line. The token reaches the sync step alone, and `pnpm install --lockfile-only` runs in each
tool without it and without the tool's `.pnpmfile.cjs` or install scripts: no code a tool holds runs with
the App's rights. One repository's failure does not stop the others; the run's summary has one line per repository, and the job fails at the
end when any failed.

The runner stays idle until the App exists: its first step reads the repository secret
`TEMPLATE_SYNC_APP_ID`, and nothing else runs while it is not set. The App's private key is the secret
`TEMPLATE_SYNC_APP_KEY`. The App has these repository permissions: Contents read and write, Pull requests
read and write, Workflows read and write, Metadata read. It is installed on the tool repositories and on
nothing else. The workflow's own `GITHUB_TOKEN` cannot do this work: it cannot push to another repository,
it cannot push a workflow file, and a pull request it opens runs no CI.
