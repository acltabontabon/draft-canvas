# Draft Canvas MCP playbook

The tools, in the order this skill uses them, with what to do with each answer. The tool
descriptions themselves are the contract; this is the working knowledge around them.

## The calls

| Step | Call | Keep |
| --- | --- | --- |
| Look up the types, or layout guidance | `get_capabilities({topics: ["types"]})`, `{topics: ["readability"]}` | — |
| Find an existing diagram | `list_diagrams({query: "<system name>"})` | `diagramId`, `revision` |
| Read it | `read_diagram({diagramId, view?: {inside: [...]}})` | ids, `revision` |
| Draw it | `create_diagram({requestId, title, …, open: true})` | `diagramId`, `revision` |
| Check a visual change | `render_diagram({diagramId, view?, format: "png", scale: 1})` | — |
| Change it | `update_diagram({requestId, diagramId, expectedRevision, view?, ops})` | new `revision` |
| Try a change first | `preview_diagram({diagramId, expectedRevision, view?, ops})` | `previewId` |
| Propose instead of apply | `submit_proposal({requestId, diagramId, expectedRevision, ops, summary, rationale})` | `proposalId` |

- `requestId`: a fresh UUID for every separate create, update and proposal. Keep it when retrying
  the same request. A confirmed input refusal also allows a correction under that id.
- `view: {inside: ["storefront", "orders"]}` addresses a view by the element ids from the top down.
- `open: true` on create shows the diagram (only when that loses nothing the person has open).

## Read only what the task needs

`read_diagram({diagramId, format: "outline"})` lists nested views without their contents.
Use `include: ["views"]` when you also need the current view. Use the returned paths to address rooms; `focus: {nodes: [ids]}`, `{group: id}` or `{flow: id}` narrows a read within one view. A focused
read is not the entire diagram: do not remove elements because they are absent from that response.
Follow its cursor when paginated. Request `include: ["geometry"]` for positioning, not routine edits.
Use `read_attachment` with the same revision and returned `nextOffset` when an attachment is truncated.

Read-only questions need no mutation. Small edits need no repository scan. A PR review becomes a
proposal, even if its dry run succeeds. Keep all views in a multi-view edit on the latest returned
file revision; do not fire concurrent mutations against the same revision.

## Reading a receipt

A create or update answers with:

- `created` (create) — `notes` counts free-standing cards; `attachments`, when present, counts
  notes and code attached to shapes or connectors throughout the file. A zero `notes` count does
  not mean attached notes were lost; read with `include: ["fullText"]` to inspect them.
- `revision` — pass it as `expectedRevision` next time.
- `quality` — `errors` (a create with one is refused; an update is refused only for what it brings
  in or makes worse — what the view already had is a warning, "already there before this change")
  and `warnings`, such as a connector that jogs sideways or a caption no repair could move clear. A
  warning is worth a look, not always a change.
- `legibility` — `crossings` (and `crossed`, the pairs of relationships that cross), plus connectors
  that detour or cut through a boundary they're not in, connectors no clear line could be drawn for
  (`unresolved`) and shape sides too crowded to give each end its own point (`crowded`):
  the top view's at the top level, and every inside view's under `views`, each with its `view` path.
  Advice about an inside view starts "Inside <path>:".
- `legibility` also carries, only when found: `hiddenCaptions` (a connector's words cut short or
  left out: shorten the label, or arrange for a longer gap), `stackedNames` (a name wrapped into a
  column: shorten it), `columnCards` (a description held as a column of short lines: shorten it or
  move it to a note), `largeGlyphs` (a shape drawn clearly larger than its kind), `heavyHeaders`
  and `smallOverview` (the view fitted to a laptop screen is too small to read: split it, or move
  detail inside).
- `quality.warningProblems` on an update — where what you added landed badly: `far-added` (far
  from everything it connects to), `off-path` (a step put between two shapes with no room between
  them), `backward` (a connector to it points against the way the view reads), `long-connector`,
  `disturbed` (a connector that was there now goes round or across another). The receipt's
  `suggestedOp` is the arrange that fixes them: send it in the next `update_diagram`.
