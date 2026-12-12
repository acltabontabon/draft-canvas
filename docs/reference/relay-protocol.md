# Relay protocol

How Draft Canvas talks to a collaboration relay, for anyone running one, building a compatible one,
or reviewing what a relay can and cannot see. The official relay (`relay/`) is the reference
implementation; any server that follows this document and passes the conformance suite
(`tests/relay-conformance/`) works with the unmodified app.

There are two protocol versions, and a session uses exactly one:

| Version | Subprotocol | Used for | What it carries |
| --- | --- | --- | --- |
| 1 | `draft-canvas.relay.v1` | Peer-to-peer sessions (the hosted service, `scripts/dev-relay.mjs`) | The sealed knock and the WebRTC offer and answer. The session itself is direct between browsers. |
| 2 | `draft-canvas.relay.v2` | Custom relay sessions (Bring Your Own Relay) | The sealed knock, then the whole session, end-to-end encrypted. No WebRTC, STUN or TURN. |

Version 1 is unchanged by version 2 and is described in [website.md](website.md#the-collaboration-relay).
A client never offers both subprotocols: a v1 relay refuses any other offer list, so which version a
session speaks is decided by its link, not negotiated with the relay.

## Endpoints

A relay is addressed by one base URL, its **endpoint**: `wss://host[:port][/base]`. Every path below
is relative to it. `ws://` is allowed only for a loopback host (`localhost`, `127.0.0.1`, `[::1]`).

| Path | Kind | Purpose |
| --- | --- | --- |
| `/r/<room>?role=host\|guest` | WebSocket | Rendezvous: knocks and the owner's answers |
| `/r/<room>/c/<channel>?role=host\|guest` | WebSocket | One carry channel: the session between the owner and one collaborator |
| `/probe` | WebSocket | Connection test: the preamble, then a close |
| `/health` | HTTP `GET` | `200 ok` while the process runs |
| `/ready` | HTTP `GET` | `200 ready`, or `503` while shutting down |
| `/version` | HTTP `GET` | `{"protocol":[1,2]}` and, only if the operator allows it, the server's name and version |

`<room>` and `<channel>` are 22 base64url characters (128 random bits). `role` only says which side of
the room or channel the socket wants; it grants nothing by itself.

Operational metrics, if offered, belong on a separate listener and are not part of the protocol.

## Version 2

### Preamble

Every v2 WebSocket offers exactly one subprotocol, `draft-canvas.relay.v2`. Nothing secret is ever in
the URL or the subprotocol list. A relay accepts the upgrade even when it is about to refuse the socket,
and refuses with a close code, because a browser cannot read why an upgrade failed.

1. **Relay → client**, at once, one text frame:

   ```json
   { "t": "hello", "v": 2, "caps": ["rendezvous", "carry"], "auth": "token",
     "limits": { "frame": 65536, "text": 17408, "channels": 12 } }
   ```

   - `caps`: what this relay does. A client that needs `carry` and doesn't see it stops (4405).
   - `auth`: `"none"` or `"token"`, for **this** socket's path and role.
   - `limits`: the largest binary frame, the largest text frame, and carry channels per room.
   - `relay`: optional, informational only. Clients never trust a relay because of what it calls itself.

2. **Client → relay**, within 5 seconds, one text frame:

   ```json
   { "t": "auth", "token": "dcr_…", "host": "<owner secret>", "ticketHash": "<sha256>", "ticket": "<ticket>" }
   ```

   Only the fields this socket needs:

   | Socket | Fields |
   | --- | --- |
   | Rendezvous, host | `host`; `token` if `auth` is `"token"` |
   | Rendezvous, guest | `token` if `auth` is `"token"` |
   | Carry, host | `host`, `ticketHash`; `token` if `auth` is `"token"` |
   | Carry, guest | `ticket`; `token` if `auth` is `"token"` |
   | Probe | `token` if testing one |

   A client sends a token only after `hello` asks for one, only over `wss://` (or loopback `ws://`), and
   only to the endpoint the token was saved for.

3. **Relay → client**, the outcome: a rendezvous socket continues exactly as v1 (below); a carry socket
   gets `{"t":"waiting"}` until its other side arrives, then `{"t":"paired"}`; a probe gets `{"t":"ok"}`
   and is closed with 1000.

Before `auth` is accepted, a relay reads at most 1 KiB per frame and one frame, and closes the socket
at the deadline.

### Rendezvous

After the preamble, a rendezvous socket behaves exactly as a v1 socket: the same `{to, data}` frames
from clients, the same `{from, data}`, `{event:"ready"}`, `{event:"host", present}` and
`{event:"left", from}` frames from the relay, the same owner claim, rate limits and close codes. The
owner secret moves from the subprotocol into `auth.host`.

### Carry channels

One WebSocket per collaborator, so one slow connection never holds up another.

1. The owner lets someone in. It picks a random `channel` and a random 32-byte `ticket` (written as 43
   base64url characters), and opens the host side of the channel with its owner secret and
   `ticketHash`: the SHA-256 of the ticket's 43 characters as sent, written as 43 base64url characters.
2. On `waiting`, the owner sends the collaborator `{channel, ticket}` through rendezvous, sealed so only
   they can read it (see [Encryption](#encryption)).
3. The collaborator opens the guest side with `ticket`. The relay pairs the two sockets when
   `SHA-256(ticket)` matches, sends `paired` to both, and from then on forwards each binary frame to
   the other side, unchanged and in order.

Rules a relay enforces:

- The host side is accepted only with the room's current owner secret (the same claim as rendezvous).
  A channel id already open in the room is refused (4409).
- The guest side is accepted only with the ticket the host side registered. A ticket works once.
- A channel left unpaired for 60 seconds is closed (4408).
- After `paired`, only binary frames, each at most `limits.frame` bytes. A text frame closes the socket
  (1003); a larger frame closes it (1009).
- When one side closes, the other is closed with 4410. The first side's own reason is not passed on.
- A relay never drops, duplicates, reorders or rewrites a carried frame. When it cannot keep up, it
  stops reading from the sender; a side stuck for 30 seconds is closed (1013) with its pair.
- No more than `limits.channels` carry channels per room.
- A channel closes with its room, when the owner's claim runs out, and after `channel_idle_secs` (10 minutes
  by default) with no frame either way, each with 1001. The app's sessions send a heartbeat every
  5 seconds, so only a channel nobody uses reaches that.

### Close codes

Version 1's codes keep their meaning. Version 2 adds:

| Code | Reason | Meaning | The app says |
| --- | --- | --- | --- |
| 4401 | `unauthorized` | Token missing, wrong or revoked | The relay didn't accept the access token |
| 4402 | `token-expired` | Token past its expiry | The access token has expired |
| 4403 | `origin` | The page's origin isn't allowed | The relay doesn't allow this app |
| 4405 | `no-carry` | This relay can't carry sessions | The relay at … can't carry sessions |
| 4408 | `timeout` | Preamble or pairing took too long | The relay took too long to answer. Try again |
| 4409 | `channel-taken` | Channel id already in use | Retried by the app |
| 4410 | `peer-closed` | The other side of the channel went | Reconnecting |
| 4429 | `busy` | A connection, room or channel limit was reached | The relay is busy, try again in a minute |
| 1012 | `restarting` | The relay is shutting down | Reconnecting |
| 1013 | `congested` | A carry side stopped reading | Reconnecting |

A token that expires or is revoked while in use closes the sockets that presented it within 60
seconds, with 4402 or 4401. A room whose owner's token goes closes with all its channels.

### Heartbeats

The session's own ping runs end to end every 5 seconds inside the encryption. A relay pings every
socket at the WebSocket layer every 25 seconds (browsers answer on their own) and closes one that
hasn't answered in 60. Reverse proxies in front of a relay need an idle timeout above 60 seconds.

## Encryption

Everything a collaborator and the owner say after the knock is end-to-end encrypted. The relay never
holds a key. All primitives are the browser's WebCrypto: ECDH and ECDSA on P-256, HKDF-SHA-256,
HMAC-SHA-256, AES-GCM with 256-bit keys.

### Who is authenticated by what

- **The session link** carries the room id, a 256-bit link secret, the SHA-256 fingerprint of the
  owner's signing key, and the relay endpoint (`#join=3.<room>.<secret>.<owner>.<endpoint>`). It lives
  in the URL fragment, which browsers never send to a server.
- **Knocks** are sealed with a key derived from the link secret, so only link holders can knock, and
  the relay can't read, forge or alter one. Each knock brings a fresh ECDH public key.
- **The owner** answers each knock with a fresh ECDH key of its own, signed (ECDSA) together with the
  knocker's key and the room. A knocker trusts only a greeting whose signing key matches the link's
  fingerprint, so neither the relay nor another link holder can stand in for the owner.
- **A collaborator** is someone who holds the link and whom the owner let in. Names are chosen by the
  people themselves; nothing here proves who someone is in the world.

### Carry keys

For each channel both sides compute the same transcript `T`, the SHA-256 of these fields, each written
as a 2-byte big-endian length followed by its UTF-8 bytes:

```
"draft-canvas carry v1", "2", room, owner fingerprint, collaborator's knock key,
owner's exchange key, endpoint, channel
```

From the ECDH shared secret of the two knock keys, HKDF-SHA-256 with salt `T` derives:

| Info | Output | Used for |
| --- | --- | --- |
| `draft-canvas carry v1 to-host` | AES-GCM-256 key | Collaborator → owner |
| `draft-canvas carry v1 to-guest` | AES-GCM-256 key | Owner → collaborator |
| `draft-canvas carry v1 binding` | 32 bytes | The connection's `binding` for rejoin proofs |

The channel id and ticket reach the collaborator sealed under the knock's pair key, which the signed
greeting set up, so the relay can't substitute either.

### Frames

Each binary frame on a channel is:

```
byte 0     type: 1 = confirm, 2 = data
bytes 1-   AES-GCM ciphertext and 16-byte tag
```

- **Nonce**: 4 zero bytes, then a 64-bit big-endian counter. Each direction's counter starts at 0 and
  goes up by one per frame. It is never sent: the receiver uses its own count, so a dropped, repeated,
  reordered or injected frame fails to decrypt, and the connection closes.
- **Associated data**: `draft-canvas carry v1|<direction>|<type>`.
- **Confirm** (type 1, counter 0): plaintext `T`. Each side sends its confirm first and treats the
  channel as open only once the other side's confirm decrypts and matches. Until then nothing else is
  sent or read, and the app does not say the session is encrypted.
- **Data** (type 2): plaintext is one chunk of an application message, in the same chunk framing the
  peer-to-peer data channel uses (`src/collab/transport/chunk.ts`), at most 61,440 bytes, so a whole
  frame fits in 64 KiB.

### Usage limits

Each key is used for one direction of one connection, and never again. A connection stops and
reconnects, with fresh knock keys and so fresh carry keys, when either direction reaches:

| Limit | Value | Why |
| --- | --- | --- |
| Frames | 2²⁴ | Well inside AES-GCM's limits for unique nonces |
| Plaintext bytes | 2³² (4 GiB) | Keeps the distinguishing advantage below about 2⁻⁷⁰, far stricter than TLS 1.3's per-key bound |
| Key lifetime | 24 hours | No session key outlives a day |

Reaching a limit is a reconnect, not an error: the collaborator knocks again as returning and is let
straight back in. A counter never restarts under the same key, because every connection, every retry
and every concurrent attempt starts from its own fresh exchange.

### What the relay can and cannot do

| Property | Holds against a malicious relay? |
| --- | --- |
| Confidentiality and integrity of everything after the knock | Yes |
| Owner impersonation, or taking over an admitted collaborator's channel | Prevented |
| Replayed, reordered, duplicated or spliced frames | Detected; the connection closes |
| Traffic recorded today, if the link leaks later | Stays confidential: each connection's keys come from ephemeral ECDH keys |
| A relay operator who also holds the link | Can read knock names and knock under any name, and still needs the owner's approval |
| Availability | No: a relay can always drop or delay a connection |
| Metadata | No: see below |

Encrypted: diagram content, every change, replies, presence and pointers, selections, names, roles,
presentation and follow state, source sharing, and the session's own pings.

Visible to the relay: IP addresses, the page's origin, room and channel ids, which access token was
used, when sockets open and close, how many frames and bytes pass and when, and which two sockets are
paired. A relay can infer how many people are in a session and when they are active.

## Compatibility

- A client speaking v2 rejects a relay whose `hello` is missing, has a different `v`, or lacks a
  capability the session needs. There is no fallback to v1, to peer-to-peer or to any other relay.
- A future version will use a new subprotocol and a new link prefix; v2 clients will never speak it
  silently.
- Within v2, unknown `hello` fields and capabilities are ignored, so relays can add them.
- The app checks a relay by what it does (preamble, capabilities, the conformance behaviour), never by
  its hostname or what it calls itself.

## Building a compatible relay

1. Implement the endpoints, preamble, rendezvous, carry rules, limits and close codes above.
2. Store nothing about a session's content; keep room and channel state in memory, bounded.
3. Run the conformance suite against it. `RELAY_BIN` names a command that takes the official relay's
   `serve --config <file>` arguments (the suite writes the file, with port 0, and reads the address
   from the `listening` line the relay logs):

   ```bash
   RELAY_BIN=./my-relay npx vitest run --config tests/relay-conformance/vitest.config.ts
   ```

4. Keep access tokens hashed, compare them in constant time, and never log them.
