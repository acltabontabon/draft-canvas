# syntax=docker/dockerfile:1
#
# The Draft Canvas relay as a container image: one static binary on distroless, run as nonroot,
# with nothing to write to (it works under --read-only and --cap-drop ALL).
#
# The build context is this directory, relay/. The version comes from --build-arg
# DCR_BUILD_VERSION (package.json is outside the context); without it the binary says 0.0.0-dev.
#
#   docker build -t draft-canvas-relay --build-arg DCR_BUILD_VERSION=1.22.1 relay
#   docker run --rm -p 127.0.0.1:8080:8080 --read-only --cap-drop ALL \
#     -e DCR_AUTH=open draft-canvas-relay
#
# Releases build the `runtime-prebuilt` stage instead, from the attested release binaries placed
# at dist/linux-<arch>/draft-canvas-relay (amd64, arm64), so the image runs exactly what was published.
#
# Configure with DCR_* variables, or mount a file and point DCR_CONFIG at it:
#   -v ./relay.toml:/etc/draft-canvas-relay/relay.toml:ro -e DCR_CONFIG=/etc/draft-canvas-relay/relay.toml

# rust:1.98.1-alpine3.23. Alpine's Rust targets musl and links statically.
FROM rust:1.100.1-alpine3.23@sha256:b9b9d6f45c5f82e9e4fa064028381e9fda9092f38dd880f90d5471355b4711ee AS build
ARG DCR_BUILD_VERSION=""
ENV DCR_BUILD_VERSION=${DCR_BUILD_VERSION}
WORKDIR /src
# Dependencies first, so a source change doesn't refetch them.
COPY Cargo.toml Cargo.lock build.rs ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs && touch src/lib.rs \
  && cargo fetch --locked \
  && rm -rf src
COPY src ./src
# Refused unless static: distroless/static has no libc or loader to run anything else.
RUN cargo build --release --locked --bin draft-canvas-relay \
  && cp target/release/draft-canvas-relay /draft-canvas-relay \
  && ! readelf -l /draft-canvas-relay | grep -q 'program interpreter' \
  && /draft-canvas-relay --version

# distroless/static-debian12:nonroot: CA roots, tzdata, /etc/passwd with uid 65532, and no shell.
FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab AS base
LABEL org.opencontainers.image.title="Draft Canvas relay" \
      org.opencontainers.image.description="Carries Draft Canvas live sessions end-to-end encrypted; keeps nothing." \
      org.opencontainers.image.source="https://github.com/acltabontabon/draft-canvas" \
      org.opencontainers.image.licenses="Apache-2.0"
COPY THIRD_PARTY_LICENSES.txt /usr/share/doc/draft-canvas-relay/THIRD_PARTY_LICENSES.txt
USER nonroot
EXPOSE 8080
# The binary is its own health check: GET /ready over plain TCP, honouring DCR_PORT,
# DCR_BASE_PATH and DCR_CONFIG as the server does.
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["/draft-canvas-relay", "healthcheck"]
ENTRYPOINT ["/draft-canvas-relay"]
CMD ["serve", "--host", "0.0.0.0"]

FROM base AS runtime-prebuilt
ARG TARGETARCH
COPY --chmod=0555 dist/linux-${TARGETARCH}/draft-canvas-relay /draft-canvas-relay

# Last, so a plain `docker build` builds from source.
FROM base AS runtime
COPY --from=build --chmod=0555 /draft-canvas-relay /draft-canvas-relay
