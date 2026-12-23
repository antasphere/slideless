# The Slideless CLI

`slideless` is the typed command-line client for a Slideless instance. It
signs in with your Antasphere account on the cloud, or with an email code or a
key on a self-hosted instance, picks
a workspace, manages the workspace's items, projects and files and exports the
workspace. What
each release added is the Changelog page of the docs site, generated from the
repository's release tags; this page describes the current CLI.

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

## Configuration: profiles, flags, environment

Config lives in the **shared Antasphere CLI config home** (provided by
`@antasphere/cli-core` — one home for the whole tool family), under the
`slideless` namespace: `$XDG_CONFIG_HOME/antasphere/tools/slideless.json`
(default `~/.config/antasphere/tools/slideless.json`), directories `0700`,
file `0600`:

```json
{
  "activeProfile": "cloud",
  "profiles": {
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
    },
    "slideless.example.com": {
      "apiKey": "slk_…",
      "baseUrl": "https://slideless.example.com",
      "email": "ada@example.com"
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
`--api-url https://slideless.example.com` selects the profile of that instance,
or makes one named for its host (`slideless.example.com`; a local instance on
port 3000 gets `localhost:3000`). There is one profile per instance, and
`slideless profiles add`, `profiles rename` and `profiles remove` manage them
([Profiles: one per instance](#profiles-one-per-instance), below).
`slideless use <profile>` switches the default profile; `slideless login`
never moves it, except on a machine that has none yet. `slideless profiles`
lists them: the default mark, the name, the instance, who signs each in and
through what, and the CLI version the instance speaks (never any part of a
key):

```
   PROFILE               SITE                             SIGN-IN                                                       SITE CLI
*  cloud                 https://slideless.antasphere.com  signed in: ada@example.com at https://account.antasphere.com  1.0.0
   slideless.example.com  https://slideless.example.com     signed in with its own key                                    1.0.0
   old                   https://old.example.com          needs a sign-in: slideless --profile old login --hub <hub>     -

This CLI 1.0.0 on a-host-name.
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
names.

### The three shapes of a profile

- **The cloud profile**, `cloud`: implicit, there before anything is saved,
  at `https://slideless.antasphere.com`. It signs in with your Antasphere
  account (`slideless login`), and holds the keys that login was exchanged for.
- **A self-hosted profile**, named for its host (`slideless.example.com`):
  made the first time a command names the instance with `--api-url`. It holds
  the instance's own `slk_` key, minted by an email code (`slideless login`) or
  pasted (`--api-key`, `--api-key-stdin`).
- **A local profile**, `localhost:3000`: a checkout's own instance, run on
  your machine. It is a self-hosted profile like any other and takes the same
  key shapes: an email code when the instance delivers mail, else a pasted key.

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

**Keeping secrets out of `argv`**: a value passed as `--api-key slk_…` is
visible to every process on the machine (`ps`) and lands in the shell
history. Two alternatives do not touch the command line: `--api-key-stdin` reads the key from the first line of stdin
(`pass show slideless | slideless --api-key-stdin files list`), `SLIDELESS_API_KEY`
carries it in the environment. stdin can only be spent
once per invocation — asking twice is a usage error rather than two commands
silently sharing one secret.

### Cloud instances: one login for the whole family

On an **Antasphere-cloud** instance you sign in with your Antasphere account,
once for every Antasphere tool CLI. `slideless login` does it inline, at the
hub the instance names (see [Sign in](#sign-in)); `antasphere login`, the
family entry, does the same when the account CLI is installed. After it,
`slideless` needs no flag on a clean machine:

```bash
slideless login        # once: your Antasphere email, the code, then the exchange
slideless files list   # served from the cache — no hub call, no new key
```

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
  granted the tool: `tool_access_denied`), the CLI prints Antasphere's own
  sentence and exits 3. Exit 1 is a usage or wire error.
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
`Signed in on profile "cloud". The default profile stays "slideless.example.com" (slideless use cloud makes "cloud" the default).`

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
slideless login --api-url https://slideless.example.com                             # prompts Email: then Code:
slideless login --api-url https://slideless.example.com --email you@example.com     # prompts Code: only
```

The flow needs the instance to have a delivering email driver
(`EMAIL_DRIVER=smtp|resend|brevo`); it signs in **existing accounts only** —
sign-up stays closed (accounts enter via setup or workspace invitations). It
mints a `slk_` API key server-side (scopes `presentations:read` +
`presentations:write` and `webhooks:manage`, never `data:export`) and saves it on the instance's
profile. Once that profile is active, `slideless login` alone signs in there
again. Accounts with 2FA enabled are refused (`two_factor_required`), and an
instance with no email driver has no email code at all. For those, mint a key
in the dashboard (**API keys**, **Create key**; tick `presentations:write`, which
the dialog leaves unchecked, when the key must also write) and paste it:

```bash
slideless login --api-url https://slideless.example.com --api-key slk_…
pass show slideless | slideless login --api-url https://slideless.example.com --api-key-stdin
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

`slideless logout` works on the default profile, or the one `--profile` names.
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
Error: Profile "slideless.example.com" is already https://slideless.example.com. One profile per site: slideless profiles rename slideless.example.com <name> names it differently.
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
  "cliVersion": "1.0.0",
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
        "cliVersion": "1.0.0",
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

## Workspaces, files, export

```bash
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

## Items

The items of the workspace the command runs in: a name (1 to 200 characters,
one line) and a free-text note (up to 2000 characters). Every member reads and
writes them; a key needs `presentations:read` for `list` and `show`, `presentations:write` for
`create`, `update` and `rm`. The workspace zip of `slideless export` carries them
as `items.json`, and their project links as `item_projects.json`.

```bash
slideless items list [--limit <n>] [--cursor <cursor>]   # id, creation time, name; newest first
slideless items list --all                               # every page, the cursors followed
slideless items list --project <project>                 # only the items in this project (its slug or its id)
slideless items create --name <name> [--note <note>]     # prints the new id
slideless items create --name <name> --project <project> # …and puts it in the project (repeatable)
slideless items show <id>                                # name, note, projects, author, timestamps
slideless items update <id> [--name <name>] [--note <note>]   # at least one; --note "" clears the note
slideless items rm <id>                                  # prints what was deleted
```

`items update` with neither `--name` nor `--note` is refused before any
request. An id that is not in this workspace answers `Item not found`, the
same as an id that does not exist; with a workspace selected, the error names
the selection so you can check it.

`items list` shows a projects column only when a listed item sits in one, so
a workspace that uses no project keeps the table it always had; `items show`
prints a `projects:` line the same way. Both name the projects you can read
and no other.

## Projects

A project is a subgroup of the workspace: a name, a description, its own
members with one of three roles (viewer < editor < manager), and the items
linked to it. A workspace's owners and admins act as managers on every project;
any other member creates one and becomes its first manager. A project is
archived, never deleted: archived, it leaves the default list and takes no
change but its unarchive. A key needs `presentations:read` for the reads and
`presentations:write` for the writes, the same two scopes as the items.

A project may have a slug: a short name, unique in the workspace, by which it
is called in commands. Wherever a command takes `<project>` (or
`--project <project>`), it is the project's slug or its id.

```bash
slideless projects list                          # the projects you belong to: id, slug (- when none), role, members, name
slideless projects list --archived all           # …the archived ones too (false | true | all)
slideless projects get <project>                 # one project, with your own role on it
slideless projects create "Atlas" --description "The launch work"
slideless projects create "Atlas" --metadata '{"client":"acme"}'
slideless projects create "Atlas" --slug atlas   # …called `atlas` in commands from then on
slideless projects ensure atlas                  # the project of a slug, created from its team when it is missing
slideless projects update <project> --name "Atlas 2026" --description "…"
slideless projects update <project> --clear-description
slideless projects update <project> --slug atlas-2026   # give the project a slug, or change it
slideless projects update <project> --clear-slug        # remove the slug
slideless projects update <project> --metadata '{"client":"acme"}'
slideless projects archive <project>             # read-only, out of the default list. Never deleted
slideless projects unarchive <project>           # …and writable again
slideless projects release <project>             # says which team would lose its way in, and changes nothing
slideless projects release <project> --yes       # release a bound project from its team (workspace owner or admin)
slideless projects members list <project>
slideless projects members add <project> ada@acme.co --role editor
slideless projects members add <project> <userId> --role manager
slideless projects members add <project> --team design --role editor   # a team: every member of it holds the role
slideless projects members role <project> <userId> viewer
slideless projects members role <project> design manager --team         # …a team's role
slideless projects members remove <project> <userId>
slideless projects members remove <project> design --team               # take a team off; its people keep their own entries
slideless projects link <project> <item>         # put an item in the project
slideless projects unlink <project> <item>       # take it back out
slideless items list --project <project>         # only the items in the project
slideless items create --name "…" --project <project>   # create the item in the project
```

**The projects themselves** page like every other listing (`--cursor`,
`--limit`, `--all`) and take `--json`. `list` shows the live projects;
`--archived true` shows the archived ones and `--archived all` both.
`create` makes you the project's first manager and takes `--slug`,
`--description` and `--metadata` (a JSON object of your own, opaque to the
server); `update` takes `--name`, `--slug` or `--clear-slug`, `--description` or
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

**Members** come from the workspace's own roster, named by email (anything with
an `@`) or by user id. `add` takes a required `--role viewer|editor|manager`.
A manager removes anyone; anyone removes themselves. A stranger's address is
`No active member of this workspace matches — check the user id or email. Only a
member of the workspace can join a project.`, and a guest of the workspace is
refused with `That person is a guest of the workspace, and a guest cannot be a
project member. Invite them as a workspace member first.`

**A team is a member too.** `add --team <team>` (a slug or an id, in place of
the person) puts one of the workspace's [teams](#teams) on the project with the
role, and every member of the team holds it; `role` and `remove` take `--team`
to name a team as their second argument. `members list` prints a `person` or
`team` column first, then the user id or the team's slug. A person's role on
the project is the highest of their own entry and their teams' entries.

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

**`--project <project>`** (a slug or an id) on `items list` keeps the items linked to the project. A
project you cannot read answers the same way the project itself does, so the
filter refuses with `No such project, or it is not yours to read.` rather than
an empty page. On `items create` it is repeatable, and the links ride in the
create itself: one transaction, and a project that does not qualify refuses the
whole create, so an item is never half-placed.

The refusals every project verb shares read as sentences: `No such project, or it
is not yours to read. (A project you are not a member of answers the same way:
its existence is not probeable.)`, `You need the editor role on this project to
put an item in it.`, `This project is archived and read-only. Unarchive it first
to change what it holds.`, and `You are a guest of this workspace, and guests do
not take part in projects.`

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

## Webhooks

A webhook is a URL the workspace registers to be told, by a signed `POST`, when something happens:
an item created, changed or put in a project, a person joining. [Webhooks](../concepts/webhooks.md)
is the model, [Webhook events](../reference/webhook-events.md) the event types, and
[Webhook signatures](../security/webhook-signatures.md) how a receiver checks a delivery.

```bash
slideless webhooks events                       # the catalog: every event type, its subjects, what it means
slideless webhooks list                         # the workspace's endpoints (every page)
slideless webhooks create https://hooks.example.com/slideless --event item.created --filter project=<id>
slideless webhooks create https://hooks.example.com/all --event 'item.*' --event project.created \
  --description "CRM sync" --filter project=<projectId> --filter project=<otherProjectId>
slideless webhooks create https://hooks.example.com/later --event '*' --disabled   # registered switched off
slideless webhooks get <id>                     # one endpoint: events, filters, failures, last delivery
slideless webhooks update <id> --endpoint-url https://hooks.example.com/v2
slideless webhooks update <id> --event item.created --event item.deleted   # replaces the events
slideless webhooks update <id> --filter item=<itemId>                      # replaces the filters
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
(`item.created`), a family (`item.*`) or everything (`*`), repeatable; quote the ones with a `*` so
the shell leaves them alone. `--filter <subject>=<id>` narrows the endpoint to an `item` or a
`project`, repeatable: several ids on the same subject match any of them, different subjects must
all match. `--description` is a note for the people who manage it, and `--disabled` registers it
switched off. The answer prints the signing secret (`whsec_…`) **once**: store it then, it is never
shown again.

**update** changes only what is passed. The endpoint's address is `--endpoint-url` here (the
program's own `--api-url`, or its alias `--url`, names the instance), `--event` and `--filter` replace the whole list,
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

A connection is a source the workspace is linked to: a service that posts signed deliveries to Slideless at a receiving URL (an inbound source), a service Slideless reads with a key the workspace holds
(a key source), or both. The tool's code declares which sources exist and `connections list` names
them; Settings › Connections shows the same sources, one card each.
[Connections](../concepts/connections.md) is the model.

```bash
slideless connections list                      # every declared source and its state in the workspace
slideless connections show <source>             # one source: its URL and secret state, its fields, its last delivery
slideless connections connect <source>          # the receiving URL, printed once, alone on stdout
slideless connections connect <source> --rotate # a new URL: the previous one stops working at once
slideless connections connect meet              # a sibling tool of this hub: connected as you, nothing to copy
slideless connections secret <source> --stdin   # the signing secret or the key, from the first line of stdin
slideless connections secret <source> --secret-file ./secret.txt   # or from the first line of a file
slideless connections fields <source> --set folder=Sales --set inbox=a@example.com --set inbox=b@example.com
slideless connections fields <source> --clear folder
slideless connections test <source>             # check it now; exit 1 when it fails
slideless connections deliveries <source>       # one page of the delivery log, newest first
slideless connections deliveries <source> --limit 20 --cursor <cursor>   # the next page, as the previous one printed it
slideless connections deliveries <source> --all # every page
slideless connections disconnect <source> --yes # its secret, its receiving URL and its delivery log go
slideless connections disconnect meet --yes --local   # a sibling: this side only, its endpoint stays there
```

**Who.** Every member of the workspace reads the connections (`list`, `show`, `deliveries`); a guest
is refused. Making or rotating the receiving URL, setting the secret, storing the fields, testing and
disconnecting are an owner's or an admin's acts. A key reads the connections with the `presentations:read`
scope and changes them with `webhooks:manage` (the scope of the webhooks: a connection is a
credential of the workspace); the key `slideless login` makes carries both. A session opened by a demo
link changes nothing. A refusal reads as a sentence: `Only an owner or an admin changes
connections.`, `This key cannot change connections: create one with the webhooks:manage scope on the
API keys page.`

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

## Demo links

On a self-hosted instance whose operator turned demo sign-in on
([Demo links](../self-hosting/demo-links.md)), an owner makes a
link that signs one member in without a password, for a demonstration.

```bash
export SLIDELESS_OWNER_EMAIL=owner@example.com
read -rs SLIDELESS_OWNER_PASSWORD && export SLIDELESS_OWNER_PASSWORD
slideless demo link --email ada@example.com                         # one link, a day, landing on /
slideless demo link --email ada@example.com --path /items --path /settings --hours 2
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

## Paging

Every listing command (`items list`, `projects list`, `projects members list`, `files list`) answers one page at a time, newest first:
`--limit <n>` sets the page size (1 to 100) and `--cursor <cursor>` resumes
from the `nextCursor` a previous page printed. `items list`, `files list` and the
two project listings also take `--all`, which follows the cursors until every page is fetched.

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
export SLIDELESS_URL=https://slideless.example.com
export SLIDELESS_API_KEY=slk_…
slideless items list --json | jq -r '.items[].id'
slideless files list --json | jq -r '.files[].id'
```

## Server endpoints behind `login`

`POST /api/v1/cli/auth/request` and `POST /api/v1/cli/auth/complete` are
public pre-auth endpoints (like `/setup`), riding the better-auth email-OTP
plugin with `disableSignUp` — an unknown email gets a generic success and no
mail (no account enumeration, no account creation), codes are attempt-limited
(3) and both endpoints sit behind the instance's OTP/login rate walls. The
key is returned exactly once; the flow's throwaway session is deleted
server-side. Without an email driver both answer `400 otp_unavailable`; on
the cloud edition both answer `403 cli_otp_disabled` (hub-only login: there
`slideless login` signs in with the Antasphere account instead). `DELETE /cli/auth/key` is the logout
counterpart on both editions: an authenticated route where the presenting
API key revokes exactly ITSELF (machine-allowed under `presentations:write`
in the fail-closed scope allowlist; sessions are refused — the dashboard is
their key surface).
