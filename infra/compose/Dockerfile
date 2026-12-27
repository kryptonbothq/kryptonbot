# Modified for the Krypton fork, October 2026: application identity and runtime namespace.
# Krypton fork, November 2026: keeps the full bookworm base and all dependencies; the sandbox
# supervisor and tools on this image need programs the slim base drops (ssh, python3, git).

FROM node:24.24.0-bookworm@sha256:2eff7bfe375e165896a9398f15ec98647a1882909c9fb31fca16dd3e1dfe3624
COPY infra/sandboxes/computer/apt-security.sh /tmp/apt-security.sh
RUN /tmp/apt-security.sh
# Managed stdio package installs need npm; the Node image bundles an older copy.
RUN npm install --global --ignore-scripts npm@11.21.2 && npm cache clean --force
# pnpm lives in the image so containers start without downloading it.
ENV COREPACK_HOME=/usr/local/share/corepack
RUN corepack enable
WORKDIR /app
# Manifests land before the source tree so editing a source file does not re-run the
# install. pnpm gets a partial workspace: every package listed in pnpm-workspace.yaml
# needs its manifest below, or --frozen-lockfile fails. The store is a cache mount, so
# a lockfile change reuses whatever was already downloaded.
COPY --chmod=755 package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs ./
# The first run fetches pnpm's native binary into COREPACK_HOME at build time (the install below
# runs pnpm anyway), so containers, which may have no network, never fetch it.
RUN corepack install && pnpm --version >/dev/null && chmod -R a+rX "${COREPACK_HOME}"
COPY --chmod=755 patches patches
COPY --chmod=755 apps/api/package.json apps/api/
COPY --chmod=755 apps/cli/package.json apps/cli/
COPY --chmod=755 apps/desktop/package.json apps/desktop/
COPY --chmod=755 apps/mobile/package.json apps/mobile/
COPY --chmod=755 apps/web/package.json apps/web/
COPY --chmod=755 apps/worker/package.json apps/worker/
COPY --chmod=755 apps/www/package.json apps/www/
COPY --chmod=755 packages/adapter-kit/package.json packages/adapter-kit/
COPY --chmod=755 packages/adapters/package.json packages/adapters/
COPY --chmod=755 packages/auth/package.json packages/auth/
COPY --chmod=755 packages/chat-ui/package.json packages/chat-ui/
COPY --chmod=755 packages/contracts/package.json packages/contracts/
COPY --chmod=755 packages/core/package.json packages/core/
COPY --chmod=755 packages/db/package.json packages/db/
COPY --chmod=755 packages/i18n/package.json packages/i18n/
COPY --chmod=755 packages/logging/package.json packages/logging/
COPY --chmod=755 packages/memory/package.json packages/memory/
COPY --chmod=755 packages/page-kit/package.json packages/page-kit/
COPY --chmod=755 packages/testkit/package.json packages/testkit/
COPY --chmod=755 packages/ui-tokens/package.json packages/ui-tokens/
COPY --chmod=755 packages/ui-web/package.json packages/ui-web/
COPY --chmod=755 infra/sandboxes/supervisor/package.json infra/sandboxes/supervisor/
COPY --chmod=755 infra/updater/package.json infra/updater/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --store-dir=/pnpm/store
# Normalize modes: a restrictive host umask (e.g. 077 on hardened hosts) would otherwise
# leave the copied tree unreadable to USER node at runtime. Copy only what the server and web
# builds use so edits to mobile, desktop, www, docs, or examples do not bust this layer.
COPY --chmod=755 tsconfig.base.json lingui.config.ts ./
COPY --chmod=755 scripts scripts
COPY --chmod=755 packages packages
COPY --chmod=755 infra infra
COPY --chmod=755 apps/api apps/api
COPY --chmod=755 apps/worker apps/worker
COPY --chmod=755 apps/web apps/web
RUN pnpm --filter @krypton/db generate
RUN pnpm --filter @krypton/api --filter @krypton/worker build
RUN KRYPTON_ALLOW_DEV_SECRETS=1 pnpm --filter @krypton/web build \
  && find apps/web/dist -type f -name "*.map" -delete
# The server rasterizes plot labels with Fontconfig and needs an installed font; stdio MCP servers on
# another machine launch over ssh.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssh-client fontconfig fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
COPY --from=denoland/deno:bin-2.9.9@sha256:74bca2de49326b26819757c96ba4f88a1dc38e4e63e02793a34891a5f5e704b9 /deno /usr/local/bin/deno
RUN install -d -m 750 -o node -g node /data /app/apps/web/node_modules/.vite-temp /app/apps/web/asset-archive /run/ingress
# Last root step, so a cached earlier layer cannot be the filesystem that ships. Also checks
# the final rootfs for credentials before any layer is pushed to a registry.
RUN /tmp/apt-security.sh --check && rm -f /tmp/apt-security.sh && bash infra/compose/check-image.sh /
ARG GIT_SHA
ENV NODE_ENV=production
ENV EMAIL_COPY_DIR=/app/email-copy
ENV GIT_SHA=$GIT_SHA
EXPOSE 3100 5173 7091
# The signal on which a replaced API lets its chat turns end before it exits (apps/api/src/http/drain.ts).
# deploy-main.sh sends it only to an API whose image names one.
LABEL org.krypton.run-drain-signal=SIGUSR2
USER node
RUN bash infra/compose/check-native-addons.sh
CMD ["pnpm", "--filter", "@krypton/api", "start"]
