FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS packages
RUN npm install --global pnpm@12.25.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM packages AS web-build
RUN pnpm install --frozen-lockfile
COPY next.config.ts postcss.config.mjs tsconfig.json ./
COPY src ./src
RUN pnpm build && node -e 'require("node:fs").rmSync(".next/cache", { recursive: true, force: true })'

FROM packages AS production-packages
RUN pnpm install --prod --frozen-lockfile

FROM base AS web
ENV NODE_ENV=production
COPY package.json next.config.ts tsconfig.json ./
COPY --from=production-packages /app/node_modules ./node_modules
COPY --from=web-build --chown=node:node /app/.next ./.next
USER node
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3000"]

FROM production-packages AS worker
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/opt/playwright
RUN pnpm exec playwright install --with-deps chromium \
    && apt-get update \
    && apt-get install -y --no-install-recommends fonts-noto-cjk \
    && apt-get clean
COPY tsconfig.json ./
COPY src ./src
USER node
CMD ["node", "--import", "tsx", "src/worker/index.ts"]

FROM postgres:16.16-bookworm@sha256:cd0e9518bda5f2ea667ff84d22795d089720c883f288e215d97ce57437e8ef37 AS ops
WORKDIR /app
ENV NODE_ENV=production
COPY --from=base /usr/local/bin/node /usr/local/bin/node
COPY --from=production-packages /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY drizzle ./drizzle
USER postgres
ENTRYPOINT ["node", "--import", "tsx"]
CMD ["scripts/migrate.ts"]
