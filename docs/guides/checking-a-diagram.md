# Checking a diagram

Draft Canvas checks a diagram by reading it: what the drawing itself says is unfinished or loops
back on itself, whether the evidence it cites still holds, and whether your own rules do. Nothing here
changes a diagram, and none of it asks a model.

## In the editor

When the drawing has something to say, the canvas's bottom-right corner shows a quiet count, such as **2 notes**. Click
it, or choose **Check this diagram** from the command palette (`⌘K`), to open the list.

- Each row is one finding, in every view of the file: a queue nothing consumes, a database two
  services write, services that call each other in a loop, connectors that lead nowhere.
- Click a row to go to the shape or connector it is about, into another view if that is where it is.
- A finding is something to look at, not a verdict. Change the diagram and the list follows; a
  diagram with nothing to report shows no count at all.

![An online store with the Checks list open over the corner that counts 3 notes: Orders and Billing call each other, nothing consumes the order-events queue, and both services write to Orders DB.](../media/guides/checks-list.png)

The list reads the drawing alone. It is never saved with the diagram, shared, exported or undone.
Evidence and your own rules are checked from the command line, where there is a repository to
hold them against.

### What is proposed

A shape or connector [marked as proposed](shapes-and-connectors.md) shows a change someone
sketched, not what exists. The checks read what exists: a proposed part, and every connector to or
from it, is left out, so nothing is found about a change that is not there yet. When the diagram
proposes something, the list says so at the top, such as **Proposed: 2 parts and 1 relation, not
read: these checks read what exists.**

Tick **Include proposed** in the list's header to read the design as it would be, with the change in
it. The box is there only when something is proposed, starts unticked for every diagram you open,
and is never saved or shared. The count in the corner always reads what exists.

A part drawn in several views exists when any drawing of it does: a drawing marked proposed in one
view is then only a drawing, and the part is read in every view.

Asking about one shape (below) reads what exists too, unless the shape you ask about is itself
proposed: then the answer is about the design it is proposed for.

### Ask about one shape

Select a Service, Data Store, Queue, Actor, Component or Artifact. When there is more to it than
the canvas already shows, its toolbar says so in one quiet line, such as **3 parts inside · Reaches
5 · Reached by 2 · In 1 flow · 2 references**. Each part of the line is there only when it is true.

![The online store example with Storefront selected: its toolbar line reads Reaches 4, In 1 flow, 1 reference, and the bar at the top says What Storefront reaches, 4 parts, with the Shopper dimmed.](../media/guides/explore-reaches.png)

- **3 parts inside** counts the parts drawn inside the shape, and [looks inside](depth.md).
- **Reaches** counts the parts its arrows lead to, however many connectors on, and **Reached by**
  the parts whose arrows lead to it. A line with no arrow counts on both sides. A thing drawn in
  several views counts once.
- A direction is said only when it goes further than the shape's own neighbours, or when one of
  them is drawn in another view. Two boxes and an arrow show no line: the arrow already says it.
- Click either one to see the answer on the canvas: the shape and everything the arrows lead on to
  stay lit, through Junctions, and the rest dims. The bar at the top says what is showing with the
  same count, such as **What Orders reaches · 5 parts**. Click the other to flip between them.
- `Esc`, or the bar's close button, leaves the answer. The selection, the camera and the drawing
  are untouched. Asking ends an outage walk, a spotlight or a flow being played, as any spotlight
  does, and leaving the answer does not bring them back.
- An arrow drawn to a boundary counts the boundary, apart from the parts, as in **3 parts, 1
  boundary**. It does not count what the boundary holds: the drawing does not say the arrow reaches
  that.
- **In 1 flow** shows that flow. With several, it lists them to choose from.
- **2 references** opens the shape's details on the evidence it cites.

The command palette (`⌘K`) asks the same questions whenever they have an answer, a single
neighbour included: **What does this reach?**, **What reaches this?** and **Which flows include
this?**. **What's around this?** lights both directions at once, and is on the right-click menu
too. **Show lineage** does the same for data alone.

One view cannot light a part that is drawn only in another, so the bar counts those beside the
answer, as in **2 in other views**. Click the count to list them by view and go to one; `⇧G` comes
back.