- `advisories` — sentences naming what in the request to change, often with the exact ops: a plain
  `service` named for a kind ("Orders API") with the update that gives it that kind; a connector
  that runs round the view with the pair of linked junctions that replaces it; a boundary of
  externals to ungroup; detail to move inside. At most ten on a create, five on an update;
  `advisoriesDropped` counts the rest.

Create and arrange already try bounded routing repairs, then polish avoidable crossings and detours
without moving shapes again or sacrificing readable neighbours and shared trunks. Manual routes
and explicitly requested create pins stay as authored. A clean receipt needs no extra arrange pass.

Apply the advisories that make sense in **one** `update_diagram` per affected view, carrying each
returned file revision into the next call. When geometry matters, render the result. After two
polish rounds, tell the person what you would still change.

## Look before you finish

`create_diagram` returns a PNG of the top view with its receipt, and `render_diagram` returns the
PNG the person would export of any view. For a new map, look at the picture that came back and
render each inside view that needs a visual check. For edits, render affected regions when placement,
routing or legibility needs visual verification. A clean receipt verifies routine text or metadata edits.
Judge it as a reader:

- Does the main path read in one direction, mostly straight?
- Do labels fit on one or two lines? Shorten the long ones (`update` → `set.label`).
- Is anything connected to nothing, or far from what it talks to?
- Is a note chip or caption sitting on top of another label?

Fixes, smallest first: a shorter label (`set.label`); `{op: "update", id, set: {group: null}}` to take
an external out of a boundary (it is set down clear of it); `set.route` to bend one connector by hand; `{op: "arrange"}` to lay the
whole view out again (ids, notes and flows kept). The input order of a create can't be changed
afterwards, so get it right before the first `create_diagram`.

### Straighten an inside view

`layout.primaryFlow` names the top view's main path; a create lays each inside view out around its
first flow. When an inside view's main path still comes out bent, or an update bent it, try the fix as
a preview, look, and apply only if it is better:

```json
preview_diagram({ "diagramId": "…", "expectedRevision": "…", "view": { "inside": ["storefront"] },
                  "ops": [{ "op": "arrange", "primaryFlow": "checkout" }] })
render_diagram({ "diagramId": "…", "previewId": "<from the preview>", "view": { "inside": ["storefront"] } })
update_diagram({ "requestId": "<new uuid>", "diagramId": "…", "expectedRevision": "…", "previewId": "<same>",
                 "view": { "inside": ["storefront"] } })
```

Arranging around one flow can make other lines worse; the render is how you know. A preview expires
after ten minutes and is never saved.

## Correct a refused create

A refused `create_diagram` is kept for 30 minutes. Send only what changes, never the diagram again:

```json
create_diagram({ "requestId": "<new uuid>", "title": "Online store", "amend": "<the refused requestId>",
                 "ops": [{ "op": "update", "id": "orders", "set": { "description": "Creates and tracks orders" } },
                         { "op": "moveInside", "owner": "fulfilment" }] })
```

- `update` sets fields by id (`null` clears one), `add` takes what a create takes (`view.inside` for a
  nested view), `remove` takes `ids`. Other top-level fields, such as `layout`, replace the kept ones.
- `moveInside` with a boundary as `owner` turns it into one element with all it held in its inside
  view; with an element, name the `ids` to move. A connector that crosses then ends at the owner. Two
  that now join the same ends are drawn once: `remove` one and keep what it said in the other's label
  or a flow step. A flow told in both views is split: `update` its `steps` in each.
- Refused again, amend the new `requestId`: it holds the request as amended.

## Update ops

Add an element and its relationships in one `add`: it is placed by what it connects to, and an element
added on its own first is placed without knowing. Removing a relationship takes its flow steps with
it; the receipt names them, so set the flow's `steps` again when the path still exists.

