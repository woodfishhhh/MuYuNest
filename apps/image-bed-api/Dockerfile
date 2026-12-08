FROM node:22-bookworm-slim AS base-pnpm
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@11.11.0 --activate
WORKDIR /app

FROM base-pnpm AS deps
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY apps/image-bed-api/package.json apps/image-bed-api/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN --mount=type=cache,id=pnpm-image-bed-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store --filter @woodfish-nest/image-bed-api...

FROM deps AS build
COPY apps/image-bed-api/ apps/image-bed-api/
COPY packages/shared/ packages/shared/
RUN pnpm shared:build && pnpm image-bed:api:build

FROM base-pnpm AS prod-deps
COPY .npmrc package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY apps/image-bed-api/package.json ./apps/image-bed-api/package.json
COPY packages/shared/package.json ./packages/shared/package.json
RUN --mount=type=cache,id=pnpm-image-bed-store,target=/pnpm/store \
    pnpm install --prod --frozen-lockfile --store-dir /pnpm/store --filter @woodfish-nest/image-bed-api... --config.package-import-method=copy

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/apps/image-bed-api/node_modules ./apps/image-bed-api/node_modules
COPY --from=build /app/apps/image-bed-api/dist ./apps/image-bed-api/dist
COPY --from=build /app/apps/image-bed-api/migrations ./apps/image-bed-api/migrations
COPY --from=build /app/apps/image-bed-api/package.json ./apps/image-bed-api/package.json
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/shared/package.json ./packages/shared/package.json
WORKDIR /app/apps/image-bed-api
ARG RELEASE_SHA
ENV MUYU_RELEASE_SHA=$RELEASE_SHA
EXPOSE 3000
USER node
CMD ["node", "dist/server.js"]
