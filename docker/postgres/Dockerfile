# Postgres built from source with trace probes (USDT) enabled,
# plus bpftrace, the mincore() helper and the Node agent, all in one image.
# Build context: the repo root.
FROM debian:trixie

ARG PG_VERSION=19.0

RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential meson ninja-build pkg-config bison flex perl python3 \
      libicu-dev libreadline-dev zlib1g-dev libssl-dev \
      systemtap-sdt-dev \
      bpftrace \
      ca-certificates curl bzip2 procps util-linux \
    && rm -rf /var/lib/apt/lists/*

# Build Postgres with dtrace probes. On Linux, systemtap-sdt-dev provides the
# `dtrace` tool that turns probe definitions into USDT probes bpftrace can see.
WORKDIR /src
RUN curl -fsSL "https://ftp.postgresql.org/pub/source/v${PG_VERSION}/postgresql-${PG_VERSION}.tar.bz2" \
      | tar -xj \
    && cd "postgresql-${PG_VERSION}" \
    && meson setup build --prefix=/usr/local/pgsql -Ddtrace=enabled -Dbuildtype=debugoptimized \
    && ninja -C build \
    && ninja -C build install \
    && cd / && rm -rf /src

# mincore() helper: which 8 KB pages of a file sit in the Linux page cache.
COPY docker/postgres/mincore.c /tmp/mincore.c
RUN gcc -O2 -Wall -o /usr/local/bin/pg-mincore /tmp/mincore.c && rm /tmp/mincore.c

RUN groupadd -r postgres && useradd -r -g postgres -d /var/lib/postgresql -m postgres \
    && mkdir -p /var/lib/postgresql/data && chown -R postgres:postgres /var/lib/postgresql

ENV PATH=/usr/local/pgsql/bin:$PATH \
    PGDATA=/var/lib/postgresql/data

COPY docker/postgres/postgresql.extra.conf /etc/postgresql.extra.conf
COPY docker/postgres/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

# The agent has no dependencies and Node runs TypeScript directly: no install, no build.
COPY --from=node:22-trixie-slim /usr/local/bin/node /usr/local/bin/node
COPY apps/agent /agent

EXPOSE 5432
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
