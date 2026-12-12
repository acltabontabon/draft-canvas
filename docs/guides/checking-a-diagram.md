# Checking a diagram

Draft Canvas checks a diagram by reading it. In the editor, **Checks** lists what the drawing
itself says is unfinished or loops back on itself, and a selected shape says what it reaches. From
the command line and in CI, `draftcanvas` adds whether the evidence a diagram cites still holds,
and whether your own rules do.

Nothing here changes a diagram, and none of it asks a model.

## In the editor

When the drawing has something to say, the canvas's bottom-right corner shows a quiet count, such
as **2 notes**. Click it, or run **Check this diagram** in `⌘K`, to open the list.

![An online store with the Checks list open over the corner that counts 3 notes: Orders and Billing call each other, nothing consumes the order-events queue, and both services write to Orders DB.](../media/guides/checks-list.png)

- Each row is one finding, from every view of the file: a queue nothing consumes, a database two
  services write, services that call each other in a loop, connectors that lead nowhere.
- Click a row to go to the shape or connector it is about, into another view if that is where it
  is.
- A part [drawn in more than one view](depth.md#draw-one-thing-in-more-than-one-view) is read as
  one part, and a finding about it points at one of its drawings.
- A finding is something to look at, not a verdict. Change the diagram and the list follows. A
  diagram with nothing to report shows no count at all.

The list reads the drawing alone. It is never saved with the diagram, shared, exported or undone.
Evidence and your own rules are checked
[from the command line](#from-the-command-line-and-ci), where there is a repository to hold them
against.

### What is proposed

A shape or connector [marked as proposed](shapes-and-connectors.md#proposed-changes) shows a change
someone sketched, not what exists. The checks read what exists: a proposed part, and every
connector to or from it, is left out. When the diagram proposes something, the list says so at the
top, such as **Proposed: 2 parts and 1 relation, not read: these checks read what exists.**

Tick **Include proposed** in the list's header to read the design as it would be, with the change
in it. The box is there only when something is proposed, starts unticked for every diagram you
open, and is never saved or shared. The count in the corner always reads what exists.

A part drawn in several views exists when any drawing of it does. A drawing marked proposed in one
view is then only a drawing, and the part is read in every view.

### Ask about one shape

Select a Service, Data Store, Queue, Actor, Component or Artifact. When there is more to it than
the canvas already shows, its toolbar says so in one quiet line, such as **3 parts inside · Reaches
5 · Reached by 2 · In 1 flow · 2 references**. Each part of the line is there only when it is true.

![The online store example with Storefront selected: its toolbar line reads Reaches 4, In 1 flow, 1 reference, and the bar at the top says What Storefront reaches, 4 parts, with the Shopper dimmed.](../media/guides/explore-reaches.png)

| It says | It counts | Click it to |
| --- | --- | --- |
| **3 parts inside** | The parts drawn inside the shape | [Look inside](depth.md) |
| **Reaches 5** | The parts its arrows lead to, however many connectors on | Light the shape and everything the arrows lead on to, through Junctions, and dim the rest |
| **Reached by 2** | The parts whose arrows lead to it | The same, the other way |
| **In 1 flow** | The flows that run over it | Show that flow, or choose from several |
| **2 references** | The evidence it cites | Open the shape's details on it |

How the counts are made:

- A line with no arrow counts on both sides. A thing drawn in several views counts once.
- A direction is said only when it goes further than the shape's own neighbours, or when one of
  them is drawn in another view. Two boxes and an arrow show no line: the arrow already says it.
- An arrow drawn to a boundary counts the boundary, apart from the parts, as in **3 parts, 1
  boundary**. It does not count what the boundary holds: the drawing does not say the arrow reaches
  that.

While an answer is showing, the bar at the top says what it is with the same count, such as **What
Orders reaches · 5 parts**. Click the other direction to flip between them. One view cannot light a
part that is drawn only in another, so the bar counts those beside the answer, as in **2 in other
views**. Click the count to list them by view and go to one; `⇧G` comes back.

`Esc`, or the bar's close button, leaves the answer. The selection, the camera and the drawing are
untouched. Asking ends an outage walk, a spotlight or a flow being played, and leaving the answer
does not bring them back.

`⌘K` asks the same questions whenever they have an answer, a single neighbour included: **What does
this reach?**, **What reaches this?** and **Which flows include this?**. **What’s around this?**
lights both directions at once, and is on the right-click menu too. **Show lineage** does the same
for data alone.

These say what the arrows show, which is why the word is "reaches" and not "depends on". For what
stops working when something does, use an [outage walk](outage.md). The answer reads what exists,
unless the shape you ask about is itself proposed: then it is about the design it is proposed for.
None of it is saved, shared, exported or undone, and it works on a diagram opened read-only.

## From the command line and CI

`draftcanvas` is a command-line tool that reads `.draftcanvas` files with the same code the editor
uses and tells you what it finds. It never changes a diagram, has no network code and runs no
other program, so it is safe to point at a checkout in CI. It is one file that runs on Node 20 or
later, attached to each release: [Get it](../reference/command-line.md#get-it) has the download and
how to verify it.

```bash
draftcanvas check orders.draftcanvas
draftcanvas check orders.draftcanvas --repo .
draftcanvas review --base origin/main --output review.md
draftcanvas changes --base origin/main --output changes.md
```

- **`check`** reads the drawing alone and reports what the editor's list does. With `--repo`, it
  also reads each file the diagram [cites](connected-sources.md#source-references-in-a-diagram)
  and reports a file that is gone, a name that is no longer in it, and a name or line that has
  moved. A name found in a file means the reference is intact. It does not mean a relationship is
  verified. With a `draftcanvas.json` at the top of the repository, it also checks
  [rules of your own](../reference/command-line.md#your-own-rules), such as "clients reach an API
  only through the gateway" or "no two services write one store".
- **`review`** compares every diagram in the repository with the same file at the base revision
  and writes Markdown: per diagram, what changed in the architecture and which findings the change
  brought in or settled. The base is read from the repository's own history with a Git library.
  No `git` program runs and nothing is fetched, so in CI fetch the base branch first.
- **`changes`** reads a [connected source](connected-sources.md#changes-for-a-pull-request) at the
  base revision and as it is in the folder, and says per diagram what is new in the source, no
  longer found in it or reads differently in it. It changes no diagram. Where no diagram is
  connected to a source it reads the source [on its own](../reference/command-line.md#with-no-diagram).

`check` and `review` exit `1` when a finding reaches `--fail-on`, which is `error` unless you say
otherwise. Every command exits `2` when its input was wrong and `3` when it could not finish. Add
`--json` for the same report as data.

| Also | Says |
| --- | --- |
| `inspect` | What the diagram describes: parts, boundaries and relations, in every view |
| `impact` | What a change to one part touches |
| `diff` | What changed between two versions of a diagram |
| `render` | The diagram as SVG |
| `discover` | What a repository holds, as a snapshot to [bring in](connected-sources.md#bring-in-a-snapshot) or compare |

[Command line](../reference/command-line.md) has every command and option, the report formats,
rules and waivers, exit codes and what the tool will not read.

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
reaches `fail-on`.

It then runs `changes` against the same base and adds a **Source changes** section to the same
summary: for every diagram [connected to a source](connected-sources.md), what the pull request
makes the source read differently, with the file each was read from.

It reads declarations, not one language. Compose files, OpenAPI and AsyncAPI documents and build
files are read on any stack, so a repository in Go, Python, TypeScript or anything else that keeps
one of them is read. A Spring Boot project is also read from its Java source.
[What is read](../reference/source-readers.md#what-is-read) says what each gives.

- What is read from source never fails the step. Only `review` and `fail-on` decide how it ends,
  even when the source could not be read.
- With nothing to look at, it is one line and not a section.
- It needs no setup beyond the diagram: a diagram that lists one connected source is matched to
  the repository it is kept in.
- It needs no diagram either. In a repository where none is connected to a source, the section
  says what the pull request adds or takes away between the parts of the system: which
  application now calls, publishes to, consumes from or depends on what, with the file each was
  read from. It is at most twelve lines, one line when nothing of that kind changed, and it ends
  by saying how to draw what was read.

| Input | Default | |
| --- | --- | --- |
| `version` | the tag the action is pinned to | The release whose tool to use, such as `v2.0.0` |
| `base` | the pull request's base commit | The revision to compare with |
| `repo` | `.` | The checked-out repository |
| `fail-on` | `error` | `error`, `warning`, `info` or `never` |
| `source-changes` | `true` | `false` leaves the **Source changes** section out |
| `source` | | Which connected source the repository is, by id or name, for a diagram that lists several |
| `cli-path` | | An already-built `draftcanvas.mjs` to use instead of downloading one |

- Use the `pull_request` event with read permissions. The action runs nothing from the repository
  under review, so a pull request from a fork is safe to review; it needs no secrets.
- The only thing that leaves the runner is the download of the release file. No diagram, finding or
  file from your repository is sent anywhere; the report stays in the job summary.
- Pin it to a release tag, or to a commit with `version` set, so the tool it runs cannot change
  under you.
