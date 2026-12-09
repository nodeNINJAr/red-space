# syntax=docker/dockerfile:1
FROM rust:1-bookworm AS rust-toolchain

FROM node:24-bookworm AS linux-builder

COPY --from=rust-toolchain /usr/local/cargo /usr/local/cargo
COPY --from=rust-toolchain /usr/local/rustup /usr/local/rustup
ENV CARGO_HOME=/usr/local/cargo \
    RUSTUP_HOME=/usr/local/rustup \
    PATH="/usr/local/cargo/bin:${PATH}" \
    APPIMAGE_EXTRACT_AND_RUN=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        build-essential ca-certificates file libayatana-appindicator3-dev libfuse2 \
        libgtk-3-dev librsvg2-dev libssl-dev libwebkit2gtk-4.1-dev libxdo-dev \
        patchelf pkg-config xdg-utils \
    && rm -rf /var/lib/apt/lists/*

RUN cargo install tauri-cli --version "^2" --locked

WORKDIR /workspace

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html postcss.config.cjs tailwind.config.cjs tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
COPY src-tauri ./src-tauri
COPY tests ./tests

RUN npm test \
    && npm run build \
    && cargo test --manifest-path src-tauri/Cargo.toml \
    && npm run desktop -- build --bundles deb,appimage \
    && mkdir /installers \
    && cp src-tauri/target/release/bundle/deb/*.deb /installers/RedSpace.deb \
    && cp src-tauri/target/release/bundle/appimage/*.AppImage /installers/RedSpace.AppImage \
    && test -s /installers/RedSpace.AppImage \
    && chmod 0755 /installers/RedSpace.AppImage \
    && dpkg-deb --info /installers/RedSpace.deb

FROM scratch AS installers
COPY --from=linux-builder /installers/ /
