ARG RUST_IMAGE=rust:1.100-bookworm
ARG RUNTIME_IMAGE=debian:12.15-slim

FROM ${RUST_IMAGE} AS build
WORKDIR /repo
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
RUN --mount=type=cache,id=adintel-cargo-registry,target=/usr/local/cargo/registry \
  --mount=type=cache,id=adintel-cargo-target,target=/repo/target \
  cargo build --release --locked -p data-core \
  && install -D target/release/data-core /out/data-core

FROM ${RUNTIME_IMAGE} AS runtime
# data-core verifies TLS with rustls, which reads the system trust store: without this the R2
# endpoint is rejected as UnknownIssuer.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN groupadd --system --gid 10001 adintel \
  && useradd --system --uid 10001 --gid adintel --no-create-home --shell /usr/sbin/nologin adintel
COPY --from=build /out/data-core /usr/local/bin/data-core
ENV DATA_CORE_HTTP_ADDR=0.0.0.0:8081
USER 10001:10001
EXPOSE 8081
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD ["bash", "-c", \
  "exec 3<>/dev/tcp/127.0.0.1/8081 && printf 'GET /healthz HTTP/1.0\\r\\n\\r\\n' >&3 && head -n1 <&3 | grep -q ' 200 '"]
ENTRYPOINT ["/usr/local/bin/data-core"]
CMD ["--role=all"]
