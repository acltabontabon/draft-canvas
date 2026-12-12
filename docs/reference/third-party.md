# Third-party acknowledgements

The open-source projects Draft Canvas builds on, and how to keep their credits current. Thank you to
their authors and maintainers.

Draft Canvas's own code is [Apache 2.0](../../LICENSE); third-party components keep their own
licenses. [THIRD_PARTY_LICENSES.txt](../../THIRD_PARTY_LICENSES.txt) holds the generated notices for
the web editor, desktop front end and Rust crates, and the apps link it from **About → Licences**.
The standalone relay ships apart from the app, so its crates' notices are in
[relay/THIRD_PARTY_LICENSES.txt](../../relay/THIRD_PARTY_LICENSES.txt), packed with its binary and
image. [NOTICE](../../NOTICE) holds project notices and logo attributions.

## In the editor

| Project | Used for |
| --- | --- |
| [React and React DOM](https://github.com/react/react) | User interface |
| [React Flow](https://github.com/xyflow/xyflow) (`@xyflow/react`, `@xyflow/system`) | Interactive canvas and connection handles |
| [React Aria Components](https://github.com/adobe/react-spectrum) | Accessible components and dialogs |
| [Zustand](https://github.com/pmndrs/zustand) | Editor and interface state |
| [idb](https://github.com/jakearchibald/idb) | IndexedDB document storage |
| [isomorphic-git](https://github.com/isomorphic-git/isomorphic-git) and [buffer](https://github.com/feross/buffer) | Diagram history in the browser; reading a repository's history in the command-line tool |
| [fflate](https://github.com/101arrowz/fflate) | ZIP backups and compressed collaboration invites |
| [yaml](https://github.com/eemeli/yaml) | Reading Docker Compose files, when a source is read and when a diagram's evidence is checked |
| [Marked](https://github.com/markedjs/marked) | Markdown in Text shapes; documentation pages on the website |
| [refractor](https://github.com/wooorm/refractor) and [Prism](https://github.com/PrismJS/prism) | Syntax highlighting in code blocks |
| [Simple Icons](https://github.com/simple-icons/simple-icons) | Technology logos |
| [D3](https://github.com/d3/d3) | Drag and zoom, through React Flow |
| [Workbox](https://github.com/GoogleChrome/workbox) | Offline service worker |

## Desktop and agents

| Project | Used for |
| --- | --- |
| [Tauri](https://github.com/tauri-apps/tauri) and its [plugins](https://github.com/tauri-apps/plugins-workspace) | Desktop shell, dialogs, window state, single instance, opening links, updates |
| [Rust MCP SDK](https://github.com/modelcontextprotocol/rust-sdk) | MCP server for coding agents |
| [Tokio](https://github.com/tokio-rs/tokio) | Async runtime, local IPC and sidecar I/O |
| [axum](https://github.com/tokio-rs/axum), [hyper](https://github.com/hyperium/hyper) and [tungstenite](https://github.com/snapview/tungstenite-rs) | Local-network collaboration relay |
| [socket2](https://github.com/rust-lang/socket2) and [if-addrs](https://github.com/messense/if-addrs) | Relay sockets and local network addresses |
| [Serde](https://github.com/serde-rs/serde) and [serde_json](https://github.com/serde-rs/json) | Serialization |
| [notify](https://github.com/notify-rs/notify) | File change notifications |
| [gitoxide](https://github.com/GitoxideLabs/gitoxide) (`gix`) and [flate2](https://github.com/rust-lang/flate2-rs) | Diagram history on the desktop |
| [rustix](https://github.com/bytecodealliance/rustix) | Reading a connected source's folder without following links |
| [trash](https://github.com/Byron/trash-rs) | Moving a deleted project diagram to the system's Trash |
| [security-framework](https://github.com/kornelski/rust-security-framework) and [url](https://github.com/servo/rust-url) | Relay access tokens in the macOS keychain; relay endpoints |
| [ts-rs](https://github.com/Aleph-Alpha/ts-rs) | TypeScript types from Rust payloads |
| [toml_edit](https://github.com/toml-rs/toml) | Editing agent config while keeping comments and order |
| [thiserror](https://github.com/dtolnay/thiserror) | Rust errors |
| [uuid](https://github.com/uuid-rs/uuid), [RustCrypto SHA-2](https://github.com/RustCrypto/hashes) and [subtle](https://github.com/dalek-cryptography/subtle) | Identifiers, content hashes, constant-time comparison |
| [base64](https://github.com/marshallpierce/rust-base64), [dunce](https://gitlab.com/kornelski/dunce) and [semver](https://github.com/dtolnay/semver) | Encoding, Windows paths, update versions |
| [objc2](https://github.com/madsmtm/objc2), [windows-rs](https://github.com/microsoft/windows-rs) (`windows-sys`) and [libc](https://github.com/rust-lang/libc) | macOS, Windows and system calls |

## The standalone relay

`relay/`, the relay people run themselves.

| Project | Used for |
| --- | --- |
| [Tokio](https://github.com/tokio-rs/tokio) and [hyper](https://github.com/hyperium/hyper) | Async runtime, HTTP and the WebSocket upgrade |
| [clap](https://github.com/clap-rs/clap) and [toml](https://github.com/toml-rs/toml) | Command line and configuration file |
| [Serde](https://github.com/serde-rs/serde) and [serde_json](https://github.com/serde-rs/json) | Serialization |
| [RustCrypto hashes](https://github.com/RustCrypto/hashes) (SHA-2, SHA-1), [subtle](https://github.com/dalek-cryptography/subtle) and [getrandom](https://github.com/rust-random/getrandom) | Token hashes and the WebSocket handshake, constant-time comparison, random tokens |

## Build, test and deploy tools

Not bundled in the apps.

| Project | Used for |
| --- | --- |
| [TypeScript](https://github.com/microsoft/TypeScript) and [DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped) | Type checking |
| [Vite](https://github.com/vitejs/vite), its [React plugin](https://github.com/vitejs/vite-plugin-react) and [Vite PWA](https://github.com/vite-pwa/vite-plugin-pwa) | Dev servers, builds, service worker generation |
| [esbuild](https://github.com/evanw/esbuild) | Building the command-line tool into one file |
| [Oxc / oxlint](https://github.com/oxc-project/oxc) and [tsx](https://github.com/privatenumber/tsx) | Linting and TypeScript scripts |
| [Vitest](https://github.com/vitest-dev/vitest) | Unit tests and coverage |
| [Playwright](https://github.com/microsoft/playwright) | Browser tests, screenshots, performance harnesses |
| [GitHub Actions cache](https://github.com/actions/cache) | Reusing the pinned Rust audit tool between CI runs |
| [axe-core](https://github.com/dequelabs/axe-core) and its [Playwright integration](https://github.com/dequelabs/axe-core-npm) | Accessibility checks |
| [React Testing Library](https://github.com/testing-library/react-testing-library), [jest-dom](https://github.com/testing-library/jest-dom) and [user-event](https://github.com/testing-library/user-event) | Component tests |
| [jsdom](https://github.com/jsdom/jsdom) and [fake-indexeddb](https://github.com/dumbmatter/fakeIndexedDB) | Test environments |
| [fast-check](https://github.com/dubzzz/fast-check) and [Proptest](https://github.com/proptest-rs/proptest) | Generated test cases |
| [Mermaid](https://github.com/mermaid-js/mermaid) | Checking Mermaid import, and the sequence text agents read, in tests |
| [DOMPurify](https://github.com/cure53/DOMPurify) | HTML sanitization used by Mermaid in tests |
| [ELK.js](https://github.com/kieler/elkjs) and [Ajv](https://github.com/ajv-validator/ajv) | Layout comparison harness; agent schema tests |
| [tempfile](https://github.com/Stebalien/tempfile), [muda](https://github.com/tauri-apps/muda) and [tokio-tungstenite](https://github.com/snapview/tokio-tungstenite) | Rust tests: temp folders, menu shortcut parsing, relay client |
| [Wrangler](https://github.com/cloudflare/workers-sdk) | Cloudflare deploys of the website and relay |

## Maintaining attributions

Add credits and notices in the same change that adds or updates a dependency or asset.

1. Add a row above: the upstream repository and what Draft Canvas uses it for.
2. For packages, run `npm run licenses` (needs installed npm dependencies and a working Cargo
   toolchain), review the output for missing license text, commit `THIRD_PARTY_LICENSES.txt`, then
   run `npm run licenses:check`. Never hand-edit that file; it is overwritten.
3. If a build copies a development dependency's code into what ships (as with the Tauri API and
   Workbox's service-worker runtime), add it to `BUNDLED_DEV` in
   [`scripts/third-party-licenses.mjs`](../../scripts/third-party-licenses.mjs).
4. For copied code, SVGs, fonts or other assets, record the upstream version or commit, source,
   license and modifications next to the files, and keep required notices with them. The generator
   does not find these.
5. Keep required upstream NOTICE text.

The generator covers the root production npm tree and Cargo metadata, and writes the relay's crates
to `relay/THIRD_PARTY_LICENSES.txt`; website and dev-only npm packages are outside it.

### Simple Icons and brand assets

- The full [Simple Icons](https://github.com/simple-icons/simple-icons) catalog ships from the pinned
  npm package. After changing the pinned version, run `npm run icons:generate`
  ([`scripts/technology-catalog.mjs`](../../scripts/technology-catalog.mjs)); `npm run icons:check`
  and unit tests catch stale assets.
- Builds add the asset credits and the generated
  [per-icon source, guidelines and license index](../../src/nodes/technologyCatalog/NOTICE.txt) to
  **About → Licences**.
- Simple Icons is [CC0-1.0](https://github.com/simple-icons/simple-icons/blob/develop/LICENSE.md), but
  individual icons can have other licenses and brand guidelines; see the
  [upstream disclaimer](https://github.com/simple-icons/simple-icons/blob/develop/DISCLAIMER.md).
  Keep each bundled logo's notices. Brand names and logos belong to their owners and imply no
  endorsement.
- The Apache Kafka logo is the Apache Software Foundation's, under Apache-2.0; see the
  [ASF logo guidance](https://apache.org/logos) and [NOTICE](../../NOTICE).
