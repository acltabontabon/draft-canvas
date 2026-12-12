# Connected sources

Connect a diagram to a folder of source on your own computer, such as a repository. Draft Canvas
reads it and lists what it holds: applications, stores, brokers, channels and the kinds of project
there are. You tick what you want drawn, and each shape cites the file and line it was read from.
When the source changes later, the diagram says so and you decide what happens.

What is read is declarations, on any stack: Docker Compose files, OpenAPI and AsyncAPI documents,
and build files. No programming language has to be one Draft Canvas knows. A Spring Boot project is
also read from its Java source, the one framework read that deeply.
[What is read](../reference/source-readers.md#what-is-read) says what each gives you.

Nothing is run, built, downloaded or uploaded, and nothing in the diagram changes unless you add or
apply it. Connecting a source is optional: a diagram that is never connected to one shows nothing
about sources anywhere.

## Connect a source

1. Run **Connect a source…** in `⌘K`, or right-click the canvas and choose it. The **Sources**
   panel opens in the corner of the canvas.
2. Choose **Connect a folder…** and pick the folder in the system's own dialog. The diagram lists
   it as a source, named after the folder. Nothing is read yet.
3. Choose **Read**. One line says how far it is (**Reading 14 of 120 files**), with **Cancel**.
   Reading changes nothing in the diagram.
4. Tick rows in the list of what was found, then choose **Add to the diagram**. The canvas shows
   what would be added before anything is written.
5. Choose **Add**.

![The Sources panel beside the online store example, listing a Spring Boot source: two applications, their modules marked inferred, and a Feign client marked not resolved.](../media/guides/sources-spring.png)

You can also drop a folder on the canvas, in a browser that can read folders. Where a browser
cannot, or the source is on another machine, [bring in a snapshot](#bring-in-a-snapshot).

Once a diagram lists a source, the canvas's bottom-left corner shows **1 source**. Click it, or run
**Sources** in `⌘K`, to open the panel again. `Esc` closes it.

Some folders are refused, and the panel says why: a whole disk, your home folder, iCloud Drive's
top folder, and a folder whose name begins with a dot or is never read (`node_modules`,
`secrets`). A project inside iCloud Drive can be a source.
[Connecting a folder](../reference/source-readers.md#connecting-a-folder) has the whole list, and
[What is read](../reference/source-readers.md#what-is-read) says what each kind of file is read
for: Docker Compose, OpenAPI, AsyncAPI and build files on any stack, and Spring Boot from its source.

### What was found

What was found is a tree under headings: **Applications**, **Stores**, **Brokers and channels**,
**Outside systems**, **Projects in the folder** and **Other**. Nothing is ticked for you.

The list opens on the overview: each application and how it is organised, where requests come in,
what it talks to, the channels and the stores. An application shows its modules; a module shows its
controllers and clients. The triangle before a row opens it, and **Show more** shows the rest of a
long list.

After its name, a row says what it is, such as **client · Feign · payments.internal** or
**store · PostgreSQL**. Three kinds of mark matter most:

- **inferred**: worked out from what is written, such as a store from the image a service runs.
  Open the row to see from what. A row with no such mark is written in a file that was read.
- **not resolved**, **more than one fits**, **only under a condition**: a name the reader could
  not settle to one thing.
- **Drawn**: a shape already cites it from this source. **Go to it** selects that shape.

The **i** at the end of a row shows why it is taken for what it is, and the file and line it was
read at. Under the list, one line says what was not read (**12 files were not read: 9 skipped, 3
not supported.**); open it for the files.

With the keyboard, the list is one stop for `Tab`: `↑` and `↓` move between rows, `→` opens a row,
`←` closes it, `Space` ticks, and `Enter` shows where a row was read.
[What was found](../reference/source-readers.md#what-was-found) has every label a row can carry.

### Add to the diagram

Tick what you want, then choose **Add to the diagram** at the foot of the panel. Nothing is written
yet. The canvas shows what would be added and where, and a bar says what it is: **2 shapes and 1
connector from Shop**.

![Two rows ticked in a Spring Boot source and asked for: payments-service and the store it depends on are drawn beside the online store example, marked From Shop, and a bar at the foot reads 2 shapes and 1 connector from Shop, with Cancel and Add.](../media/guides/sources-add-preview.png)

- **Add** adds them as one undo step. Shapes that were already there do not move.
- **Cancel**, or `Esc`, adds nothing and returns to the view you had.

**What is part of something goes inside it.** Tick an application with its modules and their
controllers and one shape is added to the view: the modules are inside it, and each module's
controllers, clients and components are inside the module. A part ticked later goes inside the
shape that already stands for what it is part of. Where that shape cannot hold a view of its own,
or the view would be more than three deep, the part is put beside it and a line over the bar says
so.

**Connectors** are added for a link between two things you ticked, or between one of them and a
shape already drawn from this source. A connector joins two shapes of one view. A link between
things in different views is drawn where the views meet, between the shapes that hold each.

Two more choices appear when the canvas selection makes them plain:

- **This is Orders**, with one row ticked and one shape selected that it could be. The shape gains
  the row's references. Nothing is drawn and nothing else about the shape changes.
- **Add inside Orders**, with one Service or Component selected and rows ticked that are parts of
  one thing. The preview opens inside that shape.

[Add to the diagram](../reference/source-readers.md#add-to-the-diagram) has the rules in full.

### Read again

After a read, the source's line says when and at what: **Read 3 minutes ago at a1b2c3d** names the
commit the folder was at, and **from the folder as it was** means no commit could be told. Neither
says the working tree was clean.

**Read again** compares with the read before, in one line such as **Since the last read: 2 new ·
1 no longer found · 3 not compared**. Each part is a filter on the list. **No longer found** is
said only when the file was read to its end without it, or is gone. A read you cancel is shown
until the next one and is not stored.

The **⋯** beside a source's name has the rest:

| Choose | Does |
| --- | --- |
| **Change what is read…** | Keeps the next read to one folder inside the source |
| **Export the last snapshot…** | Saves what the last read found as a file |
| **Import a snapshot…** | Takes a snapshot file of this same source as its last read |
| **Disconnect from this device…** | This device forgets the folder and what it read from it. The diagram keeps the source in its list, and every reference |
| **Remove from this diagram…** | Takes the source off the diagram's list, after saying how many references name it. They stay, and can still be read |

[A source in the panel](../reference/source-readers.md#a-source-in-the-panel) explains each status
line, such as **Not connected on this device**.

### Bring in a snapshot

Where a browser cannot read a folder, or the source is on another machine, read it from the command
line and bring in the file it wrote:

```bash
draftcanvas discover --repo . --output shop.discovery.json
```

Then choose **Import a snapshot…** in the Sources panel. The diagram lists it as a source under the
name in the snapshot. A source that came in this way has no folder here, so it is read again by
importing a newer snapshot of it. A snapshot belongs to the source it was read as: one made under
another name is another source.

[`discover`](../reference/command-line.md#discover) has the options, and
[What a snapshot says](../reference/source-readers.md#what-a-snapshot-says) has what the file
holds.

## Keep a diagram matched to its source

Once a diagram cites a source, Draft Canvas looks at that source again by itself and tells you
when what you drew and what the source reads have come apart. It never changes the diagram on its
own: every change waits for you.

### When it looks

- **Desktop, diagram open.** The folder is watched. A change is looked at once the folder is quiet,
  and not while a checkout, merge or rebase is part way through, so switching branches is one look.
- **Desktop, from Home.** Home looks at closed diagrams too, a few at a time and only while Home is
  on screen. A diagram's tile says **3 changes to review** without the diagram being opened. A
  branch you have not reviewed in that diagram is not compared: its tile says what was last known.
- **Browser.** There is no watcher. It looks when you come back to the tab, at most once a minute,
  and only while the browser still lets it read the folder.
- **Everywhere**, when a diagram with sources opens and when you come back to the window.

**Settings → Canvas → Watch connected sources** turns it off on this device.

### What it says

Only what changes something you drew:

- Something **new** is offered only where the diagram already shows that level: a new topic beside
  the application that consumes it, a new part beside parts already drawn inside the same thing. A
  diagram of five of a project's two hundred parts is not offered the rest.
- Something **no longer found** is said only of a file that was read to its end. A folder that is
  gone, a file that could not be read, or a read that stopped early is **could not be compared**,
  never a removal.
- A label or a technology that **reads differently** is offered only while the drawing still says
  what the source used to. A name you wrote yourself is never proposed against.
- A file that **moved** with its contents, or a type that kept its unique name, keeps its
  reference: the shape still reads as matched. When more than one place could be it, the reference
  is kept and the change says **may now be at one of 3 places**.

Formatting, comments and code inside a method change nothing a reader reports, so they say nothing.

The first complete reading checks every reference the diagram already has. A reference that was
already off says so then, and goes on saying so until it is fixed or kept.

### Review on the canvas

The Sources chip says **2 sources · 3 to review**. Click it, choose **Review changes from source**
in `⌘K`, or open the diagram from a Library tile that says **3 changes to review**. The canvas goes
to one change at a time.

![Reviewing a change on a diagram of an online store drawn from its source: a database that is new in the source, shipping-db, drawn as a ghost marked From source beside shipping, with the connector that would join them, and a bar at the foot with Existing, Proposed and Result, Later, Not relevant here and Apply.](../media/guides/sources-review.png)

**Existing**, **Proposed** and **Result** show the diagram as it is, what the source reads over it
(new shapes as ghosts, what is no longer found under a quiet wash, a new label beside the drawn
one), and the diagram as it would be. Then choose:

| Choose | Does | Kept |
| --- | --- | --- |
| **Apply** | Makes the change as one undo step. Undo brings the change back to review | In the diagram |
| **Keep as drawn** | Keeps that one thing the way you drew it. A name kept as drawn still hears about a new relationship or a new technology | In the diagram |
| **Not relevant here** | Leaves something new out of this diagram. It is listed in the Sources panel under **Left out of this diagram**, with **Bring back** | In the diagram |
| **Later** | Puts it off until it reads differently | On this device |

**Keep as drawn** and **Not relevant here** are written into the diagram, so whoever has the file
gets them, and only the diagram's owner can change them in a live session. What was reviewed stays
on this device.

Something uncertain (a pairing, a reader that changed version, a removal) is marked with **?** and
applied on its own, never with others. Before **Apply**, Draft Canvas looks at the source again. If
it changed in the meantime, nothing is changed and the change is shown as it is now.

What was reviewed is kept for each branch the folder has been on. On another branch at another
commit, nothing is compared until you choose **Compare on this branch**. Back on the first branch,
what was waiting there is waiting again. A branch made where you stand carries over what was
reviewed.

### The Evidence lens

**Evidence lens**, in the Sources panel and in `⌘K`, shows on the canvas what every shape and
connector cites and how each stands in what was last read. It is a view: it changes nothing, and
it is never saved, shared or exported.

![The Evidence lens over a diagram of an online store: a mark under each shape counts its references, a database that the source no longer has, shipping-db, is marked Not found, and a card lists the three places it cites and which of them are in the reading.](../media/guides/sources-evidence-lens.png)

Each drawing that cites a connected source gets a mark. A shape drawn by hand gets none.

| Mark | It means |
| --- | --- |
| **✓ 2 references** | A place it cites is in the reading, and nothing about it is waiting |
| **≠ Reads differently** | A name, a technology or a relationship reads differently in the source |
| **? Not found** | The source no longer has it, or it is not where it is cited |
| **– Not compared** | It could not be compared: a file was not read to its end, or nothing in the reading is at the places it cites |
| **… Not read yet** | Its source has no reading on this device, or is on a branch that is not compared |

Click a mark to list its references: each file and name, whether it was found, and what the change
waiting for it says. The bar sums the diagram up in one line. A drawing you kept as drawn says **kept as drawn** and lists what the source
reads differently about it; **Left out** lists what is new in the source and was left out of this
diagram. `Esc` deselects the drawing, then closes the lens.

### Changes for a pull request

```bash
draftcanvas changes --base origin/main --output changes.md
```

`changes` reads the repository at the base revision and as it is in the folder, sets the two
against every diagram connected to a source, and writes the same change records the review shows.
It changes no diagram. [`changes`](../reference/command-line.md#changes) has its options and an
example report.

The [GitHub Action](checking-a-diagram.md#as-a-github-action) runs it on every pull request, after
the review, and adds what it finds to the same job summary. It never fails a build.

Before any diagram is connected, `changes` reads the repository
[on its own](../reference/command-line.md#with-no-diagram): a few lines on what reads differently
between the parts of the system. Once a diagram here is connected, it is compared in place of that.

## Source references in a diagram

A shape or connector brought in from a source cites it: the file, the line and the name there,
which source it was, the commit if known, and which reader read it. Select the shape and choose
**1 reference** in its toolbar, or open **Details**. Each reference shows:

- the file and line, and the name there;
- the source's name. A reference written by hand or by an agent reads **no source named**;
- **read in source** or **inferred**, with why when it was inferred;
- what it was read at: a commit, or **the folder as it was**.

All of that is in the diagram, so it reads the same on a computer with no connection at all. With
the source connected on this device there is more:

- **Check now** holds this shape's references against the folder and says of each one: **still
  there**, **moved to line 48**, **no longer found** or **could not be read**. A name still in a
  file means the reference still points at something. It does not mean the relationship holds.
  Nothing it says is stored.
- **Open in editor**, in the desktop app, opens the file at that line in the editor chosen under
  **Settings → General → Open source files in**.

`draftcanvas check --repo` runs the same check on a whole diagram
([Evidence](../reference/command-line.md#evidence)), and
[What a reference shows](../reference/source-readers.md#what-a-reference-shows) has each line of
the card.

### Sharing them

Source references are file paths and names from your source. For a diagram that cites or lists a
source, one option appears wherever the diagram leaves the editor: **Include source references**.

| Where | What it covers | It starts |
| --- | --- | --- |
| [Starting a live session](collaborating.md#start-a-session) | What collaborators are sent. The owner can turn it on later, from then on | Off |
| [A share link](saving-and-sharing.md#share-a-diagram) | The diagram in the link | Off |
| [An editable picture](saving-and-sharing.md#export-a-file) | The diagram inside the PNG or SVG | Off |
| [Download for docs](diagrams-in-docs.md#on-the-web) | The `.draftcanvas` in the ZIP | Off |
| [An exported file](saving-and-sharing.md#export-a-file) | The `.draftcanvas` or `.dcenc` file you export | On |

What is made for other eyes leaves them out unless you ask. The file is your own copy and keeps
everything, as a backup, the diagram's history and what you publish of it to Git do. Choosing never
changes your own diagram.

Your own coding agent is a different kind of choice. An agent you
[connect to a project](connect-an-ai-agent.md) reads its diagrams whole, references included, and
may send what it reads to its AI provider. That is decided when you connect the agent and choose
its folders, not diagram by diagram. `read_diagram` gives it every reference's file, line, name,
commit, source and reader, and the diagram's list of sources by id and name. It never gets where a
source is on your machine, and nothing from the folder itself. To give an agent a diagram without references, export a copy with
**Include source references** off and let it read that copy. See
[Privacy and security](../reference/privacy.md#connected-sources) and
[Agent integration](../reference/agent-integration.md#security).

## Across sources

A system is often more than one repository. When a diagram is connected to two sources or more
and each has been read, **Across sources** sits at the top of the Sources panel, closed until you
open it. A candidate puts two things from two sources side by side, with the key both declare:

```text
orders-api calls payments-service
  same host payments.internal:8080
```

Open a row to see where each side says it and why the two were put side by side. Nothing is joined
until you confirm it.

![Across sources at the top of the Sources panel with two candidates to look at. The first is open: orders-api calls payments-service, same host, the files where each source says it, the reason they were put side by side, and Confirm, Not the same and Pick another.](../media/guides/sources-across.png)

- **Confirm** shows what it would add before anything is written: the two shapes where they are
  not drawn yet, and one connector between them. **Add** puts it in as one undo step. What is
  already drawn is reused, never drawn a second time.
- **Not the same** sets the candidate aside. Nothing in the diagram changes.
- **Pick another…** lists the other source's applications, for when the other end is something
  else than the one offered.

Decided rows move under **Decided**, with **Reconsider** to take a decision back. Decisions are
kept on this device, never in the diagram, and reading a source again keeps them.

A confirmed connector carries the references of both sides and is marked as one you confirmed. The
mark records your reading of two references. It does not make either stronger: a client is still a
declaration, not an observed call. Only you can make it, and it goes when the connector is
re-pointed, turned round or copied, or when its references change.

Two things are never offered as one because they share a name. When a candidate is offered, by
host and by broker, and every rule of deciding are in
[Across sources](../reference/source-readers.md#across-sources).

## What stays on this device

- **What was read** is kept on your device, never inside the diagram. The diagram lists each
  source by an id and a name, and nothing else: no path, address or revision.
- **A connection** belongs to this computer and this diagram. The same diagram opened elsewhere,
  or a copy of it, lists the same sources and reads **Not connected on this device**. In the
  desktop app a connection belongs to the file: renaming or moving it from inside Draft Canvas
  keeps its connections, and a copy made in Finder or Explorer has none.
- **Nothing outside the folder is read**, no link is followed, and dot files, version-control
  folders, downloaded code and files named for credentials are never opened.
- **Nothing runs Git** or any other program. A reference carries a commit only when it could be
  read from the repository's own files.

[What is never read or stored](../reference/source-readers.md#what-is-never-read-or-stored) has
the whole list, [What is known and what is not](../reference/source-readers.md#what-is-known-and-what-is-not)
says what a reading can and cannot claim, and [Limits](../reference/source-readers.md#limits) has
the sizes and counts.
