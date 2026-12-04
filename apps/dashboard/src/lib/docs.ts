/* The public docs, and the one prompt that sets an agent up on this
   instance. Every place the dashboard points a person at the documentation
   reads the address here (the first-run welcome, the sidebar's card), so
   the site can move once. The prompt is what a person pastes into their
   agent: it names THIS instance (the origin the dashboard is served from),
   the two ways in and the page to read first, in English whatever the
   dashboard's language, because it is written for the agent.

   Everything that names the tool here is read from IDENTITY: the docs
   section is the tool's slug on the docs site (the hub's is `antasphere`;
   another tool's is its own slug), the CLI package is `@antasphere/<slug>`,
   the binary, the key prefix, the MCP server name and the write scope are
   the identity's own. A tool says what it is for in the first line of the
   prompt, and nowhere else in this file.

   WHICH docs site is the instance's to say (PRDCT-4110): discovery carries
   `docs.url`, the tool's section on the site the operator named with
   `DOCS_SITE_URL` (the public site by default; the team stack's Handbook,
   behind the hub's sign-in, for the ERP's tools). The root layout hands it
   over at bootstrap, before any component renders; until then, and against
   an instance from before chassis 1.9.0 that names none, the public site. */
import type { InstanceInfo } from '@antasphere/chassis-contract';
import { IDENTITY } from '@slideless/contract';

/** The public docs site: the fallback, and what an instance without a setting names. */
export const PUBLIC_DOCS_URL = `https://docs.antasphere.com/${IDENTITY.slug}`;

let currentDocsUrl: string | null = null;

/** The docs address discovery carries (`instance.docs`), recorded once by the root layout. */
export function setDocsDiscovery(docs: InstanceInfo['docs'] | null | undefined): void {
  currentDocsUrl = docs?.url ?? null;
}

/** The docs section of this tool, on the site the instance names; the public site before discovery. */
export function docsUrl(): string {
  return currentDocsUrl ?? PUBLIC_DOCS_URL;
}

export const docsPage = (path: string) => `${docsUrl()}/${path.replace(/^\//, '')}`;

export function agentPrompt(origin: string): string {
  const key = `${IDENTITY.apiKeyPrefix}_...`;
  return [
    `You are working with ${IDENTITY.displayName}, an Antasphere tool: one workspace per team,`,
    'reached from the dashboard, the command line and an agent alike.',
    '',
    `My instance: ${origin}`,
    `Docs: ${docsUrl()} — read ${docsPage('getting-started/connect-an-agent')} first,`,
    `then ${docsPage('agents/cli')} and ${docsPage('agents/mcp-connector')}.`,
    '',
    'Two ways in, both on this instance only:',
    `- MCP: ${origin}/mcp as a connector (OAuth, sign in on the dashboard), or with an API key:`,
    `  claude mcp add --transport http ${IDENTITY.mcp.serverName} ${origin}/mcp --header "Authorization: Bearer ${key}"`,
    `- CLI: npm i -g @antasphere/${IDENTITY.slug}, then`,
    `  ${IDENTITY.cli.bin} login --api-url ${origin} --api-key ${key}`,
    `  (mint the key in the dashboard under API keys, with ${IDENTITY.scopes.write}).`,
    '',
    `Then \`${IDENTITY.cli.bin} --help\` lists every command, and the docs above say what each one does.`
  ].join('\n');
}
