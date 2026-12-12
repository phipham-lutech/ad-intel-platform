ARG NODE_IMAGE=node:26.15-slim

FROM ${NODE_IMAGE} AS build
ARG PNPM_VERSION=10.34.5
ENV PNPM_HOME=/pnpm
ENV PATH=/pnpm:$PATH
RUN npm install --global pnpm@${PNPM_VERSION} \
  && pnpm config set store-dir /pnpm/store
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=adintel-pnpm-store,target=/pnpm/store pnpm fetch --prod=false
COPY . .
RUN --mount=type=cache,id=adintel-pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile --offline --filter @adintel/api...
RUN pnpm --filter @adintel/api... build
RUN --mount=type=cache,id=adintel-pnpm-store,target=/pnpm/store \
  pnpm --filter @adintel/api deploy --prod --legacy /out \
  && rm -rf /out/src /out/test /out/jest.config.cjs /out/tsconfig.json /out/tsconfig.build.json

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
ENV API_HOST=0.0.0.0
ENV API_PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /out/ ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.API_PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/main.js"]
