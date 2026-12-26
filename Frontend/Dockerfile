ARG NODE_IMAGE=node:26.15-slim
ARG NGINX_IMAGE=nginx:1.30.9-alpine

FROM ${NODE_IMAGE} AS build
ARG PNPM_VERSION=10.34.5
ENV PNPM_HOME=/pnpm
ENV PATH=/pnpm:$PATH
RUN npm install --global pnpm@${PNPM_VERSION} \
  && pnpm config set store-dir /pnpm/store
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=adintel-pnpm-store-web,target=/pnpm/store pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && rm dist/mockServiceWorker.js

FROM ${NGINX_IMAGE} AS runtime
COPY nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/dist /srv
RUN addgroup -S -g 10001 web && adduser -S -u 10001 -G web -H -s /sbin/nologin web
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/nginx-health"]
ENTRYPOINT []
CMD ["nginx", "-g", "daemon off;"]
