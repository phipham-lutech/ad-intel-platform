ARG NODE_IMAGE=node:26.15-slim
ARG CADDY_IMAGE=caddy:2.11.9-alpine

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

FROM ${CADDY_IMAGE} AS runtime
COPY <<'CADDYFILE' /etc/caddy/Caddyfile
{
	admin off
	auto_https off
	persist_config off
}

:8080 {
	root * /srv
	encode zstd gzip

	handle /healthz {
		respond "ok" 200
	}

	@assets path /assets/*
	header @assets Cache-Control "public, max-age=31536000, immutable"

	@shell not path /assets/*
	header @shell Cache-Control "no-cache"

	header {
		X-Content-Type-Options nosniff
		Referrer-Policy strict-origin-when-cross-origin
		-Server
	}

	try_files {path} /index.html
	file_server
}
CADDYFILE
COPY --from=build /app/dist /srv
RUN addgroup -S -g 10001 web && adduser -S -u 10001 -G web -H -s /sbin/nologin web
USER 10001:10001
ENV XDG_DATA_HOME=/tmp
ENV XDG_CONFIG_HOME=/tmp
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/healthz"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
