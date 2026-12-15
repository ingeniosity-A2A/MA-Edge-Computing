# syntax=docker/dockerfile:1

# ---- build the written memory ------------------------------------------------
FROM rust:1.85-slim AS build
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
RUN cargo build --locked --release -p ava-written -p ava-gate

# ---- the machine -------------------------------------------------------------
FROM python:3.12-slim
ARG REVISION=unknown
ARG TREE_SHA256=unknown
LABEL org.opencontainers.image.title="ava007-foundry-machine" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.source.tree-sha256="${TREE_SHA256}"

WORKDIR /machine
COPY --from=build /build/target/release/ava-written /usr/local/bin/ava-written
COPY server.py foundry_core.py ./
COPY console ./console
COPY tests ./tests
RUN mkdir -p /foundry/inbox /foundry/artifacts /foundry/quarantine /foundry/ledger

# Deliberately root: docker-compose bind-mounts host-owned directories under
# /foundry, and a non-root container user cannot write them without a host-side
# chown. Drop privileges only together with matching mount ownership.
ENV PYTHONUNBUFFERED=1 FOUNDRY_ROOT=/foundry BUDGET_BYTES=700000000 GATE_COVERAGE=0.62
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --retries=3 \
  CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8080/ledger',timeout=2)" || exit 1
CMD ["python", "server.py"]
