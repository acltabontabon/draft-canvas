# Document schema and versioning

The `.draftcanvas` file format: its fields, versioning, validation and limits. Where this page and
the code disagree, the code wins.

## The file

A document (`DraftDocument` in `src/document/types.ts`) is JSON. IndexedDB's `bodies` store holds
the same shape.

| Field | Contents |
| --- | --- |
| `format` | Always `"draft-canvas"` |
| `version` | Format version, currently **45** (`CURRENT_VERSION`) |
| `metadata` | `id`, `title`, `createdAt`, `updatedAt`, optional `projectId`, optional `origin` (`starter`, `sha256`: the gallery starter it began as) |
| `nodes`, `edges`, `flows`, `viewport` | The top-level graph |
| `ink` | Optional handwritten strokes (`DraftInk`). Absent when there are none |
| `settings` | Canvas settings: the grid and whether a flow's step badges show |
| `openPoints` | Unsettled questions attached to elements. Root only |
| `level` | Optional `ViewLevel` |
| `style` | Optional: how the diagram is drawn ([Style](#style)). Root only |
| `sources` | Optional: the sources the diagram is connected to, each an `id` and a `name`. Root only, in id order. Absent when there are none |

- A node may own a room (`DraftNode.inside`): its own `nodes`, `edges`, `flows`, `viewport`, and
  optional `ink` and `level`. Rooms nest at most 3 levels below the root.
- A `sequence` node's payload (`DraftSequence`) holds no coordinates: layout, work bars and the
  node's size are derived. Ids inside it are local to the node. A participant's optional `ref` is
  the id of the shape it stands for, in the same view. A canvas connector attaches to a participant
  through `sourceAnchor.participantId` or `targetAnchor.participantId`, with its offset measured
  along the lifeline.
- A Junction (a node of type `ellipse`) may carry `link`, an opaque id of at most 128 characters.
  Junctions with the same `link`, in any room, are one continuation point drawn in several places.
  `link` is never a node id and is read on its own: a link no other Junction shares is valid. Each
  linked Junction's label is its own `text`.
- An architecture shape (`service`, `database`, `queue`, `actor`, `component`, `artifact`) may carry
  `same`, an opaque id of at most 128 characters with no control characters. Shapes with the same
  `same`, in any room, are one part of the architecture drawn in several places; the shape's `id`
  stays the id of the drawing. The first group a shape founds is named by that shape's own id, so
  `same` may equal a node id. It is read on its own: a value no other shape shares is valid. Beside
  it, `ownName: true` marks a drawing whose `text` is its own and not the part's name. Both are
  dropped from any other node type, and `ownName` from a node without `same`.
- A flow (`DraftFlow`) is `id`, `title`, `steps`, and optionally `accent`, `variantOf` (a flow of
  the same room it is a variant of) and `buildUp: true` (while presenting, what its later steps name
  stays unseen until the telling reaches it). A step (`DraftFlowStep`) is `id` and any of:
  `edgeId` (the connector it tells, at most one step per connector in a flow), `extraEdgeIds` and
  `extraNodeIds` (more to light), `caption`, `note` (what the presenter wants to remember to say),
  `frame` (`x`, `y`, `width`, `height`: the part of the room the step shows, fitted to whatever
  window presents it) and `enter` (`nodeId`, a shape of the step's own room the step goes inside,
  and optionally `flowId`, a flow of that shape's room to play there). `enter.flowId` names a flow
  in another room and is never checked or repaired: it is looked up when the step is presented, and
  a flow that is not there shows the room as a whole. `viewport` (`x`, `y`, `zoom`) is the camera
  older builds pinned; it is read when a step has no `frame`, and nothing writes it now. `note`,
  `frame`, `enter` and `buildUp` came with v36.
- A Text node's `text` is Markdown (`src/render/text/markdown.ts`); the migration to v21 escaped
  older Text nodes and attachments to read the same. Every other node's `text` is plain.
- `textFont` and `textBackground` on Text nodes, and `actorFrame` on Actors, came without a version
  bump. Absent, a Text node uses its role's face with no background, and an Actor is drawn framed;
  new Actors are `borderless`.
- A shape or connector may carry `evidence` (`SourceEvidence`, `src/document/evidence.ts`): up to 8
  references to where it comes from in a repository. Each has a repository-relative `path`, a
  `basis` of `observed` or `inferred`, and optionally a `symbol`, `line`, `commit` and
  `explanation`. A reference names code; it grants no access to it and is never fetched. An entry
  with an absolute path, a `..` segment or an unknown field is dropped. Whether a reference still
  holds is checked, never stored ([Checking a diagram](../guides/checking-a-diagram.md)).
- `basis` is about source as written. `observed` means read directly in source text; `inferred`
  means worked out from it. Evidence from a running system, if it is ever added, will be a new
  value, never a second meaning of `observed`.
- A reference read from a [connected source](../guides/connected-sources.md) may also carry
  `source` (an id in the document's `sources`), `dirty: true` (it was read from a working tree that
  differed from `commit`; never `false`) and `via` (what read it, as `compose/1`). Each entry is one
  independent reference and is never merged with another: a relation supported from two
  repositories carries two. `source` is read on its own: an id the document does not list is kept.
  These came with v37.
- A connector may carry `confirmed: true`: a person joined two references read from two connected
  sources, confirming a candidate [across sources](../guides/connected-sources.md#across-sources).
  It records their reading of the two references and makes neither stronger. It is kept only while
  the connector's `evidence` names at least two different sources the document's `sources` lists,
  and only as `true`; anything else is dropped on load, and taking a source off the list drops it.
  Re-pointing, reversing or copying the connector, or changing its `evidence`, drops it too. It goes
  wherever references go and is left out wherever they are (`withoutSourceReferences`). Nothing an
  agent sends can set it, and in a live session only the owner's changes do. It came with v38.
- An architecture shape may carry `proposed: true`, and any connector may: the drawing shows a
  change someone proposes, not what exists. It is a fact about that drawing alone: a part proposed
  in one view is not proposed in another. What exists follows from the marks
  (`src/document/proposed.ts`): a part exists when any drawing of it (shapes sharing `same`) is not
  proposed, and a connector is proposed when it is marked or either end is a proposed part, marked or
  not. Every analysis reads what exists unless asked for the proposed design. Only `true` is kept;
  it is dropped from any other node type. It came with v39.
- An architecture shape may carry `owner` (who looks after it: one line of at most 80 characters)
  and `links` (at most 5 `{ title?, url }`; `url` an `http:` or `https:` address of at most 2,048
  characters with a host and no user name or password, `title` one line of at most 80). A link that
  is not such an address is dropped, never rewritten, and the same address is kept once. Links are
  never fetched or previewed. Both are shared by every drawing of one part, like its name and
  technology. Why a part exists is its `description`. They came with v39.
- A flow's step may carry `show`: `existing` (presented as the design is, proposed drawings
  unseen) or `proposed` (with the change). Absent shows everything as drawn. Presentation only. It
  came with v39.
- An open point may carry `replies`: at most 50 `{ id, by?, text, at }`, oldest first. `text` is
  plain text of at most 500 characters, kept as typed with newlines; `by` a name somebody typed, of
  at most 60 characters, never an identity; `at` milliseconds since the epoch, from 2020 and before 2200
  (a reply from a device whose clock runs fast is kept). A reply without readable text, id or date is
  dropped, as is one whose id is already listed. They came with v39.
- A shape may carry `kept` (`name`, `kind`, `technology`, `presence`) and a connector `kept`
  (`meaning`, `presence`): what the person keeps as drawn against the source it cites
  (`src/document/intent.ts`). Each aspect silences only the changes read from the source about
  itself. Only the vocabulary is kept, once each and in that order, and the field is absent when
  empty. Only the owner sets or clears it in a live session, and nothing an agent sends can. It
  came with v40.
- `sources` (`DocumentSource`, `src/document/sources.ts`) holds an `id` and a `name` for each
  connected source, and `leftOut` where the person left something of it out of this diagram (fact
  and link ids, sorted, at most 500; since v40), and nothing else. The id is minted when the connection is made and is the only
  authority on which source is which; the name is the person's and may change. Any other field
  written beside them (a path, a remote, a commit) is dropped on load, as is an entry without a
  readable id or with an id already listed. Where a source is, what was read from it and what was
  decided about it are kept on the device, never in the file. An id means something only inside
  the diagram that lists it: a duplicate keeps the list, and no connection.
- A connector may carry `captionAt`: where along its line its caption or label would rather sit,
  as a share of the drawn route's length from the source end. It is a preference, not a position:
  the words start there and still move off anything in the way, and which side of the line they go
  is still worked out. It is kept between 0.02 and 0.98, to three decimals, and dropped
  when it is not a number. Only Tidy up sets it; reversing the connector turns it round, and
  reconnecting an end or resetting the route clears it. It came with v41.
- `kindOrigin` on a Service, Data Store or Queue may also be `inferred`: a suggestion took the kind
  from the view around it (most Data Stores there are SQL), as a convention of the drawing and not
  a checked fact. Like `technology`, it lets a technology set later change the kind; picking a kind
  clears it. It came with v41.
- An architecture shape may say how it stands among others like it (`src/document/standing.ts`).
  `standsAs` is its role, one line of at most 24 characters, drawn as written: `primary`, `replica`,
  `standby` and the other offered words are kept in lower case, and any other text is a role too.
  Nothing is read from the word. `standsWith` is an opaque id: shapes sharing it stand in for one
  another, with no container and no list of sets, and a value no other shape shares is a set of one.
  `succession` (`holds`, `candidate`, `never`) is kept only beside `standsWith` and says the
  member's place when one of the set is lost; absent means nobody said, which is not `holds`.
  `successionOrder` (1 to 9) is kept only on a `candidate`. A Data Store or Queue may carry
  `durability` (`durable`, `ephemeral`), and any architecture shape `recovery`: a documented
  objective in the person's own words, at most 120 characters, quoted where it applies and never
  interpreted. All of them are shared by every drawing of one thing. They came with v42.
- A Boundary's `boundaryPreset` is `boundary`, `group`, `system`, `domain`, `network`, `zone`,
  `subnet`, `public-subnet`, `private-subnet`, `cluster` or `deployment`. One of kind `cluster` may
  carry `technology` (`"Amazon MSK"`) and `replicas`, read as its brokers or nodes. The topics of a
  Kafka cluster are Queues inside it, with no technology of their own. The five kinds from `zone` to
  `cluster`, these two fields on a Boundary, and the connector meanings `enters` and `leaves` came
  with v44.
- A Boundary may carry `folded` (`{ width, height }`): it is drawn collapsed, and this is the size it
  opens to. `width` and `height` are then the card's own, so whatever reads a box meets the card.
  Everything inside keeps its place, its connectors and its steps, and is read as before: only what
  is drawn changes (`src/document/folding.ts`). A size that cannot be read is dropped, which leaves
  the Boundary open at the card's size and nothing hidden. It came with v45.
- An architecture shape or a Boundary may carry `classifications`: what a person declares it to be, as
  an object of names and values (`{ "Security zone": "CDE" }`), at most 8, each name and value one line
  of at most 40 characters. The keys are written in alphabetical order. A diagram has no list of them:
  which names and values there are is read from the elements (`src/classifications/names.ts`), so
  nothing can point at one that is gone. Two spellings that differ only in case are one name. They are
  shared by every drawing of one part, never inferred, and mean nothing to any analysis. Whether they
  are shown is not in the file. They came with v45.
- The Service kind `database-proxy` came with v45. A diagram that drew PgBouncer as a `proxy` keeps
  that kind.
- A Boundary may carry `failureDomain`: what fails together inside it (`zone`, `region`,
  `datacenter`, `site`, `rack`, `host`, `cluster`, or the person's own word, at most 24 characters).
  It is apart from `boundaryPreset`, which is only how the Boundary looks, and a Boundary without it
  says nothing about how its contents fail. It came with v42.
- A connector may carry `replicationMode` (`sync`, `async`): whether a write waits for its copy,
  read only on a connector that copies data (`replicates`, `syncs`, `cdc`). It is a field of its
  own, apart from `kind` and from the dashed `async` line; absent means the drawing does not say.
  A connector may carry `delivery` (`at-most-once`, `at-least-once`, `exactly-once`): what one
  hand-off of a message promises, and nothing about what is done with the message after. The
  connector kind `failover` is a path held in reserve. They came with v42.
- A flow step may carry `down`: ids of shapes or Boundaries of its room, at most 8, lost together
  while the step is told. Presentation only: nothing is marked as down, and an id that names
  nothing in the room is dropped on open. A step may do nothing else. It came with v42.
- The Service kinds `firewall`, `function`, `server`, `web-app`, `mobile-app` and `internet` came
  with v43. A diagram without them reads the same before and after.
- A shape may carry `held: true`: its position is locked (**Lock position**). A drag, a resize,
  Align, Arrange, Tidy up, a collaborator's move and an agent's all leave it where it is and work
  round it; its words, kind, connectors and style stay open. It belongs to that drawing alone, is
  never drawn in an export and is not read as architecture. Only `true` is kept. A connector may
  carry `portal: true`: it is drawn as a labelled stub at each end with no line between, and means
  exactly what the connector means. Both came with v29.
- Compensating actions are ordinary `compensates` connectors, and `compensationFor` links one to the
  interaction it counteracts. An invalid link is removed and the action kept. Older unlinked ones
  stay unlinked: migration never guesses which operation they counteract.

## Versions and migrations

`src/document/migrate.ts` is the only code that reads `version`. `MIGRATIONS[n]` upgrades a
version-`n` document to `n + 1`, and `migrateToCurrent` runs the chain:

- A missing `version` is read as 1. A present but unreadable one (a string, a fraction, `null`, zero
  or negative) is refused, so a current file never runs through the whole chain.
- A version newer than `CURRENT_VERSION` throws `UnsupportedVersionError`, naming both versions.
- A gap in the chain throws `Missing migration from document format v${v} to v${v + 1}.`

A new version bumps `CURRENT_VERSION` and adds exactly one `MIGRATIONS` entry, even a no-op. A
migration that touches nodes, edges or flows must reach every room: write it for one graph and wrap
it with `everyRoom`. A new field that an older build's validation would strip still needs a bump, so
the older build refuses the file instead of silently writing back a stripped copy.

## Validation

`parseDocument()` (`src/document/validate.ts`) is the only way a document enters the app: file open
and import, IndexedDB load, decrypted `.dcenc` import and clipboard paste. It repairs rather than
rejects, and reports each repair to the caller.

It rejects input over `maxFileBytes`, invalid JSON, a missing `"draft-canvas"` format marker and a
newer `version`. After migration:

- Invalid enum values fall back or are dropped, and numbers are made finite and clamped.
- Text loses control characters and is length-clamped. A title, connector label, description or
  technology is also trimmed, and absent when nothing is left; a technology stays on one line, and a
  title is never cut mid-emoji. The editor writes these fields the same way, so a save holds what
  the next open keeps.
- Collections over their limit are truncated. `maxNodes`, `maxEdges`, `maxFlows` and
  `maxInkStrokes` are each one allowance across the file, spent outermost first.
- Dangling references are dropped: edges to missing nodes, missing `parentId` boundaries, flow steps
  to missing edges. A step's `enter` is dropped when its `nodeId` is not a shape of the room that
  can hold a room of its own; an unreadable `frame` is dropped, one outside the coordinate limit is
  clamped, and a `viewport` beside a `frame` is dropped. A step whose references are all gone (no
  connector, nothing lit, nothing down, no view, nowhere to go inside) is dropped. One that never
  named anything and has a `caption` or a `note` is kept, and told over the whole view. `openPoints` is read at the root only, and its targets are resolved after every
  room is loaded; a missing target is dropped, and so is a point left with none. A sequence
  participant's `ref` to a missing shape is cleared, and the participant kept.
- Boundaries nested deeper than `maxGroupDepth` lose the link (the editor refuses to nest that
  deep). Rooms deeper than `maxInsideDepth` are dropped, and so is a room with no shapes.
- Shape, connector, flow and ink-stroke ids are unique across the file; a flow step's id within its
  flow, and an attachment's within its shape or connector. A missing or repeated id gets a new one.
- An ink stroke with an unknown `tool` or unreadable points is dropped, and a `pressure` list that
  doesn't match the points is removed. A sequence loses messages to or from a missing participant,
  replies whose call is gone, broken nesting and anything past its limits (`validateSequence.ts`).

## Limits

From `LIMITS` in `src/document/limits.ts`:

| Limit | Value |
| --- | --- |
| `maxFileBytes` | 24 MB |
| `maxNodes` / `maxEdges` | 5,000 / 10,000 |
| `maxInsideDepth` / `maxGroupDepth` | 3 / 32 |
| `maxZ` | ±10,000 (stacking order) |
| `maxAttachmentsPerNode` / `maxAttachmentsPerEdge` | 12 / 4 |
| `maxFlows` / `maxStepsPerFlow` / `maxExtraMembersPerStep` | 50 / 200 / 40 |
| `maxLabelLength` (a step's caption) / `maxStepNoteLength` | 500 / 2,000 |
| `maxOpenPoints` / `maxOpenPointTargets` | 200 / 40 |
| `maxSources` / `maxSourceNameLength` | 24 / 80 |
| `maxClassifications` / `maxClassificationLength` | 8 per element / 40 |
| `maxWaypointsPerEdge` | 32 |
| `maxSequenceParticipants` / `maxSequenceItems` | 40 / 600 |
| `maxSequenceDepth` / `maxSequenceOperands` / `maxSequenceGroups` | 8 / 12 / 20 |
| `maxSequenceNameLength` / `maxSequenceNoteLength` | 120 / 1,000 |
| `maxInkStrokes` / `maxInkPoints` | 4,000 per file / 2,000 per stroke |
| `maxTitleLength` / `maxLabelLength` | 200 / 500 |
| `maxTextLength` / `maxCodeLength` | 20,000 / 200,000 |
| `maxDescriptionLength` / `maxTechnologyLength` | 280 / 60 |

## Style

`style` (`DocumentStyle`, `src/document/style.ts`) is optional and root-only. Without one, the
diagram is drawn in the style in use on the device that opens it.

- `v` must be `1`; anything else is read as no style. `name` is for display only: nothing looks a
  style up by name.
- There is no typeface setting: it would change how big a shape has to be.
- `schemes` holds `light` and `dark` colours. With only one of the two, the diagram is always drawn
  in that theme.
- `shapes` is keyed by type (`service`) or type and kind (`service:gateway`). A kind inherits from
  its type, and a type from `general`.
- `assets` are custom drawings, stored as path data only: absolute `M`, `L`, `C` and `Z`, with every
  point within one `w` across and one `h` down of the drawing's own box. No markup is ever stored.

`normalizeStyle` rebuilds a style from a whitelist wherever one is read: a file, a collaborator's
change, a profile or a gallery pack. A drawing not exactly in the stored form is dropped whole,
except that a point past the drawing's reach is held to that reach. A drawing no shape uses is
dropped. A colour that can't be read falls
back when the style is resolved (`src/render/style/scheme.ts`). `STYLE_LIMITS` allows 64 drawings,
48 paths and 8,192 characters of path data per drawing, and 262,144 characters across a style.

A `.draftstyle` file (`src/document/styleFile.ts`) is
`{ "format": "draft-canvas-style", "version": 1, "name", "style" }`, read through `normalizeStyle`.
A newer `version` is refused by name.

## Serialization

`serializeDocument` and `deserializeDocument` (`src/export/project.ts`) write and read what
`parseDocument` validates; an exported file is not trusted on the way back in. Bytes are canonical
(`src/export/canonical.ts`): keys in the order `types.ts` declares them (`id` first), unknown keys
after them sorted, `undefined` values omitted. The same diagram always writes the same bytes, so
`git diff` shows only real changes.
