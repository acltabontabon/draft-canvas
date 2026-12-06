# The Library

Every diagram you keep, as it looks, in one place: in a browser, the diagrams stored in it; in the
desktop app, your project folders, recent files and Quick Drafts.

Home shows a few of the diagrams you worked on last (**Continue working**, pinned ones first) and
a few of your **Projects**. The Library holds all of them.

In the desktop app, Home is the headline with **Quick Draft** and one small shelf beneath it, as
wide as what is on it; with nothing to come back to yet there is no shelf. **Library**, at the top
right beside the search, opens the Library, and **Home** at its top left goes back. Home fits one
screen in an ordinary window, shrinking its picture before your previews, and scrolls only in a
very small or zoomed one. A Quick Draft nothing has been drawn on waits behind the diagrams that
hold work, and only one is shown; none is ever deleted for it. **Add project…** is in the Library's
header, and **Clear recent** is in its **Recent** view; both are also in `⌘K` on Home.

In a browser, **View all** on Home opens the Library.

Draft Canvas can open on the diagram you had open last instead of Home: in the desktop app, choose
**Settings → General → When Draft Canvas opens**; in a browser, search Home for **Open the last
diagram when Draft Canvas starts**. A link or a file you open with Draft Canvas still comes first,
and if that diagram is gone it opens on Home and says so.

## Find a diagram

Type in **Find a diagram, a shape, a project** to narrow the list as you type. It matches names
and the shapes and words inside each diagram, and each card says why it matched. Matches in
**Archive** are counted under the list, never mixed in.

For results from every place at once, with shapes you can open directly, press `⌘K`; see
[Search the library](keyboard-and-commands.md#search-the-library).

- **Browse** shows the rail: **Everything**, **Recent** (the last 14 days), **Pinned**, **Drafts**,
  **Archive**, **Recently deleted** when it holds something, your projects and your collections. A project shows its folders once you open it.
- **Filter** shows choices for which projects and when a diagram was last edited, and the order:
  **Last edited**, **Last opened** or **Name**.
- The two buttons beside them show diagrams as a gallery or as a list.

The Library remembers where you were when you open a diagram and come back.

## Names, smart places and duplicates

A diagram nobody named is called by what it draws, in grey: a title written on the canvas (a Text
heading, or a line starting with `#`), else its one flow's name, else its two most connected parts,
such as **Auth / Token endpoint**. One that draws nothing nameable is **Untitled draft** and the
day it was made. Quick Look offers the name with **Use this name** or **Dismiss**; using it names
the diagram in the Library and leaves the file as it is. A name someone gave always wins.

**Smart** in the rail lists diagrams by a rule, each saying its rule at the top, and shows only
places that hold something:

| Place | Lists |
| --- | --- |
| Unfinished thoughts | Diagrams nobody has named yet, in no project |
| Architecture | Three or more parts and two or more connectors |
| Interactions | A flow or a sequence |
| Connected to code | One or more connected sources |
| Needs attention | Changes read from their sources waiting to be reviewed |
| From a while ago | Not opened or edited in 90 days |
| Duplicates | The same drawing kept more than once |

Until every diagram has been read, a place says how many are still to read. **Duplicates** says
whether two are copies of one diagram or draw the same under different names, and nothing there is
merged or deleted; **Not a duplicate** in a card's menu stops it being offered.

While searching or filtering, **Save as collection…** keeps the search as a collection that lists
whatever matches as diagrams change.

## Projects

A project's view starts with what is known about it: how many diagrams it holds, when one was last
edited and which sources they are connected to, said as facts. In the desktop app it says how many
have been found so far while a large folder is still being read.

- **Start here** in a diagram's menu makes it the one the project opens on: it is shown at the top
  of the project, larger, with **Open**. If it is moved away, the project says so and asks for
  another; nothing is guessed.
- **Use as cover** picks the drawing a project shows on Home; otherwise it shows the diagram it
  starts at, or its newest.
- **Pin project** keeps a project first, in the rail and on Home.

Choosing these never moves, renames or changes a file.

## Look without opening

Select a card and press `Space` for **Quick Look**: the whole diagram, larger, with where it is
kept and when it last changed. `←` and `→` move through the list, **Open** opens the diagram, and
`Space` or `Esc` closes Quick Look. **Versions** lists the versions its history saved; see
[From the Library](history.md#from-the-library).

Under **Related**, Quick Look lists other diagrams that name two or more of the same parts, or are
connected to the same source, and says which. The same name is not proof of the same thing, so a
name too common to tell diagrams apart is left out, and **×** stops one being offered for this
diagram.

**Connections** (in Quick Look, or **Show connections** in a card's menu) puts one diagram in the
middle and what relates to it beside it, grouped by why: names the same parts, connected to the same
source, in the same project. Choose one to put it in the middle; **Back** retraces, **Reset** returns
to where you started, and **Back to the list** leaves. Choose the middle one to open it.

## Keep it in order

Right-click a card, or choose its **⋯** button, for:

- **Pin** — keeps it in **Pinned**, and first among equals in search.
- **Archive** — takes it out of every list but **Archive** and the collections you put it in.
  Nothing is deleted; **Take out of Archive** brings it back.
- **Add to collection…** — a collection is a list of your own; a diagram can be in several.
  Right-click a collection in the rail to rename or remove it. Removing a collection keeps its
  diagrams.
- **Rename…**, **Duplicate**, **Move to project…** and, in the desktop app, **Show in folder**.
- **Delete** — to Recently deleted; see [Delete and restore](#delete-and-restore).

To act on several diagrams, select the first, then `⇧`-click or `⌘`-click others, or press `⌘A`
for everything listed. The bar at the bottom pins, archives, adds them to a collection or deletes them. `Esc`
clears the selection. Each change says what it did and offers **Undo**.

Pins, the archive and collections are kept on this device, apart from your diagrams: a browser
backup carries them, and they never change a diagram or travel with one you share.

## Delete and restore

**Delete** on a card, in the bar for several, or on Home's shelf moves a diagram to **Recently
deleted**, with **Undo**. Nothing asks first, because nothing is gone yet:

- A browser's diagrams and the desktop app's Quick Drafts wait there for 30 days, each with the
  date it goes for good. **Restore** puts one back where it was, with its pins and collections.
  **Delete now…** deletes it for good after asking. A diagram restored while it was being deleted
  elsewhere is kept; one already deleted for good elsewhere says so instead of coming back.
- In the desktop app, a project's file is yours: **Move to Trash…** asks first, with its path, and
  moves it to the system's Trash (the Recycle Bin on Windows). Move it out of the Trash into its
  folder again and the project shows it again.

**Recently deleted** shows in the rail (and on the web Home) only while something is in it.

A browser backup keeps what is in Recently deleted there after a restore. Versions of Draft Canvas
from before Recently deleted show a deleted browser diagram as an ordinary one, and don't show a
deleted Quick Draft; nothing is lost either way.

## Keys

| Key | Action |
| --- | --- |
| Arrow keys, `Home`, `End` | Move between cards |
| `Enter` | Open |
| `Space` | Quick Look |
| `⇧F10` or the context menu key | The card's actions |
| `⌘A` | Select everything listed |
| `/` | Find a diagram |
| `Esc` | Clear the selection, close the rail on a narrow window, then go back Home |
