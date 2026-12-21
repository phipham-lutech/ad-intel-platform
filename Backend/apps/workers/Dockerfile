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
  pnpm install --frozen-lockfile --offline --filter @adintel/workers...
RUN pnpm --filter @adintel/workers... build
RUN --mount=type=cache,id=adintel-pnpm-store,target=/pnpm/store \
  pnpm --filter @adintel/workers deploy --prod --legacy /out \
  && rm -rf /out/src /out/test /out/jest.config.cjs /out/tsconfig.json /out/tsconfig.build.json

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
ENV WORKERS_HEALTH_PORT=3001
# ffmpeg: the video-facts job streams a Meta video through it into a 480p proxy and counts its scene cuts. The proxy
# lives in the temp directory only while one video is analyzed.
RUN apt-get update \
  && apt-get install --yes --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /out/ ./
USER node
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.WORKERS_HEALTH_PORT||3001)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/main.js"]
