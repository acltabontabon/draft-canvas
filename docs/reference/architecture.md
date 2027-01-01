# Architecture

Why Draft Canvas's code is shaped this way. The rules themselves are in [AGENTS.md](../../AGENTS.md);
scripts and wiring are in the [development reference](development.md).

## Principles

- **The document is the product.** Files outlive any framework or renderer.
- **Local-first.** No account or server; diagrams stay on the device.
- **The owner hosts.** Collaborators connect to the owner's copy; no service holds a diagram.
- **Shared rendering.** Canvas and exports draw from the same description.
- **Model meaning, not technology.** Shapes are roles; technology names are labels.
- **Suggest, never block.** Offer defaults; never forbid a valid design.
- **Derive, don't duplicate.** Views and suggestions are computed from content, deterministically.
- **Degrade without destroying.** Keep usable content; report what is lost.
- **One action per capability.** Menus, shortcuts and the palette call the same operation.

**Deliberately not built:** accounts, cloud sync, a hosted collaboration service, cloud-provider icon
packs, standalone image nodes, a built-in AI assistant or generation service, and export to other
diagram tools' formats.

## Shape of the system

<!-- Drawn in Draft Canvas: ../media/reference/architecture.json, rendered by e2e/og-diagram.ts. -->
![The UI and canvas edit through editor state and history, and draw with rendering. Editor state, rendering, and storage and export all depend on the document model.](../media/reference/architecture.png)

Dependencies point one way, toward `src/document/`: plain data with no React or React Flow. Each
module's allowed imports are in AGENTS.md, and `tests/layering.test.ts` enforces them. Library and
editor are two states of `src/App.tsx` with no router, so the build works from any path.

## The document model

- A document is a tree of graphs: a shape can own a room with the detail inside it. Copy and delete
  carry the room along, and cycles cannot exist.
- The editor edits the current room through a lens, so operations ignore depth.
- Operations return new documents that reuse unchanged elements, which keeps snapshot history cheap.
- Notes and code on a shape or connector are an embedded `attachments` array on the host, not graph
  nodes: they have no position, z-order or parent.

## The canvas boundary

- The store owns content; React Flow is a controlled view. The document is not written during a drag.
- One gesture is one undo entry; continuous edits such as typing coalesce.
- Camera moves are saved but are never content edits or undo steps.
- The camera has one vocabulary. `camera/view.ts` is what a camera shows, as rectangle arithmetic;
  `camera/moves.ts` names every move and how long it takes: a nudge, a cut, an overview, a glide or a
  flight by distance, and the scope move into a shape's inside or out of it. `styles/tokens.css`
  names the same tiers for what CSS animates.
- Moving about leaves one history (`depth/history.ts`): stepping into a shape and out, and every
  jump to somewhere else in the file. It holds a place's room and the camera it was left with, so
  coming back restores the view. It is navigation: never saved, undone, shared or exported.
- A room change and its landing are one move. Whoever changes rooms works out where the camera
  stops first and asks for it (`uiStore.arrival`); what lands the room uses that camera only while
  it still shows what it is for, and Fit to view otherwise. Nothing flies a second move afterwards.
