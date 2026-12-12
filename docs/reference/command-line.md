# Command line

`draftcanvas` is the headless side of Draft Canvas: a command-line tool that reads `.draftcanvas`
files with the same code the editor uses and tells you what it finds. It never changes a diagram,
has no network code and runs no other program. What it finds is something to read: it never
passes or fails anything. [Checking a diagram](../guides/checking-a-diagram.md#from-the-command-line)
has the commands most people run; this page has every command and option.

## Get it

It is one file that runs on Node 20 or later. Each release attaches it as
`Draft-Canvas_<version>_cli.mjs`, listed in the release's `SHA256SUMS.txt` and covered by the same
build attestation as the installers:

```bash
gh release download v2.0.0 --repo acltabontabon/draft-canvas --pattern 'Draft-Canvas_2.0.0_cli.mjs'
gh attestation verify Draft-Canvas_2.0.0_cli.mjs --repo acltabontabon/draft-canvas
node Draft-Canvas_2.0.0_cli.mjs --help
```

Or build it from this repository with `npm run cli:build`, which writes `dist-cli/draftcanvas.mjs`.
The examples below call it `draftcanvas`.

## Commands

| Command | Says |
| --- | --- |
| [`inspect`](#inspect) | What the diagram describes: parts, boundaries and relations, in every view |
| [`impact`](#impact) | What a change to one part touches |
| [`diff`](#diff) | What changed between two versions of a diagram |
| [`render`](#render) | The diagram as SVG |
| [`discover`](#discover) | What a repository holds, as a snapshot; with `--compare`, what changed between two snapshots; with `--across`, what two sources share |

`inspect`, `impact` and `diff` take `--json` for the same report as data. Each names its `schema`:
`draftcanvas.inspect/1`, `draftcanvas.impact/1` and `draftcanvas.diff/1`.
[Exit codes](#exit-codes) are the same for every command.

## `inspect`

```bash
draftcanvas inspect orders.draftcanvas
```

`inspect` prints the architecture the diagram describes: every part, what it is, the boundaries
around it and what connects to what, in every view.

A Junction is not a part. `A → Junction → B` is read as one relation from A to B, and a relation a
Junction divides says so. A connector that ends at a linked Junction ("continues at A") carries on
from the Junction's counterpart, in the same view or another, so the two halves are one relation.
One whose counterpart is not drawn yet is left out, and is not an error.

### A part drawn in more than one view

[The same part can be drawn in several views](../guides/depth.md#draw-one-thing-in-more-than-one-view). Every
command reads it as one part. A diagram that draws every part once reads exactly as it would
without this: the same text, the same JSON and the same finding ids.

- **`inspect`** describes the part once, in the view of the drawing that stands for it (the one
  with a view inside it, if there is one), with the other views it is drawn in. In `--json` the
  part has `same` (the id its drawings share, which is the part's `id`), `shape` (the drawing that
  stands for it) and `appearances` (every drawing, with its view and its own description).
- **Relations and connections.** A connector is still one relation for each time it is drawn.
  Orders drawn beside Ledger in three views, with a line in each, is three relations and one
  connection. `connections` in a report is that second number: how many pairs of parts are
  connected, once for each way an arrow joins them. A line with no arrow between two parts is one
  connection. It is given only for a diagram that draws a part more than once. Two alike
  connectors are never merged: the drawing does not say whether they are one interaction or two.
- **Ends.** A relation's `from` and `to` name parts. `fromShape` and `toShape` name the drawing an
  end is at, when that is not the shape the part's id names.
- **Findings** (in `diff`). A finding's `subjects` are shapes to go to. A finding about a part drawn more than
  once points at one of its drawings: the one with a view inside it, else a fixed one. The
  connectors it names are in the view they are drawn in, which may be another.
- **Finding ids.** A finding's `id` is worked out from the part, so it stays the same when a
  drawing is added or deleted, including the one the part was first drawn as. It changes once, for
  a part that sits inside another view, when the part is first drawn again (a part at the top keeps
  its finding ids).

## `impact`

```bash
draftcanvas impact orders.draftcanvas "Orders API"
```

`impact` takes a part's id or its label and lists what its work reaches, what reaches it, the
boundaries its connectors cross, what it shares with other parts, the flows that run over it, and
what the [outage walk](../guides/outage.md) says fails if it stops.

All of it is read from the drawing: what is drawn as connected, not what was measured. Where the
drawing says nothing, so does `impact`.

For a part drawn in more than one view, name it by its label or by the id of any of its drawings.
The answer is about the part, and lists everything once. The outage walk reads one view, so that
section says which view it was read in: the one the drawing you named is in.

## `diff`

```bash
draftcanvas diff before.draftcanvas after.draftcanvas
```

`diff` reports three things:

- **What changed in the file**, element by element, matched by id as [history](../guides/history.md#compare-two-versions) does.
  Moves and restyles are included.
- **What changed in the architecture**, as statements: a part added or no longer in the drawing,
  a relation that became asynchronous, a data store that gained a user, a relation that now crosses
  a boundary. A diagram that was only rearranged says so. A diagram drawn again with new ids is
  still read as the same parts when their names and places make that unambiguous.
- **Findings** the change introduced or resolved.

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

## `render`

```bash
draftcanvas render orders.draftcanvas --output orders.svg --theme light
```

`render` writes SVG. `--view` takes the ids of the shapes that own a view, joined with `/`, and
`--transparent` leaves out the background.

The same file gives the same bytes on every machine. With no browser to measure text, `render`
uses a fixed table of character widths, so where long text wraps can differ slightly from the
editor; shapes and connectors are where the file says.

## `discover`

`draftcanvas discover` reads a folder by the same rules as the app and writes a snapshot of what
it found. With `--compare` it sets two snapshots of one source side by side, and with `--across`
it lists what two or more sources share. [Source readers](source-readers.md) says what is read.

### Read a repository

```bash
draftcanvas discover --repo . --output shop.discovery.json
```

```text
shop: 6 facts, 3 links from 3 files read, of 412 listed.
```

| Option | What it does |
| --- | --- |
| `--repo <folder>` | The folder to read. Nothing outside it is read |
| `--output <snapshot.json>` | The file the snapshot is written to. The only thing written. It may be inside the repository: it is then left out of what is read. A file a reader reads (a `compose.yml`, a `package.json`) is refused as the output |
| `--scope <sub-path>` | Keep to one folder of the repository |
| `--name <display name>` | What the snapshot calls the source. The folder's own name when absent |
| `--previous <snapshot.json>` | An earlier snapshot of the same source, so a file read then that is gone now is said to be. Without it, a comparison cannot say that what was in a deleted file is no longer found |

A run from the command line gives its source an id worked out from the name, beginning `cli_`. It
is not the id of a source connected in the editor, and two names are two sources: nothing compares
or merges them.

### Compare two snapshots

```bash
draftcanvas discover --compare before.json after.json
```

```text
shop — before.json and after.json
Facts: 1 new, 1 no longer found, 0 changed, 4 the same, 0 not compared.
Links: 0 new, 0 no longer found, 0 changed, 2 the same, 0 not compared.

new               application "notifier"  docker-compose.yml:12
no longer found   application "mailer"  docker-compose.yml:12
```

Each fact and each link is compared on its own:

- It is compared only when both runs could have read it: the same reader ran both times, and the
  files it was read from are inside the `--scope` of both.
- **new**, **no longer found** and **changed** are said only when both runs then read those files
  to their end.
- **no longer found** means one of two things: the file was read to its end this time and the
  fact is not in it, or the file is gone. A run can say a file is gone only when it was given the
  earlier snapshot with `--previous` and listed every file.
- **not compared** is everything else, on either side: a file one of the two runs did not reach
  or was not handed, a run that was stopped, a file outside one of the scopes, a reader that ran
  only once, or two different sources. Each says why. Nothing is guessed.
- A narrower `--scope` or an added reader does not stop the rest from being compared.
- When a reader's version differs between the two snapshots, the comparison says so, and marks the
  differences in what that reader found: they may come from the reader, not from the source.
- A fact that only moved to another line is the same fact.

`--json` prints the comparison as `draftcanvas.discovery-compare/1`. A comparison exits `0`
whatever it found: a difference is something to read, not a failure.

### Across sources

```bash
draftcanvas discover --across orders.json payments.json notifications.json
```

```text
Across 3 sources: 2 candidates to look at.

orders-api calls payments-service
  same host payments.internal:8080
  orders: src/main/java/com/shop/orders/payments/PaymentsClient.java:8
  payments: openapi.yaml:3
  A declared client is set to the host payments.internal, and a specification in the other source lists that host among its servers.
```

It takes snapshots written by `draftcanvas discover --repo`, one for each source (two snapshots of
one source are refused). The terminal keeps no decisions, so every candidate is listed. `--json`
prints them as `draftcanvas.discovery-across/1`. It exits `0` whatever it found.

## Reading what is proposed

`inspect`, `impact` and `diff` read what exists, as [the editor's list does](../guides/checking-a-diagram.md#what-is-proposed).
A part or relation the diagram proposes is left out of what they report. `inspect` and `diff` list
it apart, after the rest, under **Proposed, not read**; `impact` says it only in
`--json`.

Add `--with-proposed` to read the design as it would be. Proposed parts and relations are then read
with the rest and marked `(proposed)` where they are listed, and `diff`'s section says **Proposed,
read with what exists**.

```bash
draftcanvas inspect orders.draftcanvas --with-proposed
draftcanvas impact orders.draftcanvas "Payments" --with-proposed
```

- **`impact`**, asked about a part that is only proposed, says so and exits with `2`, rather than
  read it as if it existed.
- **`diff`** reads both versions as they exist. A part or relation still drawn but now marked as
  proposed is said as that, `Service "Payments" is now drawn as proposed.` (kind
  `part-now-proposed` or `relation-now-proposed`), never as taken out of the drawing, and is listed
  under **Proposed**. One that was proposed and is now drawn as existing is `part-now-existing` or
  `relation-now-existing`, never an addition. `--with-proposed` compares the two designs as they
  would be, and says the same of a change of standing.
- **`--json`** carries the section as a `proposed` field, added only when the diagram proposes
  something: `{ included, parts: [{ id, shape, name }], relations: [{ id, from, to, edges }] }`.

A diagram that proposes nothing prints exactly what it would without any of this.

## Exit codes

| Code | Means |
| --- | --- |
| `0` | It ran. Whatever it found is in what it printed |
| `2` | The input was wrong: an unknown option, a file that is not a diagram or not a snapshot |
| `3` | It could not finish: a folder that can't be opened, or an output that can't be written |

## What it will not do

- Read outside the folder `--repo` names, or follow a link that leads out of it.
- Read a file over 2 MB or one that is not text, list more than 50,000 files, or read more than
  5,000 in one run. It says when it stopped at a limit.
- Print the contents of a file. A snapshot carries paths, names and line numbers only.
- Pass or fail a build. It has no threshold and no exit code for what it finds.
- Write anything but the file `--output` names, and never over the diagram.
