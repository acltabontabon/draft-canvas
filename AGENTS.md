# Draft Canvas — agent instructions

Draft Canvas is a local-first React + TypeScript SPA built with Vite. The same editor ships on the
web and in a Tauri 2 desktop app. No backend or accounts; the only network code is owner-hosted live
collaboration in `src/collab/transport/`.

Make focused changes. Keep updates and final responses brief: what changed, what was checked, and
any blocker. Complete authorized work without unnecessary confirmation.

The product principle is **your architecture, your agents, your decisions**
([Principles](CONTRIBUTING.md#principles)): no account or server that sees diagrams, the person's own
agent, and every agent change reviewed before it lands. Design new features to keep it.

Two more that bind every change, from the same page: Draft Canvas is free and open source in full
(no paid tier, licence check or telemetry, and no boundary in the code that exists for one), and
the native file is the interchange format. Do not add an exporter to another diagram tool's
format, a converter to one, or a plugin mechanism for them; output is the native file, PNG and
SVG, and machine-readable access is the file's own schema, the CLI's versioned reports and MCP.

The mission is **Explain software better**: quick to draw two boxes and an arrow, with depth
underneath for whoever goes looking. Two rules follow for anything a person sees:

- **Surface budget.** A new capability appears in a place that already exists (the shape popover,
  right-click, `⌘K`, the Flows panel, Details) and only when it applies. A plain shape stays plain:
  no mark, warning or "incomplete" hint, and nothing asks for a methodology, a C4 level or metadata
  before someone can draw. New permanent chrome needs its reason written in the change.
- **Facts, not judgment.** Draft Canvas says what a drawing or a source shows and never rates an
  architecture. A finding is worded as a fact about what is drawn ("call each other, as drawn"),
  never as what runs or what ought to change; what is unknown is said to be unknown. Only a broken
  reference, or a rule the person declared themselves, counts as failing.

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, commands and the repository map;
[docs/index.md](docs/index.md) for guides and reference material.

## Verification

- **Docs only:** check formatting, links, anchors and referenced images. No tests, builds, lint or
  benchmarks unless requested. Preview rendered docs when layout matters.
- **Code, scripts or configuration:** run `npm run check` and focused checks for the changed behavior.
- **Browser tests:** full Chromium, Firefox and WebKit suites run in CI. Run focused local browser
  checks only when needed. `npm run check:full` is optional unless requested or needed for an issue.
- Report only checks actually performed; do not claim pending CI has passed.

## Common commands

```bash
npm run dev                  # editor on :5180
npm run check                # lint, tooling typecheck, build and unit tests
npm run desktop:check        # desktop build, Rust checks and version check
npx vitest run tests/history.test.ts
PLAYWRIGHT_BROWSER=chromium npx playwright test e2e/editing.spec.ts
```

Playwright starts its own dev server and reuses one already running on :5180.

## Implementation rules

The reasoning behind these rules is in [Architecture](docs/reference/architecture.md).

### Model and module boundaries

- `src/document/` imports neither React nor React Flow. It is the serializable file model.
- Node appearance belongs in pure functions in `src/nodes/describe.ts`. Canvas and export share
  its display list; do not add a separate JSX renderer for a node type.
- A drawing the Draft and Sketch hands go over (`hand.path`) uses only absolute `M`, `L`, `Q`, `C`
  and `Z`: `roughenPath` reads no other command.
- A Service kind says what something runs as or is reached through, never its part in the system: a
  BFF, an auth service or an orchestrator is a name. Code that asks what a shape does asks
  `baseCategory`, which folds the finer kinds; `internet` folds into nothing, has no caption and is
  passed through by an outage. A kind with a drawing of its own is in `PICTURED_SERVICES`, and
  `countsInstances` says whether a number of it is ever asked for. A kind that grew out of another
  (`database-proxy`, once a `proxy`) borrows that one's look in a style or a pack made before it
  (`GREW_OUT_OF` in `document/style.ts`), and stored shapes keep the kind they were given.
- A CDC, source or sink connector is a Worker with a name, not a kind, and what runs it is a `cluster`
  that holds connectors. Only a product known for it or a name that says so reads a change log
  (`readsChangeLog`): never Kafka Connect alone, and never a Worker for being one. What reads a change
  log is not a caller, so nothing puts a pooler in front of it (`document/databaseProxy.ts`).
- What a Boundary is comes from `boundaryPreset`, never its name. `document/boundaryKinds.ts` holds
  what each kind says: the products a `cluster` may be, what it holds and counts, and the colour a
  kind starts in. That colour is stamped when a Boundary is made or its kind is changed
  (`accentForKindChange`, only while nobody picked another), never worked out when drawn or on open,
  and is never lent to a connector (`lentAccent`). Kinds must differ without colour. A topic's
  product is read from its cluster (`technologyRead`), never written on it.
- A connector may end at a Boundary, never at one that holds its other end (`holdsTheOther`): the
  editor, agents and Mermaid ask the same question. What it means is a row in `MATRIX`; it says
  nothing of what is inside, so a reading that depends on that says it is unknown. The ring it wears
  is `edges/entry.ts`, in both renderers.
- A kind read from a name being typed (`lib/boundaryOffer.ts`) is offered and never applied by itself.
- A collapsed Boundary (`DraftNode.folded`) is the same graph drawn with less of it, and
  `document/folding.ts` alone says what is drawn instead. Code that asks where something *is* (a
  route, a press, a snap, a marquee, an export) reads `store/drawn.ts` or `shownNodes`; code that asks
  what the diagram *says* reads the document, and shows what it finds at the shape that is drawn for it
  (`drawnFor`). The two are the same object while nothing is collapsed: keep it so. Collapse and open
  only through `document/collapse.ts`, and never re-point, merge or drop a connector for it.
- `classifications` is what a person declared, by name. It is never inferred, never read from the
  Boundary round a shape, spread to its contents only when asked for in so many words
  (`commands/classify.ts`), and read by no analysis; no value implies another. What nobody classified is
  counted as that. There is no list of names in the file: ask `dimensionsOf`, and spell with
  `spelledAs`. Which one is shown is `uiStore.classView`, transient, and an export draws it only while
  the canvas does. Its tag is `classifications/tag.ts`, in both renderers.
- Wrap text only in `src/render/text/layout.ts`. The DOM renders the lines it produces.
- No network calls, dynamic code execution or webfonts in `src/`. The privacy test rejects `fetch`,
  `XMLHttpRequest`, `EventSource`, `sendBeacon`, `eval` and `new Function` everywhere, and
  `WebSocket`, `RTCPeerConnection` and `RTCDataChannel` outside `src/collab/transport/`, which only
  `src/collab/` may import. The offline service worker may fetch same-origin app assets and updates,
  never diagrams or IndexedDB content.
- Only `src/desktop/tauri/` imports `@tauri-apps/*`. Other code uses `DesktopApi` in
  `src/desktop/api.ts`; desktop-only code stays behind `__DESKTOP__`.
- Use `localStorage` only for tiny preferences through `src/lib/preferences.ts`. Documents use IndexedDB.
- A database of the app's own beside the diagrams' is opened through `lib/keptDatabase.ts`, never `openDB`
  by hand: it forgets a connection the browser dropped, so the next use opens another.
- Starters are `.draftcanvas` files in the public starters gallery
  (github.com/acltabontabon/draft-canvas-starters), not app code. `src/gallery/` reads them only
  after the person chooses **Load starters**; `src/gallery/remote.ts` is the only `fetch` in `src/`,
  to that repository only. Every file is checked against `catalog.json`'s SHA-256 and opened with
  `parseDocument` before it is kept. The gallery's style packs are `.draftstyle` files listed in the
  same catalog and held to the same rule, opened with `readStyleFile`; `tests/style-packs.test.ts` is
  their gate, and fails a pack that leaves any shape kind without a look. `tests/starter-files.test.ts` is the quality gate for starter
  files; `tests/fixtures/starters/` is a vendored snapshot (`npm run starters:fixtures`) and
  `tests/fixtures/starters-v1/` the frozen old catalog for routing and performance corpora.
  Browser journeys read their own pinned gallery, `e2e/fixtures/starters/` (`e2e/gallery.ts`): a
  refreshed snapshot must not rewrite them. Guide screenshots ask for the current one.
- Commands live in `src/commands/registry.ts`, with jump targets in `search.ts`. Call existing store
  actions or camera methods, never document operations directly. Add an operation and store wrapper
  before naming a new command.
- A key a person gives a command (`commands/keymap.ts`) is a command id beside a chord, kept through
  `lib/preferences.ts` and nothing else. It runs that command out of `commandsFor` for that moment
  (`commands/run.ts`), never a store action of its own, and is off while presenting. Built-in keys
  stay bound in `EditorScreen`'s `useKeyboard`, which asks the keymap first; a built-in key bound
  anywhere else asks `builtInKeyStands`. `Command.shortcut` is always the built-in key: show keys
  through `shownShortcut` or `keysFor`. Keys in `chords.ts`'s `reservedReason` are never given away.
  Both recorders (a ⌘K row, the shortcuts sheet) are `ui/Editor/useKeyRecorder.ts`.
- What a person does to a selection has one way in, whichever key, menu or button asked:
  `commands/deleting.ts`, `pasting.ts`, `grouping.ts`, `turning.ts` and `recolour.ts`. A notice that
  offers to take a step back is `commands/undoNotice.ts`, and takes back that step only.
- Read a letter key with `namedKey` (`commands/chords.ts`), never `event.key`: on a Greek or Cyrillic
  keyboard they differ. `⌘` keys that still work from a field on the canvas are `canvasChordOf` and
  `zoomKeyOf`, heard in the capture phase because those fields keep their keys to themselves. So is
  `Backspace`, claimed once for the editor and the viewer wherever no words are typed (`takesWords`): a
  browser may read one nobody claims as Back.
- A guess in `⌘K` (`RankedEntry.guess`: scattered letters, a forgiven slip) is never listed beside a
  real match. In `lib/conceptPresets.ts` no other name for a shape may begin with another entry's.
- Undo and Redo in the canvas's corner are for a coarse pointer only. With a keyboard they were taken
  off on purpose.
- What `⌘K` opens on is `src/commands/suggest.ts`: lists of command ids looked up in `commandsFor`'s
  result, never commands of its own, and never Delete or anything else destructive. To have a new
  command suggested, add its id to the list for its situation; everything else is found by typing
  or under **Show all commands**.

### Documents, depth and history

- Read document `version` only in `src/document/migrate.ts`. Migrations touching graph content must
  cover every room: implement for one graph and wrap with `everyRoom` in `MIGRATIONS`.
- Add every root-only document field to `depth/tree.ts`'s `embed`, `editorStore.ts`'s
  `shallowEqualDocument` and `HistoryStack.ts`'s `sameContent`.
- Reach rooms only through `src/depth/tree.ts` and the store lens. The store's `document` is the
  current room, or the whole file by identity at the root. Use `fileOf` only for file persistence,
  file export, conflict resolution and document-wide limits.
- A room exists only while it contains a shape. Preserve `embed` and validation's empty-room handling.
- A blank canvas nobody drew on is dropped when it is left, in a browser only (`isUntouched`,
  `sweepBlanks`), and never while `uiStore.cameFrom` leads back to it.
- Only `putBody` in `storage/IndexedDbRepository.ts` replaces a `bodies` row; it keeps a 1.x row in
  `originals` in the same transaction, with no await between its read and the add, and never
  replaces a kept row. Nothing writes a body on open or backup. Ask `isV1Format` or `migratedFrom`,
  never `version`, outside `migrate.ts`. Never delete `draft-canvas-keys`.
- No side effects inside React state updaters; development mode may run them twice. It also runs an
  effect's clean-up right after mount: a clean-up lets go of listeners and marks, and never moves
  focus or clears state a gesture depends on.
- Words still being typed are never lost, and never written into the diagram early. A field that
  keeps them uses `store/useWordsInHand.ts`: the saver puts them in the *saved* copy only
  (`holdWords`), and whoever saves last, closes, leaves or shows the viewer takes them in by name
  (`store/settle.ts`), never from a page event. A field that answers Undo itself carries
  `data-own-undo`.
- What a file's repairs, an import or a restore says is read by a person: `count()` for numbers, no
  ids and no file words. `gateChange` (`agent/compile.ts`) compares those lines with the numbers taken off.

### Canvas and performance

- A selected connector's editor is placed by `canvas/overlayPlacement.ts` and never covers the
  connector's ends, bends or words (`canvas/connectorOverlay.ts`, sized by `canvas/hitRings.ts`, the
  one definition of a hit ring). Where it sits, how it gives way to a drag and whether it is moved
  are never saved, undone, shared or exported.
- Keep `nodeTypes` and `edgeTypes` at module scope.
- Store selectors must return stable references. Wrap selectors that create arrays, objects or sets
  in `useShallow`, including filters that return a new collection only for some inputs.
- Per-node and per-edge selectors must not scan, allocate or touch the DOM on every store update.
  Use `src/canvas/EdgeLabels.tsx`, not React Flow's `<EdgeLabelRenderer>`.
- Node mounts must not update React Flow's store. It measures new nodes in a batch; call
  `updateNodeInternals` only on a real size change.
- A drop commits where the gesture's own frames left each shape (`canvas/dragStream.ts`), never
  what `getNodes()` reports: that is the last frame React drew, and a release can arrive before
  the last moves are drawn (`tests/drag-stream.test.ts`, and the same-frame journey in
  `e2e/closest-attachments.spec.ts`). A resize is the same: it commits, and is given up, through
  `canvas/resizeGesture.ts`, and snaps through `canvas/resizeSnap.ts`, to lines and then to a
  neighbour's size. A grip starts from what React Flow last measured, so `DraftNodeView`'s
  `onGripPress` takes the open field's words in and measures the box (`measureNow`) before it does.
- What a press takes hold of is `canvas/hitRings.ts`, and which dots show is `canvas/handlePlaces.ts`:
  three on a side or one, never two, and all twelve on the shape a connector is drawn over. On a
  selected shape a dot takes at most half the way to the next one (`HandleLayout.pitch`), at any zoom:
  the rest of the side is the resize's, and wears its pointer. A selected boundary comes in front of the
  boundaries over its edge, with those in it (`boundaryLift` in `projection.ts`), or its grips are dead. This
  version of React Flow never marks the canvas `.connecting`; ask `data-connect-over` and
  `data-connect-from`. Its edge pan is so far a frame, so `canvas/edgePan.ts` sets it by the display.
  Its lift for the connectors of a selected shape is off (`elevateEdgesOnSelect`): one never lies in
  front of a shape it ends at, where it would cover the dot (`edgeZIndexOf` in `projection.ts`), but
  while a selected shape is carried its own do: with the shape's `will-change`, that keeps a drag from
  painting the diagram again on every frame (`e2e/stacking.spec.ts`). And
  at a boundary, which lies behind them all, what a press finds of one stops short of it (`DOT_REACH`).
- What is in hand is one thing: a tool, a shape carried off the toolbar, the Arrow or the Pencil.
  `store/presetInput.ts` says what a tool makes, `DrawShapeLayer.tsx` draws it at a size and
  `CarriedShape.tsx` carries it. The Arrow (`uiStore.arrow`, `canvas/useArrowTool.ts`) hands its press
  to a shape's own dot: there is no second way of connecting. Anything new to hold is added to
  `NOTHING_IN_HAND` (`store/uiStore.ts`), which taking up anything else puts down, and is put down in
  `setDocument` and `putDownAuthoring` too. What the browser still sends once a gesture is over (a
  click, a context menu) is kept from the page by `canvas/strayEvents.ts`, never by a flag.
- A connector let go over a Boundary lands on it (`boundaryForArrow` in `canvas/dragTargets.ts`),
  unless its own shape stands in there or `⌥` is held: then the picker opens. A shape dropped over the
  edge of the Boundary it joins grows it in the same step (`growToHold`): never a locked one, never
  over a stranger, and nothing shrinks. One let go over a messaging cluster lands there first and is
  asked about after (`canvas/DestinationMenu.tsx`): no connection waits for an answer.
- Where a new shape goes is asked of `placeNewShape` or `placeCompanion` (`document/companion.ts`), or
  of `placeNear` or `clearSpotNear` (`document/operations.ts`), and `canvas/keepInView.ts` keeps one
  being named, or just added (`settleNodeIds`), on screen. Never add an offset to a neighbour by hand.
  What an agent or a source adds is placed by `placeBlock` and `levelWithRow` (`agent/place.ts`). A Note
  or Text being typed into is taller on screen than in the diagram: what stands round it asks
  `uiStore.grownBox`.
- Which Boundary it joins, where nobody pointed, is `document/belonging.ts`: beside a shape, the
  innermost one round it that takes such a thing (`roomsFor`: a topic's consumer stands outside the
  cluster), which grows to hold it; by its name with a Boundary selected, that one (`goesInside`);
  people, the internet and outside systems beside it (`standsOutside`). Nothing lands across an edge.
  It says where new things are put down and nothing else: it checks nothing that is drawn, and any
  shape can be put in any Boundary by hand.
- Render handles in every mode, including presentation. Hide them with `visibility: hidden`, never
  `display: none` or opacity alone. Revealing a handle sets both `visibility: visible` and `opacity: 1`.
- A stylesheet that is always loaded must not put `:has()` on a shape's or connector's wrapper, nor
  a rule over everything inside one: the browser keeps such rules answered on every canvas change
  whether or not they match, and that cost a third more main-thread time per drag. Styles that
  need them are mounted only while their feature is on, as `canvas/BuildUpStyles.tsx` and
  `canvas/StoryStyles.tsx` do (`tests/performance.test.ts` holds the build-up and story names out
  of the always-loaded sheets).
- A mark that comes and goes with a gesture is written on the few elements it styles, never on
  the canvas with rules beneath it: `.dc-canvas[data-connecting] .react-flow__handle` had every
  shape, handle and connector restyled at each end of a connector's drag, in the frame the
  connector lands. The pointer of a connector being drawn hangs from marks on the pane, the shape
  the line left and the one thing the pointer is over (`Canvas.tsx`'s `markConnecting`;
  `tests/performance.test.ts` holds it).
- An `opacity` or `transform` transition runs on a compositor layer of the element's own, and
  whatever overlaps a composited layer gets one too. On chrome every shape or connector carries,
  Select all does it to all of them at once: 6,000 handle fades, and the hit rings of 4,000 resize
  handles, froze a large canvas for seconds. Such chrome must step back for a bulk change or a bulk
  selection, as `canvas/bulkSelection.ts` does, and one shape's must stay exactly as it is.
- Memoized routing and crossing plans must not retain planner scratch data through closures.
  Build returned lookup objects in module-level functions, as `planOf` in `crossings.ts` does.
- The words plan starts from the canvas's last one (`kept` in `edges/wordsPlan.ts`): words are placed
  again only where what was in their way has gone, or something new is. Whatever a place is judged by
  is a mark in the grid or is held in its `Answer`; anything else would leave words where they were. A
  passing plan (`'transient'`) starts from the canvas's too and writes nothing back. The side plan does
  the same a line at a time (`Met` in `edges/sides.ts`): what a line meets is judged only by the lines
  in the cells it runs through.

### Waiting

- There is one sign for waiting: `LoadingMark` (`ui/common/DrawingLoader.tsx`), the product's mark
  drawing itself. A screen still arriving is `DrawingLoader`; a line that says something is on its
  way is `Loading`, or the mark with `size="line"` before the words already there. No spinner,
  and no second animation for a wait. It moves by `transform` and `opacity` only, so it keeps
  moving while the page's own thread is busy; do not draw it with stroke dashes or as an SVG.
- A diagram arrives behind the opening veil (`ui/common/OpeningVeil.tsx`), and the screen it
  replaces leaves under it: neither is a cut. A door in `useDocumentSession.ts` awaits `coverFor`
  last before the block that puts the document into the editor (it raises `uiStore.opening` and
  waits out the veil's fade in, `store/openingCover.ts`), `arriveWith` holds the veil, and
  `canvas/OpeningWatch.tsx` lowers it once every shape is measured and the opening fit is applied.
  `opening` is transient: never saved, undone, shared or exported. A new way to put a diagram on
  screen does both; nothing else raises the veil, and the canvas already on screen taking a newer
  copy of itself never does.
- That fade in (`--dc-dur-fast`) is the only wait the veil may add to an open, and none where
  there is no veil or motion is reduced. It is never left up: it is paint only and never takes the
  pointer, a superseded open lowers its own, an `ErrorBoundary` that catches lowers it, so does
  leaving the diagram, and `OPENING_HANG_MS` is only a hang guard. `OpeningWatch` is mounted only while a diagram is
  arriving: `useNodesInitialized` looks over every node on each canvas update.

### About and release notes

- About, What's New, a release's page and Release History are one dialog (`ui/About/`), in one
  panel that keeps its size: never a dialog on a dialog. Where someone is, and how they get back,
  is `releases/navigation.ts`, pure; the dialog draws it and puts scroll and focus where each move
  leaves them. A release's page goes back to the section that opened it, at the line and with the
  search it was left with.
- Every word of a release comes from `CHANGELOG.md` through `journal` (`scripts/changelog.mjs`):
  headline, introduction, highlights, the drawing it names and its notes. Nothing is fetched and
  nothing is written a second time; a release that said nothing about itself shows only what it
  has. `virtual:release-notes` stays a chunk of its own, loaded on first ask.
- A major release may also carry an edition (`releases/editions.ts`, pure data keyed by major
  version): a few curated chapters What's New shows in place of the flat list of highlights. It is
  the one place release words live outside the changelog, so keep it to what the changelog already
  says. A chapter's picture is the bundled example drawn by `renderDocumentSvg`
  (`ui/About/EditionPicture.tsx`, a chunk of its own), and its one action goes through
  `commands/whatsNew.ts`, which swaps to a guide link wherever the action could not be honest. A
  release with no edition reads exactly as before.
- What only a coming release shows is tested in a build rehearsed as that release (`DC_RELEASE_AS`
  in `vite.config.ts`, `asRelease` in `scripts/changelog.mjs`): `e2e/rehearsal/`, run by
  `npm run e2e:rehearsal`. Nothing in `src/` reads it, and no release build sets it.
- The installed version is "Installed", never the latest. A newer one is mentioned only from what
  the app already knows (`releases/standing.ts`): the web app's fetched build, the desktop
  updater's last answer.
- Support is one link in About, shown only when `supportDestination` (`lib/support.ts`) accepts
  `PRODUCT.support`. No reminder, prompt, payment code or record of a press, anywhere.
- A release's drawing is one named in `ui/About/sketchNames.ts` and drawn in `illustrations.tsx`, with
  theme tokens. No screenshots or remote images in the dialog.

### Open points, connectors and presentation

- Open points are root-only metadata attached by element id. They must not affect routing, node
  size or connector semantics. Their shared glyph is `openPoints/marker.ts`; use it in both canvas
  and export. Delete elements through `removeElements`, or prune attachments in the same operation
  with `pruneOpenPoints`.
- The marks above a shape's top-right corner (technology mark, attachment tab, open-point tab), and the
  classification tag at its top left, are placed only by `document/markerRail.ts`, in one row. Never position one on its own, and draw each
  from its shared describe function (`describeAttachmentTab`, `describeMarker`) in canvas and export.
- Where a connector meets a shape is `anchorBandOf` and `bandSpan` in `document/queueGeometry.ts`,
  read by the router, the handles (`DraftNodeView`) and the layout alike. Never work out a point on
  a side as a fraction of the box by hand: a glyph's anchors sit on the glyph, its top and bottom
  ones spread along its reach, and a glyph grows into the room its words leave
  (`standingOf` in `document/dataStoreGeometry.ts`: grown to fill the box, then lowered so the
  bottom points stay under its name), so anything that asks for a band passes what `bandWords`
  takes from the shape. A glyph keeps its kind's size in a box only as big as its words; a Data
  Store or Artifact whose box was sized for the older, larger drawing keeps that one (`standsFree`),
  so do not resize a stored box to change how it draws. `nodes/describe.ts` hands that geometry its line counts
  (`setWordsMeasure`); do not measure text anywhere else in `document/`. A shape whose drawing is
  not its box needs every one of its twelve points on what is drawn. For a shape of the diagram ask
  `bandOf`, which keeps its answer; `anchorBandOf` is for a box that is not one.
- The router, captions and what is saved keep a shape's straight sides, so a style never moves a
  route. What is *drawn* of a line's last stretch, and the dots, run on from there until they touch
  the shape's own drawing, or stop just under its words (`nodes/contact.ts`, `edges/contact.ts`).
  That is read from the display list: a new kind of shape needs nothing written there.
- Words keep off other connectors' lines, arrowheads and words by one plan over the whole view
  (`edges/wordsPlan.ts`), after a reply's words are slid (`edges/replyLabels.ts`); no line ever moves
  for them. Off a Boundary's edge they only step, half their own length at most. Whoever draws a
  connector's words, or judges them as drawn, reads its routes through `drawnRoutes` or `withWords`,
  never `connectorRoutes`. What stands at a label point (words, condition, attachments) moves as one:
  `connectorStack` in `edges/captionBox.ts`. Only arrangements being compared are judged before the
  words move (`comparingArrangements` in `agent/route.ts`): judged after, one that crowds its words
  looked as good as one that does not.
- A line that was straight stays straight. An end slides along its side only as `slideRange` says (a
  pin on the plain edge of a box never does), a shape whose box changes with its words, kind or
  technology goes through `onItsLevel`, one put into a connector is seated on it
  (`edges/seat.ts`), and bends after a re-point or an insert go through `edges/bends.ts`. Any change
  to routing or captions can change which arrangement an agent is given: run
  `tests/routing-quality.test.ts` and `tests/agent/{gallery,trial-online-store,proportion}.test.ts`.
- A Boundary is no obstacle to a line, and what is drawn of it is still kept off: a trunk or an inner run
  goes beside its edge, the rule under its header and its title (`edges/boundaryLines.ts`, read by
  `bundles.ts` and `separation.ts`), where a clear place no worse is near, and stays where it is
  otherwise. The end a trunk's connectors share is all of theirs: one nearly level with it comes to it by
  its own end (`endsFor` in `edges/routing.ts`).
- Connector visuals have two renderers: `canvas/DraftEdgeView.tsx` and `edges/describe.ts`.
  Update both for badges, dashes, chips or other visual changes. Continuation and agent previews
  are not exported and reuse the shared ghost routing, dash and marker helpers.
- Presentation is transient: `flowPlayback.stage`, `staging` and `again`, and `uiStore.presentation`,
  are never saved, undone or exported. Key signals and contour halos to the active transition
  (`transitionKey`, which `again` re-keys for "Play this step again"); play once and remove
  outdated motion. Trace node silhouettes through `canvas/emphasis.ts`, never a surrounding box.
- A step's signal says what kind of interaction is drawn (`presentation/interaction.ts`: request,
  response, event, write, handoff, trace), read only from what the connector and its two ends
  already say: never from a name or a caption, and from a technology only as the kind it gave
  the shape it is assigned to (`messagingOf`: Kafka on a Queue is a stream; a connector carries
  no technology). One stroke on the connector's own
  drawn path (`canvas/presentation/EdgeSignal.tsx`), once; nothing loops, and with motion reduced
  nothing travels. It states no rate, latency or delivery, and what is drawn as proposed is only
  ever traced. The canvas asks through `presentation/stepSignal.ts`, which answers a string for
  the step's own connector and shapes and `null` for every other. The variants are styled only
  by `styles/story.css`, mounted while a story is told (`storyOn`): the editor presenting, or a
  flow read in the viewer. A collaborator following along while still editing keeps the plain
  stroke of `canvas.css`.
- Where two connectors of one step meet at a queue, a topic or a stream, the one that leaves
  waits for the one that arrives (`waitsOf`, bounded; `data-wait`). It is a delay on the same one
  stroke and says an order, never a length of time. While a room change is in flight
  (`presentation.crossing`) the step's signal and its landing are held and play once on arrival;
  a per-shape or per-connector selector reads `crossing` only folded into a condition that is
  false for everything but the step's own parts.
- A step's connector that cites source wears one small mark while it is the step
  (`canvas/presentation/EvidenceMark.tsx`, placed by `pointFromEnd`), and its words say "read in
  source" or "inferred from source" (`presentation/evidence.ts`): never verified, confirmed or a
  score. It is presentation chrome, never exported, and shows on no connector that is not being
  told. What a step's words are tied to (technology of a store or messaging end, source, proposed)
  is `presentation/stepChips.ts`, pure.
- Code a step's connector carries is shown under the step's words only when asked for (`D`, or
  **Show detail**): `uiStore.presentation.detail`, transient, keyed to the flow and step, never
  opened by itself. A sequence's travelling point is told apart by the message's own kind
  (`data-kind` on `.dc-seq-signal`), the one its arrowhead is drawn from.
- Camera movement decisions belong in pure `presentation/framing.ts`. While a move is in flight,
  `useFlowPlayback` judges against the requested camera. A presenter's pan sets `framing: 'manual'`;
  guided framing stays off until requested again.

### Walkthroughs

- A walkthrough is a flow: there is no second presentation engine, timeline or animation setting.
  A step may carry `note`, `frame` and `enter`; a flow may `buildUp`. A step's own view is `frame`,
  a world rectangle fitted to whatever window it is presented in (`fitFrame`); `viewport` is read
  only where there is no `frame`, and nothing writes it. A scene (a view with nothing lit), the
  flow picker, and the opening and closing of a flow are presented undimmed: ask `dimming(state)`
  (`presentation/scene.ts`) for "is the canvas dimmed", `explaining(state)` for "is something
  being told" (what told and lit states are read against), and never `flowPlayback.active` for either.
- A flow is told in beats (`beatOf`: establish, isolate, follow, resolve), derived from playback
  and never stored. How much of the diagram stays in the picture is the presenter's choice,
  `flowPlayback.staging` (absent is Spotlight; the strip calls it Focus): Isolation and Unfold are
  build-up's unseen sets (`buildUpOf`), not a second way to hide. A flow its author built up
  (`buildUp: true`) is told that way whatever is chosen (`stagingLocked`), and only it opens on an
  empty canvas. The opening and the closing show the whole room in every mode. A follower is sent
  the presenter's choice (`FollowState.staging`); one their copy does not know is shown as all of
  the diagram, never refused.
- The opening, the closing and the overview frame what is drawn (`frameEstablishing`, measured by
  `canvas/drawnBoxes.ts`) with the same room on every side: no column is kept for words. A step
  that must move the camera anyway looks one step ahead (`frameStep`'s `ahead`), never across a
  scene, a step's own `frame` or a room change.
- A step's words are type on the picture (`ui/Editor/story/StoryNarrative.tsx`), put by
  `presentation/narrativePlacement.ts` where the step leaves room: never over the step's shapes,
  its route, its labels or a boundary it crosses (`toldOf`), staying where they are unless that
  is no longer free, and along the bottom when nowhere is. Placement is pure; nothing measures the
  DOM per frame.
- While a flow is told the strip is the one set of controls and holds the one way out ("Exit
  presentation"); the corner control shows only when Present has nothing being told. The strip
  rests when nothing is pressed or moved (`useChromeRest`), never while a menu is open, a note
  shows, the camera is in the presenter's hands or the pointer is coarse.
- Full screen is `lib/fullscreen.ts`: the page's own API in a browser, the shell on the desktop
  (`DesktopApi.windowFullscreen`, the one window command, which takes a yes or a no). It is
  offered only where it can be had, entered only from a press or a key, and on leaving Present
  gives back only a fullscreen it entered itself. The viewer offers it with its walkthrough's own
  controls, by the same rules, and gives it back when those controls go.
- A walkthrough across views is a stack: `flowPlayback.outer` holds the tellings a step that went
  inside left waiting, under what is told in the room on screen. Only `commands/presentation.ts`
  writes it; `crossingFor` is the one place that decides when Next or Previous changes rooms, and
  `useFlowPlayback` asks it first. With frames waiting, `flowId: null` is the room shown as a whole,
  never the picker. Nothing that moves the camera or changes the flow is taken between rooms.
- A step of only words (`stepIsOnlyWords`) is kept and told over the whole view. One that named
  something now gone still goes. The opening line's arrows are `routeOf`'s `joined`: only where a step
  goes from one shape to the next.
- `enter.flowId` names a flow in another room: never validated, repaired or substituted. It is
  resolved when played, and one that cannot be told shows the room and says so (`unplayed`).
  `enter.nodeId` is a reference like any other: every path that rewrites ids accounts for it
  (`tests/step-references.test.ts`), and a shape that cannot hold an inside never keeps one.
- Build-up is derived by `presentation/buildUp.ts` from the flow and the step. It is never stored,
  routed round, exported or shown outside a presentation. Unseen is `visibility` and `opacity`,
  never `display`, and never hit-testable, focusable or announced. A connector draws in once, on
  the way in only, at `drawInMs`, then its target appears; it never suggests traffic or timing. The
  picture a room change flies shows the room as the audience was seeing it (`presentation/shown.ts`).
- Words wait for the picture: while a room change is in flight no caption or card is shown, and
  the new one arrives with the room. A flight that never ends is ended where it lands after
  `SCOPE_HANG_MS` (`camera/moves.ts`, not a move), and the words' own backstop is longer than that.
- A presenter's note is part of the diagram: anyone who has the file can read it in the Flows
  panel. While presenting it shows only in the bar's own strip, only when
  `uiStore.presentation.notes` is on, and never to a follower. No wording may call it private.
- Everything an agent can set on a step or a flow is named in the proposal review
  (`tests/agent/review-walkthrough.test.ts` is driven from the schema, so a new field fails until
  it is listed).

### Editor and viewer

- A diagram is drawn in the editor and read in the viewer, around one mounted `<Canvas>`. Four things
  are separate and stay so: the window (`uiStore.workspace`, a fact, never a lock), authorization
  (`uiStore.readOnly`), the experience (`viewingIn`: `readOnly`, or the committed local reason
  `uiStore.viewerFor`) and presenting (`editorStore.mode`). The viewer is not a presentation: never
  enter `'present'` to make something read-only, and never read `mode` to learn that nobody is drawing.
- Code that exists only to author asks `authoringIn` / `useAuthoring` (`store/authoring.ts`), or
  `.dc-editor[data-authoring]` in CSS. Code that a presentation changes asks `mode`. Whether a write
  is accepted is `editingLockedIn`, asked by the store at the write.
- Whether a window can edit is `capability/policy.ts`, pure and importing nothing: measured chrome
  plus one editing task, and the pointer only through `(pointer: coarse)` as `lib/pointer.ts` defines
  it, the same condition the styles size the chrome by. No user agent, device list, `any-pointer`,
  `hover` or touch check, here or anywhere. Its numbers are pinned by `tests/capability-policy.test.ts`,
  to the desktop app's minimum window too; change them only from a new measurement, with the table
  in `docs/guides/viewing.md`. Nothing is measured or rendered before the page has its stylesheets
  (`lib/whenStyled.ts`): Safari runs the app without waiting for them, and an unstyled page is 8 px tall.
- Only `commands/experience.ts` commits `viewerFor`, in one write, after settling: the lock reads
  what is committed, never what is asked for. Read-only access needs no committing and is never
  delayed. While a change waits (`experiencePending`) nothing new is authored; work that a component
  holds outside the store registers with `onSettle`, and a gesture the store cannot see with
  `onCancelGestures`. It never writes `mode`, the selection, the room, the camera or the document.
- A change of experience must not remount `<Canvas>`: `EditorScreen` keeps one root, one
  `.dc-editor-canvas` and the canvas at the same place in it, and renders editor chrome or the
  viewer's (`ui/Editor/Viewer.tsx`, into the slots kept for it) around them. New chrome goes in one
  set or the other, never round the canvas itself.
- The viewer exists to understand an architecture, not to author one. Nothing in it changes the
  diagram; it looks, moves about and explains, and stays quiet doing it: no banners, cards or
  explanatory paragraphs. Share links, the person's own diagram and a session guest get the same shell.
- `editorStore.applyToFile` is the person at this window and is refused while the diagram is read.
  The person's agent and crash recovery have their own writers (`applyExternalChange`,
  `applyRecovery`), each with one caller, which the two local reasons do not hold and read-only
  access does. They are not a way round the viewer: `tests/mutation-origins.test.ts` lists who may
  import them. A new way to change the open diagram is added to the table in
  `docs/reference/architecture.md` and to `tests/experience.test.ts`.
- The editor is never shown below its minimum window, so it carries no styles or layout for one.
  Home, the Library and dialogs still meet small windows and keep theirs.

### Styles

- How a diagram is drawn is `DraftDocument.style` (`document/style.ts`), root-only and optional. Absent
  means the diagram is drawn in the style in use on this device; nothing stamps a style on open. Changing it is
  one undo step through `editorStore.setDocumentStyle`.
- Renderers read one `ResolvedStyle` (`render/style/resolve.ts`) and nothing else about style: nodes
  through `DescribeContext.style`, both connector renderers, the markers and every export. Canvas
  components get it from `canvas/useDiagramStyle.ts`; `renderDocumentSvg` resolves the document's own.
- A drawing a style keeps and the app no longer draws is named in `document/style.ts` (`KEPT_UNDRAWN`,
  `isOldApiCard`): it stays in the file and the app's own drawing is shown.
- A style changes how a shape looks, never its size, anchors, routing or meaning. Anything that
  measures a shape asks `sizingContext()` in `nodes/describe.ts`, never a styled context.
- Every style from outside (file, collaborator, profile, pack) goes through `normalizeStyle`, which
  must stay free of the DOM so it runs in the agent worker. Colours are checked for contrast when
  resolved (`render/style/scheme.ts`), not in `document/`.
- A style that names a canvas colour dresses the whole editor: `schemeTheme` works the panels' and
  hairlines' colours out from the canvas, and `canvas/useEditorDress.ts` puts the theme on
  `.dc-editor`. Dialogs and Home are outside it and stay the app's. CSS that reads the theme
  by attribute inside the editor must ask the editor's (`.dc-editor[data-theme]`), not the root's.
- What floats over the canvas to edit it (popovers, their companion, menus, tooltips) is the app's,
  never the diagram's: `.dc-overlay` (`styles/tokens.css`) maps every colour it reads to
  `overlayTokens` (`render/theme/tokens.ts`), chosen by tone alone, so a style decides only light or
  dark. `tests/overlay-tokens.test.ts` holds the list. Its radius stays rounder than any shape's.
- A style's backdrop (`DocumentStyle.backdrop`) is one drawing repeated behind the diagram: paint only,
  never selected, routed round or measured. `render/style/backdrop.ts` makes the one tile the canvas
  (`canvas/StyleBackdrop.tsx`), every export and every preview repeat; do not draw it a second way.
- Dashes and open arrowheads encode what a connector means (`edges/kindStyle.ts`). A style never
  offers them, nor anything that would move a route, such as arrowhead size.
- An SVG becomes a drawing only through `import/svgArt`, which reads the file with its own small
  reader (`markup.ts`): no `DOMParser`, no document, so it needs no DOM. What is stored is path data and colours (`StyleAsset`); no markup, URL or text is kept,
  so there is nothing to sanitise later. `render/style/art.ts` places a drawing by scaling its
  numbers into the box the built-in drawing took, and keeps the shape's own words.
- How a new shape starts ("Save as my default Service") is a device preference too
  (`styleStore.starts`): fields put on the shape when `createAt` makes it, never read when one is drawn,
  so it is no part of a style.
- A person's own styles are a device preference (`store/styleStore.ts`, IndexedDB
  `draft-canvas-styles`), never read by a renderer. A new diagram is stamped with a copy
  (`deviceStyle()`) by whoever creates it. With a diagram open, Appearance is the panel docked beside
  the canvas (`ui/Editor/StylePanel.tsx`, `uiStore.stylePanelOpen`, transient), never a dialog over it,
  reached from the status bar and ⌘K (and, where a diagram is only read, the canvas's right-click), and it holds the canvas's own settings too.
  While it is open the editor is in its studio state (`.dc-editor[data-studio]`): the tools, Present and
  Share, the Depth chip and the status bar are hidden, so new chrome must say whether it steps back too:
  the diagram is the preview. The desktop Settings page is the same `AppearanceSettings`, for Home. Appearance takes the open diagram along with a
  change only while it is drawn in the style being changed (one coalesced undo step); a diagram with
  a different style changes only through an explicit "Use my style in this diagram". Settings → Appearance previews with `renderDocumentSvg`, never a drawing of
  its own.

### Tidy up

- Tidy up is the gentle cleanup (`agent/tidy.ts`): it never lays a view out again and never moves a
  shape outside its scope. Layout from scratch stays in Arrange.
- Its preview lives in `uiStore.tidyPreview`, never the document, history or autosave. Only
  `editorStore.commitTidy` applies it, as one undo step, and only to the room it was worked out from.
- Arrange's proportion rules (wider boxes for long names, gaps sized to their captions, a reading
  direction weighed by how it fits a screen) belong to Arrange and new layouts, never Tidy up. Its
  preview lives in `uiStore.arrangePreview`; only `editorStore.commitArrange` applies it.
- Every way into Arrange or Tidy up (palette, menus, the desktop menu, the Arrange bar's own choices) goes through
  `commands/arrange.ts`, which shows a preview first. The work runs on the agent worker
  (`agent/layoutPlan.ts` through `offThread.ts`, Cancel included) and is bounded by a deterministic
  work budget (`route.ts`'s `withBudget`), never a wall-clock deadline: the same diagram gives the
  same preview on any machine, and a result that ran out says `partial`. The budget must bind before
  the far-off clock backstop (`layoutPlan.ts`), which is only a hang guard; a run it stopped also
  says `timedOut`.

### Position locks

- A position lock is `DraftNode.held` and nothing else: per drawing, per room, absent when free. It
  keeps where a shape is and how big, never what it says, means or connects to, and it is layout
  to every reader (`fieldClasses.ts`): no check, model, diff or export treats it as architecture.
- The rule is kept in `document/held.ts`. The operations that move or resize (`moveNodes`,
  `updateNode`, `matchNodeSizes`, `makeRoom`) leave a locked shape alone, and `keepHeld` states the
  same rule once over a whole edit: `editorStore.apply` and `agent/patch.ts`'s `applyUpdate` both
  run it. Route a new way of moving shapes through those operations; never write `x`, `y`, `width`
  or `height` of an existing shape around them. A sequence keeps its place and is still sized by
  what it holds.
- A locked shape is never React Flow's to drag (`projection.ts`) and has no resize handles, so no
  frame previews a move that will not happen. What says why is `sayPositionLocked` (`editorStore.ts`).
- A command over a selection works around locked shapes: Align takes them as the line, Distribute
  as anchors, and both do nothing, saying why, when that cannot be done (`alignConflict`,
  `distributeBlocked`). A moving boundary leaves locked members, and what a locked boundary holds,
  where they are; `settleMove` re-homes them. Arrange and Tidy up read `fixedIds`.
- A collaborator's patch cannot move a shape the owner's file holds locked (`collab/sanitize.ts`),
  and a step undone while sharing does not take a move back through a lock (`depth/held.ts`).
  Anyone who can edit can unlock.
- A copy starts unlocked (`instantiateFragment`). The padlock and the refused outline are editor
  chrome in `canvas.css`, never in `nodes/describe.ts`, and never shown where a diagram is read.

### Outage walk

- An outage is read from the drawing alone (`traffic/outage.ts`, over `analyzeTraffic`'s reading of
  how work travels). It never states a rate, latency, likelihood or capacity, and where the drawing
  is silent it asks a question rather than guessing. `tests/traffic/outage.test.ts` holds that line.
- A store never waits on what it sets off (a bucket and the Function a file starts), and leaving the
  walk gives back the view it was opened on, unless the person moved it or edited.
- The walk is a view: `editorStore.outage` and everything `store/outage.ts` derives from it are never
  saved, undone, shared or exported. Readings are memoized per graph; a drag must not recompute them.
- It changes nothing by itself. A question's answers are the person's edits: a fix is one existing
  store action through `commands/outage.ts` (one undo step), and "Keep as open point" is `addOpenPoint`.
- Every way in (status bar, palette, shape menu) goes through `commands/outage.ts`. `OutageLayer` is
  canvas chrome drawn with `canvas/sketchPaths.ts`; product behaviour lives only in
  `traffic/technology.ts`, as documented defaults matched on an assigned product name. Every fact
  there names the vendor page it was read from and the day it was checked; a note that quotes one
  carries the source (`tests/traffic/technology.test.ts`).
- What is taken down is a shape, a Boundary or a connector (`OutageTarget`); a connector leaves both
  ends up and is read by the same rules, never a second set. Its notes say "can't be reached".
- A flow is read against the outage (`OutageFlow`), and is the only source of order: a step breaks
  only where its own connector does, and half-done work "has happened" only where a flow puts it
  before the step that fails. Without one, the note says "if".
- The list before anything is picked (`traffic/review.ts`) is `outageOf` repeated: no score, no
  severity, and no sentence a person would not get by taking that one thing down.
- Agents get the same reading through `read_diagram`'s `outage`, as facts and open questions.
- A walk open when Present starts is carried in as it stands (`setMode` keeps it; `onPresent`
  starts no flow under it): a click still takes something down, nothing in it edits, and none is
  started there. A flow that starts being told puts it away (`setFlowPlayback`).
- A flow step may take something down (`DraftFlowStep.down`, shapes and Boundaries of its room).
  The outage is derived from the step being told (`store/outage.ts`'s `outageShown`), as a beat or
  a build-up is: never stored as a walk, never undone, shared or exported, and gone with the step.
  While it shows, the flow lights, dims and signals nothing (`stepContext.ts` gives such a step no
  parts, and `explaining` is false): two ways of picking parts out are never on the canvas
  together. It wears the walk's states and strikes (`OutageStagedLayer`) and none of its writing:
  no headline, notes, answers or card. The step's words are its caption, then the outage's own
  sentence, and the scenario is said as "if … is down", never "is". `down` is a reference like any
  other: every path that rewrites or removes ids carries it (`tests/step-references.test.ts`).

### Resilience

- How parts stand in for one another is flat optional fields and nothing else: on a shape
  `standsAs` (a label), `standsWith` (an opaque set id), `succession` and `successionOrder`,
  `durability`, `recovery`; on a Boundary `failureDomain`; on a connector kind `failover`,
  `replicationMode` and `delivery`. No table of sets, no promotion connector, nothing about health
  or what is active now. `document/standing.ts` holds the vocabulary and the normalisers.
- `standsAs` never drives behaviour. Nothing reads a role word, a technology, a Boundary's name or
  kind, or a position as a place in a set, a failure domain or a guarantee. Absent means nobody
  said, and is never read as "holds". Replication never makes a set.
- The outage walk is the only place behaviour is shown (`traffic/outage.ts`): there is no second
  simulation, and health is never saved. Its states `covering`, `standing-in` and `rerouted` are
  calm and not counted as affected; `unsettled` (a path with a condition, candidates with no order)
  is neither a recovery nor a failure. A caller is rerouted only over a path drawn to the stand-in
  for the same work. No sentence says recovers, fails over or is safe
  (`tests/traffic/standing.test.ts`).
- What service standing in does not give back is said apart and never cleared by a take-over:
  notes with `lasts`, each worded to the scope of its field (a synchronous copy says a write waits
  for the copy and nothing of the transaction round it; exactly-once is of that hand-off).
- A walk reads one view. What its shapes stand with, or are drawn as again, in other views is
  `resilience/sets.ts`'s `elsewhereOf`, handed to `outageOf`: said in the headline, a note and
  `Outage.elsewhere`, changing no state and concluding nothing either way.
- Composition is one planner, `resilience/plan.ts` (`planStandIn`, `planAnotherDomain`), pure, for
  the editor's gesture and the agent's `standIn` op alike (`tests/agent/resilience.test.ts` holds
  them equal). Each action creates only what it says: a replica is in no set and takes over nothing
  unless that is asked; a path from a caller is asked for. It never moves a shape it was not asked
  about: Boundaries round what it adds grow, and it refuses where there is no clear place. In another
  zone, what it adds is drawn in the Boundary there that answers to its own (`answeringBoundary`: the one
  of the same kind and name, or the only one of its kind), which says where it is and nothing more.
- Its preview is `uiStore.composePreview`, never the document, history or autosave; only
  `editorStore.commitCompose` applies it, as one undo step, to the room it was worked out from.
  Every way in goes through `commands/standIn.ts`.
- The role word and its mark are drawn by `nodes/describe.ts` in the marker rail's `words` slot,
  and the failure-domain word by the Boundary's corner, in canvas and export alike. A path held in
  reserve is a lane under a hairline (`edges/reserve.ts`, both renderers): never a dash, never the
  proposed hatch. The ring a set's members wear is canvas chrome (`styles/standing.css`).
- A copy of one member starts in no set; members copied together keep one under a new id
  (`regroupCopiedSets`). The shared fields are in `SHARED_FIELDS`: every drawing of a part agrees.

### Sketches

- Sketches (`DraftInk`) are per-room annotation in `ink`, absent when empty. They never take part in
  routing, layout, Arrange, Tidy up, semantics, outage walks or agent reads, and nothing turns one into a
  shape or a connector: there is no recognition, and none is to be added (Smart Ink was removed in 2.0).
- `src/ink/` imports `document/` only and stays free of React, the store and the DOM. It holds what
  keeping a stroke needs (`capture.ts`) and nothing that reads what a stroke means.
- Draw ink with `render/ink.ts` in both canvas and export. A stroke in progress is written to the DOM
  directly (`canvas/liveInk.ts`), never through React state, and kept as one stroke at pen-up.

### Architecture model, checks and the CLI

- What a diagram describes is read through `model/` (`modelOf`): parts, boundaries, relations with
  Junctions seen through, every room. It is derived and never stored; do not add a persisted copy,
  and do not work the same things out again elsewhere. It is the one reader that follows a
  Junction's `link`: a connector that ends at a linked Junction carries on from its counterparts,
  in any room, as one relation marked `linked`. Checks, impact and the architecture diff get that
  from the model and never read `link` themselves.
- `document/fieldClasses.ts` is the one table of what each field means, checked against the types:
  a new `DraftNode`, `DraftEdge` or `Attachment` field does not compile until it is classed there.
  A list of "the fields that carry meaning" anywhere else reads `ARCHITECTURE_NODE_FIELDS`.
- A finding (`checks/finding.ts`) is never written into a diagram, history or a collaboration
  session. Its class says how much is known: an incomplete read is `tool-error`, never `drift`;
  "declared but not drawn" is `potential-drift` and never fails a check by default.
- Checks are awareness, never enforcement: nothing in Draft Canvas passes or fails a build on a
  finding. There is no rule file, waiver, threshold or exit code for one, and no pull-request gate.
- Evidence is held against a repository only by `checks/anchors.ts` (**Check now**, the Evidence
  lens), through a `RepoReader` (`discovery/reader.ts`) someone handed it. `src/checks/` touches no
  file system. Findings carry paths, names and line numbers, never file contents. A name found in a
  file means "anchor intact", never "relationship verified". A reference is held only against its
  own source; the rest are reported as not checked (`evidence/not-checked`), never as drift.
- The CLI opens only regular files named on the command line, prints nothing a terminal would act
  on (`printable`), leaves its own `--output` and `--previous` out of a listing, and refuses an
  `--output` that a reader would read.
- Checks in the editor are a view (`store/checks.ts`, `ui/Editor/ChecksPanel.tsx`,
  `uiStore.checksPanelOpen`): never saved, undone, shared or exported, and they change nothing.
  `checksOf` keeps its answer while shapes are only moved or restyled; a drag must not read the
  file again.
- `cli/` is the Node side: no network, no child process, no environment read
  (`tests/privacy.test.ts`), and the only write is the `--output` file. Its commands are `inspect`,
  `impact`, `diff`, `render` and `discover`: each reads and reports, and exits `0` whatever it
  found. Exit codes and the `schema` of each `--json` report are a public interface: add fields,
  never repurpose them.
- The CLI ships as a release asset, `Draft-Canvas_<version>_cli.mjs`, built by the `cli` job of
  `desktop-release.yml` and named like the installers so it gets their checksum and attestation.
  It is not published to a package registry.
- `agent/review.ts` re-exports `checks/review.ts`. What `read_diagram` returns must not change
  when a check is added: new checks go in `checks/rules.ts`.

### Connected sources and discovery

- A person may connect a diagram to source on their own machine and read it. Nothing is executed,
  built, downloaded or uploaded, and nothing in a diagram changes unless the person adds it or
  accepts a change read from it (Living Architecture, below).
- The document holds `sources` (`{ id, name, leftOut? }[]`, root-only, in id order,
  `document/sources.ts`) and nothing else about a source: no path, URL, remote, commit or
  fingerprint. Besides it the file holds only intent: `kept` on a shape or connector and a
  source's `leftOut` (`document/intent.ts`). The id is the only
  authority, and means something only inside the diagram that lists it. Two connections are two
  sources: nothing merges or equates them by name, path, remote or history. Grants, scopes,
  snapshots and decisions are device-local, never in the file, and whoever stores them keys them by
  diagram id and source id together, so a duplicated diagram inherits no connection.
- A `SourceEvidence` entry is one independent reference, never merged with another. `source`,
  `dirty` and `via` say which source, whether its tree was clean and what read it. `basis` is about
  source as written; evidence from a running system would be a new value, never a second meaning
  of `observed`.
- `src/discovery/` imports `document/` and `lib/sha256.ts` only, and is free of React, the store,
  the DOM, Node, clocks that decide a result and any network (`tests/privacy.test.ts`). A provider
  reaches source only through `ProviderContext.read` (or `parse`, the same read with its result
  cached by the text's hash): it never makes a reader, never sees an
  absolute path, never widens a scope. The editor imports `discovery/contract` and
  `discovery/diff`, never `discovery/index`, `run` or `providers/`, which bring the YAML parser.
- A snapshot (`draftcanvas.discovery/1`, `discovery/contract.ts`) holds facts and locations, never
  file contents, absolute paths, environment values or configuration values. Ids are hashes of what
  a thing is, never positions. `snapshotText` is the same bytes for the same input apart from
  `taken`; a new field is added, never repurposed. `parseSnapshot` drops unknown fields and refuses
  everything else whole; it repairs nothing.
- A string from source is kept only through `discovery/sanitize.ts`, which fails closed and marks
  what it lets through (`Kept`). Every function there looks at the length first and uses no pattern
  that can take more than time in proportion to the text; the same holds for every provider and for
  `parseSnapshot` (`tests/discovery/sanitize.test.ts`, `tests/discovery/review.test.ts`). A secret
  is refused by its shape (a credential assigned a value, an address that signs in, a header
  value, a key or token by its form, a digest, a run of letters and digits that reads as encoded
  and not as words, whole or cut up by separators), never by a word: `auth-token-service`,
  `auth:events` and long camel-case names are names. Names are letters and digits of any script,
  with nothing a reader does not see. `isKept` answers for the kinds it is asked about and no
  wider. Passing is not permission to share.
- A sentence in a snapshot (`Said`: a `why`, a unit's `reason`) is one its reader declared
  (`declareReader` in `discovery/sentences.ts`, once per reader and version), around identifiers
  that fit the declared places. `ProviderContext.because(key, …)` writes a declared sentence and
  nothing else; there is no way to hand it words. `parseSnapshot` refuses a sentence the named
  reader could not have written, and a snapshot naming a reader or version not in `KNOWN_READERS`.
  Raising a reader's version keeps the old declaration there, or its snapshots stop opening.
- A path is a location and is kept as it is, held to `checkedPath`: normalized, bounded, inside the
  scope, no control or bidi character. A file whose path is not is not read, is counted in
  `listing.refused`, and makes the listing incomplete. File and folder names are therefore part of
  a snapshot.
- The run (`discovery/run.ts`) owns the account of units. Every file a provider `select`ed gets a
  unit, from what happened and not from what the provider says: read and reported is `scanned`;
  read or handed over and not accounted for is `not-scanned`; past `Provider.limit` is `skipped`,
  said by the run. A read that stopped at a cap inside a file is `unresolved`, never `scanned`.
  No more units are made than a snapshot holds: what does not fit is not read, is counted in
  `listing.overflow`, and makes the listing incomplete. A listed path that is not a path as listed
  is counted in `listing.refused`. `absent` is said only of a file the earlier snapshot read, and
  only under a complete listing. The budget counts work, never time.
- `compareSnapshots` judges each fact and link on its own (the rule is at the top of
  `discovery/diff.ts`): compared only when its provider ran both times, its files are inside both
  scopes and their units are conclusive on both sides; otherwise `inconclusive`, with why. `gone`
  needs its unit `scanned` now without it, or `absent` now. `within` counts as a difference only
  when the parent's unit is `scanned` on both sides. Its words are neutral: never "removed",
  "violation" or "regression". A different provider version is reported as the reader.
- A `broker` (Kafka, RabbitMQ) is not a `channel` (a named topic or queue), and no provider guesses
  one from the other. A fact's name is never a word a provider made up: the top module is called
  what the person calls the source.
- Source references (each element's `evidence`, the file's `sources`) leave the device for other
  eyes only when the person chose so for that session, link, picture or archive.
  `withoutSourceReferences` is the one projection. `HostOptions.shareSources`,
  `ShareOptions.sources`, `EditableOptions.sources` and `DocsBundleOptions.sources` are off by
  default. The `.draftcanvas` file, a ZIP backup, history and Git publish are the person's own
  store and keep everything. Changing a choice never changes the owner's file.
- In a session that does not share them, references are left out of `diffFile` and `applyChanges`
  in both directions, not stripped after the fact, and the shared file's size is counted as it is
  shared (`growthOf(..., { sources: false })`), measured again whenever the count falls far below
  the last measure. The owner's side holds what an element cited when a collaborator's change
  removed it (`HostCore`, bounded, in memory, gone with the session) and gives it back when the
  same thing returns under the same id from a collaborator; the owner's own deletions and re-adds
  stand as made. A collaborator is told whether references are shared (`welcome.sources`, the
  `sources` message, `GuestSession.sharesSources`), and an edit of theirs to one is dropped on
  their own canvas at once (`GuestEvents.referencesNotShared`).
- The list of connected sources is the owner's in every session: a `sources` change in a
  collaborator's patch is dropped, shared or not. In a merge (`evolution/merge.ts`) sources join by
  id; only the same source changed two ways is a conflict.
- What a person chooses from a snapshot becomes `update_diagram` operations
  (`agent/discovered.ts`), so placement, validation and review are the agent pipeline's. It only
  adds: it never moves, renames, restyles or removes what exists. It refuses a snapshot whose
  source the document does not list, and takes a shape for a fact only when the person named it
  (`drawnAs`) or it already cites that fact from that source, never by its id. `projectChanges`
  is the one exception to "only adds": it renames, changes or removes only the subjects of change
  records the person accepted, never something `proposed` or kept as drawn, lists every reference
  it rewrites, and never moves or restyles. Citing the same
  place of the same source again replaces that reference. A shape's id carries the source, so the
  same fact from two sources is two shapes.
- Only a projection's own requests may write `source`, `via` and `dirty` on a reference
  (`trustEvidence`, by identity; `projected()` after a copy; `projected: true` on the worker's
  `update` job, which only the code applying a projection sets). From tool input, `readEvidence`
  keeps them only on an entry the element already holds unchanged and leaves them off any other,
  with an advisory. Nothing in a tool's arguments can ask for the trusted route: a job is built
  from named fields of them, never spread. A collaborator's change is held to the same rule,
  `provenanceAsHeld` in `document/evidence.ts` (the one place it lives), on the owner's side
  (`collab/sanitize.ts`, against the element as it is or as `HostCore` held it when their change
  removed it); only the owner's commit, read by a collaborator (`fromOwner`), keeps them as sent.
- An agent sees source references: `read_diagram` returns each element's `evidence` and the file's
  `sources`, because the agent is the person's own and the file is the person's own store. The
  agent may be a cloud model, and that is said in `docs/reference/agent-integration.md`. Nothing
  else of a source reaches an agent, and a diagram without references goes to one as a copy
  exported with **Include source references** off, never through an agent-side filter.
- A source's folder is reached only through a reader someone handed over, and there are three:
  the CLI's (`cli/repo.ts`), the desktop shell's (`src-tauri/src/sources/`, asked through
  `desktop/sources.ts`) and the browser's over a picked folder (`sources/directoryReader.ts`).
  The person picks every folder, in the system's or the browser's own dialog, or by dropping it on
  the canvas where the browser hands the drop over as a folder handle (`ui/Editor/sourceDrop.ts`,
  `SourceAccess.connectDropped`); the page never takes a path from a drop. Nothing matches a
  folder to a source, and where a browser has no folder picker there is no polyfill: a source comes
  in as a snapshot file (`sources/storage.ts`'s `importSnapshot`).
- All three read a source by one set of rules, so one folder is one snapshot whichever read it:
  `tests/fixtures/source-reader/tree.json` is a folder with what each must list and answer, held
  by `tests/sources/three-readers.test.ts` and by `reader.rs`. The rules are one table held twice,
  `src-tauri/src/sources/names.rs` and `src/discovery/refusals.ts`, with `.gitignore` read by
  `sources/ignore.rs` and `discovery/ignore.ts`; `tests/sources/refusals.test.ts` reads the Rust
  and fails when they differ. A name added to one is added to the other and to the fixtures
  (`names.json`, and `order.json` for the one order names are listed in: UTF-16 code units).
  A path is taken only as it is written (`plain_path`, `plainPath`): no reader tidies `a//b`,
  `./a`, a backslash or a space into one. A file with a second name (a hard link) is neither
  listed nor read where that can be seen (Rust, the CLI). `.gitignore` matching is bounded by
  counted work (`MATCH_WORK` a path, `LIST_MATCH_WORK` a listing), never by time: out of work is
  hidden, and a listing that ran out is not complete.
  `REPO_LIMITS` is enforced by the reader itself, in Rust on the desktop, whatever the page asks.
  The CLI's reader (`cli/repo.ts`) opens only a regular file, without waiting, so a named pipe
  cannot hold it.
- On the desktop a connection belongs to a document as Rust knows it, never to an id the page
  supplies: the file's canonical path, taken from the handle the page holds for the document
  (`grants.rs`), or a draft's recovery id (`sources::DocRef`, `settings::DocKey`). No `source_*`
  command takes a `metadata.id`. A file copied outside the app is another document and has no
  connection; `rename_file` and `project_move_file` carry a file's connections themselves
  (`sources::file_moved`), and a draft saved to a file takes its own along inside the save command
  itself, which is told which draft it is saving (`sources::draft_saved`): no command of its own
  moves a connection. A draft is one only while Rust holds a recovery copy of it, and a draft's
  connections end with that copy. A connection also remembers the id inside the file it was made
  for, read from disk: another diagram saved at that path has none. What the page keeps follows
  the same working copy (`desktop/sources.ts`'s `sourceKeyOf`, `sources/storage.ts`'s
  `moveDiagramSources`) and is held to the same rule (`claimDocument`, called by the controller
  with the id in the text it loads); in a browser the key is the diagram's id. `settings.json` is
  read as hostile: a stored connection is held to connect's own rule again every time it is used
  (`sources::checked_root`), and one that is not plausible is dropped on load.
- The page never holds a path to a source. It holds a handle made for this run of the app, and
  every `source_*` command takes the document and the handle together, back to the stored
  connection and the folder's canonical path when it is used; a handle shown with another
  document stands for nothing. No command takes a path, an address or a scheme from the page: a
  file is a relative path of plain names (`sources/names.rs`'s `plain_path`), and the address a
  file opens at in an editor is built in Rust (`sources/editor.rs`) for one of a fixed list.
  Which editor is the person's to say to the app itself: `settings_set` changes `sourceEditor`
  only after a dialog Rust raises (`sources::set_editor`), `source_open_in_editor` opens one file
  a second and drops the rest, and it refuses a workspace or project file (`PROJECT_FILES`).
  `source_observe` is a listing in that sense. `source_read` serves only what the last
  `source_list` or `source_observe` for that handle listed, each file a few
  times at most (`READS_OF_ONE_FILE`: two readers may read one file), and no more files than it
  listed. `open_external` still opens web and mail links only.
- A file of a source is opened one name at a time from its folder's own descriptor, never through
  a link, and under the exact spelling its folder lists it by (`sources/fsys.rs`). Nothing under
  `src-tauri/src/sources/` joins a page's string onto a path, and nothing outside `fsys.rs` opens a
  source's file. Where a file is cannot be read back, it is not read: the check fails closed
  (`is_at`, with `listed_exactly` where the platform cannot say or the name is not ASCII). The
  Windows half is open-then-verify, lists through the handle it checked, and says at its top what
  is not proven; its tests run in the Windows CI job. `.git` is read only
  by `sources/revision.rs`, for which commit is checked out, a token of the ref `HEAD` names and
  whether a checkout, merge or rebase is part way through; no program is run, a branch's name never
  leaves Rust, and whether a tree is clean is never said, so nothing may report `dirty: false` for
  a source read by the app.
- Agents get nothing from a connected source: `agent/scope.rs` reads `Settings::projects`, never
  `Settings::sources`, and no agent tool reaches a `source_*` command.
- A run happens on the discovery worker (`discovery/worker.ts`, started only by
  `sources/discoveryClient.ts`), which holds no reader. It may be kept between runs, holding a
  parse cache of Java and build files keyed by their text's hash and a memo of what the last runs
  found, shared only under a key the page built from that connection's own observation in this
  run of the app; configuration, Compose and specifications are never cached, and it is ended on
  any failure, hang or refused answer. It asks the page for each file by path
  (`discovery/protocol.ts`). Cancel stops both ends at once, between files, and still returns the
  snapshot of what was reached; one file's parse cannot be interrupted. Where a worker cannot
  start the run fails; it is never done on the page, which would bring the providers into the
  editor. What the worker returns is parsed again (`parseSnapshot`) and held to the request
  (the same source, folder, readers, commit and key) before it is used; anything else is a failed
  run. A run nobody stops is ended by a count of questions (`asksFor`) and, for a worker gone
  silent while nothing is read for it, by `HANG_MS`, which is only a hang guard. How far a
  run is comes from `discover`'s `onProgress`, which decides nothing: nothing else calls a
  provider's `select`.
- Every run of a connected source is keyed (`DiscoverOptions.key`): one random key a source, made
  and kept by `sources/storage.ts`'s `sourceKey` with the rest of what the device holds for it,
  handed out to nothing but a run. It is never in the diagram, in a record the interface reads, or
  in a snapshot, so exporting a snapshot never exports it.
- What a device keeps of a source (`sources/storage.ts`, IndexedDB `draft-canvas-sources`) is
  bounded, checked again on every read, and removed with the diagram. A kept snapshot is sized
  from its text, never from what its row says; earlier snapshots go before anybody's latest. A
  stored scope that is not a folder of the source is `scopeLost`, and is asked for again: never
  read as all of the source. `store/sourcesStore.ts` is
  transient like `collabStore`: never saved, undone, shared or exported. Its actions that change
  the diagram are one undo step each through `applyToFile`; `addFromSnapshot` goes through
  `projectDiscovery` and the agent worker's `update` job marked `projected`, on the revision it
  read, and attaches to an existing shape only through the person's `drawnAs`. `forgetSource`
  removes what the device kept and leaves the diagram, and what it cites, as it is. An import
  that `parseSnapshot` refuses says the reason it gave.

- A fact or a link is in a snapshot only when every file it was read from has a unit of its reader
  in `READ_STATES` (`scanned`, `unresolved`). The run drops what does not, `parseSnapshot` refuses
  it, and `projectDiscovery` cites nothing else.
- `revision.content` is a digest of the text of the files read. With `DiscoverOptions.key` (one
  per connection, kept on the device) it is keyed and marked `keyed`; unkeyed, as from the CLI, it
  can confirm a guess at a file's text and the snapshot is as confidential as those files.
  `sameFindings` does not depend on it.
- A Compose file is parsed once, with nothing printed (a parser warning repeats file text), and
  only up to `MAX_COMPOSE_LENGTH`: a parse is one step no budget or Cancel can interrupt, so what
  it is handed is bounded. A provider that parses a file bounds it the same way.

- The Sources panel (`ui/Editor/sources/`, `uiStore.sourcesPanelOpen`) is a view in the corner
  Checks and Open points share; opening one closes the others. It and everything it imports is one
  chunk, loaded on first open; a diagram with no source shows no chip, no panel and one `⌘K` entry.
  `StatusBar`'s chip and `registry.ts` read only `document.sources`. A row says how a fact is known
  only when it was inferred or not resolved; a heading is true of what is under it (`within`
  decides "Parts inside them"; two facts are one row only on the folder they were read from, never
  on a name). Its words are "read", "found in source", "inferred", "not read", "no longer found":
  never a score, a percentage or a word that judges.
- Adding from a source is previewed: `uiStore.sourcePreview`, never the document, history or
  autosave, keyed to `editorStore.revision`. Only `sourcesStore.addFromSnapshot` writes, as one undo
  step; `previewFromSnapshot` is the same work with no write. After adding nothing is selected and
  the view is moved so what was added is beside the panel (`sources/showBeside.ts`).
- "Check now" is `checkAnchors` over a reader for that source (`store/sourceCheck.ts`); what it says
  is shown with when it was checked, kept nowhere, and cleared when what it was about changes.
- Opening a source's file in an editor goes through `store/sourceEditor.ts`, which only the desktop
  boot sets. Choosing the editor is confirmed in a native dialog raised by Rust; the page's own
  setting call changes nothing, opens are limited in Rust, and a project or workspace file is never
  opened.
- `ShareSourcesOption` is the one control for source references wherever something is shared: shown
  only when `hasSourceReferences`, off on every open for a session, a link, a picture and a docs
  archive, and on for an exported `.draftcanvas` or encrypted file, which is the person's own copy.

- The Spring Boot reader (`discovery/providers/spring.ts`, `providers/spring/`) reads build files,
  `application*.{properties,yml,yaml}` and `src/main/java` as text and runs nothing. Java is read by
  this project's own shallow reader (`javaTokens.ts`, `javaDeclarations.ts`): every loop moves
  forward over the tokens, brackets are paired once, depth is capped where text nests, and work is
  held to a multiple of the text's length (`tests/discovery/spring-readers.test.ts`). It steps over
  what it does not understand, stops where brackets stop pairing, and never throws. A
  grammar-driven parser was measured and refused (a syntax error gave nothing, nesting exhausted
  memory, and one shipped `eval`): do not add one.
- It says what the source declares, never what runs: a bean is declared, an injection is a declared
  dependency, a client is a declaration and not an observed call. A framework type or annotation
  counts only by its import. When the reader cannot be sure it says less: `unresolved` under the
  key, `conditional`, `ambiguous`, or nothing, rather than imitating Spring.
- A setting is resolved only through `configTable` (`spring/config.ts`), and only when nothing in
  the files read could change it (a profile file, an activated or imported document, two
  spellings); a default after a key is never the value, and a key the files do not set is "not set
  in the files read". Values live in memory for one run: a setting whose key says credential or
  sign-in is dropped as its line is read, and a value is stored only through a sanitizer.
  Migrations are known from the listing's names and never read.
- A path belongs to a module only under the `src/main` that follows its first `src`; build-folder
  names apply before `src` only, and every `.java` there has a unit. Inside a method a name is a
  parameter or a local before it is a field or a constant. A cap that binds in a file makes its unit
  `unresolved`.
- An injection is resolved only when every Java file in the application's reach was read to its
  end and no other-language source sits in a reached module; otherwise nothing is resolved by
  only-candidate, name or primary. Two readers may read one file and each gives it a unit: whatever
  counts files counts paths.
- A channel is shared between applications only on brokers the files settle for both; otherwise
  it is `within` its application. An exchange is not a queue. Work beyond reading is counted in
  steps and charged through `context.charge`, so a budget and Cancel stop it.
- `projectDiscovery` follows `within` into views: a part goes inside the nearest drawn thing it is
  part of; a connector never crosses views, and a link across them is drawn once where they meet.
  What was placed or shown another way is in `Projection.notes`, which the preview bar says.
- An endpoint is a detail of its controller and is never drawn; `overviewOf` (`agent/discovered.ts`)
  is what a person is shown first, and nothing is chosen for them.

- Across sources (`discovery/across.ts`) is pure and worker-safe and only offers candidates; nothing
  joins sources by itself. A candidate comes only from an explicit key both sources state (a client's
  host and port equal to an OpenAPI server's; a Feign service name equal to a settled
  `spring.application.name`; a channel on the same settled broker; a specification repository's
  server host), never from a name, an unsettled or profile value, a library, a Compose service name
  or a path. A key is offered only when exactly one lister on the other side states it and that
  lister was read to its end and settled. Every OpenAPI document and Spring application is indexed
  whatever its coverage, and one that may state any key (servers not all known, a name not settled)
  blocks the key; an unread, partly read or older-reader listed source blocks every offer; two
  sources read from the same files are never paired. Each refusal is said once in `Across.notes`.
  Work is indexed by key and counted, never timed.
- A host is a key only through `hostRefusal` and only with a port (80/443 filled in from the
  scheme): no loopback in any spelling, private or link-local range, one-label, cluster-local,
  `.local`, Docker-internal or reserved example name. Broker identity is the host set plus, for
  RabbitMQ, the virtual host; Kafka role-specific brokers that differ leave it unsettled. A Feign
  service name needs no URL under its name, `contextId` or `default`. A specification is "served"
  only beside a Spring application in its own source, and the end is that application when there is
  exactly one.
- A candidate's words never include "likely", a score, a percentage or "confidence". Decisions live
  on the device (`sources/storage.ts`, keyed by a candidate id that includes the ends' names, with a
  real date, held to `acrossDecisionOf`), are capped per source and per diagram with a let-go count,
  are written before anything is drawn, and are never in the diagram. One whose candidate is gone is
  shown as "no longer offered", never dropped or applied. Reconsider never removes a connector.
- Confirming goes through `projectAcross` (`agent/discovered.ts`): one connector carrying both sides'
  evidence unchanged, reusing a shape that already cites either end. An existing connector between
  the two shapes is cited only when its meaning is unset or of the candidate's family; otherwise it
  is left as it is and nothing is drawn. `DraftEdge.confirmed` says a person joined two references
  and never strengthens either; it holds only while true: only `withConfirmed` sets it (in a live
  session only the owner), `withoutJoin` drops it on any re-point, reverse, copy or evidence change,
  and `heldJoins` checks it against the listed sources on load and whenever sources change.
- Readers grow through declarations before languages: Compose, OpenAPI, AsyncAPI and build files
  are read on any stack, and guides and listings say that before they name Spring Boot. A reader
  for another language or framework is added only when real repositories or real use show the
  need, never to fill out a list. A reader says
  the relationship between two parts itself (the AsyncAPI reader links an application to each
  channel, as the Spring reader does): a link from a detail nobody draws joins nothing.
- `providers/data.ts`'s `parseData` is the one bounded YAML/JSON parse (Compose, OpenAPI, AsyncAPI).
  The specification readers follow no `$ref` and read AsyncAPI 2's inverted publish/subscribe as the
  specification defines it. `KNOWN_READERS` keeps every released reader version so its snapshots
  open; `CURRENT_READERS` is what a run names.

### Living Architecture

- Connected folders are watched on the desktop by `sources/watch.rs`, a watcher of its own apart
  from the diagram folders' `watch.rs` (whose "never recursively subscribes" holds for it alone):
  one watch a folder whatever the number of diagrams on it, recursive where the platform watches a
  tree as one stream (macOS, Windows), per folder under a budget where it does not (Linux, which
  then says `partial`). Events are hints: a path is judged by name only, the channel is bounded and
  an overflow means "look again". A change is said once the folder is quiet, later after `.git`
  moved, never while a checkout or rebase is part way through, and at most once a gap that grows
  while nothing is found. No timer runs while nothing happens.
- `sources/observe.rs` lists a folder by the reader's own rules and gives each file a token
  (salted per folder, from its bytes, worked out only when its size or time changed). The table
  behind it (`sources/cache.rs`, under the app's local data) is versioned, bounded, written
  atomically, read as hostile and thrown away whole when anything in it is off: it can always be
  made again. It holds paths, sizes, times and tokens, never file text.
- Time decides when a reading happens, never what it reads or finds. A reading that must be sure
  (the Read button, the check before Apply) reads or digests every file it rests on.
- `src/living/` is pure and worker-safe: it imports `document/`, `depth/`, discovery's contract
  and comparison. It turns the file, the reviewed baseline, the current reading and what the device
  remembers into change records (`living/contract.ts`), the same bytes for the same inputs. Records
  are never written into a diagram, history or a session, and are not checks' findings.
- A record's words are "new in", "no longer found in", "reads differently in", "may now be at",
  "could not be compared": never removed, deleted, broken, drift, stale, outdated, wrong, should,
  likely, a score or a percentage (`tests/living/words.test.ts`).
- Something new is offered only where the diagram already shows that level: beside a drawn sibling
  under a drawn parent, or joined to something drawn and of a kind the overview shows; a new
  connector only between drawn ends. Everything else is findable in the Sources panel and raises
  nothing.
- A move is paired only with one candidate on each side and a signal (`IdentitySignal`): the same
  qualified symbol, the file moved with the same bytes, or the same parent and relationships. A
  paired move is resolved quietly on the device (`Baseline.moves`); it is not a change, and what
  reads differently after it still is one. Anything less keeps the reference and says "may now be".
- Intent is the file's and the owner's: `proposed` (planned: raises nothing), `kept` (a fixed list
  of aspects, each silencing only its own proposals) and a source's `leftOut` (facts that do not
  belong on this diagram). Only the owner sets or clears them: a collaborator's or an agent's
  change to one is dropped. Intent changes which proposals are raised and nothing else: a kept or
  left-out thing is still read, compared and shown in the Evidence lens.
- What the device knows is the device's (`sources/storage.ts`): a baseline a line of work
  (`BASELINE_CONTEXTS`), records put off for later, quiet resolutions and awareness for the library.
- Invariants, each held by a test in `tests/living/` or `tests/sources/`:
  1. Background work never changes the document, its history or a session.
  2. A result whose generation, folder tree or line of work is no longer the latest is dropped.
  3. A partial, cancelled or failed reading proves nothing absent, never becomes a baseline and
     never replaces a complete one.
  4. Apply re-derives its records on the file as it is and observes the folder again; anything
     that moved refuses with nothing changed.
  5. A baseline moves only at a session's first comparison of that line of work, and only when it
     leaves nothing waiting, so undoing an accepted change always brings its record back.
  6. One undo step for each Apply, Keep as drawn, Not relevant here and Update references.
  7. Potential records, removals and anything that touches more than its subject are applied one
     at a time, never in bulk.
  8. Records are each person's own; Living Architecture is off for a guest.
  9. A folder that cannot be reached, a refusal, a failed reader or an unsupported file is never
     read as something gone.
- Another branch at another commit is never compared with a baseline kept for a different one:
  comparison waits until the person asks ("Compare on this branch"), and a carried baseline makes
  removals potential until that branch has been reviewed once.
- Review, the lens (`uiStore.sourceLens`) and ghosts are transient views, never saved, undone,
  shared or exported. Detection never moves the camera, changes the selection or opens anything;
  entering review is the person's. Their styles are mounted only while they are on.
- The Evidence lens says nothing the records do not (`living/lens.ts`): a drawing a record names
  reads as that record, and one no record names is `matched` only by a place in the reading, never
  "not found" by its absence. What intent holds back is the records of `withoutIntent(file)` that
  the file itself does not raise, worked out only while the lens is on (`store/living/lensRead.ts`)
  and never offered, counted or applied. `store/living/lens.ts` and `watching.ts` stay small: the
  palette and the canvas import them, never `analyse.ts` or `lensRead.ts`, which bring the comparison.
- A closed diagram is looked at only from Home on the desktop (`desktop/closedSources.ts`): the
  shell names those whose source folder changed (`sourcePending`), and `store/living/closed.ts`
  reads and compares each against the baseline the device keeps for that line of work. It writes
  what a tile says (`writeAwareness`, `sourceNote`) and nothing else: never a baseline, a snapshot
  or a decision, so opening the diagram compares exactly as it would have (invariant 5). No
  baseline for the line of work means nothing is compared. A few a look, one reading at a time
  behind the same gate as the open diagram's, and it stops once a diagram opens.

### The Library

- The Library (`ui/Library/workspace/`) is one UI over two hosts. What differs comes in as
  `WorkspaceActions` (`actions.ts`): menu entries and callbacks, never buttons a host draws on the page.
- The page is named for the place on screen (`headingOf` in `model.ts`) with that place's own numbers.
  Do not show the whole library's beside a project's, or repeat on a card what the heading says (`whereOf`).
- There is one way to make a diagram, **New diagram**, and `newDiagramPlace` decides where: a project
  (and folder) is a place; a smart view, a collection, Pinned and Recent are not, and get the host's
  default. Never add a second creation button, and never file a diagram somewhere nobody chose.
- What is done to a place (a project, a collection, Recent) goes in its `⋯` menu, not on the page.
  Anything that removes says what stays; disconnecting a project asks first (`disconnectProject`).
- Keeping a project in step with its folder belongs to `DesktopController`: the shell's watcher
  (`disk-changed`, which names the projects), coming back to the window, and `visitProject` when one
  comes into view. Only the projects named are listed again (all of them when the shell can't say
  which), and a listing that found nothing new keeps its `files` by identity. The library host (`desktop/libraryHost.ts`) turns a listing into a
  delta. Do not add a scan button, a timer that polls folders, or a write made while browsing.
- A file in a linked project and in the shell's Recent is one diagram, listed once, as the
  project's. `DesktopLibrary` lists a recent file (`setRecents`, with its `displayPath`) only while
  no available project entry has the same display path, and works it out again whenever either side
  changes; never from a name. Whatever the desktop's state announces (`setRecents`,
  `setProjectPaths`) is let alone when it is the same, since it is announced for every change of
  anything. A scan names the entries it changed in full (`ScanDelta.changed`): where they are now
  (a rename, a move, a draft saved to a file), their date and the revision a read will answer with.
  A read's own revision is the one that stands.
- In the shell (`src-tauri/src/library/`), an entry bound to a path no listed project holds is as
  unavailable as an unbound one (`unplaced`): `relink` and `make_room` treat it so, and it stays
  bound, so a project taken off the list and added again finds it where it was. A scan that
  unbinds entries pairs each with the one read entry of its document that is at a place now
  (`rejoin`, bounded), so a move is followed from either end. A walk whose waiting folders did not
  all fit the store keeps `""` in `deep`, so it is never reported complete.
- Sync is said only when it matters (`syncNote`): a folder that can't be reached, a listing cut
  short, reading that goes on. An unreachable folder keeps what was last known about it.
- Gallery and list are one component (`Cards.tsx`) over the same entries, order, selection and
  menus. A frame with no drawing says why (`plateOf`); never leave an empty rectangle.

### Linked junctions

- A Junction's group is `DraftNode.link`, an opaque id on the Junction, and nothing else. Do not add
  a table of groups or key anything on the label: two groups may read "A". The label is each
  member's `text`; only `renameJunctionGroup` writes it on all of them.
- A link is not a connector. Routing, flows, Arrange, Tidy up, semantics, outage walks and image
  export must not read it. There are two exceptions. The architecture model (`model/`) reads it
  for analysis only: nothing it finds is drawn, routed or stored. And `junctions/narration.ts`
  reads it for the words of a step told through a Junction ("Order Service → Partner Adapter", not
  "A → A"): the flow's own next step says where it goes, the drawing only when it says one thing,
  and what cannot be read is said. It lights nothing, adds no step and changes no flow. The ring a
  linked Junction wears is canvas chrome in `styles/junctions.css`, never a shape in
  `nodes/describe.ts`.
- `src/junctions/` imports `document/` and `depth/` only. Validation reads `link` on its own, never
  against other Junctions: a shared session checks one node at a time, and a group of one is valid.
- Every way to travel (the Go key, the peek card, menus, search, a click while presenting) goes
  through `commands/junctions.ts`. Where the camera stops and how it moves are decided in
  `junctions/journey.ts`; what is framed in `junctions/destination.ts`, which must stay bounded.
- The peek (`uiStore.junctionPeek`), what is in hand (`junctionPlacing`) and where you have been
  (`uiStore.places`, `depth/history.ts`) are transient: never saved, undone, shared or exported. Following a Junction
  leaves nothing selected and records no history entry.
- A Junction's selectors read `store/junctions.ts`, two map lookups. Previews draw only the context
  through `canvas/junctionPreview.ts`, which keeps a bounded number and drops one when its room changes.
- Copies follow `regroupCopiedJunctions` in `document/operations.ts`: a group copied together gets a
  new link, a Junction copied alone keeps its own.
- Agents keep the same rules through `settleJunctionLabels` (`junctions/groups.ts`), run once after an
  update's ops: a label set on a linked junction is the group's, in every view; a junction joining a
  group takes its label. A change that reaches other views is listed by `diffForReview` with its view.

### Camera and moving about

- `src/camera/` is React-free and store-free. `camera/view.ts` holds the one `View`, `Insets` and
  on-screen arithmetic; `camera/moves.ts` names every move and its duration, in tiers: feedback,
  contextual, camera (nudge, cut, overview, glide, flight), scope (entering or leaving a room) and
  choreography (presenting only). Never write a camera duration or easing as a literal: pick the
  move by name, or add one there with what it is for. `styles/tokens.css` names the same tiers, and
  a CSS duration equal to a token is written as the token. Nothing a person is aiming at overshoots:
  no overshooting curve may style a control or anything holding one. `tests/motion-tokens.test.ts`
  holds all three.
- Where moving about has led is `depth/history.ts` (`uiStore.places`): one list for rooms and
  jumps, transient, bounded, never saved, undone, shared or exported, cleared when another diagram
  opens. A stop is pushed only in `commands/depthNavigation.ts` and by `travelTo` for its own
  journey; the store's `enterInside`/`exitTo` never record. Back and Forward work for every stop;
  the pill shows only once there has been a jump. The list can be wrong after a room change it did
  not make (Find, following a presenter, undo, a remote change): read what it remembers only
  through `standingAt`, and a stop replaced on leaving keeps what it was about.
- A room change and its landing are one move. Work the landing out first, from `viewOf(file, path)`
  and the pane size, and hand it over as `uiStore.arrival`; never move the camera after a room
  change. `arrival` is taken once by whatever lands the room (`canvas/arrival.ts`), and
  `landingCamera` uses it only while it still shows what it is for, else Fit to view; a landing that
  is a fit carries `refit`, so it is worked out for the pane the room lands in. Coming out of a room
  restores the view its parent was left with. Zooming never changes rooms.
- Read where the camera is from `canvas/liveCamera.ts` or a `CommandContext`, never
  `editorStore.liveViewport`, which only hears a person's own gestures. A move with a known target
  calls `headingTo`, so a stop recorded mid-move remembers where it was going; a gesture or an
  instant set calls `settle`.
- A presentation that leaves a room is kept with the place left (`commands/telling.ts`) and carried
  on from the same step on return. Do not end playback to change rooms. A telling belongs to one
  presentation: it is never resumed after Present has been left or another diagram opened, and
  resuming writes playback only, never the camera.

### Asking about one part

- Every question about one selected part (what it reaches, what reaches it, what is around it,
  which flows include it) goes through `commands/explore.ts`, from the popover's line, `⌘K` and
  right-click alike. The words say what the arrows show ("reaches"), never "depends on", "calls"
  or what runs; no adjective, icon or rating. Only `What's around this?` is on the right-click menu.
- The popover's line shows an item only when it is true, and a direction only when the answer goes
  beyond the shape's own arrows (more parts than its direct neighbours, or one drawn in another
  view): a plain draft shows no line. Its number is the number the focus will show. `N parts
  inside` goes through `look-inside`. It is read for the one selected shape through
  `store/explore.ts`, never per node, keeps its answer while shapes are only moved or restyled
  (`tests/explore-store.test.ts` counts `modelOf` across a drag), and returns the same object while
  it says the same.
- The answer is the existing focus with `FocusState.question` (the question and the shape, never
  the answer), not a second dimming system. What is lit and counted is read from the drawing
  (`answerOf`) and kept true by `settleAnswer`. Asking never changes the selection or the camera;
  the focus is never saved, undone, shared or exported, and is cleared on a room or document
  change and when the asked shape is deleted.
- `reachScope` in `checks/impact.ts` is the one walk; `impactScope` is it asked both ways. The
  editor imports `checks/impact`, `model/model` and `model/graph`.
- These commands are views: each is listed in `READ_SAFE_COMMANDS`.

### One part, drawn more than once

- A part may carry `DraftNode.same`, the id of the thing it is a drawing of, and nothing else says
  so: no table of things, nothing keyed on a name. Shape ids name drawings; `same` (or the shape id
  where there is none) names the thing. A group takes the id of the shape it was founded from, so a
  part keeps its identity the first time it is drawn again; say which kind of id a field holds.
- What the drawings share is `SHARED_FIELDS` in `src/appearances/groups.ts` (type, kind, technology,
  replicas, delivery role, classifications, name). Position, style, boundary, notes, description, evidence and the
  inside are each drawing's own, and `ownName` lets one keep its own words. Do not add a field to
  the shared list without saying why every view must agree on it.
- Only `settleSame` carries a shared field across drawings, after a local edit, behind the
  `touchesSame` gate: in `editorStore.apply` (an edit to the room on screen) and in an agent's
  update (`agent/patch.ts`). `applyToFile` settles only a recipe that is a plain edit to one place
  in the file, and only when a room's shapes changed in a way `touchesSame` accepts, asked room by
  room; today no caller is one. Every caller passes `{ asGiven: true }`, which settles nothing: a
  file already settled where it was made (an agent's commit, a proposal), a file put back (restore,
  merge, a collaborator's changes undone), and an action that wrote the group itself and means
  exactly that ("Use the shared name", find and replace, "Make this its own thing", drawing again).
  A new `applyToFile` caller says which it is. Never on a remote change, undo or repair. Drawings
  that disagree are left as they are and read through `readingOf` (the home's value, else the
  lowest shape id's; never file order), which also says what `differs`.
- A copy is a new thing; several drawings copied together stay one thing under a new id; a move
  (cut and paste) keeps identity. Nothing depends on file order, and validation reads `same` on its
  own: a group of one is valid, and so is a file where two drawings disagree.
- A delete that takes the drawing which holds a thing's inside hands that inside (shapes,
  connectors, flows, sketches, level, camera, every id as it was, so open points keep their
  targets) to a drawing of the thing that remains and can hold it, in the same undo step
  (`appearances/inside.ts`, through `apply`'s `handsOver`), and says where it went. Where none can
  hold it the delete is what it always was. A cut takes its inside along.
- `src/appearances/` imports `document/` and `depth/` only. The architecture model folds drawings
  into one part and is the only analysis that reads `same`; routing, flows, Arrange, Tidy up, the
  outage walk and image export do not. Relations stay one per drawn connector: two alike
  connectors are never taken for one interaction, and connectivity (`connectionsOf`) is derived
  apart from them.
- The mark a shared drawing wears is canvas chrome, never a shape in `nodes/describe.ts`: a picture
  of one view must not depend on another view.

### Proposed drawings and context

- `proposed` (on a shape or a connector) is a fact about one drawing and is never in
  `SHARED_FIELDS`. A part exists when any drawing of it is existing (a drawing inside a proposed
  shape's inside does not count unless that shape is kept); a connector is proposed when it is
  marked or touches a proposed part, and a Junction left with no way in or no way on by that goes
  too, with its other legs. `document/proposed.ts`'s `existingOf` is the one projection, and
  returns the same file when nothing is proposed, so a plain diagram pays nothing. `proposedIn` is
  the one rule: the canvas (`store/proposed.ts`, memoized so a drag reads nothing again), every
  export and a step shown as it is draw as proposed exactly what `existingOf` leaves out.
- Everything that describes the architecture reads what exists by default (`modelOf(file)`,
  `existingOf(file)`) and lists what is proposed in a section of its own. Reading the proposed
  design is always asked for: `{ proposed: true }`, `--with-proposed`, `include: ["proposed"]` or
  the Checks panel's toggle (transient).
- A proposed drawing changes how it looks, never its geometry: shapes washed and hatched, clipped
  to their silhouette, with the word in the marker rail's `proposed` slot; connectors drawn as two
  lines over the same path, the gap between them cut out by a mask (see-through, never the
  canvas's colour), with the markers on the path outside it (`edges/proposed.ts`, both renderers).
  Never a dash, never colour alone, and sizing never sees the treatment.
- `DraftFlowStep.show` is presentation only: "as it is" is build-up's unseen, mounted only while
  presenting, and never hides what the step itself lights.
- `owner` and `links` are context a person wrote, shared across drawings and compared by value
  (`sameShared`). Links are http(s) only, never fetched, and opened only through `openLink`. They
  are never drawn on the canvas or exported, and nothing asks for them.
- An open point's replies travel as their own `reply` changes: a point change never carries or
  replaces replies.

### The library

- What Home, the Library and search know about diagrams without opening them is `src/library/`:
  pure and worker-safe (`document/`, `depth/`, `lib/sha256.ts`, `lib/isRecord.ts` only). One
  extractor (`extract.ts`) reads a diagram for both hosts through `parseDocument`; there is no second
  reading of a file, in Rust or anywhere else.
- Four identities stay apart (`types.ts`): the entry id (the browser's storage key; on the desktop an
  `e_…` id Rust mints), the location (paths are Rust's only), the document id (`metadata.id`, which
  copies share: it groups copies and relinks moves, never identifies an entry) and the revision
  (when a derived record is stale, nothing else). Everything a person decides is keyed by entry id.
  A path that now holds a different `metadata.id` is a new entry; nothing inherits organization by
  sitting where something else was, and an ambiguous move stays unresolved.
- What a person decides (pins, archive, collections, titles, activity) is written only as patches
  (`library/meta.ts`), in one IndexedDB transaction or under Rust's cross-process lock, stamped with
  the store's sequence number, never a clock. It lives apart from diagrams: `draft-canvas-library`
  in a browser, `library/meta.json` on the desktop. `draft-canvas` stays at v5. Backups carry it as
  `library.json`; restore lets what is here win.
- What is read from diagrams (`Derived`) is rebuildable and lives in its own store
  (`draft-canvas-library-cache`, desktop `library-cache/`). Clearing it never reaches a decision.
  Every read carries its root's generation and the cache epoch; a result from an older one is
  dropped by the worker, the host and Rust alike, so nothing in flight brings back what was cleared,
  forgotten or switched to names only.
- The words of the library live only in the library worker (`library/worker.ts`, started by
  address from `library/client.ts`, imported by nothing). Its queue runs one unit at a time (one
  search, one diagram) by priority (search, visible previews, changes, background, speculative), so
  a search waits at most one unit. Nothing is read on the page's thread: without a worker the index
  holds names only. Reading stops while a diagram is open (`WebLibrary.pause`).
- Search ranks in the tiers listed in `searchIndex.ts` and breaks ties by pinned, recency, title in
  code-point order and id. No `localeCompare` or `Intl` in `src/library/`: WebKit and Chromium order
  differently. Other names for a term come only from the fixed table in `tokens.ts`.
- Coverage is said, never hidden: a listing is complete, partial or interrupted, and only a complete
  one (or a partial one, for the folders it finished) concludes that a diagram is gone.
- Previews are drawn on the library worker with `renderDocumentSvg` (`library/preview.ts`, loaded on
  the first one), at the priority after search, never on the page's thread: where the worker can't
  measure text, tiles keep their silhouettes. A tile frames the drawing on its architecture shapes
  and never hides anything. They are kept in `draft-canvas-library-cache` for the look they were
  drawn in (theme, device style, hand) and shown as `<img>` of the SVG, never as markup
  (`storage/previews.ts`, `ui/Library/DiagramPreview.tsx`). Workers are built as ES modules
  (`vite.config.ts`), so what one loads later stays a chunk of its own.
- The library's search (`ui/Library/search/`) and the editor's **Other diagrams** (`useOtherDiagrams.ts`)
  read the same worker index; rows say why they matched, in facts. Opening goes through
  `host/library.ts`'s `openEntry`, the one way to open an entry on either host; a shape result sets
  `uiStore.pendingFocus`, which the editor takes once that diagram is on screen
  (`ui/Editor/usePendingFocus.ts`) through `navigateToElement`, and never lands on another element.
  `uiStore.cameFrom` is the one step back to the diagram a search left. All three are transient.
  Nothing destructive runs from search.
- The Library is one `ui/Library/workspace/LibraryWorkspace.tsx` for both hosts, fed by the host's
  `LibraryHost`; what differs (files, dialogs, drag to a project) comes in as `WorkspaceActions`,
  never a second Library. Which entries a view lists is `workspace/model.ts`, pure. The view itself
  (`uiStore.libraryWorkspace`) is transient; pins, archive and collections are library metadata
  patches with **Undo**, never a write to a diagram. The rail, filters, list view and selection
  appear only when asked for; no bulk action deletes anything for good.
- A name worked out from a drawing (`library/titles.ts`), the smart places and duplicates read only
  `Facts` (`library/facts.ts`), the little the page keeps of a derived record as it arrives: a
  suggested name, the content hash and three traits. They are deterministic and conservative: a
  diagram not read yet is in no smart place, which says nothing about it, and nothing found here is
  written into a diagram. A name someone gave always wins; a suggestion is kept only through
  **Use this name** (a library title) and refused through `dismissed`. A saved search is a
  collection with a `rule`, held to the same bounds in TypeScript (`readSavedSearch`) and Rust
  (`SavedSearch::is_plausible`).
- Related diagrams are worked out on the library worker (`SearchIndex.related`, bounded by the
  postings of each name's rarest word) and on the page from `Facts.sources`: exact shared part
  names, two or more, and shared connected sources, each said as what it is ("names 2 of the same
  parts"), never as identity or a dependency. Dismissals are `dismissed` keys (`rel:<id>`).
  `workspace/relations.ts` is the one place they are worked out, for Quick Look and Connections
  alike. Connections is lists grouped by why around one diagram, stepped through one at a time:
  never a whole-library graph, never a layout that moves by itself.
- A project's folio (`Folio`: where it starts, its cover, its pin) is library metadata keyed by
  project, never in the project or its files: the desktop shell's `SetFolio`, a browser's
  `patchFolio` in `draft-canvas-library`'s `state`. Its entry ids are checked against what is
  listed when shown; one that is gone is said to be gone and never replaced by a guess.
- Deleting is to Recently deleted, 30 days (`DELETED_KEPT_MS`), through `LibraryHost.remove`,
  `restore` and `purge`. A browser's tombstone is library metadata (`deleted`, `deletedAt`); the
  `draft-canvas` rows are untouched, so its schema stays v5 and an older build shows the diagram.
  `purge` deletes only what `claimDeleted` took from Recently deleted in one transaction, so a
  restore that came first always wins; a store that can't be read marks nothing deleted and purges
  nothing. A desktop Quick Draft goes to `recovery/deleted/` (`recovery.rs`, never listed by
  `list`) and comes back as the same library entry (`draft_restored`). A project's file is never
  ours to delete: `project_trash_file` sends it to the system's Trash after the page asked with its
  path.
- `LIBRARY_BUDGET` (`benchmark/budgets.ts`) holds at 10,000 diagrams: `npm run perf:library -- --sizes 10000`
  before and after any change to `src/library/`, with the table in the pull request.

### Live collaboration

- `src/collab/` is React-free and store-free: it imports `document/`, `depth/` and `lib/` only (and its own
  `transport/`). The editor meets it in `store/collabBridge.ts`; session state for the UI lives in the
  transient `store/collabStore.ts`, never saved, undone or exported.
- A change to a shape or connector that exists carries only the fields that differ
  (`FieldsChange`), applied onto the element as it is: two people changing different things about
  one shape both keep their change, and a late change never brings back something deleted. A new
  node or edge field needs no code here, but anything that must travel as a unit must be one field.
- The owner's file is the single authority. Every incoming change goes through `collab/sanitize.ts`,
  in both directions. A root-level `DraftDocument` field must be handled by `collab/diff.ts` and
  `collab/apply.ts`, or listed as not shared in `tests/collab/untrusted.test.ts`.
- Remote changes enter the editor only through `editorStore.applyRemote`: no history entry, and never
  while a gesture is held (the session waits). While shared, history entries record `keys` and undo is
  selective (`collab/selective.ts`). A guest's copy is opened with `openCollaborative` and never autosaved.
  In the desktop app it is opened through `ui/collab/guestCopy.ts`: the shell's controller settles the
  open file and holds a `guest` session, so no edit of it reaches a file, recovery copy or history, and
  **Keep a copy** makes a Quick Draft.

### Custom relays (Bring Your Own Relay)

- A custom relay carries a whole session over protocol v2 (`docs/reference/relay-protocol.md`), end to
  end encrypted (`collab/carryCipher.ts`, `transport/carry.ts`). The hosted relay stays v1 and only
  introduces people. A carried session never falls back to WebRTC, STUN or any other relay.
- Every collaboration socket asks `collab/relayPolicy.ts` when it opens: `transport/relayV2.ts` opens
  nothing but a `VettedEndpoint`, which only `vetRelay` makes, and the peer-to-peer transports call
  `assertPeerToPeerAllowed`. Never open a socket another way. Endpoints are canonical
  (`collab/relayEndpoint.ts`) wherever they are stored, linked or bound into keys.
- Never claim encryption before key confirmation: a carry transport is `open` only after both
  confirms, and status copy says "end-to-end encrypted" only of a live, confirmed connection.
- Presence may be dropped only before it is sealed; a sealed frame holds a counter every later frame
  needs. Durable messages are never dropped: a connection that can't keep them moving ends.
- Relays a person uses are a device preference (`store/relayStore.ts`, IndexedDB
  `draft-canvas-relays`), never part of a diagram. Tokens live in the desktop keychain
  (`src-tauri/src/relay.rs`) or a tab's memory, keyed by exact endpoint; never in links, profiles,
  exports or logs. `.draftrelay` files are read by `readRelayFile` and never carry a secret.
- The relay is `relay/` (its own crate and lockfile). `tests/relay-conformance/` holds any relay, and
  the app's own client, to the protocol: `npm run relay:conformance`. Browser journeys
  (`e2e/relay.spec.ts`) run against the real binary.

### Agent integration

- Agent previews stay in `uiStore.agentPreview` and `desktop/agentActivity.ts`, never the document,
  history or autosave. Only a commit through `host/agentBridge.ts`'s `applyToFile` or a shell file
  write changes a diagram.
- Proposal previews follow the same rule. `ProposalPanel.tsx` sets `uiStore.proposalPreview` from
  its dry run and clears it on Accept, Reject, Dismiss, Close, proposal switches and document switches.
  Accept is the only `applyToFile` that commits the proposal.
- Whatever tries one arrangement after another keeps its routes for the run (`withRouteMemo` in
  `edges/edgeRoutes.ts`): `applyUpdate`, `compose`, Arrange and Tidy up do. A candidate redraws the
  whole view, almost all of it as the one before did; without it every route is worked out again.
- Keep `src/agent/` free of React, the store and DOM access, including module-load side effects.
  The worker must load without `document` or `window`; preserve worker-safe dependencies.
- A job travels to the agent worker with what the page measures (`measureSample` in
  `render/text/measure.ts`). A worker that has no canvas, or whose canvas resolves a font stack to
  another face than the page's (Firefox on macOS does, for `system-ui`), hands the job back and the
  page runs it: a diagram is never sized with widths it is not drawn with.
- Tool schemas come from `src/agent/schema.ts`. Regenerate `src-tauri/mcp/tools.json` with
  `npm run agent:schemas` when schemas change.
- `skills/draft-canvas/` is compiled into the desktop app (`src-tauri/src/agent/skill.rs` lists every
  file) and installed into agents' skill folders. Any change to it needs a new `metadata.version` in
  its `SKILL.md` and a new entry in `PUBLISHED` there, so installed copies are replaced. Its checker
  restates the app's vocabulary; `tests/agent-skill.test.ts` keeps the two equal.

## Architecture

Dependencies flow `ui/` → `canvas/` → `document/`; storage and export consume the document model.
`canvas/`, `commands/` and `store/` import no `ui/` modules except the shared primitives in `ui/common/`
and the presence hooks in `ui/collab/`. The theme and personality hooks live in `theme/`, and shared
labels and presets in `lib/`.
Library and editor are states of `src/App.tsx`, with no router. Keep the editor's Vite `base: './'`.

`capability/` imports nothing. `depth/` and `gallery/` import only `document/` (`gallery/` and `evolution/` also `lib/keptDatabase.ts`); `traffic/` also imports `model/`'s loop finder; `layout/` also imports `edges/bundles`. `camera/` imports only `document/`, and `junctions/` also imports it; `model/` imports `document/`, `depth/` and `appearances/`; `appearances/` imports `document/` and `depth/`; `checks/` imports those, `model/`, `traffic/` and `discovery/`; `classifications/` imports `document/`, `depth/`, `appearances/` and `render/`; `discovery/` imports `document/` and `lib/sha256.ts`. `sources/` imports `document/`, `lib/`, `living/contract` and, from `discovery/`, only its contract, reader, refusals, `.gitignore` matcher, protocol and comparison. `living/` imports `document/`, `depth/`, `lib/sha256.ts` and discovery's contract, comparison and sentences. `junctions/` imports `document/` and `depth/`, and so does `resilience/`. `library/` imports `document/`, `depth/`, `lib/sha256.ts` and `lib/isRecord.ts`. `collab/`
imports `document/`, `depth/` and `lib/`. `history/` imports `document/` and `depth/`, plus `collab/selective`'s
`changeKeys`, which records what an edit touched while a session is live. `continuation/` also imports
`render/text` and `edges/` routing helpers; `openPoints/` also imports `depth/` and `render/` types. None of these import UI, canvas or
store modules. `agent/` may consume these and rendering/export helpers, never UI or store modules. `depth/c4.ts` shares C4 role and scope derivation with the editor and agent.

`tests/layering.test.ts` holds these rules and fails on a new import cycle. A new exception is added there,
with its reason, in the change that needs it. Pure helpers a hook module shares with a lower layer live
in a module of their own (`presentation/steps.ts`), never in the hook's file.

`www/` is a separate Vite project with its own lockfile and no shared app dependencies. Web assembly
copies `dist/` unchanged into `dist-web/app/` (app.draftcanvas.dev). Never set
`Cross-Origin-Opener-Policy` on the app: the diagram handoff from the retired old address needs `window.opener`. Keep marketing code out of the editor and website
assembly out of the editor's `vite.config.ts`.

## Conventions and docs

Use npm, 2-space indentation, single quotes, semicolons and trailing commas. Use oxlint, not Prettier.
Keep browser and test types in their separate TypeScript project configs. Comments explain why;
preserve comments recording past bugs.

Update guides when behavior changes. Docs filenames use lowercase kebab-case; conventional root
files keep their usual names. Performance tables live only in `docs/reference/performance.md` and
are generated by `npm run perf:publish`; edit prose outside their markers. Regenerate guide screenshots
with `npx tsx e2e/docs-screenshots.ts` when UI changes make them stale.
