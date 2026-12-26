# syntax=docker/dockerfile:1.7
# The two listeners each serve an API and a web application.

FROM node:24-trixie-slim AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
COPY backend/openapi.yaml /src/backend/openapi.yaml
COPY backend/openapi-user.yaml /src/backend/openapi-user.yaml
RUN npm run build

FROM docker.io/library/buildpack-deps:trixie@sha256:9ee2912b56201d736f585ef31f2ded84cd003b072c500d771d754d02c7f66dcc AS backend

ENV RUSTUP_HOME=/usr/local/rustup \
    CARGO_HOME=/usr/local/cargo \
    PATH=/usr/local/cargo/bin:$PATH
RUN set -eux; \
    arch="$(dpkg --print-architecture)"; \
    case "$arch" in \
        'amd64') rustArch='x86_64-unknown-linux-gnu'; rustupSha256='dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13'; ;; \
        'arm64') rustArch='aarch64-unknown-linux-gnu'; rustupSha256='62688ed6e38d7331725d3d7d6029811188350be85d74f07f6edf22929a8a9125'; ;; \
        *) echo >&2 "unsupported architecture: $arch"; exit 1; ;; \
    esac; \
    url="https://static.rust-lang.org/rustup/archive/1.29.4/${rustArch}/rustup-init"; \
    curl -fsSL "$url" -o /tmp/rustup-init; \
    echo "${rustupSha256}  /tmp/rustup-init" | sha256sum -c -; \
    chmod +x /tmp/rustup-init; \
    /tmp/rustup-init -y --no-modify-path --profile minimal --default-toolchain 1.101.0 --default-host "${rustArch}"; \
    rm -f /tmp/rustup-init; \
    rustup component add rustfmt clippy; \
    rustc --version; \
    cargo --version

WORKDIR /src/backend
COPY backend/ ./
RUN cargo build --release --locked

FROM gcr.io/distroless/cc-debian13:nonroot AS runtime
COPY --from=backend /src/backend/target/release/starmin /usr/local/bin/starmin
COPY --from=backend /src/backend/config /app/config
COPY --from=web /src/web/dist /app/web
ENV STARMIN_CONFIG_DIR=/app/config
WORKDIR /app
USER 10001:10001
EXPOSE 8080 8081
HEALTHCHECK --interval=30s --timeout=5s CMD ["/usr/local/bin/starmin", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/starmin"]
CMD ["serve"]
