# Releases

How maintainers release Draft Canvas: the changelog, tags and gates, desktop updates and signing,
Homebrew, dependency triage, and withdrawing a bad release.

## Release notes

Write user-facing changes only in `CHANGELOG.md`. Release notes, desktop update notes and What's New
are generated from it (`scripts/changelog.mjs`).

- Group changes under `### Shared`, `### Desktop` or `### Web`, then
  [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) categories at `####`: Added, Changed,
  Deprecated, Removed, Fixed, Security. Omit empty headings.
- The paragraphs under the version heading are how the release introduces itself, on its release
  page and in the app: the first is its headline, any after it its introduction. Both are optional;
  a release without them is listed by its first highlight, or by how many changes it has.
- Highlight a bullet with a bold title and `<!-- highlight -->`.
- `<!-- illustration: name -->` on a line of its own, after the introduction, gives the release
  one of the app's own drawings in What's New and on its page in the app. The names are the ones
  listed in `src/ui/About/sketchNames.ts`, each drawn in `illustrations.tsx`; a name the app does
  not have fails `tests/changelog.test.ts`. It is never printed in release notes.
- Minor and major releases get a launch-style page; a patch opts in with `<!-- launch -->` on its own
  line in a platform section.
- A launch page can include screenshots listed in `docs/media/releases/vX.Y.Z/screenshots.json`: an
  array of `{ "file": "review-panel.png", "alt": "What it shows", "platform": "desktop" }`, where platform is
  `shared`, `desktop` or `web` and `file` is a lowercase kebab-case PNG in the same directory. The
  generator validates the images. Without a manifest there is no gallery.
- From 2.0 on, a release's page links the command-line file `Draft-Canvas_<version>_cli.mjs` under
  **Command line** (`commandLine` in `scripts/release-notes.mjs`), a desktop preview's included.
  Nothing is written for it in the changelog, and an earlier release has none.

```markdown
### Shared

#### Changed

- **Clearer connectors** — captions stay visible while editing.
  <!-- highlight -->
```

### In the app

**About Draft Canvas** has three sections: About, What's New and Release History. All three read
what ships with the build, so they work offline and nothing is fetched.

- `journal` in `scripts/changelog.mjs` turns the changelog into the release list (version, date,
  headline, introduction, drawing, highlights and a count of each kind of change) and each
  release's notes in full, for the platform being built. `vite.config.ts` serves them as
  `virtual:release-highlights` and `virtual:release-notes`; the notes are a chunk of their own,
  loaded when a release's page or a search of the history first asks.
- What's New leads with the installed release. On a patch it leads with the minor release the
  patch belongs to, with what the patches added above it.
- A release that opens a major version can be told as an edition: its stories as chapters, each
  with a picture, a few lines and one thing to try, in place of the list of highlights. The copy
  is `src/releases/editions.ts`, keyed by major version, and is product copy, not changelog text.
  Each picture is the bundled example drawn by `renderDocumentSvg`
  (`src/ui/About/EditionPicture.tsx`), and what each action does, and where it gives way to a link
  to its guide, is `src/commands/whatsNew.ts`. A release with no edition is told as before.
- A release can be rehearsed before it is cut. `DC_RELEASE_AS=2.0.0 npm run dev` (or a build)
  runs this checkout as that release will be: About and What's New say that version, and the
  changelog's `[Unreleased]` is read as its notes. Use it to read What's New before bumping the
  version; `npm run e2e:rehearsal` drives the welcome and the edition in such a build. No release
  build sets it.
- The installed version is called **Installed**, never the latest. Anything newer is mentioned
  only where the app already knows: a build the web app has fetched, or what the desktop updater
  last found on its channel.
- `ARCHIVED_RELEASES` in `src/releases/productReleases.ts` keeps the headlines of releases from
  before the changelog carried them; the changelog wins wherever it says something.
- Support is one optional link in About, to the address in `PRODUCT.support.paypal`
  (`src/product.ts`). It is shown only for an `https:` PayPal address; set to `null`, or anything
  else, nothing is shown.

## Release workflow

1. Rename `[Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD` and add an empty `[Unreleased]` above it.
2. Set `package.json` and `package-lock.json` to `X.Y.Z`.
3. Update the compare links at the end of the changelog:

   ```markdown
   [X.Y.Z]: https://github.com/acltabontabon/draft-canvas/compare/vPREVIOUS...vX.Y.Z
   [Unreleased]: https://github.com/acltabontabon/draft-canvas/compare/vX.Y.Z...main
   ```

