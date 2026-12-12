# Privacy and security

Draft Canvas has no account, telemetry or diagram backend. Diagrams leave your device only when you
export, share, collaborate, connect a coding agent or publish history to Git.

The optional starters gallery downloads public diagrams and style packs; it never uploads yours.

## Reporting a concern

[Report a vulnerability privately](https://github.com/acltabontabon/draft-canvas/security/advisories/new)
on GitHub. [SECURITY.md](../../SECURITY.md) covers supported versions, the threat model and how files,
agents and live sessions are protected.

## What is stored, and where

### Browser storage

In the web app, diagrams stay in your browser profile and do not sync. They are not encrypted:
anyone with access to the profile can read them.

| Location | Contents |
| --- | --- |
| IndexedDB `draft-canvas` | Object stores `bodies`, `documents` (titles, thumbnails), `projects` (folders), `originals` (each diagram as 1.x last saved it, kept at its first 2.0 change; encrypted ones stay encrypted), `transfers` (reserved for bringing diagrams to Stable; holds hashes and ids only), `backgroundImages` (retired; emptied each time the app opens) and `fileAssociations` (unused; kept from development builds) |
| IndexedDB `draft-canvas-keys` | Key for legacy encrypted records, read-only, never deleted |
| IndexedDB `draft-canvas-starters` | Downloaded starters gallery and its style packs, when you load it; never your diagrams |
| IndexedDB `draft-canvas-styles` | Styles you make in **Settings → Appearance**; never your diagrams |
| IndexedDB `draft-canvas-history` | Each diagram's history, as Git objects, including content later deleted from the diagram (see [Diagram history](../guides/history.md#privacy)) |
| IndexedDB `draft-canvas-library` | What you decided in the Library: pins, archive, collections, titles |
| IndexedDB `draft-canvas-library-cache` | What the Library read from your diagrams to list, search and preview them: names, labels, kinds and drawn previews. Rebuilt whenever it is cleared |
| IndexedDB `draft-canvas-sources` | For each [connected source](#connected-sources): the browser's handle to the folder you picked, its last two snapshots, a random key and what you decided about what was found. Never file contents |
| IndexedDB `draft-canvas-relays` | Relays you saved for live sessions; never an access token |
| Cache Storage | Offline app files, never diagrams |
| localStorage | Short preferences, such as theme, export choices and live-session name |
| sessionStorage | Unsaved edits held across a reload, removed once restored |

### The desktop app

- Diagrams are `.draftcanvas` files where you save them.
- The app's data folder holds recent files, settings and recovery copies (removed once saved or
  discarded), and each diagram's history (`history/`) until you remove it in **Settings → History**.
  Removing a history deletes its revisions from this device only; exported or published copies are
  not affected.
- The same folder holds what you decided in the Library (`library/meta.json`), each diagram as 1.x
  last saved it (`originals/`, removed only from **Settings → History → Storage**), what is kept of
  [connected sources](#connected-sources) (`sources-cache/`) and the
  [agent request log](#optional-ai-agents).
- The app reads only files and folders you pick, plus folders you allow for agents. **Use in docs**
  writes its pictures beside the saved diagram and adds one line to a Markdown file you choose.

## What leaves your machine

No analytics, error reporting or webfonts. The Content-Security-Policy blocks other connections.

- **Web app:** the service worker fetches app updates from the same address, never diagrams.
- **Desktop updates:** checks go to GitHub without diagram data. Draft Canvas verifies the update
  signature before installing. Downloads start when you ask.
- **Starters gallery (optional):** off until you choose **Load starters**, or **Load style packs** in
  **Settings → Appearance**, which is the same choice. Then Draft Canvas reads public files from
  `raw.githubusercontent.com/acltabontabon/draft-canvas-starters` when it shows starters or style
  packs and its copy is a day old, or when you refresh it. Requests carry no cookies, credentials,
  referrer or diagram data. **Stop loading starters** ends them and forgets the downloaded copy.
- **Git (desktop, optional):** **Publish…** sends a diagram's history to a repository you connect,
  after you confirm the first time, then on the schedule you choose. **Push draft-canvas/…** sends a
  diagram's project branch to `origin`. Both use your own Git sign-in. See
  [Diagram history](../guides/history.md#publishing-and-project-repositories-desktop).

## Exports and imports

Both run locally. Anyone can read `.draftcanvas` files, ZIP backups and PNG/SVG exports that embed
the diagram. An editable PNG or SVG and the download for **Use in docs** leave out the diagram's
[source references](#connected-sources) unless you choose to include them. A `.draftcanvas` file, a
ZIP backup, a diagram's history and what you publish of it to Git are your own store and keep them;
exporting a file offers to leave them out of that copy. A passphrase-protected `.dcenc` export protects only that file, and a lost passphrase
cannot be recovered.

## Share links

A share link carries the whole diagram after the URL's `#`, including text, notes, code and nested
rooms. It leaves out [source references](#connected-sources) unless you choose to include them in
that link. The fragment is not sent to the app host. Desktop links point to `app.draftcanvas.dev`,
where they open in a browser.

The snapshot is shortened and compressed locally, without changing your document; there is no
short-link service, upload or remote lookup. File identity and timestamps are assigned afresh when
the link is opened.

- **Require a passphrase** is on by default. The compressed diagram is encrypted locally with
  AES-256-GCM and a PBKDF2-SHA-256 key (600,000 iterations, a fresh 16-byte salt and a fresh 12-byte
  IV per link). The passphrase and key are never in the URL, saved or sent to a server; the
  recipient decrypts locally. Send the passphrase separately: it cannot be recovered.
- With protection off, anyone with the link can read the diagram.
- Links never expire and cannot be revoked. Browsers and messages may keep copies, and a recipient
  can save or capture content after unlocking it: read-only is not copy protection.
- The reader never saves the snapshot into the Library. **Lock** discards the decrypted document and
  its undo history.
- Links are capped at 32 KB of encoded payload; for larger diagrams use a file export.

## Live collaboration

Only session members receive the diagram, and only the owner's copy is saved.

| Part | Sees or carries |
| --- | --- |
| Browser connection | WebRTC, encrypted end to end |
| STUN (`stun.cloudflare.com` or yours) | IP addresses, to find a route; collaborators use one only if the owner does |
| Relay (`relay.draftcanvas.dev`) | Encrypted join messages, a room id, IP addresses; never the diagram |
| **Only my network** | No STUN and no relay |
| Custom relay (yours or your organization's) | The whole session, encrypted end to end; it sees IP addresses, timing and sizes, never the diagram. No STUN and no Draft Canvas server |
| Relay access token | Sent only to the relay it is for; kept in the desktop keychain, or in a browser tab's memory |
| Invite links, reply codes | Network addresses after the `#`; one use, 30 minutes |
| Desktop local network link | Plain HTTP, **not encrypted**; the 128-bit token is proved, never sent |
| Presence | Names, pointers, selections; never stored |

- A custom relay's address is part of a session link, after the `#`. A relay you haven't used is
  shown before anything connects to it, and is remembered only if you choose.
- The join messages' encryption key stays in the link's `#` fragment. The relay stores only a hash of
  the owner's secret, until 12 hours after the owner was last connected.
- Share invites only with the intended recipients. Use the desktop local network option only on
  networks you trust.
- Collaborators' copies are never saved unless they choose **Keep a copy** or **Make an editable
  copy**. Someone the owner removes is not offered either.
- [Source references](#connected-sources) stay with the owner unless the owner chooses to share
  them in that session. Without that, collaborators are never sent one, and nothing a collaborator
  sends can set or clear one on the owner's diagram. A collaborator is told whether they are
  shared, and an edit of theirs to one is refused on their own screen at once. If a collaborator
  deletes a shape and brings it back, the owner's copy gives it its references again; they are
  held in memory for that, until the session ends. Turning sharing off stops sending them; it
  cannot take back what collaborators already hold.

## Connected sources

Reading a source (a repository folder on your machine) runs nothing, builds nothing and sends
nothing anywhere. See [Connected sources](../guides/connected-sources.md) for what is read.

- A snapshot of what was found holds names and locations, never file contents, absolute paths,
  environment values or configuration values. From the command line it is the one file `--output`
  names. The locations are paths, so a snapshot shows the names of the files and folders that were
  read: it is as confidential as the layout of the repository.
- A snapshot also holds one hash of the text of the files that were read. Written from the
  command line it is a plain hash, which could confirm a guess at a file's exact text, so treat
  such a snapshot as you would those files. A source connected in the app is read under a key kept
  with the connection, and its hash confirms nothing to anyone else.
- To keep a diagram matched to its source, the desktop app watches a connected folder while a
  diagram citing it is open, and keeps a table of each file's path, size, times and a salted hash of
  its bytes in its own data folder (`sources-cache/`), with what each diagram's sources last said
  for the library. Never file contents. The table is rebuilt whenever it cannot be trusted, and goes
  with the last connection to the folder. What was reviewed is kept on the device; what you keep as
  drawn or leave out of a diagram is written in the diagram.
- A diagram lists a connected source by an id and a name only. Where the source is on your machine
  is never in the diagram.
- In the desktop app the folder you pick is kept in the app's settings, and belongs to the file the
  diagram is saved in. The editor itself is never told where the folder is: it names files by
  their path inside the source. A copy of the file made outside the app has no connection.
- A source's files are read by the rules in [What is never read or stored](source-readers.md#what-is-never-read-or-stored):
  no link is followed, and version-control folders, names that begin with a dot, files whose name
  says they hold credentials, files that hold a private key, files with a second name (hard
  links) and what a `.gitignore` hides are not read. Agents get no access to a connected folder.
- Connections are kept apart for each document, so that one diagram does not show or read
  another's sources. That is for your sake, not a wall inside the app: the editor is one page, and
  all of it is trusted alike. If the page itself were compromised, it could ask the app to read
  any folder you have connected to any diagram, by the same rules as above. It could not reach a
  folder you never picked, a file those rules refuse, or anything outside a connected folder.
- In the desktop app a file of a source opens only in an editor you chose from a fixed list, and
  the app asks you itself, in its own dialog, before that choice takes effect. The page cannot
  choose one for you.
- What is not yet verified is said in [What is known and what is not](source-readers.md#what-is-known-and-what-is-not):
  the Windows reader checks a file after opening it, which is weaker than the macOS and Linux
  reader, and is tested on NTFS only; skipping cloud-only files (iCloud, OneDrive) has not been
  verified; whether a working tree is clean is never reported; and stopping a run takes effect
  between files.
- **Source references** are the evidence a shape or connector cites (a file, a line, a name, a
  commit) and the diagram's list of sources. They are part of the `.draftcanvas` file, so anyone
  you give the file to can read them, and an agent you connect reads them with the diagram.
- A share link, a live session, an editable picture and the download for **Use in docs** leave
  them out unless you choose otherwise for that one. Copying shapes keeps what they cite; pasted
  into another diagram, a reference loses the id of the source it named.
- A backup, a diagram's history and a history published to Git keep them: those are your own store.
- An agent you connect reads them with the diagram, as before. That is decided when you connect the
  agent to a folder, not per diagram. An agent cannot write that a reference was read from a
  connected source: on a reference it adds or changes, `source`, `via` and `dirty` are left off.
- The list of connected sources is the owner's: a collaborator cannot rename, add or remove one,
  whether or not references are shared.

## Optional AI agents

Agent access is off by default and limited to folders you allow.

**Your coding agent may send diagram content to its AI provider**, as it does with code.

The desktop app logs coding-agent requests in `agent/ledger.jsonl` (request IDs, fingerprints,
receipts and paths) so a retried request is never applied twice. Finished entries are kept for up to
7 days (at most 2,000), unfinished ones for up to 30 days.

Draft Canvas runs no agent of its own and sends nothing itself: what your agent reads goes to that
agent's provider, as with any prompt you give it.

Agents can read summaries of the open diagram's history and preview a restore or merge. They read a
past revision in full only if you turn on **Let agents read past revisions in full** in
**Settings → History**. A past revision can include content since removed from the diagram (see
[Diagram history](../guides/history.md#agents-and-history)).

## Storage limits and backups

- Clearing site data, or closing a private window, can delete browser diagrams.
- The app asks for persistent storage, but a browser may refuse and still clear the app's data.
- When browser storage is full, saving stops and the app says so, with **Export** beside the message.
- A crash or power loss can still lose unsaved edits. Keep backups.
- Copies of diagrams from before 2.0 count toward storage. Download or remove them in **History
  settings → Storage**; nothing deletes them automatically.

## Optional local diagnostic report

Open **Help → Diagnostic report…** in the web app, or **Settings → Support** in the desktop app.

The report lists up to 20 recent failure categories, with times, versions and optional element
counts, but no error text, content, identifiers, URLs or paths. It stays in memory until reload, and
nothing is uploaded: **Download report** saves a local file.