```json
{ "op": "add", "nodes": [...], "relationships": [...], "groups": [...], "flows": [...], "notes": [...] }
{ "op": "update", "id": "orders", "set": { "label": "Orders API", "technology": "Node.js 22", "description": null } }
{ "op": "update", "id": "checkout", "set": { "steps": [ ... ] } }
{ "op": "update", "id": "r9", "set": { "route": { "from": "bottom", "to": { "side": "left", "offset": 0.25 } } } }
{ "op": "update", "id": "r9", "set": { "route": { "from": "auto" } } }
{ "op": "remove", "ids": ["legacy-api"], "cascade": true }
{ "op": "arrange" }
{ "op": "arrange", "scope": { "group": "platform" }, "spacing": "spacious" }
{ "op": "moveInside", "owner": "orders", "ids": ["pricing", "repo"] }
{ "op": "moveOutside", "ids": ["pricing"] }
{ "op": "standIn", "for": "orders-db", "as": "standby", "id": "orders-db-standby", "in": "zone-b", "replication": "async", "pathsFrom": ["checkout"] }
{ "op": "setLevel", "level": "container" }
{ "op": "add", "nodes": [{ "id": "a-out", "type": "junction", "label": "A", "link": "payment-handoff" }], "relationships": [{ "id": "to-a", "from": "orders", "to": "a-out" }] }
{ "op": "update", "id": "loose-a", "set": { "link": "payment-handoff" } }
{ "op": "update", "id": "a-out", "set": { "label": "Settle" } }
{ "op": "update", "id": "a-in", "set": { "link": null } }
{ "op": "update", "id": "orders", "set": { "classifications": { "Security zone": "CDE", "Tier": null } } }
{ "op": "update", "id": "msk", "set": { "collapsed": true } }
```

`null` in `set` clears a field. `classifications` changes the names it is given and keeps the rest.
`collapsed` draws a group as one shape and changes nothing it holds: reads still return all of it,
and `add` and `update` still work in there. Collapse or open one only when the person asks. Ops run in order as one change — one undo step for the person —
and a refusal of any op changes nothing.
An op takes ids, never labels, and only ids of the view the request addresses (`view.inside`): take
them from a read. `set` takes different fields for each kind of target (a relationship has no
`technology`, a flow has a `title`, not a `label`); `help` for `update_diagram` lists them by target.
A route end is a side (pinned at its middle), `{side, offset}` (pinned exactly, 0–1 along the side) or
`"auto"` (unpinned: it faces the other shape and follows it). A pin is kept even when the shapes later
face away; `set.route: null` makes both ends automatic and drops the bends. `read_diagram` with
`include: ["geometry"]` gives each relationship's `pins` (an end missing there is automatic) and a
`status` when its line couldn't be drawn clear.
A new element is placed beside what it connects to; existing ones stay unless you arrange or
`set.place` them. One exception: a step added between two connected elements (add `gw` with
`web → gw` and `gw → api`, and remove `web → api`, in one request) opens a gap for itself, and what
stands past it slides along. The receipt's `madeRoom` lists what slid; `layout: {makeRoom: false}`
keeps everything where it is. A flow's steps keep their captions and highlights when `set.steps`
keeps their relationship.

## Linked junctions

Junctions with the same `link` (a name you choose, up to 64 characters) are one point drawn in
several places, in one view or across inside views. A request that ends a path at one and starts it
again at another may be sent to each view separately; the link joins them.

- A group reads as one label. In one request, junctions sharing a link need the same label.
  `set.label` on any of them renames all of them, in every view, and the receipt says how many.
  One that joins an existing group (an `add` with `link`, or `set.link`) takes the group's label.