- The pointer over the canvas is the product's own family, and it is a real cursor: the browser
  draws it, nothing follows the mouse and no script runs for it. Its drawings are data in
  `scripts/cursors.mjs`; `npm run cursors` writes them as SVG and 2× PNG into `styles/cursors/`
  with the sheet of variables that names them (`styles/cursors.css`, loaded with the editor). A
  rule asks for `var(--dc-cursor-<name>, <system keyword>)`, so wherever the family is off (a
  coarse pointer, forced colours, the person's own choice) every rule falls back to the keyword.
  Chrome outside the canvas never asks for it.

## One renderer

Shapes and text are pure display lists (`nodes/describe.ts`, `render/text/layout.ts`) shared by
canvas and export. Selection, handles and other chrome are React and CSS only, so they never reach an
export. A style changes how a shape looks, never its size, where a connector meets it, or what it
means.

Where a line touches a shape is read from that same drawing. The router works with straight sides, so
a plan does not depend on a style; what is drawn of a line, and the dots it can be drawn from, then run
on until they meet ink (`nodes/contact.ts`), or the foot of the words from below. A new kind of shape
needs nothing written for its connectors to touch it.

## The two seams

| Seam | Failure mode |
| --- | --- |
| Two independent connector renderers: `canvas/DraftEdgeView.tsx` and `edges/describe.ts` | A badge, dash or chip added to one is missing from the other. `edges/kindStyle.ts` and `e2e/line-jumps.spec.ts` cover part of it. |
| Side effects in a React state updater | Development mode runs updaters twice, so the effect happens twice, such as a drag recorded twice. |

## Relationship model

One sparse capability matrix, keyed by both endpoints' categories, says what a connection probably
means. Connector defaults, the relation picker, starters and suggestions all read it. An unlisted
pairing stays free; an unusual one gets guidance, not rejection.

## Connector routing

- **Semantic graph vs. routing graph.** Spines, bundles and line jumps are presentation: never nodes,
  never saved, no effect on semantics. Spine geometry is relative to the hub, so it follows a drag
  without writing the document.
- **A stored anchor is a pin.** Routing never changes its side. Its point moves only for its own reply
  line, for others pinned to that very point, and by a few pixels on a drawn shape (never on the plain
  edge of a box) when that is what keeps the line straight. An end without an anchor faces the other
  shape and moves with it. Nothing guesses a pin from geometry: only **Auto attach** and **Pin ends
  here** turn one into the other. **Tidy connectors** clears only route modes and bends.
- **One route function.** Canvas, export and agent checks all call `edgeRoutes`
  (`edges/edgeRoutes.ts`): export and agents through `edges/connectorRoutes.ts`, the canvas with live
  geometry so a drag stays responsive. Its passes run in one order with no cycles, and lines settle in
  id order within a fixed budget, so every caller draws the same lines.
- **Sides are a repair, not a restyle.** `edges/sides.ts` revisits only a line that crosses another
  connector, runs through a shape or had to be searched for, and keeps another side only when it is
  clear. A clean line is never touched, so a laid-out diagram draws as it did.
- A line the pathfinder cannot clear says `blocked` or `budget` rather than passing as clear. Gesture
  frames are drawn the quick way and never searched; the drop settles them.
- **A step too small to mean anything is taken out.** A searched line that shifts by a few pixels on
  its way runs at one level instead, wherever everything it passes still has its room.
- **Words settle last.** The router sees one connector at a time. Once every line is known,
  `edges/wordsPlan.ts` moves words another connector runs through to the nearest clear place on their
  own line, and a reply's words slide along theirs (`edges/replyLabels.ts`). Words a boundary's edge
  runs through step off it when a clear place is close by. No line moves for them and nothing is saved.
  Arrangements are compared before that step, since how many words would have to move says how tight
  one is.
- Agent repair checks the complete view before accepting a candidate, since a shared corridor can
  move lines that share no endpoint. Explicit routes stay as authored, and so do hand-placed bends
  while the connector runs between the same two shapes. Pointed at another, or cut in two by a shape
  put into it, it keeps the bends that still help (`edges/bends.ts`).
- Hover traces are transient: absent during gestures, outage walks and presentation, off under
  reduced motion, and never exported or saved.

## Flows and presentation

- A flow orders references to existing connectors; several flows share one diagram.
- A step usually names a connector. A frame step spotlights shapes without one.
- A selected flow acts as a lighter lens, except during presentation or focus, or when empty.
- Playback, emphasis and camera guidance are never saved, undone or exported. A presenter's pan takes
  the camera until guidance is requested again.
- A flow is told in its own room. Leaving the room while presenting keeps the telling with the place
  left (`commands/telling.ts`), and coming back to that place carries it on from the same step.
- A presentation is one projection of playback and the room (`presentation/scene.ts`), with no
  second engine and no field of its own in the file. It is told in beats (establish, isolate,
  follow, resolve): the whole view undimmed, then one interaction at a time, then the whole view
  again. "Is something being told" (`explaining`) and "has the rest given way for it" (`dimming`)
  are separate questions, so an opening can light a path without fading a diagram nobody has been
  introduced to yet.
- How much of the diagram stays in the picture is the presenter's (`flowPlayback.staging`; the
  interface calls it Focus). Isolation and Unfold reuse build-up's unseen sets, so there is one
  way to leave something out, with one set of rules for what is hidden, unpickable and unannounced.
