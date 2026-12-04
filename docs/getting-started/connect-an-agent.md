# Connect an agent to your instance

This page shows how to point an agent at a Slideless instance. There are
two surfaces, both self-contained on your box:

- **The CLI** — for terminal agents (Claude Code, shell loops, CI): sign in,
  pick a workspace, manage items, projects and their members, teams, webhooks, files and
  demo links, export the workspace. Full reference:
  [cli.md](../agents/cli.md).
- **The MCP endpoint** — for MCP hosts (claude.ai connectors, Claude
  Desktop, Claude Code, any MCP client): `get_me`, `list_files` and 32 `slideless_` tools
  (`slideless_whoami`, the eleven project tools, the two team reads, the webhook tools and the seven item tools), over streamable HTTP at `/mcp`. Full reference:
  [mcp-connector.md](../agents/mcp-connector.md).

Both authenticate against **your instance only**. There is no central
Slideless service in either path — the key self-host property is that every
instance is its **own OAuth 2.1 authorization server** and its own API-key
issuer, so nothing works or breaks because of anyone else's infrastructure.

## The CLI

Get the binary (`npm i -g @antasphere/slideless`, or a workspace build):

```bash
pnpm --filter @antasphere/slideless... build
alias slideless='node /path/to/slideless/packages/cli/dist/bin.js'
```

The CLI knows where the cloud lives: every command resolves its target as the
`--api-url` flag, then the `SLIDELESS_URL` variable, then the profile's URL,
then `https://slideless.antasphere.com`. A self-hosted instance is named once,
with `--api-url`, and gets a profile of its own.

**On the cloud**, sign in once with your Antasphere account:

```bash
slideless login
```

`login` stores your Antasphere login once for every Antasphere tool on this
machine (`antasphere login`, the account CLI, writes the same thing), and
exchanges it for a Slideless key it keeps on the `cloud` profile.

**On a self-hosted instance, option A — the email code** (requires the
instance to have an email driver). Signs in existing accounts only — sign-up
stays closed:

```bash
slideless login --api-url https://slideless.example.com --email you@example.com   # prompts Code:
```

It mints a `slk_` API key server-side (scopes `presentations:read` + `presentations:write` + `webhooks:manage`)
and saves it on the instance's profile in
`~/.config/antasphere/tools/slideless.json` (mode 600; the shared Antasphere
CLI config home, see [cli.md](../agents/cli.md)).

**Option B — paste a dashboard key** (works with `EMAIL_DRIVER=none`,
and required for accounts with 2FA). Mint the key in the dashboard: **API
keys**, then **Create key**. Tick `presentations:write` there (the dialog
pre-selects `presentations:read` only) so the key can also write, for example upload
a file; the secret is shown once, right after creation. Then:

```bash
slideless login --api-url https://slideless.example.com --api-key slk_...
slideless verify    # exit 0 iff instance + key work (it does not check the scopes)
```

**The agent loop** — environment variables, then any command with `--json`:

```bash
export SLIDELESS_URL=https://slideless.example.com
export SLIDELESS_API_KEY=slk_...

slideless whoami --json
slideless files list --json | jq -r '.files[].id'
```

`--json` on any command except `files download` emits the wire shape for
machine parsing. See [cli.md](../agents/cli.md) for the full command list.

## The MCP endpoint

Every instance serves MCP at:

```
https://your-instance.example.com/mcp
```

Two ways in:

**OAuth (claude.ai / Claude Desktop connectors).** Add the URL as a custom
connector — that is the whole configuration. The client discovers
everything from your instance itself: the 401 challenge points at the RFC
9728 resource metadata, which names _this instance_ as the authorization
server; the client self-registers (RFC 7591), the member signs in on your
dashboard and approves consent, and tokens are minted, verified, and
refreshed entirely by your box. Deactivating the member kills the connector
instantly.

**API key (Claude Code, headless hosts).** `/mcp` accepts the instance's
`slk_` keys directly, no OAuth dance:

```bash
claude mcp add --transport http slideless https://your-instance.example.com/mcp \
  --header "Authorization: Bearer slk_..."
```

Tools act as the connected user — identity always comes from the verified
credential, never from a tool parameter, and the API's fail-closed scope
allowlist applies unchanged. The tool set is
tabled in [mcp-connector.md](../agents/mcp-connector.md). The `/mcp`
transport caps request bodies at 1 MiB.

Verify an instance end to end:

```bash
curl -s https://your-instance.example.com/.well-known/oauth-protected-resource/mcp | jq
npx @modelcontextprotocol/inspector   # connect → OAuth dance → call get_me
```

## Scopes and revocation

| Credential     | Granted                                                                                                                                   | Revoke                                                |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `slk_` API key | The scopes chosen at mint: `presentations:read`, `presentations:write`, optional opt-in `data:export` and `webhooks:manage`; optional TTL | Dashboard → API keys (immediate)                      |
| OAuth token    | The scopes approved on the consent screen; 15-minute access tokens, rotating refresh                                                      | Deactivate the member, or revoke the client's consent |

Machine credentials reach **only** the endpoints consciously allowlisted for
their scopes (fail-closed — see [security.md](../security/security.md)); member
deactivation is re-checked on every request, so cutting a person off cuts
their agents off in the same moment.
