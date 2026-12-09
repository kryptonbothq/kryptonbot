# Modified for the Krypton fork, October 2026: built-in Supermemory deployment default.
# Optional built-in memory server for private deployments (see docs/self-host.md, "Built-in memory").
# Supermemory's self-host server is a closed-source binary under its free "lite" licence
# (up to 10,000 documents; git.new/memory). The download is pinned by version and SHA-256.
FROM debian:bookworm-slim@sha256:7c7b2c966bc9ee8cedfeef67e0e279108992c77681fa595db4a9d65c06ccc587 AS download
ARG SUPERMEMORY_VERSION=0.0.8
ARG SUPERMEMORY_SHA256_AMD64=87f32433d0179be80bb9d8a1bafbac65af4128324342a27ecb8bd1a77b5506f3
ARG SUPERMEMORY_SHA256_ARM64=eeb9e62a8bf59646bd799a05d1a2981b945413a03640c3a39f4f267ad2d2bf37
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
RUN set -eu; \
    case "${TARGETARCH:-amd64}" in \
      amd64) asset=x64; sum="$SUPERMEMORY_SHA256_AMD64" ;; \
      arm64) asset=arm64; sum="$SUPERMEMORY_SHA256_ARM64" ;; \
      *) echo "unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /supermemory-server \
      "https://github.com/supermemoryai/supermemory/releases/download/server-v${SUPERMEMORY_VERSION}/supermemory-server-linux-${asset}"; \
    echo "${sum}  /supermemory-server" | sha256sum -c -; \
    chmod 0755 /supermemory-server

FROM debian:bookworm-slim@sha256:7c7b2c966bc9ee8cedfeef67e0e279108992c77681fa595db4a9d65c06ccc587
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*
# The server derives its storage unlock key from machine-id and hostname (compose pins the
# hostname). Never change this value: existing memory data would become unreadable.
RUN printf '%s\n' 4f1c2b9e7d6a4e3b9c8d1a2f3e4b5c6d > /etc/machine-id \
    && useradd --system --uid 10001 --home-dir /data --shell /usr/sbin/nologin supermemory \
    && install -d -o supermemory -g supermemory -m 0700 /data \
    && install -d -o supermemory -g supermemory -m 0755 /run/krypton-memory
COPY --from=download /supermemory-server /usr/local/bin/supermemory-server
COPY --chmod=0755 entrypoint.sh /usr/local/bin/krypton-supermemory
USER supermemory
ENV PORT=6767 SUPERMEMORY_DATA_DIR=/data SUPERMEMORY_DISABLE_TELEMETRY=1
EXPOSE 6767
ENTRYPOINT ["/usr/local/bin/krypton-supermemory"]
