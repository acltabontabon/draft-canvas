# Command line

`draftcanvas` is the headless side of Draft Canvas: a command-line tool that reads `.draftcanvas`
files with the same code the editor uses and tells you what it finds. It never changes a diagram,
has no network code and runs no other program, so it is safe to point at a checkout in CI.
[Checking a diagram](../guides/checking-a-diagram.md#from-the-command-line-and-ci) has the
commands most people run and the GitHub Action; this page has every command and option.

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
| [`check`](#check) | What the drawing says is unfinished; with `--repo`, whether its [evidence](#evidence) still holds; whether [your own rules](#your-own-rules) do |
| [`impact`](#impact) | What a change to one part touches |
| [`diff`](#diff) | What changed between two versions of a diagram |
| [`review`](#review) | For a pull request: what every changed diagram changes about the architecture |
| [`changes`](#changes) | For a pull request: what a change to the source means for the diagrams connected to it |
| [`render`](#render) | The diagram as SVG |
| [`discover`](#discover) | What a repository holds, as a snapshot; with `--compare`, what changed between two snapshots; with `--across`, what two sources share |

`inspect`, `check`, `impact`, `diff`, `review` and `changes` take `--json` for the same report as
data. Each names its `schema`: `draftcanvas.inspect/1`, `draftcanvas.check/1`,
`draftcanvas.impact/1`, `draftcanvas.diff/1`, `draftcanvas.review/1` and `draftcanvas.changes/1`.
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
- **Findings.** A finding's `subjects` are shapes to go to. A finding about a part drawn more than
  once points at one of its drawings: the one with a view inside it, else a fixed one. The
  connectors it names are in the view they are drawn in, which may be another.
- **Finding ids.** A finding's `id` is worked out from the part, so it stays the same when a
  drawing is added or deleted, including the one the part was first drawn as. It changes once,
  when the part is first drawn again, in two cases, and a waiver needs renewing then: for a part
  that sits inside another view (a part at the top keeps its finding ids), and for a finding from
  a rule about single relations (`must-not-depend` without `transitive`, `must-go-through`,
  `crossing-only-via`), which from then on stands for the dependency wherever it is drawn.

## `check`

```bash
draftcanvas check orders.draftcanvas
draftcanvas check orders.draftcanvas --repo .
```

Without `--repo`, `check` reads the drawing alone and reports what the diagram itself says is
unfinished or loops back on itself, as the editor's list does. With `--repo`, it also holds the
diagram's [evidence](#evidence) against the files in that folder. With a `draftcanvas.json`, it
checks [your own rules](#your-own-rules).

Each finding has a class that says how much is known:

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

In `--json`, every finding has a stable `id`, so a script can tell a new finding from one it has
seen.

### Evidence

A shape or connector can cite where it comes from in a repository: a file, and optionally a name
in that file and a line. A reference read from a [connected source](../guides/connected-sources.md) also
says which source, and what read it. An agent connected over MCP records evidence when it draws
from code; see [Bring your own agent](../guides/connect-an-ai-agent.md).

`check --repo` reads each cited file and reports:

- A file that is gone. If one file of the same name exists elsewhere, it is offered as where the
  file may have moved; if several do, none is picked.
- A name that is no longer in the file, matched as a whole word.
- A name or a line that has moved within the file.

It never opens a file whose name says it holds credentials, anything inside version-control
metadata (`.git`, `.hg`, `.svn` and the like), or anything but a regular file, whatever cites it.
Each is reported as a file that was not read.

What this can claim is deliberately narrow. A name found in a file means the reference is intact.
It does not mean the code calls or implements anything, and nothing here says a relationship is
verified. Evidence marked as inferred never fails a check with an error.

A reference read from a connected source is held against that source and no other. Say which
source the folder is:

```bash
draftcanvas check shop.draftcanvas --repo ../billing --source billing
```

- `--source` takes the source's name, or its id when two are called the same. The references that
  name that source are checked.
- Without it, the references that name no source are checked.
- The rest are counted and reported as not checked, never as gone: a file in one repository says
  nothing about a reference to another.

In the editor, a shape's **Check now** runs the same check on one shape, and the
[Evidence lens](../guides/connected-sources.md#the-evidence-lens) shows how every reference stands.

#### Docker Compose

When a part of the diagram cites a Compose file, or is named exactly as one of its services,
`check --repo` also compares the two:

- A service the file declares that no part is named for.
- A `depends_on` between two drawn parts with nothing drawn between them.

Both are `potential-drift` and never fail a check: a Compose file is one setup, not the
architecture. A Compose file the diagram does not claim is ignored. The file is parsed, never run:
no variable is expanded and no `include` or `extends` is followed.

### Your own rules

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

- A broken rule is a `violation`, at the rule's `severity` (`error` unless it says otherwise).
- A rule that matches nothing says so, so a misspelt name does not pass for ever.
- Rules are data. There is no expression language and nothing in a rule file is run. A file with
  an unknown field or rule type is refused.
- A waiver sets one finding aside by its `id`, must give a `reason`, and may expire. After its last
  day the finding is reported again, along with the waiver. A waiver for something no longer found
  is reported too. `--today 2026-12-01` checks waivers against that day instead of today.
- A part drawn in more than one view is held against a rule once. It is in a `boundary` when any
  of its drawings is, and it has a `description` or `evidence` when any drawing has one. A
  dependency drawn again in each view breaks a rule once, with every connector that draws it among
  the finding's `subjects`.

Rules live beside the code, not in the diagram, so they are reviewed like code. In CI on a pull
request, read the rule file from the base branch with `--config`: a file from the branch under
review could waive what it introduces.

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

## `review`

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

To run it on every pull request, use the
[GitHub Action](../guides/checking-a-diagram.md#as-a-github-action).

## `changes`

`review` reads the diagrams. `changes` says what a change to the *source* means for a diagram
[connected to it](../guides/connected-sources.md#keep-a-diagram-matched-to-its-source).

```bash
draftcanvas changes --base origin/main --output changes.md
```

It reads the repository twice, as a connected source is read: at the base revision, and as it is in
the folder. It sets the two against every diagram in the repository that is connected to a source,
and writes Markdown with the same change records the editor's review shows, each with the file it
was read from. Name a diagram to compare only that one.

```text
## Source changes

### docs/shop.draftcanvas — shop

**To review** (3)

- “fraud.flagged.v1” is new in shop. — `notifications/src/main/java/com/shop/notifications/email/OrderEmails.java`
- “payments\-mongo.internal” is no longer found in shop. — `payments-service/build.gradle.kts` and 2 more
- “payments\-service” depends on “payments\-mongo.internal” is no longer found in shop. — `payments-service/build.gradle.kts` and 2 more

**Read, and raising nothing**

- 2 new in the source with no connection to what this diagram draws.

Compared with `main` (e2367e3f728c). Read from source as written; nothing here was measured, and no diagram was changed.
```

- **The base stands for what was reviewed**, so a pull request says what its source changes mean
  for the diagram. The terminal remembers nothing: nothing was put off for later, and every record
  is one to look at.
- **Keep as drawn** and **Not relevant here** are in the diagram, so they are kept to here too.
  What they hold back is counted under **Read, and raising nothing**.
- **Which source.** A diagram that lists one source is compared with that. One that lists several
  needs `--source <id or name>` to say which of them the repository is; without it, it says so and
  is not compared. `--scope <sub-path>` reads one folder of the repository.
- **The base revision** is read as `review` reads it: no `git` program runs, nothing is checked out
  and nothing is fetched, so in CI fetch the base branch first. What a `.gitignore` of that
  revision hides is not read, as it is not read from a folder, and nor is a file the folder holds
  under a second name. A base that was not read to its end says so.
- **A sentence is said once.** Two records that say the same thing, such as a new module two
  readers each found, are one line with the place of each.
- **A file that is not read to its end.** What is drawn from one can never be compared. Where the
  file is the same at the base as in the folder, and everything read from it reads the same, that
  is no doing of this change: it is counted under **Read, and raising nothing** and not listed.
  Where the change touches the file, it is listed under **Could not be compared**. In `--json`
  every record is there, and `untouched` names the ones that are only counted.
- **`--brief`** writes one line in place of the report when nothing in it is to be looked at, for
  a job summary other reports share. It has no say over `--json`.
- **It never fails a build.** It changes no diagram, and exits `0` whatever it found: a record is
  something to read. A diagram you name that could not be compared is wrong input, and exits `2`.
- Every name in the report is escaped, and it runs in the main checkout, as `review` does.

### With no diagram

A repository where no diagram is connected to a source is read on its own, under the folder's
name. There is nothing drawn to set the two readings against, so the report keeps to the parts of
the system and what is between them:

```text
## Source changes

No diagram here is connected to a source, so shop was read on its own: its applications, what they talk to and through, their stores, and what is between them.

**Reads differently** (2)

- “notifications” consumes from “fraud.flagged.v1” is new in shop. — `notifications/src/main/java/com/shop/notifications/email/OrderEmails.java`
- “payments\-service” depends on “payments\-mongo.internal” is no longer found in shop. — `payments-service/build.gradle.kts` and 2 more

Draft Canvas can draw what was read here: connect this folder as a source and choose what to add ([how](https://draftcanvas.dev/docs/connected-sources/#connect-a-source)). A diagram kept in this repository and connected to it is compared in place of this.

Compared with `main` (e2367e3f728c). Read from source as written; nothing here was measured, and no diagram was changed.
```

- **What it says.** Applications, the clients they declare, channels, brokers, stores and external
  systems, and the relationships between them. How an application is organised inside (its
  packages, controllers and components) is never listed: that is for a diagram someone chose to
  draw.
- **A relationship is said once**, however many places declare it, and a part it names is not
  listed a second time. A part is listed on its own only when no line names it.
- **A part that moved says nothing.** One that reads under another name says the name, and its
  relationships are not said to be gone and new.
- **Short on purpose.** Twelve lines, and a count of the rest. `--json` holds up to 200 in
  `outline.lines`.
- **What was not read to its end is neither new nor gone.** It is counted as not compared, apart
  from what the change never touched, as for a diagram.
- **When it runs.** Only when no diagram in the repository lists a source. One diagram that does,
  even one that could not be matched, is reported as above and the source is not read on its own.
  Nor is it for a diagram you name.
- **It asks for nothing.** The line on drawing is there only when something was listed, and with
  `--brief` a reading that lists nothing is one line.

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

`inspect`, `check`, `impact` and `diff` read what exists, as [the editor's list does](../guides/checking-a-diagram.md#what-is-proposed).
A part or relation the diagram proposes is left out of what they report. `inspect`, `check` and
`diff` list it apart, after the rest, under **Proposed, not read**; `impact` says it only in
`--json`.

Add `--with-proposed` to read the design as it would be. Proposed parts and relations are then read
with the rest and marked `(proposed)` where they are listed, and the section says **Proposed, read
with what exists**.

```bash
draftcanvas check orders.draftcanvas --with-proposed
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
- **`review`** compares what exists and lists what each changed diagram proposes under
  **Proposed**.
- **`--json`** carries the section as a `proposed` field, added only when the diagram proposes
  something: `{ included, parts: [{ id, shape, name }], relations: [{ id, from, to, edges }] }`.

A diagram that proposes nothing prints exactly what it would without any of this.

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