- Framing fits what is drawn, with equal room on every side; words do not reserve a column. A
  step's words are placed by a pure function over the boxes the step occupies
  (`presentation/narrativePlacement.ts`), with a preference for staying put.
- A step's signal is chosen from the connector's own meaning (`presentation/interaction.ts`) and
  drawn once on the connector's own path. Its variants, and every other rule that reaches all
  shapes from the canvas root, live in a stylesheet mounted only while a story is told: the editor
  presenting, or a flow read in the viewer (`canvas/StoryStyles.tsx`), because a browser keeps such
  rules answered on every canvas change. A technology changes a signal only through the kind it
  gave its shape; where two connectors of one step meet at a queue, a topic or a stream, the one
  leaving waits for the one arriving, which says an order and no length of time.
- A step says what its connector is tied to, from what the file already holds: the technology of
  a store or messaging end, whether the connector cites source ("read in source", "inferred from
  source", with one small mark on the connector while it is the step), and what is only proposed.
  Code on the connector is shown under the words when asked for, never by itself.
- A step through a linked Junction is worded by the shapes it joins (`junctions/narration.ts`):
  the one reader of a Junction's link besides the architecture model, and for words only.
- A flow reads as a sequence through one model (`sequence/build.ts`); **Draw the flow as a sequence**
  turns that reading into a native sequence.
- Nothing writes a diagram in another tool's format. The native file is the interchange format; PNG
  and SVG are the pictures.
- Nothing infers timing, outcomes or execution.

## Sequences

A sequence is one node (`type: 'sequence'`) with a nested, coordinate-free payload: semantic model →
operations → checks → layout → display list → interaction overlay.

- The layout (`sequence/layout.ts`) is a deterministic timeline solver that also answers hit-tests and
  insertion slots. `nodes/sequence.ts` turns it into the display list every node uses, so canvas, PNG
  and SVG agree.
- The node's size follows its content: a snug box stays snug, and an enlarged one is kept until it
  must grow.
- The interactive layer (`canvas/sequence/`) is mounted only while the node is hovered, selected, a
  drop target or presenting. Sub-selection and the open editor are transient.
- Presenting plays a derived, never-saved flow, one step per message, through the existing playback.
- Agents send and read a sequence as Mermaid `sequenceDiagram` text (`sequence/native/mermaid.ts`),
  the text import reads. It is the agent protocol, not an export.

## The editor and the viewer

One canvas, two ways of meeting it. The editor draws; the viewer reads, around the same mounted
`<Canvas>`. Four things are kept apart, because each is a different question:

| Concept | Where | It answers |
| --- | --- | --- |
| Workspace | `uiStore.workspace`, judged by `capability/policy.ts` | Does this window have room for the editor? A fact, never a lock. |
| Authorization | `uiStore.readOnly` | Is access read-only (a share link, a view-only or ended session)? |
| Experience | `viewingIn(ui)`: `readOnly`, or the committed local reason `uiStore.viewerFor` | Is the viewer on screen? |
| Presentation | `editorStore.mode`, `flowPlayback` | Is a presentation running? |

Being in the viewer is not presenting, and code never asks one to learn the other. What exists only
to author (handles, drags, inline naming, editing menus and keys) asks `authoringIn`
(`store/authoring.ts`): the editor is on screen and nothing is being presented. What a presentation
changes (the presenter's controls, what collaborators and agents are told) asks `mode`.

**The policy** is pure and imports nothing. The editor needs the toolbar's essential tools on one
row and the least canvas that holds one editing task, on top of its measured chrome; a coarse
pointer enters only because it makes that chrome larger, read from the same `(pointer: coarse)` the
styles use (`lib/pointer.ts`). No user agent, no device list. A constrained window returns to the
editor only past a margin, and `store/capabilityWatch.ts` believes a size once it has held, so one
resize is one change. The numbers and how they were taken are in
[Where you can edit](../guides/viewing.md); `tests/capability-policy.test.ts` pins them to the
desktop app's minimum window.

**Transitions** are decided first and committed second. `desiredViewerIn` is what the window and the
person ask for now; `viewerFor` is what was last committed, and the lock (`editingLockedIn`) reads
only what is committed. `commands/experience.ts` brings one to the other:

```mermaid
flowchart TD
    A["Window, View only, or access changes"] --> B{"Read-only access?"}
    B -->|"Taken away"| P["Viewer at once: readOnly is the lock.<br/>Then put back what was in hand"]
    B -->|No| C{"Presenting, or a walkthrough being read?"}
    C -->|Yes| H["Hold. Looked at again when it ends"]
    C -->|No| S["Settle: commit the text in the field being left"]
    S --> G{"Gesture or pointer in flight?"}
    G -->|Yes| W["Wait (experiencePending): nothing new is authored;<br/>the gesture ends by its own rules"]
    W -->|"Release, cancel, lost capture, blur, hidden tab"| S
    G -->|No| K["Commit viewerFor in one write"]
    classDef outcome fill:#2563eb,color:#fff,stroke:#1d4ed8
    class K,P outcome
```

- Read-only access is the viewer by being set: there is nothing to commit and nothing that can lag.
  It is never delayed to let an edit finish.
- A local change commits only with no text edit, gesture or pointer in flight, in one write that
  changes nothing else: no revision, history entry, save, selection, room or camera.
- While a change waits, the store refuses new authoring (`authoringHeld`), including a callback
  resuming after an `await`. What was already under way finishes inside an explicit settlement.
- A wait always ends, and a change whose cause has gone is dropped having changed nothing.
- The canvas is never remounted by a change of experience, so the camera, level, Back and Forward
  and selection are simply still there in both directions.

**Who may write while a diagram is read** is a matter of who is asking, not of a flag passed in:

| Writer | Window too small, or View only | Read-only access |
| --- | --- | --- |
| The person here: `apply`, `applyToFile`, undo and redo | Refused | Refused |
| Their agent or CLI: `applyExternalChange`, called only by `host/agentBridge.ts` | Lands | Refused |
| The live session: `applyRemote` | Lands | Lands |
| Recovery: autosave, a conflict resolved, a reload from disk, `applyRecovery` | Lands | As before |
| The view: camera, level, selection, playback | Free | Free |

The two local reasons are about this window, not about what is allowed: they hold the person's
hands and nothing else. `tests/experience.test.ts` holds every row, and
`tests/mutation-origins.test.ts` fails if anything but its one caller imports an outside writer.

## Command surface

`commands/registry.ts` derives commands from selection, mode and document on demand; each calls one
existing store action. The context menu (`commands/contextMenu.ts`) is a flat, curated subset of the
same commands, sometimes with shorter labels. It leaves out any command that opens a follow-up picker
(a `CommandStage`, such as **Connect to…**), but for **Turn into…**, whose shapes would be a row
each. Every menu ends with **More…**, which opens the palette on everything that applies to what was
right-clicked (a stage marked `commands`, whose choices are recorded as themselves), or on the whole
palette from the canvas. That row is how what a menu leaves out stays one step away from the menu.

What `⌘K` lists before anything is typed is `commands/suggest.ts`: an ordering over that same
catalogue, by id, for the selection and view in hand. It holds no commands of its own, so a command
that does not apply cannot be suggested, and it decides nothing from what the diagram contains.
Typing ranks the whole catalogue and the jump targets together (`commands/fuzzy.ts`); the palette
then files rows under headings ordered by their best row, so the top match always leads. A match that
is only scattered letters, or a forgiven slip, is a guess, and is listed only when nothing else is
found. The
highlight is kept by a row's identity, never its position, and a picked command is looked up in a
freshly built catalogue before it runs.

## Derived capabilities

- **Starters** are content, not code: `.draftcanvas` files in the public
  [draft-canvas-starters](https://github.com/acltabontabon/draft-canvas-starters) gallery, read only on
  request and checked against the catalog's hash and the file parser before they are kept. Adding one
  is one undo step.
- **Next-shape suggestions** rank shapes from the selection's neighbourhood; only high confidence
  shows unprompted.
- **Open points** attach to element ids and never affect geometry, routing or semantics.
- **Sketches** are per-room annotation, never obstacles, members or semantics. The stroke being drawn
  bypasses React and reaches the document as one stroke at pen-up.
- **Linked junctions** share `DraftNode.link`, an opaque group id on the Junctions themselves. With no
  table of groups, membership cannot dangle or disagree with a copy, an undo or a collaborator's edit.
  A link is not a connector, and travelling along one is camera arithmetic that is never saved,
  undone or shared.
- **Stand-ins and failure domains** are optional fields on the shapes, Boundaries and connectors
  themselves: a role label, an opaque set id, a place in the set, what a store keeps, a Boundary's
  failure domain, a connector held in reserve, how a copy and a hand-off are made. With no table
  of sets and nothing saved about health, a copy, an undo or a collaborator's edit cannot leave
  one dangling, and a role word never drives behaviour. The outage walk is the only place they are
  read as behaviour, and it reads only what was said: what is not said is asked, a way round the
  drawing does not settle is "not settled", and what service coming back does not give back is
  listed apart. One planner (`resilience/plan.ts`) composes a replica, a standby or a peer for the
  editor's gesture and the agent's `standIn` op alike.
- **View levels** change how rooms are shown, not the tree.
- **A collapsed Boundary** is the same graph drawn with less of it. `document/folding.ts` is the one
  place that says what is drawn instead: the card, the connectors that lead inside drawn to it, and
  those that would lie on one another as one line under the id of a real one. Whatever asks where
  something *is* (routing, picking, snapping, a marquee, an export) reads that drawing
  (`store/drawn.ts`); whatever asks what the diagram *says* (flows, outages, checks, agents, search)
  reads the document, and shows what it finds at the card. While nothing is collapsed both are the
  same object, so an ordinary diagram pays nothing.
- **Classifications** are a map on the element, by name, with no table beside it: a copy, a merge or a
  collaborator's edit cannot leave one dangling. `classifications/` lists the names in use, works out
  what each connector runs between, and draws the tag that canvas and export share. It counts and
  never concludes. Which one is shown is view state (`uiStore.classView`), like a highlight.
- **A topic in a cluster** is chosen after the connector is drawn, never before: a drop lands on the
  cluster, and `canvas/DestinationMenu.tsx` offers to say more (`commands/destinations.ts`).

## The architecture model, checks and the CLI

- `model/` reads the architecture out of a file: parts, boundaries and relations across every view.
  A Junction is read through, and shapes that share `same` are one part. It is derived, never
  stored.
- `checks/` is what the drawing says to a reader: the built-in findings (`rules.ts`, `review.ts`),
  impact (`impact.ts`), and, handed a reader over a connected source, whether the evidence a shape
  cites is still there (`anchors.ts`). The editor, the CLI's `diff` and agents read the same
  findings. It reports, never changes a diagram, and never passes or fails anything.
- `cli/` is the same code without a browser: the same migrations, validation, model and renderer,
  built into one file (`scripts/build-cli.mjs`). It has no network code and runs no other program.
- `model/`, `checks/`, `discovery/`, `sources/`, `living/` and `library/` never reach the editor
  (`tests/layering.test.ts`), so the CLI and the workers load them alone.

## Living Architecture

A diagram connected to a source is compared with it again without being asked, and changes only
when the person accepts a change. The work is split where it is cheapest and safest:

- **The desktop shell** (`src-tauri/src/sources/watch.rs`, `observe.rs`, `cache.rs`) watches each
  connected folder once, however many diagrams cite it, and says only that a folder may read
  differently (`sources-changed`, no paths). An observation lists the folder by the reader's own
  rules with a token per file, worked out from the bytes only when a file's size or time moved,
  from a table it can always rebuild. `revision.rs` says which line of work the folder is on, as a
  token, and whether a checkout or rebase is part way through.
- **The discovery worker** reads what changed. A kept worker holds parses of Java and build files by
  their text's hash and what its last runs found, so a second diagram on the same folder, or a
  warm re-read, skips the reading. The snapshot is the same bytes as a cold run.
- **`src/living/`** is pure: the file, the reviewed baseline, the current reading and what the device
  remembers give change records, the same for the same inputs. Relevance, intent (`proposed`,
  `kept`, a source's `leftOut`) and identity of moved things are decided here, and nowhere else.
- **The page** (`store/living/`) schedules readings one at a time behind the person's own, keeps a
  baseline per line of work on the device, and applies an accepted change through
  `projectChanges` and the agent pipeline as one undo step, after checking the source again.

What is known stays on the device; what the person decided about the drawing is in the file.

## Persistence and the storage boundary

- The editor sees plain documents; storage owns reading, writing and recovery.
- Browser storage keeps summaries apart from bodies, so the library lists without loading canvases. A
  save writes both in one transaction.
- Content writes check for intervening changes, and conflicts always ask. Camera-only saves never
  conflict and never show as unsaved.
- Reading never rewrites. Unreadable data is kept, never replaced with an empty diagram. Opening,
  backing up or panning a 1.x diagram writes nothing; only a versionless pre-1.0 row is written back.
- `putBody` is the one write that replaces a body. In the same transaction it reads the stored row
  and, when that row is in a 1.x format (`isV1Format`), adds it unchanged to `originals`; a failure
  aborts the write. `draft-canvas` v5 fences 1.x tabs out of storage, after this build's offline
  shell is installed. A first visit waits for neither: with no database and no shell of any build
  registered, there is nobody to fence (`openBrowserStorage` in `src/storage/index.ts`).
- A failed autosave keeps the document and says why; panning does not retry it. The reload stash
  covers a same-tab refresh only and fails when storage is full.
- Backups skip unreadable diagrams and say so; a partial backup does not reset the last-backup date,
  and a missing project manifest fails the backup. Restore never overwrites a diagram, but retrying
  after a storage error may add extra copies.
- Desktop saves replace the file atomically, and unsaved work is kept as recovery copies in the app's
  data folder. Neither replaces an exported backup.
- Before any desktop write replaces a 1.x document (format v34 or older), `docio` keeps its exact
  bytes in the app's local data folder, `originals/<sha256>.draftcanvas`, with a list of every path
  they came from. It happens inside the file's writing lock, right before the rename: read the file,
  keep it if it is 1.x's (flushed to disk), check the file is still the one read (same file, size,
  modification time and, when kept, bytes), then swap. A change or a failure refuses the write and
  leaves the file as it is. A program that doesn't take the lock (an editor, Git, a sync client) can
  still write in the moment between that last check and the rename; that write is then replaced
  without a copy. Copies are removed only from **Settings → History → Storage**.

**Docs images.** `export/docs/` draws the picture a Markdown page shows with the export renderer, in
the app where text is measured, never with the diagram embedded. The SVG (`name.svg` beside
`name.draftcanvas`) carries a note naming the level, look and whether it follows saves; there is no
manifest.

After any save, including an agent's, a picture that follows saves is redrawn. Only an SVG with that
note is replaced, identical bytes are skipped, and a Markdown file only gets an insertion into the
text the person read.

**Diagram history.** Each diagram has its own Git repository, kept apart from the file. See
[Canvas Evolution](evolution.md) for its design and security.

**The library.** What Home, the Library and search know without opening a diagram is kept apart
from diagrams, in two parts. What a person decides about them (pins, archive, collections, titles)
is durable: IndexedDB `draft-canvas-library` in a browser, `library/meta.json` on the desktop, written
as small patches in one transaction or under a lock shared by every running copy of the app, and
carried by backups as `library.json`. What is read from diagrams (titles, labels, kinds, a fingerprint
of what is drawn) is a cache that can be thrown away and read again at any time, so clearing it never
reaches a decision. Reading happens on the library worker, one diagram at a time behind any search,
and stops while a diagram is open. The desktop shell lists files and hands over their bytes; the one
extractor reads both. See `src/library/types.ts` for how an entry, a location, a document and a
revision are kept apart.

**Encrypted storage.** Browser records are written plain. `crypto/documentCipher.ts` and
`crypto/keyStore.ts` only decrypt legacy rows, and only `storage/IndexedDbRepository.ts` calls them.
The passphrase export is separate. See [Security](../../SECURITY.md#browser-storage).

## Untrusted input and schema evolution

Files, clipboard, stored records and collaboration changes pass one migrate-and-validate boundary.
Recoverable defects are repaired and reported; newer formats are refused by name.

**Format numbers have one meaning across both lines:**
- 1.x is frozen at v34. The 1.x line holds that with its own `tests/format-freeze.test.ts`, so a
  1.x fix never changes the file format.
- 2.x continues from v35 (`CURRENT_VERSION` in `src/document/types.ts`). A number above 34 is
  therefore always a 2.x file, which 1.x refuses rather than misreads.
- `LAST_V1_FORMAT` and `isV1Format` in `migrate.ts` name that boundary. Storage uses them to keep
  each 1.x original before its first 2.x save.

## Desktop

The desktop shell owns files, saving and recovery. The editor reaches it only through `DesktopApi`,
so desktop screens also run against a fake shell. Agent edits use the same operations, stay
provisional until committed, and join the normal undo history
([Agent integration](agent-integration.md)).

## Live collaboration

- The owner's editor holds the authoritative file and saves it as usual. Others connect over WebRTC,
  through the desktop app's LAN relay, or through a custom relay (Bring Your Own Relay).
- One engine (`HostSession`, `GuestSession`) runs every session; transports differ underneath it:

  ```
  HostSession / GuestSession        diff, apply, sanitize, presence, resume
            │  CollabTransport      whole messages, a state, a binding
   ┌────────┼─────────────┬───────────────────┐
   WebRTC   LAN socket    carry channel        loopback (tests)
   (peer)   (desktop)     (custom relay, E2EE)
  ```

- A custom relay speaks [protocol version 2](relay-protocol.md): the same sealed knock as the
  introducing relay, then one carry channel per collaborator, encrypted with keys from the knock
  (`collab/carryCipher.ts`, `transport/carry.ts`). The official relay is `relay/`; Draft Canvas runs
  none that carry sessions.
- Every collaboration socket asks one gate when it opens (`collab/relayPolicy.ts`): an organization's
  policy, and the canonical relay endpoint (`collab/relayEndpoint.ts`). Relays a person uses are a
  device preference (`store/relayStore.ts`), never part of a diagram.
- The rendezvous relay forwards only the connection handshake, sealed with a key from the link's
  fragment; direct invites work without it. What it keeps is in
  [Website](website.md#the-collaboration-relay).
- Changes travel per element id. The owner sanitizes each like an import, repairs dangling references
  and broadcasts a numbered commit. Collaborators show the confirmed file plus their pending changes,
  and property tests check that every copy converges on the owner's.
- Every fresh copy sent to a collaborator starts a new epoch: the owner drops older patches, and the
  collaborator resends whatever is unconfirmed as one patch.
- A held gesture delays incoming changes. Undo reverts only your own edit, never work built on it.
  Cameras, selection and presence never enter the document.