4. Preview the release notes and What's New:

   ```bash
   npm run release:notes -- vX.Y.Z
   npm run release:whats-new -- desktop    # or web
   ```

   Before the dated section exists, add `--draft`, or `--draft X.Y.Z` for What's New.

5. For the release that opens a major version, remove the README's note that the version is in
   development (everything between its `in-development` markers). `npm run check` fails while a
   stable version still carries it.
6. Commit, push, then push the `vX.Y.Z` tag.

The tag runs `release.yml`. Its first job classifies the tag with `scripts/release-channel.mjs`, read
from `main`, never from the tag. Then come full CI, a draft release and the desktop release. After
that succeeds, the [website deploys](website.md#deploying) and [Homebrew](#homebrew-releases)
updates. Both happen only for a stable release that is the newest of its kind.

## Release channels

| Channel | Address | Serves | Storage |
|---|---|---|---|
| Stable | `app.draftcanvas.dev`, relay `relay.draftcanvas.dev` | the newest stable release | the long-standing origin |
| Draft Canvas Preview | `preview.draftcanvas.dev`, relay `relay-preview.draftcanvas.dev` | a release a maintainer deploys there, of any kind | its own origin, so diagrams and settings stay apart |

**What each tag does:**

| Tag | Stable web | Preview web | GitHub "Latest" and Homebrew |
|---|---|---|---|
| `vX.Y.Z`, newest of its kind | deployed | not by the release | yes, if the newest published stable release |
| `vX.Y.Z`, older than what a channel may serve (a 1.x fix after 2.0) | skipped | skipped | no |
| `vX.Y.Z-alpha.N`, `-beta.N`, `-rc.N` | never | not by the release | no |
| `desktop-vX.Y.Z-alpha.N` / `-beta.N` | never | never | no |
| anything else (`-preview.1`, `-beta`, `+build`) | the release stops | the release stops | — |

**Rules:**
- A release run deploys only Stable. Preview gets a published release when a maintainer dispatches
  **Deploy the web** (`pages.yml`) with channel `preview` and mode `release`.
- Neither channel ever moves backwards.
- Preview never serves the site, and its Workers, Durable Objects and rate limits are its own.
- Preview may be released from a development branch; production only from `main`.
- Preview stays up after a stable release, so people can bring their work across.

**The 1.x document format is frozen at v34.** Draft Canvas 2.x saves v35 and up, which 1.x refuses
as newer. The 1.x line holds the freeze with its own `tests/format-freeze.test.ts`.

## Versions and previews

- A release is tag `vX.Y.Z`, matching `package.json`; web and desktop share it.
- A prerelease of everything is tag `vX.Y.Z-alpha.N`, `-beta.N` or `-rc.N`, also matching
  `package.json`. It never reaches Stable's web; a maintainer may deploy it to Preview, and it may be
  tagged on `develop/2.x`. Its compare link at
  the end of the changelog names that tag (`compare/vPREVIOUS...vX.Y.Z-rc.N`), which is how What's
  New and its notes tell it from a desktop preview: without the link they take any prerelease for
  one. `[Unreleased]` keeps the headline and introduction the release itself will open with, over an
  empty `### Shared`, so the release folds its prereleases in and can still be rehearsed.
- A desktop preview is tag `desktop-vX.Y.Z-alpha.N` or `-beta.N`. It runs `desktop-release.yml` on its
  own and creates a prerelease whose notes include Shared and Desktop changes. Its `X.Y.Z` may equal
  or lead `package.json`, never trail it.
- Every version, previews included, needs a dated `CHANGELOG.md` section.
- To rebuild an existing release's files, run `desktop-release.yml` by hand with its tag. A run from
  `main` builds a tag only if it is in `main`'s history, because that run can write `main`'s caches.
  For a tag that isn't (a preview tagged on another branch), run the workflow from the tag itself:
  `gh workflow run desktop-release.yml --ref TAG -f tag=TAG`.
  A tag from before the CLI or the relay existed is rebuilt without them.

## Release gates

- The desktop release publishes nothing and moves no update channel until the version and updater
  signatures check out, the arm64 macOS app starts, and the Windows app installs and starts. The
  Intel macOS package is cross-compiled and never started in CI.
- The headless CLI is built in the release's own `cli` job, with read access and no secrets, run
  once, and published as `Draft-Canvas_<version>_cli.mjs` beside the installers: it is in
  `SHA256SUMS.txt` and under the same build attestation.
- The standalone relay (`relay/`) is built in the release's `relay` job, with read access, no
  secrets and no build cache: static Linux binaries for x64 and arm64, each started where it was
  built, published as `Draft-Canvas_<version>_relay_linux_<arch>.tar.gz` under the same checksums
  and attestation. Its container image (`ghcr.io/acltabontabon/draft-canvas-relay`) is made from
  exactly those archives, scanned before it is pushed, and tagged `X.Y.Z`; a stable release also
  moves `X.Y` and `latest`. Only a tag run moves an image tag.
- The web deploy publishes the artifact verified in the same run and checks its recorded commit and
  version. It decides again at its own boundary, from the deployment records and what Cloudflare
  reports as live ([Deploying](website.md#deploying)). A prerelease cannot reach production through
  any entry point: tag, call, dispatch, retry or rollback.
- Performance budgets gate tag pushes only; see [Performance](performance.md#performance-acceptance).
- Keep release tags and publishing workflows limited to trusted maintainers.

## Desktop updates

What users see is in [Draft Canvas Desktop](../guides/desktop.md#updates).

<!-- Drawn in Draft Canvas: ../media/reference/desktop-updates.json, rendered by e2e/og-diagram.ts. -->
![The desktop updater reads the channel manifest on GitHub Releases, offers a newer version, and quits safely before replacing the app.](../media/reference/desktop-updates.png)

The app reads `github.com/acltabontabon/draft-canvas/releases/download/desktop-updates/<channel>.json`.
The installed version picks the channel, and nobody is downgraded:

| Installed | Reads | Is offered |
| --- | --- | --- |
| a 2.x+ prerelease (Preview) | `preview.json` | the newest newer 2.x+ prerelease, or release |
| a 1.x prerelease | `alpha.json` | the newest newer 1.x prerelease, or release |
| a release | `stable.json` | newer releases only |

1.x prereleases still read `alpha.json`, because the channel is compiled into each build.

A check ends in one of four states, and Settings → Updates says which:

- **Up to date:** the channel's manifest offers nothing newer.
- **Channel unavailable:** the manifest is missing (a 404, such as `preview.json` before the first
  Preview build) or couldn't be reached. This is never shown as up to date. The daily check tries
  again.
- **Verification failed:** the download didn't pass the signature check, so it was thrown away.
- **Update available.**

When the offered version is a new major, the panel opens with a short notice about it. The notes
carry the same notice in plain text, for copies whose panel predates it.

- The page has no updater permission; it calls the Rust `update_*` commands
  (`src-tauri/src/updater/`). Installing goes through the quit flow (`quit.rs`, `Purpose::Update`).
- A downloaded update lives in memory, so a restart re-downloads and re-verifies it.
- Keep the updater plugin's `zip` feature off (it pulls in vulnerable ZIP code), and `rustls-tls` and
  `system-proxy` on.

### Update channels

The release's `channels` job (`desktop-update-pointer.yml`) re-verifies the files from their public
addresses. Then it moves the rolling `desktop-updates` release forward, as `channelsToWrite` in
`scripts/update-manifest.mjs` decides:

| Release | `alpha.json` | `preview.json` | `stable.json` |
| --- | --- | --- | --- |
| 1.x prerelease | written | — | — |
| 2.x+ prerelease | — | written | — |
| release | written | written | written |

- Each file only moves forward, so a 1.x release after 2.0 moves none of them.
- Each file is checked again just before its own upload. A missing file is created.
- Until the job succeeds, nobody is offered the release.
- If it fails, fix the cause and run **Actions → Desktop update channels** with the tag. There is no
  need to rebuild.

### Signing

| Kind | Status | Secrets |
| --- | --- | --- |
| Update signing (Tauri minisign) | In use. The app refuses packages not signed by its built-in key for the announced version (`requireSignedVersion`). | `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` |
| macOS code signing and notarization | Not configured; builds are ad-hoc signed | `APPLE_CERTIFICATE` (base64 `.p12`), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` |
| Windows Authenticode | Not configured; installers are unsigned | `WINDOWS_CERTIFICATE` (base64 `.pfx`), `WINDOWS_CERTIFICATE_PASSWORD` |

- OS signing is optional: the `Prepare OS signing` step in `desktop-release.yml` uses its secrets
  when present, and nothing is skipped without them. Update signatures are always required.
- When OS signing is added, update the "not signed or notarized" text in `scripts/release-notes.mjs`.

### Update key setup

The public key is in `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`). For a new key:

1. Run `npx tauri signer generate -w ~/.tauri/draft-canvas-updater.key` and choose a password.
2. Back up both the private key and its password offline. Installed copies accept only this key;
   losing it means everyone reinstalls by hand. Never commit it.
3. Put the `.pub` contents in `plugins.updater.pubkey`.
4. Add `TAURI_SIGNING_PRIVATE_KEY` (file contents) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` as
   Actions secrets.

`node scripts/update-manifest.mjs check-config` reports readiness; releases fail without the secret
or a real key.

### Testing an update locally

1. Generate a throwaway key: `npx tauri signer generate --ci -p "" -w /tmp/dc-e2e.key`.
2. Write `e2e.conf.json` outside the repository: an old `"version"`, the throwaway pubkey,
   `endpoints: ["http://127.0.0.1:8787/{{channel}}.json"]`, `dangerousInsecureTransportProtocol: true`,
   `bundle.createUpdaterArtifacts: true`, and its own `identifier` and `productName`.
3. Build, copy the `.app` to a writable folder, then build again with a newer `"version"`:

   ```bash
   TAURI_SIGNING_PRIVATE_KEY=/tmp/dc-e2e.key TAURI_SIGNING_PRIVATE_KEY_PASSWORD= \
     npx tauri build --bundles app --config e2e.conf.json
   ```

4. Put the newer `.app.tar.gz` and `.sig` in a folder under their release names, such as
   `Draft-Canvas_<newer>_macOS_arm64.app.tar.gz`. The manifest needs a signature for every platform,
   so also copy the `.sig` as `Draft-Canvas_<newer>_macOS_x64.app.tar.gz.sig` and
   `Draft-Canvas_<newer>_Windows_x64.exe.sig`. Then serve a manifest. Name it `preview.json` instead
   if the older build is a 2.x+ prerelease, or `alpha.json` if it is a 1.x prerelease:

   ```bash
   node scripts/update-manifest.mjs build <newer> <folder> --base-url http://127.0.0.1:8787 > <folder>/stable.json
   python3 -m http.server 8787 --bind 127.0.0.1 --directory <folder>
   ```

5. Open the older copy. After about 15 seconds, choose **Download**, then **Update and restart**.

## Homebrew releases

After a stable desktop release (never a prerelease), `release.yml` runs `homebrew.yml`. It checks both
DMGs against `SHA256SUMS.txt`, updates only `Casks/draft-canvas.rb` in
[the tap](https://github.com/acltabontabon/homebrew-tap), and refuses older versions. A failure does
not affect the release, the web deploy or the update channels.

To retry, or after a manual desktop rebuild, run **Actions → Homebrew** with the stable tag. Fix
failures first; never bypass checksums.

### Credentials

1. Create an Ed25519 deploy key for Draft Canvas.
2. Add the public key to `acltabontabon/homebrew-tap` with write access.
3. Save the private key as the `HOMEBREW_TAP_DEPLOY_KEY` Actions secret in this repository.

`GITHUB_TOKEN` cannot push to the tap; missing credentials fail the workflow.

## Dependency triage

- `npm run audit:npm` scans both lockfiles and blocks unaccepted high and critical advisories.
- `npm run audit:rust` blocks vulnerabilities, unsoundness and yanked crates.
- Network errors and malformed reports fail. The scan also runs weekly.

Update compatible dependencies first. If no fix exists, add an entry to
[advisory-exceptions.json](../../.github/advisory-exceptions.json) with ecosystem, id, package,
reason, tracking reference and expiry. Expired or incomplete entries fail.

The current exception, RUSTSEC-2024-0429 (glib, reached only through Tauri's Linux GTK stack), records
its reasoning and way out in that file. It must be resolved before a Linux desktop build ships. Renew
it a month at a time, after checking `cargo update --dry-run` and `cargo tree -i glib` for each
target.

## Withdrawal and recovery procedure

1. Stop promoting the bad release. Never delete users' files or clear browser storage.
2. Desktop: run **Actions → Desktop update channels** with the last good tag and `force` on. This
   stops new offers but does not downgrade installed copies, so also ship a fix.
3. Homebrew: submit a reviewed tap correction. The automatic workflow refuses downgrades, and a tap
   rollback does not downgrade installed copies.
4. Web: run **Actions → Deploy the web** from `main` with mode `rollback` and `tag` set to the last
   good stable release. Tick `relay` only if the relay must go back too.
   - The deploy refuses unless both releases have the same document format, IndexedDB versions,
     collaboration and relay protocols, and relay Durable Object migrations. If they differ, ship a
     forward fix.
   - A rollback withdraws every newer version that may be live. An ordinary run, a retry included,
     can never bring one back; only another explicit rollback can.
   - Afterwards, check asset loading, reopening documents and service-worker scope.
5. Before offering an older editor, test it on exported disposable documents. If it cannot read
   current files, ship a forward fix instead. Never bypass validation or rewrite users' files.
6. Publish an incident note (affected versions, workarounds, recovery steps) and keep the bad release
   visible with a warning.
