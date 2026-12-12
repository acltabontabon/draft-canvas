# Run your own relay

Bring Your Own Relay (BYOR) runs a live session through a relay that you or your organization
runs, from the unmodified Draft Canvas web or desktop app. Use it when collaboration has to stay on
your own network or infrastructure: behind a VPN, inside a private cloud, on a server at home, or
with no internet at all.

Deploy a relay, add its address in the app, and start a session. You need no account, no
registration and no licence. The relay doesn't call home, report usage or ask anyone's permission.

## What a relay does

A custom relay carries the whole session between the owner and each person they let in. Everything
in it is encrypted end to end before it reaches the relay, so the relay forwards what it can't read.
It stores nothing: no diagrams, no history, no accounts. When it restarts, sessions reconnect.

| The relay sees | The relay never sees |
| --- | --- |
| IP addresses, and the page's origin | The diagram, any change to it, replies, names, pointers |
| When people connect, and for how long | Who someone is, beyond the access token they used |
| How much is sent, and when | Anything in the session link |

It is one small program, `draft-canvas-relay`: a single binary, or a container image. It needs no
database. Peer-to-peer sessions and Draft Canvas's own relay keep working as they always have;
yours is used only when someone chooses it.

## Start one

### With Docker

```bash
docker run --rm ghcr.io/acltabontabon/draft-canvas-relay:VERSION token new --id team
```

Keep the printed token for the people who will use the relay. Put the printed `[[auth.tokens]]`
lines in `deploy/compose/relay.toml`, beside the compose file (start from
[relay.example.toml](../../relay/relay.example.toml)), then:

```bash
RELAY_VERSION=VERSION docker compose -f deploy/compose/compose.yaml up -d
```

The relay listens on `127.0.0.1:8080`, behind the TLS proxy you put in front of it.
[compose.tls.yaml](../../deploy/compose/compose.tls.yaml) adds Caddy, which gets and renews a
certificate for your domain. Add `trusted_proxies = ["172.30.0.0/24"]` to `relay.toml` so the relay
counts connections by each client's address rather than Caddy's:

```bash
RELAY_DOMAIN=relay.example.com RELAY_VERSION=VERSION docker compose -f deploy/compose/compose.tls.yaml up -d
```

Images are tagged with each release's full version (such as `2.0.0`) and its minor version (`2.0`); a stable
release is also `latest`.
Pin the full version in production; it is also how you roll back.

### As a binary

