# ---- build ----------------------------------------------------------------
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo

# Install with a full workspace context so pnpm can resolve workspace: deps.
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json turbo.json tsconfig.base.json ./
COPY packages/db/package.json packages/db/package.json
COPY packages/contract/package.json packages/contract/package.json
COPY packages/sdk/package.json packages/sdk/package.json
COPY packages/cli/package.json packages/cli/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/dashboard/package.json apps/dashboard/package.json
# The CLI package's prepack copies the license beside its binary (packages/cli).
COPY LICENSE ./
RUN pnpm install --frozen-lockfile

COPY packages ./packages
COPY apps ./apps

# Dashboard builds straight into apps/server/public (adapter-static config),
# then the server compiles, then pnpm deploy prunes a production-only bundle.
# pnpm deploy honors the server package's "files" (dist + public), so the
# runtime gets exactly the built artifacts plus pruned prod node_modules.
# @slideless/sdk is built BEFORE the dashboard: the dashboard imports it and its
# package `exports` resolve to `dist` (so the built CLI runs standalone), and
# `.dockerignore` strips any host-built `dist` from the context.
RUN pnpm --filter @slideless/db build \
 && pnpm --filter @slideless/contract build \
 && pnpm --filter @slideless/sdk build \
 && pnpm --filter @slideless/dashboard build \
 && pnpm --filter @slideless/server build \
 && pnpm --filter @slideless/server deploy --prod --legacy /out \
 && cp -r packages/db/drizzle /out/drizzle \
# The tool's own CLI package, packed into the image (PRDCT-3312): the server
# serves it to a member the hub lets in (`POST /api/v1/cli/package`, chassis
# ≥ the version that reads CLI_PACKAGE_DIR) and names it on `GET /instance`
# (`cli: { name, version }`), so the team CLI installs and updates it with
# nothing published anywhere. One folder: the tarball under a fixed name and
# the package's own package.json beside it. The pack runs the package's
# prepack, so the bundled binary is built here, not copied from the host.
 && pnpm --filter @antasphere/slideless pack --pack-destination /out/cli \
 && mv /out/cli/*.tgz /out/cli/package.tgz \
 && cp packages/cli/package.json /out/cli/package.json

# Prune build-time tooling that pnpm's peer resolution drags into the prod
# tree: drizzle-kit (migrations ship pre-generated, applied via drizzle-orm)
# pulls esbuild's Go binaries — the CVE source — plus typescript. The
# deny-list lives in scripts/prune-runtime-deps.mjs, which removes the
# packages AND verifies the result in the same run, so removal and
# verification cannot drift: it fails THIS BUILD on any dangling symlink it
# cannot attribute to the deny-list, on any surviving deny-listed copy, on
# any declared dependency that no longer resolves, and on
# `node dist/index.js --boot-check`, which loads the full static runtime
# import graph (better-auth → kysely etc.). A dependency bump that makes a
# pruned package runtime-reachable therefore breaks the image build — not
# container boot.
COPY scripts/prune-runtime-deps.mjs scripts/prune-runtime-deps.mjs
RUN node scripts/prune-runtime-deps.mjs /out

# ---- runtime ---------------------------------------------------------------
FROM node:22-alpine
# The runtime runs `node dist/index.js` and never invokes a package manager —
# remove npm, yarn and corepack that ship bundled in the base image (their
# vendored deps carry CVEs and add weight; PLT-35 + PRDCT-1346). tini + wget
# are the only OS additions we keep. `apk upgrade` first pulls the base
# image's OS packages up to Alpine's current fixes: the Trivy HIGH gate in
# release.yml scans this final stage, and the node:22-alpine tag lags the
# Alpine security feed (same pattern as the hub, 2026-08-28).
# ALPINE_UPGRADE_AT is passed per run by release.yml (the run id): a build arg
# whose value changes invalidates the layer cache from THIS line on, so the
# upgrade re-runs on every release build instead of being replayed from the
# GitHub Actions cache (the hub shipped pcre2 CVE-2026-103111 that way,
# PRDCT-3251). The build stage above it stays cached; only this cheap layer
# and the COPY below it rebuild.
ARG ALPINE_UPGRADE_AT=unknown
RUN echo "alpine upgrade at ${ALPINE_UPGRADE_AT}" \
 && apk upgrade --no-cache && apk add --no-cache tini wget \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
           /usr/local/lib/node_modules/corepack /usr/local/bin/corepack \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-v* \
 && mkdir -p /data && chown node:node /data
WORKDIR /app
ENV NODE_ENV=production
# Where the image keeps the tool's CLI package (see the pack step above); a
# chassis without the route ignores it, a chassis with it serves the folder.
ENV CLI_PACKAGE_DIR=/app/cli
# No APP_VERSION arg/env: the version is intrinsic (PRDCT-1844) — the server
# bundle bakes it in from package.json at build, so a plain `docker build`
# reports the true semver. Operators can still override with `-e APP_VERSION`.

COPY --from=build --chown=node:node /out /app
# The tool's PUBLIC docs (chassis 1.8.0, PRDCT-4098): the chassis reads
# /app/docs once at boot and answers GET /docs-source (the nav and each page's
# title and intro) and GET /docs-source/pages/<path>, which is how the Handbook
# reads every tool's docs live. Copied here, not in the build stage, so a docs
# edit rebuilds this layer only. An image without it still boots (404).
COPY --chown=node:node docs /app/docs

USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=30s \
  CMD wget --spider -q "http://localhost:${PORT:-3000}/healthz" || exit 1

LABEL org.opencontainers.image.title="slideless" \
      org.opencontainers.image.description="Self-hosted Slideless (API + dashboard + MCP) in one image"

ENTRYPOINT ["tini", "--"]
CMD ["node", "dist/index.js"]