- `read_diagram` returns each junction's `link`, and `linkedJunctions: [{link, label, places:
  [{id, view}]}]` for every group on the page. `query` finds junctions by their link too.
- A rename by label (`update_diagram` with `rename: {from, to}`) renames a linked group by its label
  when no other shape carries that label.
- `link` on anything but a junction is refused. A link adds no relationship; draw the lines to and
  from each junction as usual.

## When something is refused

Read the message and any `hint` before trying again.

| Code | Meaning | Do |
| --- | --- | --- |
| `INVALID_INPUT` | A field is wrong. The message names it by path (`/ops/1/set/color`) and says what is accepted there. `details.problems` can list up to 20 problems | Fix those fields and resend; for a create, with `amend` (below). Nothing changed; the same request fails the same way |
| `INVALID_REFERENCE` | An id is not in the view the request addresses. The message says when it is a label (and whose), or which view holds it | Use the id, or pass that `view`, and resend. Don't change the fields: they were not the problem |
| `DUPLICATE_ID` | An id is taken (ids are file-wide) | Rename it |
| `UNSUPPORTED_TYPE` | Unknown element type | Use a listed type, or set `fallbackType` |
| `DUPLICATE_TITLE` | A diagram with that title exists | Update that one, or ask the person; `allowDuplicateTitle` only on their say-so |
| `LAYOUT_FAILED` | No readable layout. `details.problems` says what (`kind`, `class`, `ids`); `details.recovery` says what to change: most often `move-inside`, a boundary to draw one level down (one element for it here, its members in that element's inside view, the boundary kept) | Change what `recovery` names, with `amend` (below) and not the whole diagram again; the same request gives the same answer. Never drop boundaries, elements or labels to get through. There is no `allowDegraded`: it was removed |
| `LAYOUT_CONSTRAINED` | The change brings in, or makes materially worse, a problem with what is drawn (problems the view already had don't count). A problem in another view (a linked junction renamed there) names that view and has no `suggestedOp` | Add the `suggestedOp` (an arrange) to the same update, or what `details.recovery` names. Another view: arrange it in a request with that `view` first, then resend |
| `REVISION_CONFLICT` | The person edited meanwhile | `read_diagram`, rebuild the change on the new revision; or `onConflict: "rebase"` when your change doesn't touch what they edited |
| `LIMIT_EXCEEDED` | Too much in one request | Split it into a create plus updates |
| `OUT_OF_SCOPE` | Folder not enabled; an id outside the `scope` you passed; or something the change would carry past it (a linked junction's group, a connector a retyped shape re-infers), which the message names | Folder: tell the person which one to tick in Settings → AI agents. Scope: pass only ids from `read_selection`; for what a change carries, take those ids into the scope or leave `scope` out |
| `BUSY`, `TIMEOUT`, `APP_UNRESPONSIVE` | Nothing was changed | Retry the identical request with the same `requestId`, at most twice |
| `OUTCOME_UNKNOWN` | The change may have reached the editor or disk | Check with `list_diagrams` or `read_diagram` before sending anything again |
| `READ_ONLY` | The diagram is read-only (on disk, or opened read-only) | Don't retry. Tell the person; it changes only once they can edit it |
| `DOCUMENT_BUSY` | The open diagram changed while the request waited; or the person has unsaved or recovered changes the file on disk disagrees with; or `activate` couldn't open it | Changed while waiting: `read_diagram` and send the change again. Unsaved or recovered changes: ask the person to save or discard, then `read_diagram` and rebuild it. `activate`: leave it out to change the file without opening it |
| `NOT_FOUND` | No such diagram, view, group, flow or attachment; a `previewId` that expired; a starter that isn't downloaded. The message says which | A diagram: `list_diagrams` again. Anything in one: `read_diagram` for what is there now. A preview: `preview_diagram` again. A starter: compose from elements, or ask the person to load starters |
| `NOT_ACTIVE` | `read_selection` or a selection render, but that diagram isn't open | Ask the person to open it and select, or read the whole view with `read_diagram` |
| `SCOPE_TARGET_MISSING` | An id in `scope` is gone since the selection was captured | `read_selection` again |
| `CURSOR_STALE` | The diagram changed between pages of a paged read | Read again from the first page |
| `DUPLICATE_FLOW` | The view already has a flow with that title: an `add` asking for it again, a `set.title` that clashes, or a move inside or out that would put two together | An `add`: change the flow that is there with `{op: "update", id, set: {steps}}` (the message names its id). A title: choose another. A move: rename one of the two first |
| `CONTAINMENT_CYCLE` | A boundary would end up inside itself, or an owner inside its own view | Pick another parent or owner |
| `REQUEST_ID_MISMATCH` | That id belongs to another request | Use the original payload to check its outcome. Use a fresh UUID for a separate change |
| `CANCELLED` | The person stopped the request | Ask before sending it again |
| `UNSUPPORTED` | The app doesn't draw it that way: a second ordinary relationship in one direction, a self-loop, a behaviour the pairing doesn't offer, `link` or `replicas` on the wrong shape, a type change across shapes. The message says what to send instead. Rarely, the file itself can't be read as a diagram | Change the request as the message says and resend. A file that can't be read: tell the person, and don't overwrite it |

Never answer a failed update by creating a new diagram.

## Proposals

When the person asks to *review* a change against the diagram ("what does this PR change
architecturally? don't apply it"), send the ops through `submit_proposal` with a `summary`, a
`rationale`, `assumptions` and `openQuestions`. Draft Canvas shows it for them to accept or reject;
don't wait for the decision. `ops: []` with a summary is a valid "no architectural impact" answer.
Later, `get_proposal` says whether it was decided or the diagram moved since (`stale`): check it
before sending the same change again.

## History

For "what changed since…" or "when did this appear", use `diagram_history` on the open diagram:
`list` (with `query`), then `compare` two revisions or one against `live`. `read` is refused until
the person allows it in Settings → History: ask, don't retry. Restore and merge are previews only;
send the person to the timeline, and never rebuild a past revision with `update_diagram`.

## Sequences

A sequence is a native element beside the architecture: participants, messages in order, replies,
conditions, loops and parallel branches, laid out by the app. Send one when the order, the replies or
the conditions go beyond what the relationships say (a protocol, a saga, an error path) — and only
from an order the person or the code gives. Write it as a Mermaid `sequenceDiagram`; `links` makes a
participant stand for an element of the same view, so it takes that element's name, kind and
technology and follows it:

```json
{ "op": "add", "sequences": [ { "id": "place-order", "title": "Place an order",
  "mermaid": "sequenceDiagram\n  actor shopper as Shopper\n  participant api as Orders API\n  participant db as Orders\n  shopper->>+api: POST /orders\n  api->>+db: INSERT order\n  db-->>-api: order id\n  alt payment accepted\n    api-->>shopper: 201 Created\n  else declined\n    api-->>-shopper: 402 Payment Required\n  end",
  "links": { "api": "orders-api", "db": "orders-db" } } ] }
