# The website

How draftcanvas.dev, its docs, the hosted editor and the relay are built and deployed. One verified
build serves every address, all hosted on Cloudflare.

| URL | What it is | Source |
| --- | --- | --- |
| `draftcanvas.dev/` | Landing page | `www/` |
| `draftcanvas.dev/docs/` | Guides and user-facing reference | `docs/`, rendered by `www/scripts/docs.mjs` |
| `app.draftcanvas.dev/` | The editor (Stable) | `dist/`, unchanged |
| `preview.draftcanvas.dev/` | The editor ([Draft Canvas Preview](#draft-canvas-preview)) | The same build, `www/cloudflare/app-preview.jsonc` |
| `www.draftcanvas.dev/` | Redirect to the apex | `www/cloudflare/www.js` |
| `relay.draftcanvas.dev`, `relay-preview.draftcanvas.dev` | Each channel's live-collaboration relay ([below](#the-collaboration-relay)) | `www/cloudflare/relay.js` |

The relay people run themselves (Bring Your Own Relay) is a different program, `relay/`, with its
own [protocol](relay-protocol.md) and [guide](../guides/relay.md); nothing here deploys it.

## The source

`www/` is a separate Vite project (own lockfile, plain JavaScript, one stylesheet) sharing no
dependency with the app.

```bash
npm run site:dev        # site only, :5280, hot reload
npm run build:web       # editor + site, assembled into dist-web/
npm run site:preview    # build:web, then serve each host as deployed (:4174 site, :4175 editor)
npm run e2e:web         # checks against the assembled artifact
```

Run `site:preview` before shipping: `scripts/serve-web.mjs` mimics the hosts' trailing-slash
redirects and 404 pages. `www/vite.config.js` fills in the root `package.json` version for the
desktop installer links and generates the site's CSP with `connect-src 'none'`.

## The landing page

`www/index.html` is a static page: one screen of words, five plates that follow one diagram through
what Draft Canvas does, the film, and the downloads.

- **Release state:** `www/scripts/siteState.mjs` decides once, at build time, what the page may say
  about 2.0, and writes the title, description, eyebrow, actions and notes from it.

  | State | When | The page says |
  | --- | --- | --- |
  | `released` | The root `package.json` version is a stable 2.0.0 or later | Draft Canvas 2.0, with the editor and the download as its actions |
  | `preview` | Not released, `DC_PREVIEW_VERSION` names a 2.x version and `www/preview.json` is `auto` | 2.0 is in Preview; **Try 2.0 in Preview** leads, with Stable beside it and named by its version |
  | `upcoming` | Otherwise | 2.0 is coming; the actions stay Stable's |

  `DC_SITE_STATE=released|preview|upcoming npm --prefix www run build` builds one on purpose, to look at.
- **Plates:** each picture is a capture of the editor in `www/public/stories/`, light and dark. The
  connector drawn from one plate to the next is measured in `www/src/wires.js`; without JavaScript
  there are no connectors and nothing else is missing.
- **Film:** `www/public/film/draft-canvas-2.mp4`, its captions (`.vtt`) and its poster. Its parts and
  their start times are `www/film.json`, the one place they are kept. With no film file the build
  leaves out the film and every link to it; with one, it stops if the captions or the poster are
  missing or the times are not filled in.
- The film is never fetched before it is wanted and never starts by itself.
- **Jumping to a part:** a browser asks for the film from the middle (an HTTP range request), which
  Cloudflare's static files answer with the whole file. `www/cloudflare/site.js` stands in front of
  `/film/*.mp4` alone and answers with the part asked for. `scripts/serve-web.mjs` runs the same Worker,
  so the browser tests go through it.

## The documentation

- **Published:** the documents listed in `docs/index.md`, whose headings and links also set the
  sidebar groups and reading order. A page's first paragraph, cut to 180 characters, is its
  description. Links to source code, workflows and unpublished files point to GitHub.
- **Link checks:** broken document, section and image links fail `npm run site:build`. Anchors use
  GitHub's slug rule, as in `tests/docs.test.ts`.
- **Publishing:** docs ship with the site. A docs-only push waits for the next site deploy or release.
- **Preview:** with `npm run site:dev`, refresh `http://localhost:5280/docs/` to see an edit.

## Media

| Command | Regenerates |
| --- | --- |
| `node www/scripts/story-captures.mjs` | The five plates' pictures in `www/public/stories/`, from the editor running on `:6210` (its header lists the options) |
| `npm --prefix www run social` | `og-image.png` and the Apple touch icon |

Outputs are committed, so deploys need no browser. Run `social` after changing the headline or the
first plate's picture, and check that the headline stays legible at small preview sizes.

## Deploying

`pages.yml` is the only deploy workflow. It deploys with Wrangler in this order: relay, `app/`,
`site/`, then the `www.` redirect. A release deploys all four. Every other run deploys `site/` and the
redirect beside the editor production is serving, unless it is an explicit rollback or bootstrap.

**Ways in:**

- **Release:** `release.yml` passes the verified artifact after CI and desktop acceptance, for a
  stable tag that is newest in production ([release channels](releases.md#release-channels)).
- **Site change:** `pages-site.yml` calls it on a push to `main` touching `www/`,
  `scripts/assemble-web.mjs` or either deploy workflow. It waits until production serves the version
  `package.json` names; that release's deploy publishes the change instead.
- **On demand, from `main`:** pick `channel` (`production`, or `preview` for
  `preview.draftcanvas.dev`). Then pick a mode:
  - mode `site` (production only);
  - mode `release` with `tag`: a published release newer than the channel serves, when its own
    release run could not deploy it. The same rules decide as for a release, and it never goes back;
  - mode `rollback` with `tag` (see the [withdrawal procedure](releases.md#withdrawal-and-recovery-procedure));
  - mode `bootstrap` with `tag`, which is described below.

  A Preview tag may come from `main` or `develop/2.x`; a production tag only from `main`.

Off a release, `pages.yml` builds the editor from a published release: the one production serves, or
the release, rollback or bootstrap `tag`. The site and docs come from the workflow commit.
- **Acceptance tests:** Chromium, Firefox and WebKit, using that release's offline editor tests with
  the site's web tests and example fixtures.
- **From the release:** the relay and the editor's hosting files (`relay*.js`, `relay.jsonc`,
  `app.jsonc`, `app.headers`).
- **Unit tests:** the build runs that release's unit tests except four that would hold the release to
  this commit. CI runs all four against their own commit.
  - `tests/docs.test.ts` (its own Markdown) and `tests/semantics-doc.test.ts` (what its connectors can
    say). The site build checks the published docs' links.
  - `tests/release-channel.test.ts` and `tests/deploy-web.test.ts` (its deploy rules, held to this
    commit's Worker configs). The deploy itself goes by `main`'s rules.

After a production deploy, run `node scripts/check-live-site.mjs` from your own machine: it asks
draftcanvas.dev for parts of the film and fails unless exactly those come back. It is read-only and
needs no credentials. No workflow runs it: Cloudflare's Bot Fight Mode challenges GitHub's runners, so
there it gets a 403 and never reaches the film.

### Draft Canvas Preview

`app-preview.jsonc` and `relay-preview.jsonc` deploy the same editor build and relay as production,
to `preview.draftcanvas.dev` and `relay-preview.draftcanvas.dev`. A release never deploys Preview: a
maintainer dispatches this workflow with channel `preview` and mode `release` and the tag.
- **Its own Workers:** `draftcanvas-app-preview` and `draftcanvas-relay-preview`.
- **Its own relay state:** the relay's Durable Object namespace belongs to its Worker, and it has its
  own rate-limit namespace (`1002`).
- **Its own pages:** `ALLOWED_ORIGINS` admits only the Preview origin and the desktop webview. The
  production relay does not admit Preview, so Preview can never fall back to it.
- **How the editor knows which it is:** it tells the channels apart by its own origin.

The assembled editor also carries `version.json`, served uncached: its version, document format,
IndexedDB versions, protocols and relay migrations.

### The link to Draft Canvas Preview

The landing page shows **Try what's next · Draft Canvas Preview** under its main actions. It never
replaces either action, and appears only while the newest successful `preview` deployment record is
newer than what production serves.
- **How:** the site build decides with `main`'s rules (`DC_PREVIEW_VERSION`, set in `pages.yml`),
  and `www/scripts/previewLink.mjs` writes the link.
- **Override:** setting `www/preview.json` to `{"link": "hidden"}` hides it whatever the records say.
- **Keeping it current:** the link is decided again whenever the site is built. After deploying
  Preview, run **Deploy site changes** (`pages-site.yml`) from `main` to show or hide it at once.

### The deploy boundary

Only the `cloudflare` job holds Cloudflare credentials, and it runs nothing the tag or the
artifact supplies.
- It checks out `main` once and installs Wrangler from that checkout's lockfile with
  `--ignore-scripts`.
- It runs `scripts/deploy-web.mjs`.
- From the artifact it takes only static assets, Worker sources (bundled by Wrangler, never run) and
  the Wrangler configs. Each config is checked first: the channel's own Worker name, no route, an
  allowlist of keys (no `build` command), and relay migrations that only extend the deployed ones. A
  release made before configs dropped their routes (v1.22.1 and earlier) may name only the channel's
  own custom domain, and Wrangler is given a copy without it.

Each deploy keeps a **GitHub Deployments record** (environment `production`, task `deploy:web`):
- what it meant to deploy (version, editor commit, parts, relay migrations, any versions a rollback
  withdraws);
- `start:<part>` and `done:<part>` statuses around each Wrangler call;
- `success` at the end. A failed or cancelled run is marked `error`.

Every Worker version is deployed with `--tag vX.Y.Z --message <commit>`.

Before deciding, the job reads the records and the tag of each Worker's live version. Where Cloudflare
and the records differ, Cloudflare wins and is recorded as a `reconcile`.

**Rules:**
- No deploy goes below the highest version that may be live in any part it touches. That includes
  runs that failed or stopped part-way. An older release is skipped, never deployed.
- The same version may be finished only from the same commit.
- A withdrawn version comes back only through another rollback.
- A live Worker without a version tag, or a channel with no records, means its state is unknown.
  Every deploy then refuses until a **bootstrap**: a dispatch with mode `bootstrap` and the release
  production should be serving (`v1.22.1` the first time). It re-deploys that release through the
  same verified path, so the state is known from then on.

### Credentials and approvals

- `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` exist only as **environment secrets** of the
  `production` environment, never at repository level.
  - A called workflow sees only the secrets it declares and is passed, even in a job that names an
    environment. `pages.yml` declares both under `workflow_call`, and `release.yml` and
    `pages-site.yml` pass them by name (`tests/workflow-secrets.test.ts` holds every caller to it).
    The caller has none to pass, so the deploy job's environment supplies them; no other job names an
    environment, so none can read them.
  - Older tags' workflows name the retired `cloudflare` environment, which holds nothing, so a re-run
    of one cannot deploy.
- The same two secrets exist separately in the `preview` environment, which deploys only from `v*`
  tags and `main`. Its token reaches only `draftcanvas-relay-preview` and `draftcanvas-app-preview`.
- `production` requires a reviewer, and deploys only from `v*` tags and `main`.
- The token is an account-owned API token with **Workers Editor** scoped to the specified Workers
  (`draftcanvas-relay`, `draftcanvas-app`, `draftcanvas-site`, `draftcanvas-www`) and no zone
  permission. A token that can edit other Workers, or the zone, stays out of CI.
- Custom domains don't support per-Worker roles yet, so they are attached once by a maintainer, in
  the dashboard (Worker → Settings → Domains & Routes). Wrangler sets a config's custom domains on
  every deploy, changed or not, which needs zone access, so the configs name none and a deploy never
  touches a domain.
- A tag ruleset limits who can create `v*` and `desktop-v*` tags.

### Cloudflare

Each config in `www/cloudflare/` is one Worker. Its custom domain is attached once by a maintainer,
which creates the DNS record and certificate, and is not in the config. `wrangler deploy` applies the
relay's Durable Object migration in `relay.jsonc`. The deploy's credentials are described in
[Credentials and approvals](#credentials-and-approvals).

Wrangler is pinned in `www/cloudflare/package.json` and its lockfile. The deploy installs it from
`main` with `npm ci --ignore-scripts`. To upgrade, change the version and run
`npm install --package-lock-only` there.

`app.headers` becomes the editor's `_headers`. It forbids framing with a CSP header
(`frame-ancestors 'none'`, which the build's CSP meta tag cannot enforce) and `X-Frame-Options: DENY`
for older browsers. Never set `Cross-Origin-Opener-Policy` there: it breaks the
[old-address handoff](#the-old-address), which uses `window.opener`.

### Edge TLS policy

The editor is a Worker custom domain, so Cloudflare terminates TLS. The zone should require TLS 1.2
at minimum, with TLS 1.3 enabled. That zone setting is managed outside the deploy and covers every
proxied hostname in `draftcanvas.dev`.

`node scripts/check-cloudflare-tls.mjs` reads the zone settings and fails on a mismatch, without
changing them. It needs `CLOUDFLARE_ZONE_ID` and a read-only `CLOUDFLARE_TLS_API_TOKEN`.

### The collaboration relay

The relay carries a [live session](../guides/collaborating.md)'s knock, offer and answer until the
browsers connect directly.

- **Sees:** encrypted messages, a random 128-bit room id, origins, IP addresses, sizes and timing.
- **Stores:** only the owner claim, a SHA-256 of the secret in the handshake
  (`Sec-WebSocket-Protocol: draft-canvas.relay.v1, host.<secret>`). Another host is closed with 4003.
  Each owner connection or departure renews the claim for 12 hours. Nothing is logged: observability
  is off in `relay.jsonc`.
- **Origins:** only `ALLOWED_ORIGINS`; by default the web editor and the desktop app.
- **Owner reconnects:** replace a socket the relay still thinks is open.

| Limit | Value |
| --- | --- |
| Sockets per room | One owner and 32 joining sockets, at most 4 of them from one address (per /64 for IPv6) |
| Text frames | At most 17,408 characters, or the socket is closed; a message's `data` at most 16,384, or it is dropped as malformed |
| Messages | 30 per 10 seconds per socket; the owner may send that many for every joining socket, since it answers each. Past it, the owner's frames are dropped, never its socket. |
| New sockets | 60 per minute per address |
| Room lifetime | 15 idle minutes, or 12 hours at most |

The rules live in `www/cloudflare/relay-room.js` (no Cloudflare code; `tests/relay-room.test.ts`), and
`relay.js` is the Durable Object adapter. `npm run dev:relay` runs `scripts/dev-relay.mjs`, a Node
relay on port 8791 for development and e2e that also admits `http://localhost:*` and
`http://127.0.0.1:*` (`tests/dev-relay.test.ts`).

Builds read `VITE_COLLAB_RELAY` (default `wss://relay.draftcanvas.dev`; `ws://localhost:8791` under
`npm run dev`; empty for none) and add it to the CSP's `connect-src`.

One hosted build serves both web channels, and each has its own relay: a page loaded from exactly
`app.draftcanvas.dev` uses `relay.draftcanvas.dev`, one from exactly `preview.draftcanvas.dev` uses
`relay-preview.draftcanvas.dev`, and any other origin is self-hosted and uses the relay it was built
with (`src/lib/channel.ts`). A build made with a hosted relay names both in its CSP. The desktop app
is Preview when its version is a prerelease and Stable otherwise; its relay and the links it makes
follow that channel.

- **Your own relay:** deploy `relay.js` as your own Worker, or anything with the same contract, and
  set `ALLOWED_ORIGINS` to your editor's origin. Build with `VITE_COLLAB_RELAY=wss://…`; see
  [Self-hosting](../guides/self-hosting.md#live-sessions).
- **Desktop:** its CSP is fixed in `src-tauri/tauri.conf.json`; add another relay there too.

### The old address

The editor's first address, `acltabontabon.com/draft-canvas/` on GitHub Pages, is retired: nothing is
published there and old links don't forward. IndexedDB is per origin, so diagrams saved there are
invisible to `app.draftcanvas.dev`.

- **Handoff:** a browser with the old editor cached offline can still run it. Its **Bring my
  diagrams** opens `app.draftcanvas.dev/#handoff` and sends a Library backup with `postMessage`; both
  sides check the exact origin and window. The app still receives it (`src/storage/handoff.ts`).
- **Path-independent storage:** database names and the `draft-canvas.` preference prefix never derive
  from the path; `tests/privacy.test.ts` enforces it.
