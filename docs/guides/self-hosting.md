# Self-hosting Draft Canvas

Build the web app and serve it yourself. It is a static site with no backend.

## Build

You need Node.js 22.22.2 or later. Check out a stable `vX.Y.Z` tag of the
[repository](https://github.com/acltabontabon/draft-canvas) and run:

```bash
npm ci
npm run build
```

Deploy `dist/`; `npm run preview` tries it locally. To host the landing page and docs too, run
`npm ci --prefix www` and `npm run build:web`, then deploy `dist-web/site/` (landing page and docs)
and `dist-web/app/` (the web app, the same as `dist/`) as two sites.

## Serve

- Serve at `/` or a folder such as `/editor/`, redirecting folder URLs to a trailing slash.
- Return 404 for unknown paths. Send correct JavaScript and CSS content types.
- Use HTTPS (except on localhost) for offline use and the clipboard.
- Revalidate `index.html` and `sw.js`; hashed `assets/` files can be cached forever.
- Keep the build's Content-Security-Policy. To block framing, also send
  `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY` headers.

## Live sessions

[Live sessions](collaborating.md) run between browsers, not through your server.

- The hosted relay accepts only app.draftcanvas.dev and the desktop app, so people join your copy by
  direct invite.
- To keep whole sessions on your infrastructure, [run your own relay](relay.md) and add your copy's
  address to its `allowed_origins`. People then choose it in **Collaborate**; no rebuild is needed.
- To use session links for peer-to-peer sessions, run a relay that speaks
  [protocol version 1](../reference/website.md#the-collaboration-relay) and build with
  `VITE_COLLAB_RELAY=wss://your-relay npm run build`. `VITE_COLLAB_RELAY=` (empty) leaves it out.
- `VITE_COLLAB_POLICY=./policy.json` builds in an [organization policy](relay.md#organization-policy):
  for example, only your relays, and no peer-to-peer.

## Storage and updates

- Diagrams belong to each browser and address. Export before moving hosts or clearing site data;
  see [Saving and sharing](saving-and-sharing.md).
- Deploy each build as a whole. Open copies keep the old version until their service worker
  updates.