```

`read_diagram` returns each sequence the same way (`mermaid`, `links`). `set.mermaid` replaces what
it holds and keeps the links of participants still written under the same ids; `set.title` renames
it; `set.links` re-links. Edit the text a read gave in place: what Mermaid can't say (a participant's
kind, technology and colour, a box's colour, a reference read as a `ref:` note, a blank participant
or box name read as "Participant" or "Group") stays as it was wherever your text still says what the
read said. A receipt advisory names anything in the text that is not drawn (`autonumber`, `rect`,
lost messages).
`get_capabilities` topic `sequences` has the rest.

## Styled labels

A label's `text` is Markdown, drawn as such on the canvas and in every export: `#` headings,
`**bold**`, `` `code` ``, `==highlight==`, `[words]{.rose}` in a diagram colour, lists, `- [ ]` tasks,
tables, `> [!NOTE]` / `[!TIP]` / `[!WARNING]` callouts and fenced code with a language (` ```ts `,
` ```diff `). A single newline is a line break. `style` sets its look on the canvas — `role`, `font`
(`sans`, `serif`, `mono`, `hand`), `background` (`card`, `marker`, `banner`, in its `color`), `align`,
`bold`, `italic` — and only a free label has one, so give it `attach: false`:

```json
{ "id": "orders-sla", "kind": "label", "about": "orders", "attach": false,
  "text": "### Orders SLA\n| Endpoint | p99 |\n| --- | ---: |\n| `POST /orders` | 120 ms |\n\n> [!WARNING]\n> Ledger is called synchronously.",
  "style": { "background": "card", "color": "blue" } }
```

Change one later with `{ "op": "update", "id": "orders-sla", "set": { "style": { "font": "mono" } } }`;
`false` or `"none"` turns a field off, and `"style": null` makes the label plain.

