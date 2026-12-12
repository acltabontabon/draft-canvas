# Checking a diagram

Draft Canvas checks a diagram by reading it. In the editor, **Checks** lists what the drawing
itself says is unfinished or loops back on itself, and a selected shape says what it reaches. The
`draftcanvas` command line reads the same diagram the same way, outside the app.

Nothing here changes a diagram, none of it asks a model, and none of it passes or fails anything:
what it finds is for you to read and decide on.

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
Whether the files a shape cites are still there is read against its
[connected source](connected-sources.md#source-references-in-a-diagram), with **Check now** and the
[Evidence lens](connected-sources.md#the-evidence-lens).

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

## From the command line

`draftcanvas` is a command-line tool that reads `.draftcanvas` files with the same code the editor
uses and tells you what it finds. It never changes a diagram, has no network code and runs no
other program. It is one file that runs on Node 20 or later, attached to each release:
[Get it](../reference/command-line.md#get-it) has the download and how to verify it.

```bash
draftcanvas inspect orders.draftcanvas
draftcanvas impact orders.draftcanvas "Orders API"
draftcanvas diff before.draftcanvas after.draftcanvas
```

| Command | Says |
| --- | --- |
| `inspect` | What the diagram describes: parts, boundaries and relations, in every view |
| `impact` | What a change to one part touches, as [Ask about one shape](#ask-about-one-shape) does |
| `diff` | What changed between two versions of a diagram, in its own terms, and which findings came or went with it |
| `render` | The diagram as SVG |
| `discover` | What a repository holds, as a snapshot to [bring in](connected-sources.md#bring-in-a-snapshot) or compare |

Add `--json` for the same report as data. [Command line](../reference/command-line.md) has every
command and option, the report formats, exit codes and what the tool will not read.