These say what the arrows show, which is why the word is "reaches" and not "depends on". For what
stops working when something does, use an [outage walk](outage.md). None of it is saved, shared,
exported or undone, and it works on a diagram opened read-only.

## From the command line

`draftcanvas` is the headless side of Draft Canvas: a command-line tool that reads `.draftcanvas`
files with the same code the editor uses and tells you what it finds. It never changes a diagram,
has no network code and runs no other program, so it is safe to point at a checkout in CI.

It is one file that runs on Node 20 or later. Each release attaches it as
`Draft-Canvas_<version>_cli.mjs`, listed in the release's `SHA256SUMS.txt` and covered by the same
build attestation as the installers:

```bash
gh release download v2.0.0 --repo acltabontabon/draft-canvas --pattern 'Draft-Canvas_2.0.0_cli.mjs'
gh attestation verify Draft-Canvas_2.0.0_cli.mjs --repo acltabontabon/draft-canvas
node Draft-Canvas_2.0.0_cli.mjs --help
```

Or build it from this repository with `npm run cli:build`, which writes `dist-cli/draftcanvas.mjs`.

The examples below call it `draftcanvas`. `draftcanvas discover`, which lists what a repository holds, is in
[Connected sources](connected-sources.md#read-a-repository).

## What a diagram says

```bash
draftcanvas inspect orders.draftcanvas
```

`inspect` prints the architecture the diagram describes: every part, what it is, the boundaries
around it and what connects to what, in every view. `--json` gives the same as data.

A Junction is not a part. `A → Junction → B` is read as one relation from A to B, and a relation a
Junction divides says so. A connector that ends at a linked Junction ("continues at A") carries on
from the Junction's counterpart, in the same view or another, so the two halves are one relation.
One whose counterpart is not drawn yet is left out, and is not an error.

### A part drawn in more than one view

The same part can be drawn in several views. Every command reads it as one part:

- `inspect` describes it once, in the view of the drawing that stands for it (the one with a view
  inside it, if there is one), with the other views it is drawn in. In `--json` the part has `same` (the id its drawings share, which is the part's `id`),
  `shape` (the drawing that stands for it) and `appearances` (every drawing, with its view and
  its own description).
- A connector is still one relation for each time it is drawn. Orders drawn beside Ledger in three
  views, with a line in each, is three relations and one connection. `connections` in a report is
  that second number: how many pairs of parts are connected, once for each way an arrow joins
  them. A line with no arrow between two parts is one connection. It is given only for a diagram
  that draws a part more than once.
  Two alike connectors are never merged: the drawing does not say whether they are one interaction
  or two.
- A relation's `from` and `to` name parts. `fromShape` and `toShape` name the drawing an end is
  at, when that is not the shape the part's id names.
- A finding's `subjects` are shapes to go to. A finding about a part drawn more than once points
  at one of its drawings: the one with a view inside it, else a fixed one. The connectors it names
  are in the view they are drawn in, which may be another.
- The finding's `id` is worked out from the part, so it stays the same when a drawing is added or
  deleted, including the one the part was first drawn as. It changes once, when the part is
  first drawn again, in two cases, and a waiver needs renewing then: for a part that sits inside
  another view (a part at the top keeps its finding ids), and for a finding from a rule about
  single relations (`must-not-depend` without `transitive`, `must-go-through`,
  `crossing-only-via`), which from then on stands for the dependency wherever it is drawn.

A diagram that draws every part once reads exactly as before: the same text, the same JSON and
the same finding ids.

## Checking it

```bash
draftcanvas check orders.draftcanvas
draftcanvas check orders.draftcanvas --repo .
```

Without `--repo`, `check` reads the drawing alone and reports what the diagram itself says is
unfinished or loops back on itself: a queue nothing consumes, a database two services write, services that call
each other in a loop, connectors that lead nowhere.

With `--repo`, it also holds the diagram's [evidence](#evidence) against the files in that folder.

Each finding has a class that says how much is actually known:

| Class | Means |
| --- | --- |
| `drift` | The diagram and its evidence disagree, and what was read is enough to say so |
| `potential-drift` | They may disagree; someone has to look |
| `stale` | The evidence is still there but is not where it was |
| `ambiguous` | More than one reading fits, so none was chosen |
| `unsupported` | The evidence is of a kind or size that is not read |
| `tool-error` | The check could not finish. An incomplete read is never reported as drift |
| `advisory` | A pattern in the diagram a reader will want to know about |
| `violation` | A [rule of your own](#your-own-rules) does not hold |

A finding also has a severity: `error`, `warning` or `info`. `check` exits with `1` when a finding
reaches `--fail-on`, which is `error` unless you say otherwise. `--fail-on never` exits `0` unless
the check could not finish reading what a reference cites, which exits `3`.

`--json` prints a report with a `schema` field (`draftcanvas.check/1`) and a stable `id` on every
finding, so a script can tell a new finding from one it has seen. The other reports name theirs the same way:
`draftcanvas.inspect/1`, `draftcanvas.impact/1`, `draftcanvas.diff/1` and `draftcanvas.review/1`.

### What is proposed

`inspect`, `check`, `impact` and `diff` read what exists. A part or relation the diagram proposes
is left out of what they report. `check` and `diff` list it apart, after the rest, under
**Proposed, not read**, and `inspect` does the same; `impact` says it only in `--json`. Add
`--with-proposed` to read the design as it would be: proposed parts and relations are then read with
the rest and marked `(proposed)` where they are listed, and the section from `check` and `diff`
says **Proposed, read with what exists**.

```bash
draftcanvas check orders.draftcanvas --with-proposed
draftcanvas impact orders.draftcanvas "Payments" --with-proposed
```

Asked about a part that is only proposed, `impact` says so and exits with `2`, rather than read it
as if it existed. With `--json`, the section is a `proposed` field, added only when the diagram
proposes something: `{ included, parts: [{ id, shape, name }], relations: [{ id, from, to, edges }] }`.
A diagram that proposes nothing prints exactly what it printed before. `review` compares what exists
and lists what each changed diagram proposes under **Proposed**.

## Evidence

A shape or connector can cite where it comes from in a repository: a file, and optionally a name
in that file and a line. An agent connected over MCP records evidence when it draws from code;
see [Bring your own agent](connect-an-ai-agent.md). A reference read from a
[connected source](connected-sources.md) also says which source, and what read it.

`check --repo` reads each cited file and reports what is below. It never opens a file whose name
says it holds credentials, anything inside version-control metadata (`.git`, `.hg`, `.svn` and the
like), or anything but a regular file, whatever cites it: each is reported as a file that was not
read.

- A file that is gone. If one file of the same name exists elsewhere, it is offered as where the
  file may have moved; if several do, none is picked.
- A name that is no longer in the file, matched as a whole word.
- A name or a line that has moved within the file.

A reference read from a [connected source](connected-sources.md) is held against that source and
no other. Say which source the folder is:

```bash
draftcanvas check shop.draftcanvas --repo ../billing --source billing
```

- `--source` takes the source's name, or its id when two are called the same.
- With `--source`, the references that name that source are checked.
- Without it, the references that name no source are checked, as always.
- The rest are counted and reported as not checked, never as gone: a file in one repository says
  nothing about a reference to another.

What this can claim is deliberately narrow. A name found in a file means the reference is intact.
It does not mean the code calls or implements anything, and nothing here says a relationship is
verified. Evidence marked as inferred never fails a check with an error.

### Docker Compose

When a part of the diagram cites a Compose file, or is named exactly as one of its services,
`check --repo` also compares the two:

- A service the file declares that no part is named for.
- A `depends_on` between two drawn parts with nothing drawn between them.

Both are `potential-drift` and never fail a check: a Compose file is one setup, not the
architecture. A Compose file the diagram does not claim is ignored. The file is parsed, never run:
no variable is expanded and no `include` or `extends` is followed.

To list what a Compose file and the rest of a repository hold, without a diagram, see
[Connected sources](connected-sources.md).

## Your own rules

Put a `draftcanvas.json` at the top of the repository (or name one with `--config`) to check rules
of your own:

```json
{
  "version": 1,
  "rules": [
    { "id": "clients-use-the-gateway", "type": "must-go-through",
      "from": { "kind": "actor" }, "to": { "kind": "api" }, "via": { "kind": "gateway" } },
    { "id": "payments-owns-its-data", "type": "must-not-depend",
      "from": { "boundary": "Orders" }, "to": { "boundary": "Payments", "kind": "database" },
      "because": "ADR 12" },
    { "id": "one-writer", "type": "no-shared-store", "severity": "warning" }
  ],
  "waivers": [
    { "finding": "3f2a9c0e51b7d844", "reason": "Until the read model ships", "expires": "2027-06-30" }
  ]
}
```

| Rule | Holds when |
| --- | --- |
| `must-not-depend` | Nothing in `from` has a relation to anything in `to`; with `"transitive": true`, none reaches it at any distance |
| `must-go-through` | No relation joins `from` and `to` directly: one end is always something in `via` |
| `no-cycle` | The parts in `among` (all of them, if left out) form no loop |
| `no-shared-store` | No data store in `store` (all, if left out) is written by more than one part |
| `crossing-only-via` | Every relation across the named `boundary` has something in `via` at one end |
| `must-have` | Every part in `of` has what `require` names: `technology`, `description`, `evidence` or `boundary` |

A selector picks parts by `kind` (a shape type such as `service`, or a kind such as `gateway`,
`api` or `cache`), `name` and `boundary` (`*` stands for anything), `technology`, and `scope`
(`internal` or `external`). Every field given must match.

A part drawn in more than one view is held against a rule once. It is in a `boundary` when any of
its drawings is, it has a `description` or `evidence` when any drawing has one, and a dependency
drawn again in each view breaks a rule once, with every connector that draws it among the
finding's `subjects`.

- A broken rule is a `violation`, at the rule's `severity` (`error` unless it says otherwise).
- A rule that matches nothing says so, so a misspelt name does not pass for ever.
- Rules are data. There is no expression language and nothing in a rule file is run; a file with
  an unknown field or rule type is refused.
- A waiver sets one finding aside by its `id`, must give a `reason`, and may expire. After its last
  day the finding is reported again, along with the waiver. A waiver for something no longer found
  is reported too. `--today 2026-12-01` checks waivers against that day instead of
  today.

Rules live beside the code, not in the diagram, so they are reviewed like code. In CI on a pull
request, read the rule file from the base branch with `--config`: a file from the branch under
review could waive what it introduces.

## What a change would touch

```bash
draftcanvas impact orders.draftcanvas "Orders API"
```

`impact` takes a part's id or its label and lists what its work reaches, what reaches it, the
boundaries its connectors cross, what it shares with other parts, the flows that run over it, and
what the [outage walk](outage.md) says fails if it stops.

All of it is read from the drawing: what is drawn as connected, not what was measured. Where the
drawing says nothing, so does `impact`.

For a part drawn in more than one view, name it by its label or by the id of any of its drawings:
the answer is about the part, and lists everything once. The outage walk reads one view, so that
section says which view it was read in: the one the drawing you named is in.

## What changed

```bash
draftcanvas diff before.draftcanvas after.draftcanvas
```

`diff` reports three things:

- **What changed in the file**, element by element, matched by id as
  [history](history.md#compare-two-versions) does. Moves and restyles are included.
- **What changed in the architecture**, as statements: a part added or no longer in the drawing, a relation that
  became asynchronous, a data store that gained a user, a relation that now crosses a boundary. A
  diagram that was only rearranged says so. A diagram drawn again with new ids is still read as
  the same parts when their names and places make that unambiguous.
- **Findings** the change introduced or resolved.

Both versions are read as they exist. A part or relation still drawn but now marked as proposed is
said as that, `Service "Payments" is now drawn as proposed.` (kind `part-now-proposed` or
`relation-now-proposed`), never as taken out of the drawing, and is listed under **Proposed**; one
that was proposed and is now drawn as existing is `part-now-existing` or `relation-now-existing`,
never an addition. `--with-proposed` compares the two designs as they would be, and says the same
of a change of standing.

A part drawn in another view is not a part added. In `--json` each statement has a `kind`, and
these say what happened to a part drawn more than once:

| Kind | Says |
| --- | --- |
| `part-drawn-again` | A part is now also drawn in another view |
| `drawing-removed` | One drawing of a part is gone and the part is still drawn elsewhere |
| `part-separated` | One part is now two or more, each named by where it is drawn |
| `relation-drawn-again` | A connector between two parts that were already connected that way, in a view where they were not |
| `relation-drawing-removed` | A connector is gone from one view and the two parts are still connected in another |

The last two never claim that two connectors are the same interaction, only that the two parts
were already, or are still, connected. A connector to something a part was not connected to is a
`relation-added` wherever it is drawn.

## Reviewing a pull request

```bash
draftcanvas review --base origin/main --output review.md
```

`review` compares every diagram in the repository with the same file at the base revision and
writes Markdown: per diagram, what changed in the architecture and which findings the change
brought in or settled. Diagrams that did not change are left out. It exits `1` when a new finding
reaches `--fail-on`.

- The base revision is read from the repository's own history with a Git library. No `git`
  program runs, so no hook, filter or setting in the repository takes part, and nothing is fetched:
  in CI, fetch the base branch before the review.
- Every name in the report is escaped. A label in a diagram from a fork cannot add a link, an
  image, a mention or markup to the page.
- Run it in the main checkout. A linked worktree or a submodule keeps its history elsewhere, and
  `review` will not follow that.

`review` reads the diagrams. To say what a change to the *source* means for a diagram connected to
it, use [`draftcanvas changes`](connected-sources.md#changes-for-a-pull-request).

### As a GitHub Action

```yaml
on: pull_request
permissions:
  contents: read
jobs:
  architecture:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0 # the base revision has to be in the checkout
      - uses: acltabontabon/draft-canvas@v2.0.0
```

The action downloads the command-line tool attached to the release it is pinned to, checks it
against that release's checksum and build attestation, runs `review` against the pull request's
base commit and writes the report to the job summary. It fails the step when a new finding
reaches `fail-on` (`error` unless you say otherwise).

| Input | Default | |
| --- | --- | --- |
| `version` | the tag the action is pinned to | The release whose tool to use, such as `v2.0.0` |
| `base` | the pull request's base commit | The revision to compare with |
| `repo` | `.` | The checked-out repository |
| `fail-on` | `error` | `error`, `warning`, `info` or `never` |
| `cli-path` | | An already-built `draftcanvas.mjs` to use instead of downloading one |

- Use the `pull_request` event with read permissions. The action runs nothing from the repository
  under review, so a pull request from a fork is safe to review; it needs no secrets.
- The only thing that leaves the runner is the download of the release file. No diagram, finding or
  file from your repository is sent anywhere; the report stays in the job summary.
- Pin it to a release tag, or to a commit with `version` set, so the tool it runs cannot change
  under you.

## A picture

```bash
draftcanvas render orders.draftcanvas --output orders.svg --theme light
```

`render` writes SVG; `--view` takes the ids of the shapes that own a view, joined with `/`, and
`--transparent` leaves out the background.

The same file gives the same bytes on every machine. With no browser to measure text, `render`
uses a fixed table of character widths, so where long text wraps can differ slightly from the
editor; shapes and connectors are where the file says.

## Exit codes

| Code | Means |
| --- | --- |
| `0` | It ran, and nothing reached the threshold |
| `1` | `check` or `review` found something at or above `--fail-on` |
| `2` | The input was wrong: an unknown option, a file that is not a diagram or not a snapshot |
| `3` | It could not finish: a folder that can't be opened, an output that can't be written, or `check --repo` could not read what a reference cites |

## What it will not do

- Read outside the folder `--repo` names, or follow a link that leads out of it.
- Read a file over 2 MB or one that is not text, list more than 50,000 files, or read more than
  5,000 in one check. It says when it stopped at a limit.
- Print the contents of a file. Findings carry paths, names and line numbers only.
- Write anything but the file `--output` names, and never over the diagram.
