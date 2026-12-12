# The Library

The Library is every diagram you keep, shown as it looks, in one place. In a browser that is the
diagrams stored in it; in the desktop app, your project folders, recent files and Quick Drafts.

[Home](#home) shows only a few of them. To open the Library from Home, choose **Library** at the
top right in the desktop app, or **View all** in a browser. **Home**, at the Library's top left,
goes back.

Shortcuts use Mac keys. On Windows and Linux, use `Ctrl` for `⌘`.

## Where you are

The Library shows one place at a time, and the page is named for it: **Everything**, **Recent**, a
project, a collection. Under the name it says what that place holds, such as
`6 diagrams · Edited 27 days ago`. **Library** at the top goes back to **Everything**.

![A project's page in the desktop Library: its name and what it holds, one row of controls, and its diagrams.](../media/guides/library-project.png)

The sidebar lists the places:

- **Everything**, **Recent** (the last 14 days), **Pinned**, **Drafts** and **Archive**.
- The [smart views](#names-smart-places-and-duplicates) that hold something.
- Your [projects](#projects), each with how many diagrams it holds. A project shows its folders once
  you open it.
- Your collections.
- **Recently deleted**, while it holds something.

**Browse**, at the top of the sidebar, puts it away and brings it back; the Library remembers which
you chose. In a narrow window the sidebar opens over the page instead.

**New diagram** makes one where you are: in the project, and the folder, on screen. Anywhere else
it starts one the way Home does, a Quick Draft in the desktop app. A smart view, a collection,
**Pinned** and **Recent** are ways of looking at diagrams, so nothing is filed under them for you,
and nothing is made in **Archive** or **Recently deleted**. Hover the button to see where it goes.

**⋯** beside it holds what is done to the place itself: a project's or a collection's own actions,
**Clear recent**, and in a browser **Import…**, **Back up all diagrams** and **Restore from
backup…**.

## Find a diagram

Type in the search field to narrow the list as you type. It matches names and the shapes and words
inside each diagram, and each card says why it matched; a diagram found by something drawn in it
opens there.

Search looks where you are, and says so: **Find something in this project…** inside a project.
**Search everything** under the field widens it. Matches in **Archive** are counted under the list,
never mixed in. For results from every place at once, as a list with commands, press `⌘K`; see
[Search the library](keyboard-and-commands.md#search-the-library).

The rest of the row narrows, orders and shows:

- **Filter** narrows by when a diagram was last edited and, outside a project, by project. What
  narrows the list shows under the row, each with **×** to take it off.
- The order is beside it: **Last edited**, **Last opened** or **Name**. A search lists its best
  matches first, and **Recent** what was touched last.
- The two buttons at the end show diagrams as a gallery or as a list. Both show the same diagrams
  in the same order, with the same selection and menus. The list adds where each is and when it
  was edited.

A diagram nobody has drawn on yet says **Still a blank page**. A file that is no longer where it
was, and one that couldn't be read, say that instead of showing an empty frame.

The Library remembers where you were when you open a diagram and come back.

## Look without opening

Select a card and press `Space` for **Quick Look**: the whole diagram, larger, with where it is
kept and when it last changed. `←` and `→` move through the list, **Open** opens the diagram, and
`Space` or `Esc` closes Quick Look.

Quick Look also offers:

- **Versions**: the versions the diagram's history saved. See
  [From the Library](history.md#from-the-library).
- **Related**: other diagrams that name two or more of the same parts, or are connected to the same
  source, with the reason. The same name is not proof of the same thing, so a name too common to
  tell diagrams apart is left out, and **×** stops one being offered for this diagram.
- **Connections** (also **Show connections** in a card's menu): one diagram in the middle and what
  relates to it beside it, grouped by why: names the same parts, connected to the same source, in
  the same project. Choose one to put it in the middle; **Back** retraces, **Reset** returns to
  where you started, and **Back to the list** leaves. Choose the middle one to open it.

![Quick Look on the online store example: the whole diagram, its saved versions listed beside it with what each changed, and under its name a related diagram, Payments, which names two of the same parts.](../media/guides/library-quick-look.png)

## Keep it in order

Right-click a card, or choose its **⋯** button, for:

- **Pin**: keeps it in **Pinned**, and first among equals in search.
- **Archive**: takes it out of every list but **Archive** and the collections you put it in.
  Nothing is deleted; **Take out of Archive** brings it back.
- **Add to collection…**: a collection is a list of your own, and a diagram can be in several. A
  collection's **⋯** menu, or a right-click in the sidebar, renames or removes it. Removing a
  collection keeps its diagrams.
- **Rename…**, **Duplicate**, **Move to project…** and, in the desktop app, **Show in folder**.
- **Delete**: to Recently deleted; see [Delete and restore](#delete-and-restore).

To act on several diagrams, select the first, then `⇧`-click or `⌘`-click others, or press `⌘A`
for everything listed. The bar at the bottom pins, archives, adds them to a collection or deletes
them. `Esc` clears the selection. Each change says what it did and offers **Undo**.

Pins, the archive and collections are kept on this device, apart from your diagrams: a browser
backup carries them, and they never change a diagram or travel with one you share.

## Projects

The **+** beside **Projects** in the sidebar adds one: a folder in the desktop app (**Add
project…**), a new project in a browser. A project's page says what is known about it under its name: how many diagrams it
holds, when one was last edited and which sources they are connected to.

Two choices in a diagram's menu shape how the project is shown. Neither moves, renames or changes a
file.

- **Start here** makes it the diagram the project opens on: it is shown at the top of the project,
  larger, with **Open**. If it is moved away, the project says so and asks for another; nothing is
  guessed.
- **Use as cover** picks the drawing a project shows on Home; otherwise it shows the diagram it
  starts at, or its newest.

A project's **⋯** menu, also on a right-click of the project in the sidebar, holds what is done to
the project itself:

- **Pin project** keeps it first, in the sidebar and on Home.
- In a browser, **Rename project…** and **Delete project…**. Deleting a project keeps its
  diagrams, in no project.
- In the desktop app, **Refresh** and **Disconnect project…**. Disconnecting takes the folder off
  the list after asking; the folder and every diagram in it stay exactly where they are, and
  **Add project…** brings it back.

### Folders keep themselves in step

In the desktop app a project is a folder, and Draft Canvas follows it without being asked. A
diagram created, changed, renamed, moved or deleted in the folder by something else (a `git pull`,
a sync client, another editor) shows in the Library shortly after, and so does one changed while
the window was in the background. Only the project that changed is looked at again, only names and
dates are read to do it, and a diagram is read again only when it changed.

A folder that tells Draft Canvas nothing, such as some network and cloud drives, is looked at when
you open its project and when you come back to the window. **Refresh** looks now, for the rare
change that was missed.

The Library says something only when there is something to say:

- **Reading 12 more diagrams…** while a large project is read for the first time.
- **This folder can’t be reached right now** when a drive is unplugged or a folder can't be read.
  What was last known about it stays listed, with its pins and collections, until the folder is
  back; **Look again** tries at once. Nothing can be made there meanwhile.

Following a folder never writes to it. This is separate from
[connected sources](connected-sources.md), which compare a diagram with the code it draws.

## Names, smart places and duplicates

A diagram nobody named is called by what it draws, in grey: a title written on the canvas (a Text
heading, or a line starting with `#`), else its one flow's name, else its two most connected parts,
such as **Auth / Token endpoint**. One that draws nothing nameable is **Untitled draft** and the
day it was made. Quick Look offers the name with **Use this name** or **Dismiss**; using it names
the diagram in the Library and leaves the file as it is. A name someone gave always wins.

**Smart views** in the sidebar list diagrams by a rule. Each says its rule at the top, and only the
ones that hold something are listed:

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

**Recently deleted** shows at the foot of the sidebar (and on the web Home) only while something is
in it.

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
| `Esc` | Clear the selection, close the sidebar on a narrow window, then go back Home |

## Home

Home shows a few of the diagrams you worked on last (**Continue working**, pinned ones first) and
a few of your **Projects**. The Library holds all of them.

In the desktop app, Home is the headline with **Quick Draft** and one small shelf beneath it; with
nothing to come back to yet there is no shelf. A Quick Draft nothing has been drawn on waits behind
the diagrams that hold work, and only one is shown; none is ever deleted for it. **Add project…**
and **Clear recent** are also in `⌘K` on Home.

Draft Canvas can open on the diagram you had open last instead of Home: in the desktop app, choose
**Settings → General → When Draft Canvas opens**; in a browser, search Home for **Open the last
diagram when Draft Canvas starts**. A link or a file you open with Draft Canvas still comes first,
and if that diagram is gone it opens on Home and says so.
