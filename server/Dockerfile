# Two stages: the toolchain never reaches the running image.
FROM rust:1-slim-bookworm AS build
WORKDIR /src
RUN apt-get update && apt-get install -y --no-install-recommends pkg-config && rm -rf /var/lib/apt/lists/*
COPY deploy/workspace.toml ./Cargo.toml
COPY Cargo.lock ./
COPY shared-rs ./shared-rs
COPY server ./server
COPY shared ./shared
# Use the same two-crate workspace as the self-hosted installer.
RUN cargo build --release -p noxtrail-server

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
# Not root: a container that only needs to listen and talk to Postgres has no
# business being able to write to its own filesystem as root.
RUN useradd --system --uid 10001 noxtrail
# Where bundles live (NOXTRAIL_BUNDLE_DIR's default), made here and handed to the
# user the server runs as. Without it the server refused to start: it checks
# the directory before opening its socket, and uid 10001 cannot create
# anything under /var/lib -- "cannot create the bundle directory
# /var/lib/noxtrail/bundles (Permission denied)", reproduced 02.10.2026 by running
# the binary as an ordinary user. docker-compose.yml mounts a volume here; a
# new named volume is filled from the image, ownership included, which is why
# the chown matters.
RUN mkdir -p /var/lib/noxtrail/bundles && chown -R noxtrail:noxtrail /var/lib/noxtrail
COPY --from=build /src/target/release/noxtrail-server /usr/local/bin/noxtrail-server
USER noxtrail
EXPOSE 8901
CMD ["noxtrail-server"]