Download `Draft-Canvas_VERSION_relay_linux_x64.tar.gz` (or `_arm64`) from a
[release](https://github.com/acltabontabon/draft-canvas/releases), check it against
`SHA256SUMS.txt`, and run it:

```bash
draft-canvas-relay token new --id team
draft-canvas-relay serve --config relay.toml
```

`draft-canvas-relay check-config --config relay.toml` checks a configuration without starting, and
prints the most memory its limits allow. `--help` describes every command.

### On Kubernetes

[deploy/kubernetes/relay.yaml](../../deploy/kubernetes/relay.yaml) and the Helm chart in
[deploy/helm/draft-canvas-relay](../../deploy/helm/draft-canvas-relay) run one replica with a
read-only filesystem, no privileges, health probes and an example Ingress and NetworkPolicy. Keep it
to one replica: sessions are held in that one process, and a second would split them.

## Add it in Draft Canvas

In **Collaborate**, choose **Use your own relay…**, paste the relay's address (such as
`https://relay.example.com`) and choose **Connect**. If the relay asks for one, paste the access
token. Everyone invited to the session joins through the same relay.
[Collaborating live](collaborating.md#use-your-own-relay) has each step, and what happens when the
relay can't be reached.

To hand a relay to many people at once, export it from **Settings → Collaboration** as a
`.draftrelay` file and share that. It holds the name and address, never a token.

## Access

| `auth.mode` | Who may use the relay |
| --- | --- |
| `token` (default) | People with an access token |
| `open` | Anyone who can reach it. For a private network you trust |

With tokens, `auth.require = "everyone"` (the default) asks everyone for one. `"hosts"` asks only
the person starting a session; people they invite join with the session link alone, and the owner
still decides who gets in. A token is never put in a session link.

- **Add or rotate**: `draft-canvas-relay token new --id NAME [--expires 2027-06-30T00:00:00Z]`, add
  the lines it prints, and reload (`kill -HUP`, or `docker compose -f deploy/compose/compose.yaml kill -s HUP relay`).
- **Revoke**: remove the token's lines and reload. Within a minute, sockets that used it are closed.
- Tokens are kept as SHA-256 hashes, compared in constant time and never logged. They are long and
  random by design; don't replace them with passwords.

A relay in token mode with no tokens refuses to start: add tokens, or set `mode = "open"` knowingly
(it warns, and on anything but loopback says who could use it).

## TLS, proxies and private networks

- **TLS** is your reverse proxy's job. Any proxy that passes WebSocket upgrades works.
- **Idle timeouts** on the proxy and load balancer must be over 60 seconds; the relay pings every 25.
- **Client addresses**: list your proxies in `trusted_proxies` so the relay's per-client limits see
  real addresses. `X-Forwarded-For` from anyone else is ignored.
- **A path prefix** (`https://example.com/relay`): set `base_path = "/relay"`, or let the proxy strip
  it and leave `base_path` empty.
- **Private certificate authorities** work when the device trusts the CA: the browser or desktop app
  uses the system's certificates. Firefox needs `security.enterprise_roots.enabled`, which managed
  installs usually set. Draft Canvas never accepts a certificate the device doesn't trust.
- **Private names and addresses** (`relay.corp.internal`, `10.0.0.5`) are fine. Someone off the VPN is
  told the relay can't be reached and to check their network or VPN.
- **Allowed origins**: the relay accepts the official web app and desktop app by default. If you
  host your own copy of the web app, add its origin to `allowed_origins`.

## Organization policy

On managed devices, a policy can turn peer-to-peer off and limit sessions to your relays. It is a
JSON file:

```json
{
  "schemaVersion": 1,
  "collaboration": {
    "peerToPeer": false,
    "unknownRelays": false,
    "relays": [{ "name": "Engineering", "endpoint": "https://relay.example.com" }],
    "defaultRelay": "https://relay.example.com"
  }
}
```

| Where | Location |
| --- | --- |
| macOS desktop | `/Library/Application Support/Draft Canvas/policy.json`, owned by root, not writable by others |
| Windows desktop | `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Draft Canvas`, string value `CollaborationPolicy` |
| Linux desktop | `/etc/draft-canvas/policy.json`, owned by root, not writable by others |
| Your own web app build | `VITE_COLLAB_POLICY=./policy.json npm run build` |

- With `unknownRelays: false`, the desktop app and a web build with the policy only let their pages
  connect to the listed relays, enforced by the webview or browser itself.
- A policy that is present but unreadable, malformed, of an unknown version or writable by ordinary
  users turns collaboration off on that device, with a message saying why, rather than being
  ignored.
- The desktop app reads it again every minute and when its window is focused. A session the new
  policy forbids ends; the diagram stays on screen.
- Imported `.draftrelay` files and invitation links can't get round it.
- The public web app at app.draftcanvas.dev can't be managed this way.

![Settings → Collaboration on a managed device: peer-to-peer turned off and one relay, set by the organization.](../media/guides/relay-managed.png)

A policy is a guard-rail for managed devices, not protection against the person who administers the
device.

## Health, logs and metrics

| Path | Answers |
| --- | --- |
| `/health` | `200 ok` while the process runs |
| `/ready` | `200`, or `503` while shutting down |
| `/version` | Protocol versions only, unless `expose_version = true` |

Logs are JSON lines on standard error. They never contain diagram content, tokens, tickets or links,
and name rooms only by a salted hash. Client addresses are left out unless
`log.client_addresses = true`.

Set `admin = "127.0.0.1:9090"` for Prometheus metrics at `/metrics` on that separate address:
connection, room and channel counts, frames and bytes forwarded, refusals by reason. No label
names a room, token or client.

## Limits

Every connection, room, channel and buffer is capped (see `[limits]` in the example configuration),
so one heavy or misbehaving client can't starve other sessions: a channel whose reader stops is
closed on its own after 30 seconds. Defaults suit a small team's server; `check-config` prints what
the limits you choose could use at most.

Limits "per client" count an address, so people behind one NAT share them. If a whole office
reaches the relay from one address, raise the `_per_client` limits and `connects_per_minute`; if
it comes through your own proxy, list the proxy in `trusted_proxies` instead.

## Upgrades and rollback

The relay keeps nothing on disk. To upgrade, start the new version and stop the old one. On
`SIGTERM` the relay reports not ready, closes every socket with "restarting", and exits within
`shutdown_grace_secs`. Sessions reconnect on their own and carry on. To roll back, run the previous
version. Clients and relays agree on a protocol version when they connect; an incompatible pair is
told so rather than failing silently.

A restarted relay remembers no rooms, so the first host to return claims each one. Someone who holds
a session link (and a token, if the relay asks for one) could claim it before the owner, which
stops the session from reconnecting through that room until the claim runs out, 12 hours after its
holder leaves. Restart while sessions are idle where you can. Whoever claims a room still can't read
the session or pass for the owner: guests check the owner's signature. The owner starts a new session
with a new link.

## Build your own

The relay protocol is open and documented in [Relay protocol](../reference/relay-protocol.md). Any
server that implements it and passes the conformance suite works with the unmodified app; see
[Building a compatible relay](../reference/relay-protocol.md#building-a-compatible-relay).
