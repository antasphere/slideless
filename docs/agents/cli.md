# The Slideless CLI

`slideless` is the typed command-line client for a Slideless instance — the
primary human/agent face of it. It signs in with your Antasphere account on
the cloud, or with an email code or a key on a self-hosted instance. It
pushes deck folders as immutable versions, pulls them back
byte-exactly, manages share links and collaborators, and previews decks
locally under the exact viewer sandbox. The model behind the commands (one
deck as one artifact with a page of its own, immutable versions, links made
on top, files travelling with the version) is in the Concepts pages:
[The deck is the artifact](../concepts/artifact.md),
[Versions](../concepts/versions.md), [Share links](../concepts/links.md),
[Attachments](../concepts/attachments.md). What each release added is the
Changelog page of the docs site, generated from the repository's release
tags; this page describes the current CLI.

## Install

`npm i -g @antasphere/slideless` exposes the `slideless` binary (the package
publishes under the Antasphere org's npm scope; the binary name is unchanged).
The published package is a single self-contained bundle (`dist/bin.js`, built
with esbuild): the workspace-internal `@slideless/contract`, `@slideless/sdk`,
`@antasphere/cli-core`, and commander are inlined at build time, so the
published manifest carries **zero runtime dependencies** — nothing internal or
git-pinned leaks into a public install.

From a checkout:

```bash
pnpm --filter @antasphere/slideless... build
node packages/cli/dist/bin.js --help
node packages/cli/dist/bin.js --version   # the CLI's own version
```

### When the command is older than its site

Each profile remembers the CLI version its instance announces (with the rest
of what the instance says of itself: `site` in
[Profiles: one per instance](#profiles-one-per-instance)). When that version is
newer than this CLI's own, a command on that profile says so in one line on
stderr, once per run, before its first request, and then runs as usual:

```
This slideless (0.15.0) is older than https://share.example.com (0.15.1). Update it: team tools update
```

The update command depends on who installed the copy that runs: team's
command for the copy `team` installed (under its prefix in the config home,
`~/.config/antasphere/prefix/` by default), npm's for a global npm install,
and none at all for any other copy (an app's own copy, a build from source, a
project's local install), where a wrong command would be worse than none:

```
This slideless (0.15.0) is older than https://share.example.com (0.15.1). Update it: npm install -g @antasphere/slideless@0.15.1
This slideless (0.15.0) is older than https://share.example.com (0.15.1).
```

The line costs no request: it reads what the profile already remembers. It
says nothing when the versions are equal, when this CLI is the newer one, when
the instance announces no version or was never read, or when what the profile
remembers cannot be read. It never goes to stdout, so `--json` output is the
same with or without it. The memory is as fresh as its last read: a profile
signed in through an Antasphere login reads its instance again once a day, and
a profile holding its own key keeps what `profiles add`, `profiles --check` or
`login` last read.

Whether a command prints it depends on where the command comes from. The
commands Slideless adds print it: `list`, `get`, `push`, `pull`, `share`, …,
and `projects link|unlink|brand|slugs-from-exos` (`open` and `dev` excepted, since they never
reach the instance). The commands every Antasphere tool CLI shares from the
chassis do not print it yet (PRDCT-5254): `login`, `logout`, `whoami`,
`verify`, `use`, `profiles`, `workspaces`, `teams`, `projects list` and the
other chassis verbs. `profiles --json` shows the same fact per profile as
`cliBehind`.

## Configuration: profiles, flags, environment

Config lives in the **shared Antasphere CLI config home** (provided by
`@antasphere/cli-core` — one home for the whole tool family), under the
`slideless` namespace: `$XDG_CONFIG_HOME/antasphere/tools/slideless.json`
(default `~/.config/antasphere/tools/slideless.json`), directories `0700`,
file `0600`:

```json
{
  "activeProfile": "share",
  "profiles": {
    "share": { "apiKey": "slk_…", "baseUrl": "https://share.example.com", "email": "ada@example.com" },
    "cloud": {
      "baseUrl": "https://slideless.antasphere.com",
      "hubKeys": [
        {
          "hub": "https://account.antasphere.com",
          "email": "ada@example.com",
          "apiKey": "slk_…",
          "mintedAt": "2026-11-26T09:00:00.000Z"
        }
      ]
    }
  }
}
```

Nothing in the file names a workspace: a command names its organization or its
workspace itself (below).

**Migrating from older builds**: the config used to live at
`~/.config/slideless/config.json`. On first run, if that file still exists,
holds at least one profile, and the new home has no slideless profiles yet,
it is imported automatically and non-destructively — the old file stays in
place (older CLI builds keep working) but stops being read. Note the
corollary: after `slideless config clear`, a still-present legacy file is
imported again on the next run; delete `~/.config/slideless/config.json` too
if you want a truly clean slate.

**A profile is an instance.** Each profile names one Slideless instance by its
`baseUrl` and holds how you sign in there: the instance's own key (`apiKey`),
or the keys your Antasphere logins were exchanged for there (`hubKeys`, each
filed by the hub and the e-mail of the account that minted it, never by a
login's name). It also remembers what its instance last said of itself
(`site`: the hub it names, its name, the CLI version it speaks, and when), read
again once a day, so a command served by a kept key sends nothing but its own
request. The profile `cloud` exists before anything is on disk: it is the
Antasphere cloud, `https://slideless.antasphere.com` (a profile with no
`baseUrl` is there). So a command on a clean machine runs on the cloud.
`--api-url https://share.example.com` selects the profile of that instance, or
makes one named for its host (`share.example.com`; a local instance on port
3400 gets `localhost:3400`). There is one profile per instance, and
`slideless profiles add`, `profiles rename` and `profiles remove` manage them
([Profiles: one per instance](#profiles-one-per-instance), below).
`slideless use <profile>` switches the default profile; `slideless login`
never moves it, except on a machine that has none yet. `slideless profiles`
lists them: the default mark, the name, the instance, who signs each in and
through what, and the CLI version the instance speaks (never any part of a
key):

```
   PROFILE  SITE                              SIGN-IN                                                       SITE CLI
*  cloud    https://slideless.antasphere.com  signed in: ada@example.com at https://account.antasphere.com  0.15.0
   share    https://share.example.com         signed in with its own key                                    0.15.0
   old      https://old.example.com           needs a sign-in: slideless --profile old login --hub <hub>    -

This CLI 0.15.0 on a-host-name.
Antasphere logins: ada@example.com at https://account.antasphere.com (cloud).
```

The sign-in of each profile is one state: signed in (with its own key, or
through an Antasphere login, named by its account and its hub), signs in at
the next command (the login it needs is in place), needs a sign-in, or not
reached yet, with the one command that fixes it when there is one. Below the
table: this CLI and the machine that answers, a line for each exported
variable that changes something, and the machine's Antasphere logins.
Every command selects its profile in this order: `--profile <name>`, then the
profile of the `--api-url` / `SLIDELESS_URL` instance, then the default profile
(`use`), then `cloud`. A `--profile` at another instance than the URL the
command was given is refused before any request, and both are named. A key
kept for an Antasphere login is only ever sent to the instance its profile
names. A command acting on a linked deck folder puts the folder's instance
first: its `.slideless.json` decides, and an instance named explicitly that is
not the folder's is refused
([A linked folder decides its site](#a-linked-folder-decides-its-site)).

Every command accepts `--api-url` (alias `--url`), `--api-key`,
`--api-key-stdin`, `--profile`, `--org`, `--workspace`, and `--json`.
Resolution order:

| Setting      | 1st           | 2nd                   | 3rd               | Otherwise                                                                              |
| ------------ | ------------- | --------------------- | ----------------- | -------------------------------------------------------------------------------------- |
| Base URL     | `--api-url`   | `SLIDELESS_URL`       | profile `baseUrl` | the cloud, `https://slideless.antasphere.com`                                          |
| API key      | `--api-key`   | `SLIDELESS_API_KEY`   | profile `apiKey`  | the Antasphere login (cloud, below) — else the public commands work and the rest error |
| Organization | `--org`       | `SLIDELESS_ORG`       | (nothing saved)   | your default organization                                                              |
| Workspace    | `--workspace` | `SLIDELESS_WORKSPACE` | (nothing saved)   | the server's default workspace                                                         |

**Choosing the organization or the workspace**: an API key identifies a
person, and a person can belong to several workspaces. On the cloud, each
workspace is an Antasphere organization. `--org <id or name>` (or
`SLIDELESS_ORG`) names the organization a command runs in, by the id the
account site shows or by its name; the instance maps it to its workspace.
`--workspace <id or name>` (or `SLIDELESS_WORKSPACE`) names a workspace of the
instance, by the Slideless workspace id `slideless workspaces` prints or by its
name. A self-hosted instance has no organization ids, so there you use
`--workspace`. Passing both is an error. A name is matched without regard to
case; a name that matches several workspaces, or none, is an error that lists
the candidates. An id is sent as it is, and a name costs one extra request to
look it up. Nothing is saved on the machine: with no selection, the server
picks your default workspace. The server's default is yours to choose:
`slideless workspace default <id or name>` on a self-hosted instance; on the
cloud it is a setting of your Antasphere account, and the command answers with
the page. `slideless workspaces` lists your memberships, with
`organization <id>` on the rows that have one. `slideless whoami` shows the
workspace the command ran in, its organization id, what chose it, and what the
command signed in with (an Antasphere login is named by its account and its
hub; `--json` carries it as `login`, [Sign in](#sign-in)).
A key pinned to one workspace only ever acts there: selecting another one is
refused, and the error names the pin.
A deck lives in one workspace: a deck id (a linked folder's, a pasted one)
asked of another workspace answers "not found", and the error names the
workspace that was asked and what selected it.

**Keeping secrets out of `argv`**: a value passed as `--api-key slk_…` or
`--password …` is visible to every process on the machine (`ps`) and lands in
the shell history. Both have alternatives that do not touch the command line:
`--api-key-stdin` reads the key from the first line of stdin
(`pass show slideless | slideless --api-key-stdin files list`), `SLIDELESS_API_KEY`
carries it in the environment, and `share` / `share-email` take
`--password-stdin` or `SLIDELESS_SHARE_PASSWORD`. stdin can only be spent
once per invocation — asking twice is a usage error rather than two commands
silently sharing one secret.

### A linked folder decides its site

A deck folder's `.slideless.json` names its deck and the instance the deck
lives on. A command run on a linked folder goes to that instance, whatever the
default profile is: it runs as if `--api-url <the folder's instance>` had been
given, so it signs in with that instance's profile (its own key, or the
Antasphere login at the hub that instance names). The folder that decides,
per command:

| Command                                                                          | The folder that decides                                                                                |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `push [path]`, `reference push [dir]`, `brand push [dir]`, `template push [dir]` | the deck folder: the path when it is a folder, its folder when it is a file, else `.`                  |
| `pull [id] [path]`                                                               | `path`; with no path, `.` when no id is given, else the folder named for the id, where the pull writes |
| `agent-doc`, `pull-annotations`                                                  | `.` when no id is given; an id names no folder                                                         |
| `projects link`, `projects unlink`                                               | the folder named as the deck, or `.` when none is named; an id names no folder                         |
| `projects brand <project> <ref>`                                                 | `ref`, when it is a folder                                                                             |
| `reference pull [ref]`, `brand pull [ref]`, `template pull [ref]`                | `--into <dir>`, else `.`, the deck folder the reference is pulled beside                               |

A folder with no link file, and every command that names a deck by its id,
resolve as above. `open` composes its address from the link file and sends
nothing. The link file's instance is compared as an instance, not as a string:
a trailing slash or an upper-case host is the same instance.

**Another instance named is refused.** An explicit `--api-url`, `--url`,
`SLIDELESS_URL` or `--profile` naming the folder's own instance runs. One that
names another instance is refused before any request, exit 1, both named:

```
Error: .slideless.json links /home/ada/deck to https://share.example.com, and --profile cloud names https://slideless.antasphere.com. Drop --profile to run on the folder's own site, or pass --new to make a fresh deck there.
```

The sentence names what was given (`Drop --api-url`, `Drop --url`,
`Drop --profile`, `Unset SLIDELESS_URL`). The `--new` clause is `push`'s;
`pull` ends with `or pull into another folder`, and the other commands stop at
`to run on the folder's own site.` `push --new` and `push --id <deckId>` keep
their freedom, since they name the deck themselves rather than read it from
the link: with another instance named they run there, and the push links the
folder to the deck it pushed on that instance; with none named they run on the
folder's instance.

**Two more refusals, before any request, exit 1:**

- A folder linked to an instance that no profile of this machine is (a saved
  profile, or the implicit `cloud`). A link file written on another machine
  never decides where this machine's content goes, nor which login signs in
  there:

  ```
  Error: .slideless.json links /home/ada/deck to https://other.example.com, which no profile on this machine is. Add it once with `slideless profiles add https://other.example.com`, or name it for this command with --api-url https://other.example.com.
  ```

- A key given on the command line (`--api-key`, `--api-key-stdin`) names no
  instance. On a folder whose instance is not the default profile's, it is
  refused, and the command asks which instance the key is for:

  ```
  Error: --api-key names no site, and .slideless.json links /home/ada/deck to https://share.example.com while the default profile is https://slideless.antasphere.com. Add --api-url https://share.example.com to send this key there.
  ```

An exported key keeps its own pairing: `SLIDELESS_API_KEY` belongs to the
instance `SLIDELESS_URL` names, else to the cloud, and a command that would
carry it to another instance (a folder's included) is refused with a sentence
naming the variable. A script exports `SLIDELESS_URL` beside its key.

A link file whose instance is not an `http(s)` URL is refused by every one of
these commands, as by `open`, and nothing is sent anywhere:

```
Error: .slideless.json names "javascript:alert(1)" as the instance, which is not an http(s) URL: nothing is opened or sent there. Fix the file, or delete it and push the folder again.
```

### Cloud instances: one login for the whole family

On an **Antasphere-cloud** instance you sign in with your Antasphere account,
once for every Antasphere tool CLI. `antasphere login` is the family entry,
and after it `slideless` needs no flag on a clean machine:

```bash
antasphere login     # once, for the whole tool family
slideless list       # exchanges the Antasphere login for a Slideless key, caches it
slideless list       # served from the cache — no hub call, no new key
```

`slideless login` alone does both: it signs you in to Antasphere when this
machine holds no Antasphere login at the instance's hub, then does the
exchange (see [Sign in](#sign-in)).

When no direct key resolves, the CLI asks discovery (`GET /api/v1/instance`)
whether the instance signs in through a hub (`auth.methods` contains
`antasphere`) and which hub it trusts (`auth.hub`). **The sign-in follows the
instance**: the login used is the Antasphere login at the hub the instance
names, never the machine's active one, and nothing overrides it
(`ANTASPHERE_URL` or `login --hub` naming another hub is refused, both named).
An instance from before instances named their hub names none; then the hub is
the one `login --hub <url>` or `ANTASPHERE_URL` names, else the hub of the
profile's newest kept key whose login is still in place, else the hub the
profile last signed in through, while a login is in place there, else the
command stops on a sentence that names the machine's logins and the one
command that picks the hub (`slideless --profile <name> login --hub <hub>`):
never a guess, even with one login. With two logins at that hub, the one the
profile's kept keys last used signs in, else a sentence names both
(`login --email <address>`). The CLI exchanges that login for a
**user-scoped** tool-local `slk_` key (hub → tool; see
[Your Antasphere account](../getting-started/antasphere-account.md)) and keeps
it on the profile, filed by the hub and the account's e-mail (`hubKeys` — ONE
key per Antasphere account, valid for every organization; the organization is
a per-command selection, `--org`, never part of the credential).

- The exchange names **no organization** (the Antasphere login identifies the
  USER, never one organization); a single cached key serves whatever
  organization a command names. Second and later runs make zero hub calls and
  mint nothing.
- The hub key is sent to the **hub only**; the instance sees a short-lived
  user-scoped JWT (plus its own one-time offline grant, relayed once and
  never stored by the CLI) and answers with an ordinary local key.
- A cached key is only ever sent to the instance its profile names (the
  profile's `baseUrl` scopes the cache).
- A kept key whose login is gone (nobody is signed in at its hub under its
  e-mail) is revoked on its own instance by the next command on the profile,
  then forgotten; a login that comes back mints a new one. Until then
  `slideless profiles` counts it (`staleKeys`).
- A machine's login (a service account signed in from a hub key, with nobody
  at the keyboard) gets keys that end on their own after a day: the key
  carries its end, and the first command after it mints the next one. A
  person's login gets keys that never end on their own, as above.
- A cached key the instance refuses (401: revoked at Antasphere, a membership
  removed) is evicted and exchanged again once, and the command is retried
  once. The CLI says so on stderr:
  `The cached key was refused; signed in again through Antasphere.`
- When Antasphere refuses the exchange (for example, an organization not
  granted the tool), the CLI prints Antasphere's own sentence and exits 3.
  Exit 1 is a usage or wire error.
- `slideless logout` revokes the cached key(s) server-side (see
  [Sign in](#sign-in)), then forgets them.

Self-hosted (`oss`) instances never take this branch: `slideless login` there
is the instance's own email code or a pasted key, and the hub is never
contacted.

## Sign in

`slideless login` is the one sign-in command. With no URL it signs in on the
selected profile: the default one, else the cloud. It never moves the default
profile, nor the machine's active Antasphere login, except on a machine that
has none yet: there the first sign-in makes its profile the default (and its
login the active one). Signed in on another profile than the default, it says
so in one line:
`Signed in on profile "cloud". The default profile stays "share" (slideless use cloud makes "cloud" the default).`

**On the cloud** it is your Antasphere account, at the hub the instance names:

```bash
slideless login
slideless --profile old login --hub https://account.antasphere.com   # an instance that names no hub
```

When this machine holds no Antasphere login at that hub, it asks your email
and the code sent to it, inline (prompts `Antasphere email: ` and `Code: `;
`--email` skips the first). This is the same sign-in `antasphere login` does,
at that hub, and the key is stored where `antasphere login` stores it, so
every other Antasphere tool CLI is signed in too. `--hub <url>` names the hub
to sign in at for an instance that names none; naming another hub than the
one the instance names is refused, both named. `--email` naming another
account than the login at that hub replaces that login, and says so
(`Replacing the Antasphere login … with …`): it never adds a second login
beside it. It then exchanges that login for the Slideless key and ends with:

```
Signed in as Ada <ada@example.com> in Acme (organization …) on https://slideless.antasphere.com.
Your workspaces: Acme, Beta. Pass --org <name> (or --workspace <name>) to work in another.
```

The second line appears only when you have several organizations. A stored
Antasphere login that Antasphere no longer accepts is replaced once: the CLI
says `The stored Antasphere login was rejected: signing in again.` and asks
for the email and the code.

**On a self-hosted instance** it is the instance's own email code, both legs
in the one command:

```bash
slideless login --api-url https://share.example.com                             # prompts Email: then Code:
slideless login --api-url https://share.example.com --email you@example.com     # prompts Code: only
```

The flow needs the instance to have a delivering email driver
(`EMAIL_DRIVER=smtp|resend|brevo`); it signs in **existing accounts only** —
sign-up stays closed (accounts enter via setup, workspace invitations, or
collaborator claims). It mints an `slk_` API key server-side (scopes
`presentations:read` + `presentations:write`, never `data:export`) and saves
it on the instance's profile. Once that profile is active, `slideless login`
alone signs in there again. Accounts with 2FA enabled are refused
(`two_factor_required`), and an instance with no email driver has no email
code at all. For those, mint a key in the dashboard (**API keys**,
**Create key**; tick `presentations:write`, which the dialog leaves unchecked,
for push and share) and paste it:

```bash
slideless login --api-url https://share.example.com --api-key slk_…
pass show slideless | slideless login --api-url https://share.example.com --api-key-stdin
```

A pasted key must start with `slk_`, and the CLI checks it against the
instance before it saves it. `--key-name <name>` names the key the sign-in
mints, as the dashboard lists it, and `--expires-in-days <n>` gives it a TTL
(it never expires otherwise). On the cloud that key is the Antasphere account
key; on a self-hosted instance it is the instance key.

Profile management:

```bash
slideless whoami                       # identity, instance + profile, workspace + organization, what chose it,
                                       # what the command signed in with (an Antasphere login: account + hub)
slideless verify                       # exit 0 iff instance + key work
slideless profiles                     # one row per instance: default mark, name, sign-in, its CLI version
slideless profiles --check             # ask each instance first (discovery, then /me); never mints, never revokes
slideless profiles --json              # the same, as the contract below
slideless profiles add <url>           # add an instance's profile (--name <name>); no sign-in, no key
slideless profiles rename <old> <new>  # its keys go with it, and so does being the default
slideless profiles remove <name>       # revoke its keys on its instance, then forget it
slideless use <profile>                # switch the default profile (`use cloud` works before cloud is on disk)
slideless logout                       # revoke every key the profile holds on its instance, then forget them
slideless config show                  # config path, default profile, what each profile holds (never a key)
slideless config clear                 # delete the config file
```

`slideless logout` works on the active profile, or the one `--profile` names.
Every key the profile holds (its own key and each Antasphere login's key) is
revoked on the instance the profile names, never on an `--api-url` one:
`DELETE /cli/auth/key`, where the presenting key revokes exactly itself. Then
the keys are forgotten. The profile stays, with its url. An older instance
whose machine allowlist predates the self-revoke refuses it (403): the CLI
says the key `STAYS VALID server-side; revoke it from the dashboard`, and
forgets the local copy. The Antasphere login itself stays stored for the other
tool CLIs.

`whoami --json` is the instance's `/me` answer with what the command ran on:
`workspaceSource`, `credentialSource` (`flag`, `env`, `profile`, `hub-cache`,
`hub-exchange`), `profile`, and `login: { hub, email }`, the Antasphere login
that signed the command in, or `null` when none did (the profile's own key,
`--api-key`, `SLIDELESS_API_KEY`).

### Profiles: one per instance

`slideless profiles add <url>` adds the profile of an instance: its discovery
is read once and kept with it, and nothing signs in (no key). `--name <name>`
names it; by default it is named for its host, or `cloud` for the cloud. An
instance that does not answer is added all the same, and read at its first
command. The first profile of a machine becomes the default; after that the
default stays where it is, and the command says so. There is ONE profile per
instance: a second one at an instance that has one is refused, and the error
names the existing one:

```
Error: Profile "share" is already https://share.example.com. One profile per site: slideless profiles rename share <name> names it differently.
```

`slideless profiles rename <old> <new>` renames a profile: its keys go with
it, and so does being the default. `slideless profiles remove <name>` revokes
every key the profile holds on its own instance, never anywhere else, then
forgets the profile; when it was the default, the default falls back and the
command says where (`--json`: `{ removed, site, revoked, unrevoked,
defaultSite }`). A key another profile at the same instance still holds is
not revoked: it goes with this profile only, and that is said. A leftover
profile at a local address where nothing answers any more is never removed by
itself: a command on it names `slideless profiles remove <name>`.

`slideless profiles --check` asks each instance before it lists: its discovery
(kept on the profile), then `/me` with the key a command would send. It never
mints a key and never revokes one, and each request has its limit (10 s).

**`profiles --json`** is the contract a program reads. No field carries any
part of a key. A profile's stable identifier is its `site.origin`: store the
origin, never the name. For a machine with a profile at the cloud and one at
an instance that names no hub:

```json
{
  "machine": "a-host-name",
  "cliVersion": "0.15.0",
  "defaultSite": "https://slideless.antasphere.com",
  "environment": { "url": null, "key": false, "hubUrl": null },
  "logins": [{ "hub": "https://account.antasphere.com", "email": "ada@example.com", "name": "cloud" }],
  "profiles": [
    {
      "name": "cloud",
      "default": true,
      "saved": true,
      "site": {
        "origin": "https://slideless.antasphere.com",
        "name": "Slideless",
        "hub": "https://account.antasphere.com",
        "federated": true,
        "cliVersion": "0.15.0",
        "seenAt": "2026-11-26T09:00:00.000Z"
      },
      "cliBehind": false,
      "signIn": {
        "state": "signed_in",
        "via": "login",
        "hub": "https://account.antasphere.com",
        "email": "ada@example.com",
        "staleKeys": 0,
        "fix": null
      },
      "environment": []
    },
    {
      "name": "old",
      "default": false,
      "saved": true,
      "site": {
        "origin": "https://old.example.com",
        "name": "Slideless",
        "hub": null,
        "federated": true,
        "cliVersion": null,
        "seenAt": "2026-11-26T09:00:00.000Z"
      },
      "cliBehind": null,
      "signIn": {
        "state": "needs_login",
        "via": null,
        "hub": null,
        "email": null,
        "staleKeys": 0,
        "fix": { "kind": "pick_hub", "argv": ["slideless", "--profile", "old", "login", "--hub"] }
      },
      "environment": []
    }
  ]
}
```

- The top level: `machine`, the machine that answers; `cliVersion`, this
  CLI's own; `defaultSite`, the origin of the default profile; `environment`,
  what is exported (`url`: the origin `SLIDELESS_URL` names, or `null`; `key`:
  whether `SLIDELESS_API_KEY` is set, a boolean, never its value; `hubUrl`:
  the origin `ANTASPHERE_URL` names, or `null`); and `logins`, the machine's
  Antasphere logins (`hub`; `email`, `null` when the login carries none;
  `name`, its entry in `~/.config/antasphere/config.json`).
- Each profile: `name`; `default`; `saved` (`false` for the implicit `cloud`
  profile, listed before it is on disk); `site`, what the instance last said
  of itself: `origin` always, then `name`, `hub` (the hub it names, `null` when
  it names none), `federated` (`true`: it signs in through a hub; `false`: a
  self-hosted instance with its own email code), `cliVersion` and `seenAt`,
  each `null` for an instance never reached; `cliBehind`, `true` when this CLI
  is older than the version the instance speaks, `false` when not, `null` when
  the instance announces none; `signIn`; and `environment`, one
  `{ variable, effect }` per exported variable that changes the profile's
  commands (`effect`: `replaces` or `refuses`).
- `signIn.state`, from the two files alone (no request, the environment set
  aside): `signed_in` (its own key, or a kept key whose login is still in
  place at the hub the sign-in picks), `will_sign_in` (no usable key, and the
  login the sign-in picks is in place: the next command signs in by itself),
  `needs_login`, or `unknown` (never reached, nothing kept). `via`: `key` (its
  own key), `login` (an Antasphere login), or `null` when nothing signs it in
  yet. `hub` and `email`: the login's hub and address, each `null` when none is
  known; for its own key `hub` is `null` and `email` is the address stored
  with the key.
- `signIn.staleKeys`: how many keys the next sign-in on that instance revokes
  there (a key whose login is gone, a replaced account's key, a duplicate), a
  count, never a key. `null` when that cannot be told before the instance is
  asked (the profile keeps keys from a hub and its instance was never read, as
  for every profile an older CLI wrote); its fix is then `check`.
- `signIn.fix`: the one way to fix the profile, or `null`: `{ kind, argv }`, a
  command as its argument vector, never a shell string (`argv[0]` is
  `slideless`). `kind` is one of `hub_login` (sign in at the instance's hub),
  `email_code` (a self-hosted instance's own email code), `paste_key` (paste a
  key; nothing produces it today), `pick_hub` (`argv` ends with `--hub`:
  append one `logins[].hub`), `pick_login` (`argv` ends with `--email`: append
  an address), `check` (`slideless profiles --check`), or `remove_profile`
  (`slideless profiles remove <name>`: for a profile at a loopback or private
  address that does not answer, or a second profile at an instance that has
  one; any other instance that does not answer gets `check`).
- With `--check`, each `signIn` also carries `checked` (`ok`, `key_refused`,
  `unreachable` or `no_key`) and `person`: `{ name, email, workspace }`, who
  the key answers as, on `ok`; `null` otherwise.

`profiles add --json` prints the added profile's entry, and
`profiles rename --json` prints `{ renamed: { from, to }, profile }` with the
entry in the same shape.

## Author: push / pull / dev

```bash
slideless push ./deck --title "Q3 Board Deck"    # new deck → prints the id + the deck's page URL,
                                                 # and opens that page in your browser
slideless push ./deck                            # next push = version 2 of the SAME deck (prints the URL)
slideless push ./deck --open                     # …and open the page again
slideless push ./deck --no-open                  # never open, even on the first push
slideless open ./deck                            # open the linked deck's page (--json prints the URL)
slideless pull <id> ./out                        # byte-exact download of the latest version
slideless pull <id> ./out --at 1                 # …or any pinned version
cd deck && slideless pull                        # no id: the current folder's .slideless.json names the deck
slideless pull-annotations [id] [--version N] [--status open|resolved] [--out notes.json]
slideless annotation resolve <id> <annotationId> # mark a note resolved
slideless annotation reopen <id> <annotationId>  # …and flip it back open
slideless dev ./deck --port 4173 --no-open       # local preview under a version bar, no backend; --entry
                                                 # picks the page (index.html, else the only .html)
slideless dev ./deck --store ~/my-versions       # …keeping its local versions somewhere else
slideless snapshot ./deck                        # save the folder as the next LOCAL version (no login)
slideless snapshot ./deck --entry other.html --json  # …naming the entry; no change since the last one, no version
slideless snapshots ./deck                       # list the folder's local versions, oldest first
```

**push** implements the content-addressed 3-step protocol: scan → hash every
file (sha256) → `precheck` (the server answers which blobs it is missing) →
upload exactly those → commit the manifest. Unchanged files are never
re-uploaded.

- **New deck vs new version**: the first push writes `.slideless.json` into
  the deck folder (`{ presentationId, baseUrl }`). Later pushes find it and
  commit a new version of that deck with optimistic concurrency
  (`expectedBaseVersion`; a concurrent push answers a clean retry error).
  `--id <deckId>` targets a deck explicitly; `--new` forces a fresh deck. The
  link also names the deck's instance, and a later push goes there whatever
  the default profile is; an `--api-url`, `--url`, `SLIDELESS_URL` or
  `--profile` naming another instance is refused before any request, unless
  `--new` or `--id` is given
  ([A linked folder decides its site](#a-linked-folder-decides-its-site)).
- **Ignores**: `node_modules`, `Thumbs.db`, `.slideless.json`,
  `.slidelessignore`, **every dot-prefixed file or directory** (`.git`,
  `.DS_Store`, `.env`, `.github`, …) and `package.json` / the common
  lockfiles are always skipped. That is not a taste call: a manifest path is
  what `slideless pull` writes onto someone's disk, so those names are
  refused by the wire contract at commit and by the CLI again at pull —
  `.git/hooks/pre-commit`, `.env` and `package.json` are all "write this and
  something else runs it later" paths. Pushing a single dotfile
  (`slideless push .env`) errors instead of uploading it. A
  `.slidelessignore` in the deck root adds gitignore-style rules (a
  pragmatic subset: `#` comments, `*`, `?`, `**`; trailing `/` = directories
  only; patterns with `/` anchor to the deck root, without `/` they match
  any path segment; no `!` negation). Patterns are capped at 256 characters
  and 8 `**` wildcards, and a longer or heavier one errors — an unbounded
  pattern used to hang the scan. Symlinks are never followed.
- **Entry detection**: `--entry` wins, else `index.html`, else the only
  `.html` file, else an error listing candidates. A single-file push
  (`slideless push deck.html`) uses that file as the entry.
- **The deck's page**: every push answers with the deck's own page on the
  instance, `<instance>/decks/<id>/present` (the master page: the owner's
  full view, where share links are minted from — no link is created by a
  push; [The deck is the artifact](../concepts/artifact.md) describes the
  page and its bar). The human summary prints it as `url:`; `--json` carries it as
  `url` next to `presentation` and `version`. The **first push of a
  folder** (the one that creates the deck) also opens that page in your
  default browser; later pushes only print it. `--open` opens it on any
  push, `--no-open` never does. A run whose stdout is not a terminal, or
  any `--json` run, never opens a browser — whatever the flags say — so a
  push in CI or under an agent stays silent. The opener is the platform's
  own (`open`, `xdg-open`, the Windows URL handler) with the URL as an
  argument, never a shell string.
- **Attachments**: a `downloads/` folder at the root of the deck is the
  version's attachment set ([Attachments](../concepts/attachments.md), and
  the [Downloads](../sharing/downloads.md) page for the URLs and the API):
  files handed to a link's recipient as downloads, never rendered. The bar over
  the share link offers them (a **Download** button listing each file, and
  **Download all** for the zip); on a link made with `--no-bar`, or inside an
  embed, the bar is absent and **your deck must link its own files** for a
  recipient to find them: `<a href="downloads/figures.csv">` for one,
  `<a href="downloads.zip">` for the set, relative to the deck's own URL. The
  push classifies them by the same rule the server uses and prints an
  `Attachments: N files, X MB (downloads/)` line under the summary when the
  folder carries some; `--json` carries `attachments: { count, sizeBytes }`.
  They ride the same content-addressed protocol as every file: an unchanged
  attachment is never re-uploaded when you iterate on the HTML (the precheck
  reports it present), and only what changed travels.
- **The per-file cap, refused before anything is uploaded**: every file of
  the deck is checked against the instance's per-file cap before the upload
  session, the precheck or any upload. A file over it names itself and the
  cap, and no byte has left the machine:

  ```
  Error: downloads/video.mp4 is 250.0 MB, over this instance's 100.0 MB per-file cap (MAX_FILE_SIZE_MB) — nothing was uploaded. Shrink or drop the file and push again.
  ```

  The cap the CLI checks against is the 100 MB default: no instance publishes
  its own `MAX_FILE_SIZE_MB` yet. On an instance configured with a lower cap the
  server stays the enforcement point and still answers `413` to the oversized
  blob after its upload, with the smaller files already stored.

- Flags: `--title`, `--entry`, `--kind presentation|app|plan`,
  `--interactive`, `--id`, `--new`, `--open` / `--no-open`, `--brand` /
  `--template` (the references this deck was made from, recorded on it:
  "References: brand, template" below), and `--project` (repeatable — the
  projects the deck goes in, each by its slug or its id: "Projects" below).

**open** opens the page of the deck a folder is linked to: it reads
`.slideless.json` (deck id + instance) and composes the same URL a push
prints, with no key and no network call. `--json` prints
`{ presentationId, baseUrl, url }` instead of opening. An unlinked folder is
an error pointing at `push`, and a link file whose instance is not an
`http(s)` URL is refused before anything reaches the opener (the file can
arrive with a cloned folder; the opener would dispatch any scheme).

**pull** downloads a version's manifest and streams every blob to disk —
byte-identical to what was pushed, attachments under `downloads/` included
(the summary counts them) — then writes/refreshes `.slideless.json`
so a later `push` in that folder targets the same deck. It treats the
instance's answer as untrusted input: every manifest path is re-validated
locally, each blob is capped at the size the manifest declared and must hash
to the sha256 the manifest claims before anything is written, deck file writes
refuse to follow a symlink (file or directory) and never leave a file executable
(the `.slideless.json` link file itself is written plainly).
A linked destination decides the instance the pull runs on, and an instance
named explicitly that is not the destination's is refused before any request
([A linked folder decides its site](#a-linked-folder-decides-its-site)).

**dev** serves the folder locally under the same sandbox headers as the public viewer —
`Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox
allow-modals allow-downloads`, `nosniff`, `no-referrer`, `no-store` — so isolation
and relative paths match what share-link recipients get. The address it prints
opens a small page with a **version bar** above the deck, which sits in a
sandboxed frame exactly as on a share link: any file change reloads the frame,
the bar's menu switches between the live folder, the latest local version and
any one version (served from that version's own saved files, not from the
folder), and **Save version** takes a local version. `?bar=0` on the address
hides the bar; `?v=3` or `?v=latest` opens on a version. The deck's own files
stay reachable at their paths (`/index.html`) without the bar. It is not the
hosted viewer: no recipient bar, no annotation layer, no forms runtime (a
marked form submits nowhere), `downloads/` files inline and no `downloads.zip`,
files a push would ignore are served, and a root-absolute URL (`/style.css`)
resolves locally but breaks under `/v/<secret>/`. Test forms, notes and
downloads on a real share link. No backend, no credentials.

**snapshot** saves the folder as the next **local version**, on this machine
only: no instance, no login. It applies the push's rules (the ignore file, no
dot-prefixed file, the 5000-file cap) and records each file's path, `sha256`,
size and type with the entry, the shape of a version on an instance; the
files are kept by content, so an unchanged file is stored once. A folder that
has not changed since its latest local version makes no new one: the answer
names the latest (`"created": false`). **snapshots** lists them. The versions
live in a per-user store, never in the folder (`--store <dir>`, else
`$SLIDELESS_LOCAL_STORE`, else `~/.local/share/antasphere/slideless/local`, or
`%LOCALAPPDATA%\antasphere\slideless\local` on Windows); a store inside the
folder is refused unless it sits under a dot-prefixed directory, which no scan
reads. See [Local versions](../concepts/local-versions.md).

A program that started `dev` (Clave does, to show an agent's HTML artefact)
drives the same versions over the dev server's own routes: `GET
/__slideless/versions` answers `{ cli, entry, versions }` (`cli` is the CLI's
version, so a host can refuse an old one), `POST /__slideless/snapshot` with
the header `x-slideless: snapshot` saves a version (`201` new, `200`
unchanged), and `GET /__slideless/reload` is the event stream (`reload` on a
file change, `versions` on a new version). The snapshot route refuses a
request without its header or from another origin, so neither a web page nor
the sandboxed deck can save a version.

It serves the deck folder and nothing else: a path is resolved with
`realpath` and re-checked against the root, so a symlink inside the folder
cannot serve a file from elsewhere on the disk; dot-prefixed paths 404
outright; and requests whose `Host` header is not the address the server
bound answer 403, which is what stops a DNS-rebinding page from reading your
deck (and anything else) through the browser.

## References: brand, template

A reference is a deck the workspace keeps to make other decks from, and `brand`
and `template` are its two types: [References](../concepts/references.md) is the
model. The type is one line of the `AGENT.md` frontmatter, and the server reads
it at push. The CLI has one real family, `slideless reference <verb>`, whose
verbs take `--type brand|template` where the type matters, and two shortcut
families, `slideless brand` and `slideless template`, the same verbs with the
type already chosen.

```bash
<<<<<<< HEAD
slideless brand list                             # the brands you can read (* marks the default)
slideless brand pull                             # no name: the workspace default, into .slideless/brand/
slideless brand pull <ref> --into ./ref          # …a named one, written where you say
slideless brand pull <ref> --at 2                # …pinned to a version instead of the latest
slideless brand new ./house-brand --title "Acme brand"   # scaffold a brand folder to fill in
slideless brand push ./house-brand               # push it (refused when AGENT.md names no type)
slideless brand publish <ref>                    # every member of the workspace reads it
slideless brand unpublish <ref>                  # its owner, the admins and its collaborators again
slideless brand default <ref>                    # the workspace's default brand
slideless brand default <ref> --clear            # …no longer the default
slideless brand default --clear                  # clear whichever brand is the default
slideless brand start <ref> ./new-deck           # a deck folder copied from the brand
slideless template list                          # the same eight verbs, with the type preset
slideless template pull                          # the workspace default template
slideless template pull <ref> --into ./ref
slideless template pull <ref> --at 2
slideless template new ./qbr --title "Quarterly business review"
slideless template push ./qbr
slideless template publish <ref>
slideless template unpublish <ref>
slideless template default <ref>
slideless template default <ref> --clear
slideless template default --clear
slideless template start <ref> ./new-deck
slideless template schema get <ref>              # the template's data contract (template only)
slideless template schema set <ref> --file schema.json --sample data.json   # a new template version
slideless reference list --type brand            # the real family: the type is a flag
slideless reference list                         # …or open, every reference of every type
slideless reference pull --type template
slideless reference new ./house-brand --type brand
slideless reference push ./house-brand
slideless reference publish <ref>
slideless reference unpublish <ref>
slideless reference default <ref>
slideless reference start <ref> ./new-deck
slideless push ./deck --brand <ref>@3 --template <ref>   # record what the deck was made from
||||||| d6b2b00
slideless items list [--limit <n>] [--cursor <cursor>]   # id, creation time, name; newest first
slideless items list --all                               # every page, the cursors followed
slideless items list --project <id>                      # only the items in this project
slideless items create --name <name> [--note <note>]     # prints the new id
slideless items create --name <name> --project <id>      # …and puts it in the project (repeatable)
slideless items show <id>                                # name, note, projects, author, timestamps
slideless items update <id> [--name <name>] [--note <note>]   # at least one; --note "" clears the note
slideless items rm <id>                                  # prints what was deleted
=======
slideless items list [--limit <n>] [--cursor <cursor>]   # id, creation time, name; newest first
slideless items list --all                               # every page, the cursors followed
slideless items list --project <project>                 # only the items in this project (its slug or its id)
slideless items create --name <name> [--note <note>]     # prints the new id
slideless items create --name <name> --project <project> # …and puts it in the project (repeatable)
slideless items show <id>                                # name, note, projects, author, timestamps
slideless items update <id> [--name <name>] [--note <note>]   # at least one; --note "" clears the note
slideless items rm <id>                                  # prints what was deleted
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3
```

**`<ref>`** is a reference's id, else its exact title, else the start of its
title without regard to case, as long as one reference matches. A name that
matches several is refused: the error lists the candidates with their ids, and
the command exits non-zero. Every verb also takes `--json`, and `list` pages
like the other listings (`--cursor`, `--limit`, `--all`).

**pull** downloads a reference into `.slideless/<type>/` of the current deck
folder, so the brand an agent reads sits beside the deck it is authoring.
`.slideless` is dot-prefixed on purpose: a push skips every dot-prefixed file
and directory, so a pulled brand can never travel into the deck beside it. With
no `<ref>` the command takes the workspace's default of the type, and a
workspace with no default says so and points at `slideless brand list`. `--at
<version>` pulls an older version, `--into <dir>` writes somewhere else. The
folder gets a `.slideless.json` link file naming the reference's id, the
instance and the type and version that were pulled. That link file is also the
replace rule: a second pull of the same type empties the folder and writes it
again, while a folder that is not empty and carries no such link file is refused
with `is not empty and is not a folder a previous pull wrote. Delete it to pull
there, or pull into another folder (--into).` The download is the same safe
path as `slideless pull`: every manifest path is re-validated locally, each blob
is capped at the size the manifest declares and must hash to the sha256 it
claims before anything is written, and no write follows a symlink. A pull that
fails part way (a blob that does not hash, a dropped connection) removes what it
had written and says so on stderr, so the next pull of that type starts clean;
it removes only what it created: a folder that existed before the pull is
emptied and kept, and a parent folder you made is never touched. Pushing a new version
of the reference from its pulled folder (`slideless brand push .slideless/brand`,
as its owner) keeps the link file's type and moves its version to the one just
pushed, so the deck beside it keeps recording the brand.

**new** scaffolds a folder to fill in: an `AGENT.md` carrying the frontmatter of
the type with every field it has, an `index.html` with one page per layout for a
brand or the skeleton pages for a template, and an empty `assets/` (plus
`assets/fonts/` for a brand). A template also gets its data contract: a
`schema.json` with `version` `"1"` and one string field, `title`, which the cover's
heading binds as `{{title}}`, and a `data.json` sample the schema accepts. The
content is neutral and invented, no real brand and no real client, so every
value is an example to replace. `--title` writes the
title into the frontmatter. The command touches no instance: the type is the
frontmatter's, and the server classifies the deck at the next push.

**push** is `slideless push` with one refusal in front of it. Before a single
byte leaves the machine, the folder must carry an `AGENT.md` whose frontmatter
names a type, and, on a shortcut family, that type: a folder with no `AGENT.md`,
a file with no frontmatter, a frontmatter with no `type:` line, a type the server
does not know, or a brand pushed with `slideless template push` each end with a
sentence saying what is wrong and `Nothing was uploaded.` It takes `--title`,
`--entry`, `--id`, `--new`, `--open` and `--no-open` like an ordinary push. A
reference is named by its frontmatter, not by its folder: with no `--title`, a
push that creates the deck names it after the `title:` line of the `AGENT.md`
frontmatter, quotes stripped, so `<ref>` later resolves by the name the author
wrote. A frontmatter with no `title:` line, or an empty one, falls back to the
folder name as an ordinary push does. A push that adds a version to an existing
reference keeps the deck's title unless `--title` gives a new one. After
the commit, the summary carries a `reference:` line naming the type, the title,
whether the reference is private or published to the workspace, and whether it is
the workspace default; a `warning:` line carries whatever the server found
unusable in the frontmatter, and what the deck lost when a push takes its audience
back to private or drops its default. A push that the instance classified as an
ordinary deck adds `warning: the instance classified this push as an ordinary
deck, not a brand.` A concurrent push is `Someone pushed a new version while this
push was running — rerun to retry on top of it.` Pushing a reference you read but
do not own is refused with `This brand is not yours to push: only its owner (or a
collaborator with a dev grant) pushes a new version, and the instance answers
"not found" to anyone else.`, which points at `slideless brand start`.

**publish** and **unpublish** set the audience: `publish` opens the reference to
every member of the workspace, `unpublish` closes it to its owner, the workspace
admins and its collaborators again. Whoever administers the deck may do it, its
owner or a workspace admin or owner; anyone else gets `Only the owner of "…", or
a workspace admin or owner, changes who reads it.` **default** makes a reference
the workspace's default of its type, which is what `slideless brand pull` with no
name fetches; only a workspace admin or owner sets it. `--clear` removes the
default: with a `<ref>` it clears that reference, with none it clears whichever
reference is the default of the type. The server's refusals arrive as sentences.
A private reference cannot be the default, and the message says to publish it
first. A default reference cannot go private while it is the default, and the
message says to clear the default first. An ordinary deck has no audience and no
default: `"…" is an ordinary deck, not a brand: its AGENT.md frontmatter names no
type. Push it with one first.`

**start** copies a reference's files into a fresh folder, which must be missing
or empty. The `type:` line is removed from the `AGENT.md` and the rest of the
frontmatter is kept, so the deck is not a reference but the agent keeps the
briefing: the title, the description, the fonts, the colours, the pages. No link
file is written, so the first push of that folder creates a deck of its own, and
the command prints the next step, `slideless push --new --brand <id>@<n>`. That
is the difference from pushing a copy of the reference itself: a duplicate on the
server is a reference again, while starting a deck is a local copy that becomes
an ordinary deck.

**schema** exists on the `template` family only. A template can ship the shape of
the data it shows, a `schema.json` at its root with a `data.json` sample beside it,
and become a document factory: [Data-bound templates](../concepts/data-bound-templates.md)
is the model, and [Documents](#documents) below has the commands that use it.
`slideless template schema get <ref>` prints the template's version, the schema's
own `version`, the fields its pages bind (`bindings:`), then the schema and the
sample as JSON. `slideless template schema set <ref> --file schema.json` replaces
the schema and makes a new version of the template with every other file
unchanged; `--sample data.json` replaces the sample in the same version. The
command prints the new template version and schema version. A refusal prints the
instance's sentence and, under it, what it names: one `index.html line 12:
tickets.headline` line per field a page binds that the schema does not describe,
or one `/title: …` line per place the sample does not follow the schema. A schema
whose `version` did not move is refused too, since documents compare versions
when they upgrade.

**Provenance** is what a deck records about the references it was made from.
`slideless push --brand <ref>` and `--template <ref>` record one each, and
`<ref>@n` pins the version instead of the reference's latest; both take the same
`<ref>` forms as everywhere else and are resolved before any upload, so a wrong
name costs nothing. The value is tried whole first, so a reference whose title
ends in `@2` is named as written; only when nothing matches the whole value is
the trailing `@n` read as a version; when both readings name a real reference,
the title wins and a note on stderr says how to pin the other by its id. With
neither flag, a push reads the link
files of `.slideless/brand/` and `.slideless/template/` beside the deck and
records what was pulled there, which makes the ordinary sequence, pull then
author then push, record itself. A reference pulled from another instance is not
recorded, and the push says so on stderr: `Note: the brand in .slideless/brand/
was pulled from <url>, not <url>; it is not recorded on this deck.` A folder
whose link names the other type (a template moved under `.slideless/brand/`) is
not recorded either, with the same kind of note. What is recorded is merged
into `metadata.references`, one entry per type, every other entry and every other
metadata key kept. The push prints the result as a `references:` line, `brand
<id>@<n>, template <id>@<n>`, and `slideless get <id>` shows the same entries as
`made from:`.

## Documents

A document is a deck made from a data-bound template with data: the template's
pages filled from a JSON object, pinned to the template version it was made
from. Every push of data is a new version of the document, and a form answered
in the document lands in its data under `answers`, keyed by the form's name, with
who answered (the share link's label) and when. [Data-bound
templates](../concepts/data-bound-templates.md) is the model.

```bash
slideless document create --from "Lane report" --data lane.json   # a document from a template
slideless document create --from "Lane report" --data lane.json --title "Lane 12" --project atlas
slideless document data get <id>                         # the current data, answers included
slideless document data push <id> --file lane.json       # replace the data
slideless document data push <id> --merge patch.json     # change some keys only
slideless document data versions <id>                    # every version: when, source, by whom, what changed
slideless document answers <id>                          # the forms' answers, one block per form
slideless document answers <id> --clear merge_gate    # clear one form's answer from the data (the responses stay)
slideless document upgrade <id>                          # move to the template's current version
slideless document upgrade <id> --to 4                   # …or to the version you name
slideless document upgrade <id> --merge more.json        # add what the new version requires, then move
slideless document upgrade <id> --file lane.json         # move with this data instead of the current one
slideless document check --from "Lane report" --data lane.json   # validate a file, nothing sent
```

**create** makes the document from the template `--from` names, with the data
in the `--data` file, which holds a JSON object. `--from` takes the same forms as
every `<ref>`: an id, an exact title, or the start of a title. `--title` names
the document (default: the template's title), and `--project <project>`,
repeatable, links it to projects (slug or id) as it is made. The command prints `Document <id> created
from "Lane report" at template version 3`, the title and a `url:` line, the
document's page on the instance.

**data get** prints the document's current data as JSON with a two-space
indent, the `answers` branch included, ready to edit and push back. With
`--json` it prints the instance's whole answer: the data, the document's
version and its template pin (`templateId`, `templateVersion`, `schemaVersion`).

**data push** writes the next version. `--file` replaces the whole object;
`--merge` applies a merge patch: the keys in the file are set, a key set to
`null` is removed, the others stay. Pass exactly one of the two: both or neither
is a usage error, and nothing is sent. The `answers` branch is the instance's to
write: a replace keeps the answers already given, and a file that carries an
`answers` key is refused. The command prints the new version and the keys that
changed (`changed: tickets, title`).

**data versions** lists the document's versions, newest first: the version,
when, where it came from (`create`, `push`, `answer`, `upgrade`), who made it (or
`answered by` the link's label, for an answer), and the keys that changed
(`answers.merge_gate` for an answer). It pages like the other listings
(`--cursor`, `--limit`, `--all`).

**answers** prints one block per answered form: a table of its fields and
values, then who answered and when. A field with several values reads as a
comma-separated list. A document whose forms nobody answered says `No form
answered yet.`

**upgrade** moves the document to a newer version of its template, the
template's current one, or the one `--to <version>` names, and renders the data
again on the new pages. It prints the new pin and the document's new version.
When the data no longer follows the new schema, the upgrade is refused and
nothing moves.

**check** validates a file against a template's schema on your machine, with
the same validator the instance runs: it reads the template's schema, checks
the `--data` file, refuses an `answers` key, and sends nothing. A file that
follows the schema prints `ok: lane.json follows "Lane report" schema 1` and
exits 0; any other file prints one `path: message` line per issue (`/tickets/0:
…`, `(root): …` for the object itself) and exits 1. With `--json` it prints `{
"ok": …, "issues": [{ "path": …, "message": … }] }` and exits the same way, so a
tool can validate before it pushes.

A refusal of `create`, `data push` or `upgrade` prints the instance's sentence
and, when the data does not follow the schema, one `path: message` line per
issue under it:

```
Error: The data does not follow the schema at /tickets/0/id: Property "id" is required.
  /tickets/0/id: Property "id" is required.
```

A file the instance refuses before the schema runs (one that carries `answers`)
prints its reason the same way:

```
Error: Request validation failed
  (root): "answers" is reserved: the forms' answers are written by the server
```

Every command takes `--json` and then prints the instance's answer as it is
(`check`, which asks the instance nothing, prints its own `{ ok, issues }`); a
refusal stays on stderr, `--json` or not.

## Projects

A project is a subgroup of the workspace: a name, its own members with one of
three roles (viewer < editor < manager), the decks linked to it and at most one
brand. [Projects](../concepts/projects.md) is the model — a workspace
membership is not a grant on its decks, and the project is the grant.

A project may have a slug: a short name, unique in the workspace, by which it
is called in commands. Wherever a command takes `<project>` (or
`--project <project>`), it is the project's slug or its id.

```bash
slideless projects list                          # the projects you belong to: id, slug (- when none), role, members, name
slideless projects list --archived all           # …the archived ones too (false | true | all)
slideless projects get <project>                 # one project, with your own role on it
slideless projects create "Atlas" --description "The launch work"
slideless projects create "Atlas" --slug atlas   # …with the slug commands call it by
slideless projects ensure atlas                  # the project of a slug, made from its project team when it is missing
slideless projects create "Atlas" --metadata '{"client":"acme"}'
slideless projects create "Atlas" --slug atlas   # …called `atlas` in commands from then on
slideless projects ensure atlas                  # the project of a slug, created from its team when it is missing
slideless projects update <project> --name "Atlas 2026" --description "…"
slideless projects update <project> --clear-description
<<<<<<< HEAD
slideless projects update <project> --slug atlas-2026   # give it a slug, or change it
slideless projects update <project> --clear-slug        # …or take it away
slideless projects slugs-from-exos               # what giving Exos's projects their slug would change; writes nothing
slideless projects slugs-from-exos --apply       # …and write it (owner or admin)
||||||| d6b2b00
=======
slideless projects update <project> --slug atlas-2026   # give the project a slug, or change it
slideless projects update <project> --clear-slug        # remove the slug
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3
slideless projects update <project> --metadata '{"client":"acme"}'
slideless projects archive <project>             # read-only, out of the default list. Never deleted
slideless projects unarchive <project>           # …and writable again
<<<<<<< HEAD
slideless projects release <project>             # says which team would lose its way in; changes nothing
slideless projects release <project> --yes       # release a project from its team (workspace owner or admin)
||||||| d6b2b00
=======
slideless projects release <project>             # says which team would lose its way in, and changes nothing
slideless projects release <project> --yes       # release a bound project from its team (workspace owner or admin)
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3
slideless projects members list <project>
slideless projects members add <project> ada@acme.co --role editor
slideless projects members add <project> <userId> --role manager
slideless projects members add <project> --team design --role editor   # a team: every member of it holds the role
slideless projects members role <project> <userId> viewer
slideless projects members role <project> design manager --team         # …a team's role
slideless projects members remove <project> <userId>
slideless projects members remove <project> design --team               # take a team off; its people keep their own entries
slideless projects link <project> <deck>         # put a deck in the project
cd deck && slideless projects link <project>     # …no deck: the .slideless.json of this folder
slideless projects unlink <project> <deck>       # take it back out
slideless projects brand <project>               # the project's brand, or nothing
slideless projects brand <project> <ref>         # make that linked brand reference its brand (id, title or title prefix, or a linked folder)
slideless projects brand <project> --clear       # no brand; the deck and its link stay
slideless list --project <project>               # only the decks linked to the project
slideless brand list --project <project>         # …the same filter on the reference listings
slideless push ./deck --project <project>        # push and put the deck in the project
```

**`<project>` is the project's slug or its id**, in every command and every flag
that takes one: `--project atlas` and `--project 8c1d…` say the same thing. The
slug is what [Projects](../concepts/projects.md#the-slug-the-name-commands-use)
describes; `slideless projects list` prints both, `-` where a project has no slug
yet. A project's display name is neither, and is refused before any call: `"Atlas
2026" is neither a project's slug nor its id.` An instance older than the slugs
answers `This instance does not name projects by slug yet`: name the project by
its id there.

**The projects themselves** page like every other listing (`--cursor`,
`--limit`, `--all`) and take `--json`. `list` shows the live projects;
`--archived true` shows the archived ones and `--archived all` both.
`create` makes you the project's first manager and takes `--slug`,
`--description` and `--metadata` (a JSON object of your own, opaque to the
server); `update` takes `--name`, `--slug` or `--clear-slug`, `--description` or
<<<<<<< HEAD
`--clear-description`, and `--metadata`, which replaces the whole object. In a
workspace an Antasphere account site manages, only an owner or an admin writes a
slug by hand, and the slug of a project that belongs to its project team follows
that team.

**`projects ensure <slug>`** answers the project of a slug. When there is none and
the organization has a project team of that slug, it makes the project, for
someone who sits in that team or runs the workspace. `push`, `document create` and
`projects link` run it on their own when they are given a slug, so you rarely need
it. When there is nothing for you it says so in one sentence that does not tell
the reasons apart.

**`projects release <project>`** takes one project back from its team on the
Antasphere account site, for an owner or an admin of the workspace. Without `--yes` it
changes nothing: it names the team, how many people it has and the role it holds.
With `--yes` the team's entry goes and the project's slug is cleared, so nothing binds
it again; the project, its decks and everyone on it in their own name stay. The next
push to that slug by somebody of the team makes a **new, empty** project, and that one
is the team's from then on: giving the first one its slug back is then refused, and the
refusal names the project that holds it. A project Exos made and marked is the
exception: while its mark is there no second project is made, and `projects
slugs-from-exos` offers it its slug again, which binds it again. Take the mark away
(`projects update <project> --metadata '{}'`, which empties the whole metadata: pass
back the other keys it holds, without `exos`) to release it for good. See
[Take a project back from its team](../concepts/projects.md#take-a-project-back-from-its-team).

**`projects slugs-from-exos`** is for an owner or an admin, once: it gives each
project Exos created here the slug Exos already wrote on it
(`metadata.exos.slug`), so that the project answers to it and opens to its project
team. Without `--apply` it only reads, and prints for each project what would
change and which team would become editor of it (and the role it holds there today,
when somebody gave it another one). It leaves alone, and names, a
project with another slug, a slug two projects claim or another project holds, a
value that is no slug, and an archived project. It also leaves alone a project that
somebody outside its project team is on, unless they are an owner or an admin (you, and
those a team of the workspace lists): they
would read what the team puts there, so the line names them and prints the `projects
update` command to run once you know they belong. If the project is not the team's,
archive it: the team's next push then makes its own. For a project that would be given
its slug, the line names who is on it in their own name, the team's people included:
the team's list here is refreshed for a person when they come back, so somebody taken
off the team at the account site can still be on it. `--json` is `{ workspace, applied,
projects, unstamped }`, one row per stamped project with its `status` (`set`,
`already`, `other_slug`, `collision`, `malformed`, `archived`,
`outsiders`), its `team` and `teamRole`, its `conflictsWith`, its `people` (who is on it
in their own name) and its `outsiders`, each with an `email`, and after `--apply` its `written` and `error`. A slug the
instance refuses does not stop the others; the command then exits 1. `archive` takes a project out of the default listing
and makes it read-only; nothing is ever deleted, and `unarchive` brings it back.
||||||| d6b2b00
`create` makes you the project's first manager and takes `--description` and
`--metadata` (a JSON object of your own, opaque to the server); `update` takes
`--name`, `--description` or `--clear-description`, and `--metadata`, which
replaces the whole object. `archive` takes a project out of the default listing
and makes it read-only; nothing is ever deleted, and `unarchive` brings it back.
=======
`--clear-description`, and `--metadata`, which replaces the whole object.
`archive` takes a project out of the default listing and makes it read-only;
nothing is ever deleted, and `unarchive` brings it back.

**A slug** is lowercase letters, digits and single hyphens, 60 characters at
most, and never shaped like an id. A slug another project of the workspace holds
is refused with `Another project of this workspace already has that slug.` In a
workspace managed by the Antasphere account site, only an owner or an admin
writes a slug by hand; a member is told to run `projects ensure <slug>`.

**`ensure <slug>`** answers the project of a slug. When there is none, it
creates one from the project team of that name on the Antasphere account site,
for a member of that team or an owner or an admin, since this tool allows it.
The project then holds no entry of yours: its people are its team's. Anything
else is one sentence: `No project "<slug>" for you here.`, with the three
reasons it may have. See [the project's team](../concepts/projects.md#the-projects-team).

**`release <project>`** takes a project back from its team on the Antasphere
account site, for a workspace owner or admin. Without `--yes` it changes
nothing: it names the team, its members count and the role it holds, and asks
you to run it again with `--yes`. With `--yes` the team's entry is dropped and
the project's slug cleared, so nothing binds it again; the project and its
content stay, and `projects update <project> --slug <slug>` binds it again.
When the tool creates projects on demand, the slug may be taken by a new project
the next time a person of that team asks for it; the refusal then names the
project that holds it. A project bound to no team is one sentence: `This project is bound to no team, so
there is nothing to release.`
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3

**Members** come from the workspace's own roster, named by email (anything with
an `@`) or by user id. `add` takes a required `--role viewer|editor|manager`.
A manager removes anyone; anyone removes themselves. A stranger's address is
`No active member of this workspace matches — check the user id or email. Only a
member of the workspace can join a project.`, and a per-deck guest is refused
with `That person is a guest of the workspace, and a guest cannot be a project
member. Invite them as a workspace member first.`

**A team is a member too.** `add --team <team>` (a slug or an id, in place of
the person) puts one of the workspace's [teams](#teams) on the project with the
role, and every member of the team holds it; `role` and `remove` take `--team`
to name a team as their second argument. `members list` prints a `person` or
`team` column first, then the user id or the team's slug. A person's role on
the project is the highest of their own entry and their teams' entries.

<<<<<<< HEAD
**link / unlink** are the deck's side. Linking widens who reads the deck, so it
is the deck administrator's act — its owner, or a workspace admin or owner —
with editor or more on the project; unlinking is theirs or a project manager's.
The deck is named by id, or by a folder whose `.slideless.json` names it, or by
nothing at all, in which case the current folder's link file is read (the same
file `push`, `open` and `pull` use). Both print the projects the deck is in
afterwards, and `--json` is the deck payload verbatim.
||||||| d6b2b00
**link / unlink** are the item's side. Both change what the project holds, so
both ask the editor role or more on a live project, and a project you cannot
read answers the same to both: `No such project, or it is not yours to read.`
Both print the projects the item is in afterwards, and `--json` is the item
payload verbatim.
=======
**The project's own team.** A project bound to its team on the Antasphere
account site lists that team as a member marked as the project's own team. Its
role and its entry are not changed here: `role` and `remove` on it are refused
with `That team is the project's own team: its entry and its role come from the
Antasphere account site and are not changed here.`, and so is a new slug for the
project, which follows its team's.

**link / unlink** are the item's side. Both change what the project holds, so
both ask the editor role or more on a live project, and a project you cannot
read answers the same to both: `No such project, or it is not yours to read.`
Both print the projects the item is in afterwards, and `--json` is the item
payload verbatim.
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3

<<<<<<< HEAD
**brand** reads, sets and clears the project's brand: with no `<deck>` it prints
the brand deck's title, id and version (`--json` is `{ brand }`, `{ "brand":
null }` when there is none); with one, named like every reference ref (its id, its
title or the start of its title, or a folder a push linked), it makes that deck the brand, and
`--clear` removes it. The deck must be a brand reference already linked to the
project, so the two refusals are `That deck is not in this project. Link it
first (slideless projects link <project> <deck>).` and `That deck is not a brand
reference: its AGENT.md frontmatter names no type: brand. Push it as a brand
first (slideless brand push).` Only a project manager changes it.

**`--project <project>`** filters the deck listings: `slideless list --project` keeps
the decks linked to it, and `slideless brand list --project` / `template list` /
`reference list` do the same for the references. A project you cannot read
answers the same way the project itself does, so the filter refuses with `No
project "atlas" for you here.` (or `No such project, or it is not yours to read.`
for an id) rather than an empty page.

**`slideless push --project <project>`** is repeatable. Given a slug whose project
does not exist here yet, it makes the project when you sit in the project team of
that slug, and the deck is its first. The two branches differ on purpose. On a **new deck** the projects ride in the commit itself: one
transaction, and a project that does not qualify refuses the whole push, so a
new deck is never half-placed. The project of a slug is made after the kind, the
file cap and every id have been checked, and before the upload. What only the server
judges can still refuse the push after that (the title, the deck's `schema.json`,
another slug that names nothing for you): the project then stays, empty, for the next
push. On an **existing deck** (the folder's
`.slideless.json` names one) the version is committed first and each project is
linked after it, one call each: the push stays a success, the summary's
`projects:` line names what the deck is in, and a project that refused prints its
sentence on stderr under `project <project>:` without touching the others. `--json`
carries the same as `projectLinks`, one `{ project, projectId, linked, error? }`
per project: `project` is what you typed, `projectId` its id (what you typed again
when nothing resolved it). A slug and the id of one project are one link
and one row, under the name typed first.
||||||| d6b2b00
**`--project <id>`** on `items list` keeps the items linked to the project. A
project you cannot read answers the same way the project itself does, so the
filter refuses with `No such project, or it is not yours to read.` rather than
an empty page. On `items create` it is repeatable, and the links ride in the
create itself: one transaction, and a project that does not qualify refuses the
whole create, so an item is never half-placed.
=======
**`--project <project>`** (a slug or an id) on `items list` keeps the items linked to the project. A
project you cannot read answers the same way the project itself does, so the
filter refuses with `No such project, or it is not yours to read.` rather than
an empty page. On `items create` it is repeatable, and the links ride in the
create itself: one transaction, and a project that does not qualify refuses the
whole create, so an item is never half-placed.
>>>>>>> 739bd4b7b5841036e05072903bac1ce3de0632d3

The refusals every project verb shares read as sentences: `No such project, or it
is not yours to read. (A project you are not a member of answers the same way:
its existence is not probeable.)`, `You need the manager role on this project to
do that.`, `This project is archived and read-only. Unarchive it first to change
it.`, and `You are a guest of this workspace, and guests do not take part in
projects.`

## Teams

A team is a named group of the workspace's people, which a project can take as a
member. Every member of the workspace reads the teams; an owner or an admin
shapes them. On a workspace managed by the Antasphere account site, the teams are
read here and managed there.

```bash
slideless teams list                             # every team: slug, name, members, yours, created
slideless teams get <team>                       # one team (<team> is a slug or an id); `project: <key>` for a project's team
slideless teams create "Design"                  # the slug is made from the name…
slideless teams create "Design" --slug design    # …or given
slideless teams rename <team> --name "Design Ops" --slug design-ops
slideless teams delete <team> --yes              # the people stay in the workspace
slideless teams members <team>                   # every member of the team
slideless teams add <team> ada@acme.co           # seat a member of the workspace, by email or user id
slideless teams remove <team> <userId>           # unseat them (an email works too)
```

`list` and `members` read every page, and every verb takes `--json` (the API
answer verbatim). A team from the Antasphere account site is marked
`(Antasphere)` in `list`. The refusals read as sentences: `Only an owner or an
admin manages teams.`, `Teams of this workspace are managed on the Antasphere
account site: <link>`, `A team of this workspace already uses the slug
"design".`, and `ada@acme.co is already in this team.`

## Demo links

On a self-hosted instance whose operator turned demo sign-in on
(`DEMO_SIGN_IN`, [Demo links](../self-hosting/demo-links.md)), an owner makes a
link that signs one member in without a password, for a demonstration.

```bash
export SLIDELESS_OWNER_EMAIL=owner@example.com
read -rs SLIDELESS_OWNER_PASSWORD && export SLIDELESS_OWNER_PASSWORD
slideless demo link --email ada@example.com                         # one link, a day, landing on /
slideless demo link --email ada@example.com --path /decks --path /settings --hours 2
slideless demo link --email ada@example.com --email bob@example.com  # one sign-in, one pass each
slideless demo link --email ada@example.com --minutes 30 --json     # { passes: [{ pass, links: [{ path, url }] }], refused: [] }
slideless demo list                                                 # the passes, newest first
slideless demo revoke <id>                                          # and the sessions it opened
pass show demo-owner | slideless demo list --owner-email owner@example.com --owner-password-stdin
```

**These commands never use an API key.** The instance refuses every machine
credential on its demo routes, so each command signs in as the owner for its
own length and signs out when it ends, whatever happened. The owner's address
is `--owner-email` or `SLIDELESS_OWNER_EMAIL`; the password is
`SLIDELESS_OWNER_PASSWORD` or, with `--owner-password-stdin`, the first line of
stdin. There is no password flag (a password on a command line lands in the
shell history), and nothing (address, password, session) is written to the
profile. The instance comes from the usual `--api-url` / `SLIDELESS_URL` /
profile, and `--workspace` selects the workspace as for every command. An owner
with a second factor is refused: mint that owner's links from the dashboard.

**`demo link`** mints ONE pass per member `--email` names (repeatable: several
members cost one sign-in) and prints, for each, one link per `--path`
(repeatable), all opening that member's pass; the first `--path` is the pass's
own page, and with none it is `/`. A member the instance refuses does not stop
the others: the command names who was refused and why, and exits 1. Each page must be a path on the
instance (one leading `/`, no `#`, no space), checked before any sign-in.
`--hours <n>` or `--minutes <n>` sets the lifetime (a day by default, a week at
most; not both). The human output is the person, the expiry, then the links one
per line; `--json` is `{ passes: [{ pass, links: [{ path, url }] }], refused:
[{ email, code, message }] }`, and the links are the only place the secret ever
appears. Keep them like a password until they expire.

The instance allows three sign-ins per ten seconds from one address. A script
that runs several demo commands in a row meets that limit: the command waits
it out (a few seconds, three times at most) and says so on stderr. Name every
member on ONE `demo link` to sign in once.

**`demo list`** prints each pass's id, the person's address, the page, the
expiry, the revocation, the last use and the number of uses (`--json`:
`{ passes }`). **`demo revoke <id>`** revokes a pass and ends every session it
opened (`--json`: the pass).

The refusals are the instance's own sentences: no member of the workspace holds
that address, a link cannot open another owner's account, the address is not a
demonstration address (a reserved example or test domain, or one in
`DEMO_SIGN_IN_EMAIL_DOMAINS`), the account has a second factor, the person is a
guest or belongs to another workspace, or the page is not a path on this
instance. On an instance where the switch is off, and on the cloud edition,
every demo command says: `Demo sign-in is off on this instance (DEMO_SIGN_IN), or
this is the cloud edition, where demo links are minted at the Antasphere hub.`

## Share

A share link is a secret URL made on top of the deck, public to whoever holds
it, following the latest version or pinned to one, with its own switches,
expiry, password and counts: [Share links](../concepts/links.md) is the model,
[Versions](../concepts/versions.md) the latest-or-pinned story.

```bash
slideless share <id> --name "Alice"                       # prints the /v/{secret} URL — shown ONCE
                                                          # (omit --name and the link is labelled "cli":
                                                          # name every recipient, the label is the audit).
                                                          # A NAMED link remembers its recipient's form
                                                          # answers: reopening it brings them back, every
                                                          # submit updates them; whoever holds it can read
                                                          # and change them — never post such a link.
slideless share <id> --name "Alice" --no-remember         # a named link whose every submit is a fresh
                                                          # response (a link a team will pass around)
slideless share <id> --remember                           # make the unnamed "cli" link remember too
                                                          # (unnamed = fresh responses by default)
slideless share <id> --to-version 2 --annotator \
                     --expires 2026-12-31T23:59:59Z --password hunter22
slideless share <id> --annotator --badge-position top-left  # move the notes button (8 slots;
                                                            # remembered as the deck default)
slideless share <id> --no-forms                           # viewers of this link cannot submit the
                                                          # deck's embedded forms (default: they can;
                                                          # also on share-email)
slideless share <id> --no-download                        # viewers of this link cannot download the
                                                          # version's attachments (default: they can;
                                                          # also on share-email)
slideless share <id> --no-bar                             # a bare deck: no recipient bar (title, version,
                                                          # downloads) over it (default: shown; also on
                                                          # share-email; never inside embeds anyway)
slideless share <id> --no-uploads                         # viewers of this link cannot upload files into
                                                          # the deck's form file fields; the rest of the
                                                          # form still submits (default: they can; also
                                                          # on share-email)
slideless share <id> --no-pdf                             # viewers of this link get no Export PDF action
                                                          # in the bar (default: they can print the deck
                                                          # to PDF from their browser; also on share-email)
slideless share <id> --embed                              # also print the website embed snippets
slideless share <id> --embed --placement pricing-footer   # bake a per-spot analytics label in
slideless unshare <id> --token <tokenId>                  # revoke one link
slideless unshare <id>                                    # revoke ALL active links
slideless share-email <id> --to a@x.com b@x.com [--message "…"]  # one personal token per address, emailed;
                                                          # takes every share flag (--to-version, --annotator,
                                                          # --no-forms, --no-download, --no-bar, --no-uploads,
                                                          # --no-pdf, --no-remember,
                                                          # --badge-position, --expires, --password,
                                                          # --password-stdin) except --embed and --placement;
                                                          # each link remembers its recipient's answers
slideless pin <id> <tokenId> --to-version 1               # freeze a recipient on v1
slideless pin <id> <tokenId> --latest                     # follow the latest again
slideless tokens <id> [--all]                             # list links + access stats (opens, last opened,
                                                          # downloads or "no downloads", agent reads,
                                                          # "no forms", "no uploads", "no pdf",
                                                          # "remembers answers")
slideless uploads <id> <tokenId> [--on|--off]             # show or switch file uploads on an EXISTING
                                                          # link (a link minted before file fields
                                                          # existed has them off)
slideless pdf <id> <tokenId> [--on|--off]                 # show or switch the Export PDF action on an
                                                          # EXISTING link (a link minted before the
                                                          # switch existed has it off)
slideless views <id> [tokenId] [--all]                    # per-view events of one link: when, referring
                                                          # site, ?p= label, browser family (no IPs, no
                                                          # full URLs — never stored)
slideless responses <id> [--form name] [--link tokenId] \
                    [--source link|embed] [--placement label] \
                    [--since ISO] [--all] [--json|--csv]  # what viewers submitted through the deck's
                                                          # embedded forms, newest first; --since reads
                                                          # activity (created OR edited)
slideless response <id> <responseId>                      # one response with its edit history: every
                                                          # kept revision, newest first; lists the files
                                                          # it holds (field, name, size, id)
slideless response-files <id> [--form name] [--link tokenId] \
                    [--source link|embed] [--placement label] \
                    [--since ISO] [--out ./dir]           # download every file respondents uploaded into
                                                          # the deck's form file fields, as
                                                          # <dir>/<form>/<response>/<field>/<name>
                                                          # (default dir ./form-files-<deck id head>)
slideless response-files <id> <responseId> [--out ./dir]  # one response's files, as <dir>/<field>/<name>
                                                          # (default dir ./response-files-<response id head>)
slideless response-files <id> [responseId] --zip [path]   # the same files as ONE zip streamed from the
                                                          # server (default: the server's file name, in
                                                          # the current directory)
slideless notify <id> [--on|--off]                        # show or switch the owner mails on this deck
                                                          # (a mail on a new response, another on an edit;
                                                          # on by default; forms stay on when off)
```

Secrets are stored hash-only server-side: the URL printed at creation is
never retrievable again (`share-email` mints and mails a fresh secret per
send).

**Embedding from the CLI**: `share --json` always carries an `embed` object
(`{ script, iframe, embedJsUrl }`) alongside the token and URL, so an agent
that both manages decks and builds websites mints the link and pastes the
snippet in one step — no second command, nothing to assemble by hand. In
human output, `--embed` prints the same two snippets. Both come from the
same builder as the dashboard's copy dialog (identical sandbox attributes);
`--placement <label>` bakes a per-spot analytics label into them (it shows
up per view in `slideless views`). Details: the Embedding page under
Sharing & review.

`tokens` lists every link of the deck, the dashboard's own preview links
included: rows named `Dashboard preview` that expire within the hour and
count nothing; the dashboard hides them, the CLI and the API do not. The human table has no column for the
bar: `--json` carries `showBar` on every token, which is how a bare link is told apart from the
others. Access stats count entry loads only, de-duplicated per browser within a short window (`VIEW_DEDUPE_WINDOW_MINUTES`, default 10 min) — so one human
open is one count, while cookie-less fetches of the deck's HTML (`?raw`, a script asking for
`text/html`) count each time. A fetch that does not ask for HTML (plain curl, an agent) gets the
link's index instead and counts as an **agent read**, never as an open: the `agent reads` column
([Share links, read by agents](share-links-for-agents.md)).
"Last opened" is the last counted open. The downloads column is the link's
`downloadCount` (one per attachment taken through the link, one per zip,
never a view) when the link allows downloads, and `no downloads` when it was
minted with `--no-download` (`canDownload: false`; the deck still opens, the
file URLs answer 404). `--json` carries both fields on every token.

**Collecting form responses**: `slideless responses` with no filters prints
the summary first (responses per form × link × source × placement, with the
latest activity), then the most recent rows. Filters narrow the row listing:
`--form` to one named form, `--link` to one share link (token id or link
name, never a share URL: secrets are hash-only server-side and cannot be
resolved back to a token), `--source link|embed` and `--placement <label>`
to one distribution spot, `--since <ISO datetime>` to a time window (a
response created OR edited at or after it — an edit is activity, so an
edited answer resurfaces). `--all`
follows pagination, `--json` prints the wire shape for agents, and `--csv`
writes a spreadsheet-safe CSV (cells are guarded against formula injection)
built client-side from the same rows. Links minted with `--no-forms` refuse
submissions (`403 forms_disabled`); everything else about them works
unchanged. Every edit is kept as a revision:
`slideless response <id> <responseId>` prints the current answer and every
kept revision (at most
100 per response; the first and the latest 99 always survive), each with the
link and the moment it was written through. `slideless notify <id> --off`
silences the owner mails (one on a new response, a different one on an edit,
never carrying the answers, at most one per deck per ten minutes) without
touching forms. Details: the Forms page under Sharing & review.

**Files uploaded through a form**: a form can carry a file field, and what
respondents upload is attached to their response. `responses` shows a files
count per row, `--csv` adds one column per file field met in the exported
rows, named `<field> (files)` and holding that field's file names joined
with `; ` (guarded like every other cell), and `--json` carries `files` on
every response (`id`, `field`, `name`, `contentType`, `sizeBytes`, `sha256`).
`response` lists the current files and, in the history, the names each
revision held (`-` on a revision from before file fields existed).

`slideless response-files <id>` brings the bytes to disk. Without a
`responseId` it takes every file of the deck's responses, narrowed by
`--form`, `--link`, `--source`, `--placement` and `--since` exactly as
`responses` reads them; with one
it takes that response's files (the filters are refused there). Two modes:

- **A folder** (the default, `--out <dir>`): one download per file, laid out
  as `<dir>/<form>/<response>/<field>/<name>` where `<response>` is when the
  response was first sent plus the head of its id (`20260914-2000-7f3a9c1e`),
  or `<dir>/<field>/<name>` for one response. File and field names are the
  respondent's raw input, so no name is ever used as a path: each segment is
  reduced to one plain name (separators resolved to the basename, control
  characters dropped, a leading dot replaced by `_`, so `../../x` is written
  as `x` and `.env` as `_env`), two files with the same name in one field
  become `name.ext` and `name (2).ext`, and every write is contained in
  `<dir>` (symlinks refused, mode forced to 0644). Each download is capped at
  the size the response declares and its sha256 is verified before the file
  is kept; a mismatch stops the command with an error and exit code 1. The
  human output prints the path written for each file, with the name as sent
  when the two differ.
- **One zip** (`--zip [path]`): the server builds the archive
  (`<form>/<response>/<field>/<file>`, or `<field>/<file>` for one response)
  and the CLI streams it to disk without buffering it. Without a path, the
  file takes the server's name (`<deck-title>-form-files.zip`), reduced to a
  plain file name and written in the current directory; a path you type is
  used verbatim. `--out` and `--zip` cannot be combined.

Nothing to download is not an error: the command says so and exits 0, in both
modes (the zip routes answer `404 no_files`, which the CLI reads as the same
empty result). `--json` prints a summary instead of the table: in folder mode
`{ mode: "folder", path, files: [{ responseId, formName, fileId, field, name,
sizeBytes, sha256, path }], totalBytes }` (`path` is `null` and `files` empty
when there was nothing), in zip mode `{ mode: "zip", path, sizeBytes }`.

Uploads are a per-link switch, like forms and downloads: a new link has them
on, `share --no-uploads` mints one without, and
`slideless uploads <id> <tokenId> --on` turns them on for a link minted
before file fields existed (those stay off until their owner says otherwise;
a link already in circulation never gains a public write capability by
itself). Without a flag `uploads` prints the current state. An upload rides a
form submit, so the switch does nothing on a link minted with `--no-forms`.

## Collaborators

```bash
slideless invite   <id> --email dev@example.com    # per-deck dev grant; prints the claim link
slideless uninvite <id> <collaboratorId>           # revoke the grant
```

## Decks, files, export

```bash
slideless list [--all]        # presentations, newest first
slideless get <id>            # one deck: title, kind, version, agent doc, metadata keys, the
                              # reference line (the type, its audience, the workspace default) and
                              # the made-from line (the references the deck was made from)
slideless meta <id>           # print the deck's metadata object (JSON)
slideless meta <id> --set client=Acme --set priority=3   # merge keys (values parse as JSON when valid)
slideless meta <id> --unset priority                     # remove a key
slideless meta <id> --replace '{"stage":"final"}'        # replace the WHOLE object
slideless agent-doc [id] [--at <version>] [--out <file>] # print the bundle's AGENT.md briefing
slideless versions <id> [--all]  # version history, newest first (numbers line up with pull --at);
                                 # rows carry the flags and sizes, not the manifest: one version's
                                 # manifest and attachments are GET /api/v1/presentations/{id}/versions/{n}
                                 # or the MCP tool slideless_get_version
slideless delete <id>         # soft delete (links stop resolving)
slideless instance            # public discovery — no key needed
slideless workspaces          # your workspaces: id, role, name, organization id; * = the one the commands run in,
                              # (default) = the server's
slideless workspace default <id or name>   # self-hosted: choose the server's default, for every key and session of yours
slideless workspace default --clear        # remove the choice: the workspace you joined first is the default again
slideless files list [--all]
slideless files upload <path> [--name <stored name>] [--content-type <type>]
slideless files rm <id>
slideless files download <id> [--dir ./here]  # writes the stored name (basename only) into --dir
slideless files download <id> --out ./exact/path.bin   # …or a path you choose, verbatim
slideless export [-o file]    # workspace zip (key needs the opt-in data:export scope)
```

## Webhooks

A webhook is a URL the workspace registers to be told, by a signed `POST`, when something happens:
a version pushed, a link opened, a form answered. [Webhooks](../concepts/webhooks.md) is the model,
[Webhook events](../reference/webhook-events.md) the event types, and
[Webhook signatures](../security/webhook-signatures.md) how a receiver checks a delivery.

```bash
slideless webhooks events                       # the catalog: every event type, its subjects, what it means
slideless webhooks list                         # the workspace's endpoints (every page)
slideless webhooks create https://hooks.example.com/slideless --event form.response_submitted --filter deck=<id>
slideless webhooks create https://hooks.example.com/all --event 'deck.*' --event share_link.viewed \
  --description "CRM sync" --filter project=<projectId> --filter project=<otherProjectId>
slideless webhooks create https://hooks.example.com/later --event '*' --disabled   # registered switched off
slideless webhooks get <id>                     # one endpoint: events, filters, failures, last delivery
slideless webhooks update <id> --endpoint-url https://hooks.example.com/v2
slideless webhooks update <id> --event deck.created --event deck.deleted   # replaces the events
slideless webhooks update <id> --filter link=<linkId>                       # replaces the filters
slideless webhooks update <id> --clear-filters --description "Everything"
slideless webhooks update <id> --disable        # pause it; --enable switches it back on
slideless webhooks test <id>                    # a signed webhook.ping now; exit 1 when not delivered
slideless webhooks rotate-secret <id>           # a new secret, printed once; the old one signs 24 h more
slideless webhooks deliveries <id>              # one page of deliveries, newest first
slideless webhooks deliveries <id> --status held --limit 20
slideless webhooks deliveries <id> --cursor <cursor>   # the next page, as the previous one printed it
slideless webhooks delivery <id> <deliveryId>   # one delivery (--json: the payload as sent)
slideless webhooks redeliver <id> <deliveryId>  # the same event again, same event id, as a new delivery
slideless webhooks delete <id>                  # the endpoint and its delivery history
```

**Who.** An owner or an admin manages the webhooks; every member reads the catalog
(`webhooks events`). The key `slideless login` makes carries the `webhooks:manage` scope these
commands need; a key from the API keys page needs it among its scopes. A refusal reads as a
sentence: `Only an owner or an admin manages webhooks.`, `This key cannot manage webhooks: create
one with the webhooks:manage scope on the API keys page.`

**create** takes the URL as its argument and at least one `--event`: an exact type
(`form.response_submitted`), a family (`deck.*`) or everything (`*`), repeatable; quote the ones
with a `*` so the shell leaves them alone. `--filter <subject>=<id>` narrows the endpoint to a
`deck`, a `project` or a `link`, repeatable: several ids on the same subject match any of them,
different subjects must all match. `--description` is a note for the people who manage it, and
`--disabled` registers it switched off. The answer prints the signing secret (`whsec_…`) **once**:
store it then, it is never shown again.

**update** changes only what is passed. The endpoint's address is `--endpoint-url` here (the
program's own `--url` names the instance), `--event` and `--filter` replace the whole list,
`--clear-filters` removes every filter, and `--enable` / `--disable` switch it on and off. Switching
on an endpoint the instance switched off after repeated failures clears its failure count.

**test** sends a signed `webhook.ping` at once and prints the outcome (`Ping delivered, HTTP 204`);
when the ping was not delivered, the command exits 1, so a script can gate on it. **rotate-secret**
prints the new secret once and the date until which the previous one keeps signing.

**deliveries** lists one page of an endpoint's deliveries, newest first: `--status` keeps one of
`pending`, `delivered`, `failed`, `held`, `--limit` sets the page size (1 to 100, 50 by default),
and `--cursor` resumes from the `More: --cursor …` line the previous page printed. **delivery**
shows one, and **redeliver** queues its event again as a new delivery with the same event id, which
is the receiver's dedupe key.

Every command takes `--json`: the API's answer verbatim, the secret included on `create` and
`rotate-secret`.

## Connections

A connection is a source the workspace is linked to: a service that posts signed deliveries to
Slideless at a receiving URL (an inbound source), a service Slideless reads with a key the workspace
holds (a key source), or both. The tool's code declares which sources exist and `connections list`
names them; Settings › Connections shows the same sources, one card each.
[Connections](../concepts/connections.md) is the model.

```bash
slideless connections list                      # every declared source and its state in the workspace
slideless connections show <source>             # one source: its URL and secret state, its fields, its last delivery
slideless connections connect <source>          # the receiving URL, printed once, alone on stdout
slideless connections connect <source> --rotate # a new URL: the previous one stops working at once
slideless connections connect <sibling>         # a sibling tool of this hub: connected as you, nothing to copy
slideless connections secret <source> --stdin   # the signing secret or the key, from the first line of stdin
slideless connections secret <source> --secret-file ./secret.txt   # or from the first line of a file
slideless connections fields <source> --set folder=Sales --set inbox=a@example.com --set inbox=b@example.com
slideless connections fields <source> --clear folder
slideless connections test <source>             # check it now; exit 1 when it fails
slideless connections deliveries <source>       # one page of the delivery log, newest first
slideless connections deliveries <source> --limit 20 --cursor <cursor>   # the next page, as the previous one printed it
slideless connections deliveries <source> --all # every page
slideless connections disconnect <source> --yes # its secret, its receiving URL and its delivery log go
slideless connections disconnect <sibling> --yes --local   # a sibling: this side only, its endpoint stays there
```

**Who.** Every member of the workspace reads the connections (`list`, `show`, `deliveries`); a guest
is refused. Making or rotating the receiving URL, setting the secret, storing the fields, testing and
disconnecting are an owner's or an admin's acts. A key reads the connections with the
`presentations:read` scope and changes them with `webhooks:manage` (the scope of the webhooks: a
connection is a credential of the workspace); the key `slideless login` makes carries both. A
session opened by a demo link changes nothing. A refusal reads as a sentence: `Only an owner or an
admin changes connections.`, `This key cannot change connections: create one with the
webhooks:manage scope on the API keys page.`

**connect** makes the receiving URL of an inbound source and prints it once, alone on standard output
(what to do next goes to standard error), so a script can capture it; only its fingerprint is kept.
A source that already has a URL keeps it unless `--rotate` is passed, and a rotated URL stops working
at once. A source that is a sibling tool of this hub (another tool of the same Antasphere hub, Meet
for one) is connected as you instead: Slideless registers its receiving URL on the sibling and stores
the signing secret the sibling answers, and nothing is printed to copy; running it again replaces the
endpoint, the URL and the secret together. An instance that is not on a hub connects a sibling by
hand, like any other source.

**secret** sets the source's signing secret (an inbound source, once its URL is made) or its key (a
key source), read from the first line of standard input (`--stdin`) or of a file (`--secret-file
<path>`): exactly one of the two, never an argument, which every process on the machine can read and
the shell history keeps. A Standard Webhooks secret is `whsec_` followed by base64; a key source that
declares a probe checks the key against the service first, and a key the service refuses is not
stored. The secret is stored sealed and never shown again.

**fields** stores the values of the fields the source declares (a folder, the inboxes to read):
`--set <key>=<value>` sets one, the same key repeated makes a list, `--clear <key>` empties one, and a
field not named keeps its value.

**test** checks the connection now and prints `ok: …` or `failed: …`: a key source is checked against
the service with the stored key, an inbound source must have its URL made and its secret readable.
A failed test exits 1, so a script can gate on it.

**deliveries** lists one page of the source's delivery log, newest first: when each came, its type,
its outcome (`processed`, `ignored` or `failed`) and its detail. `--limit` sets the page size (1 to
100, 50 by default), `--cursor` resumes from the `More: --cursor …` line the previous page printed,
and `--all` reads every page.

**disconnect** deletes the source's secret, its receiving URL and its delivery log in the workspace,
and needs `--yes`. For a sibling source it deletes the endpoint on the sibling first; `--local` drops
the connection on this side only and leaves the endpoint there, for a sibling out of reach.

Every command takes `--json`: the API's answer verbatim, the receiving URL included on `connect`,
never the secret.

## Paging

Every listing command (`list`, `versions`, `tokens`, `views`, `responses`,
`files list`) answers one page at a time, newest first: `--limit <n>` sets the
page size (1 to 100), `--cursor <cursor>` resumes from the `nextCursor` a
previous page printed, and `--all` follows the cursors until every page is
fetched.

## Shell completion

```bash
eval "$(slideless completion bash)"     # or zsh
slideless completion fish | source      # fish
```

## Machine use

Add `--json` to any command except `files download` for the wire shape; every error prints to stderr
and exits non-zero: 1 for a usage or wire error, 3 when Antasphere refuses you (its own sentence
is printed). On the cloud, the key variable is not needed once `slideless login` has run. Typical
agent loop on a self-hosted instance:

```bash
export SLIDELESS_URL=https://slides.example.com
export SLIDELESS_API_KEY=slk_…
id=$(slideless push ./deck --json | jq -r .presentation.id)   # .url is the deck's own page
url=$(slideless share "$id" --name ci --json | jq -r .url)      # a recipient link, when one is needed
```

A `--json` push never opens a browser; hand `.url` (the deck's page on the
instance, behind the owner's session) to the person, and mint a share link
only when a recipient needs one.

## Server endpoints behind `login`

The self-hosted email code of `slideless login` rides
`POST /api/v1/cli/auth/request` and `POST /api/v1/cli/auth/complete`. They are
public pre-auth endpoints (like `/setup`), riding the better-auth email-OTP
plugin with `disableSignUp` — an unknown email gets a generic success and no
mail (no account enumeration, no account creation), codes are attempt-limited
(3) and both endpoints sit behind the instance's OTP/login rate walls. The
key is returned exactly once; the flow's throwaway session is deleted
server-side. Without an email driver both answer `400 otp_unavailable`; on
the cloud edition both answer `403 cli_otp_disabled` (hub-only login: there
`slideless login` signs in through the Antasphere account instead).
`DELETE /api/v1/cli/auth/key` is the `logout` counterpart on both editions: an
authenticated route where the presenting API key revokes exactly ITSELF
(machine-allowed under `presentations:write` in the fail-closed scope
allowlist; sessions are refused — the dashboard is their key surface).
