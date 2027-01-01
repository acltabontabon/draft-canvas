# Keyboard shortcuts and the command palette

Draw, move around and edit from the keyboard, and find any command in the command palette.

Shortcuts use Mac keys. On Windows and Linux, use `Ctrl` for `⌘` and `Alt` for `⌥`.

In the app, `?` lists every shortcut and `⌘K` opens the command palette; both are also in the **?**
help menu. The keys below are the built-in ones, and you can [choose your own](#keys-of-your-own).
Single keys work when the canvas has focus (`Tab` from the toolbar), not in text fields or dialogs.

## Add shapes

| Key | Adds | Key | Adds |
| --- | --- | --- | --- |
| `S` | Service | `N` | Note |
| `D` | Data Store | `C` | Code |
| `Q` | Queue | `T` | Text |
| `A` | Actor | `B` | Boundary |
| `M` | Component | `J` | Junction |
| `L` | [Sequence](sequence-diagrams.md) | | |

The shape appears under the pointer, ready to name. Press another key without moving the pointer and
the next shape goes beside the last; **Connect to…** in `⌘K` connects them. Over a sequence, `S`
`D` `Q` `A` `M` add a participant of that kind instead. For any other shape or a technology, press
`Enter` on **Shapes** at the end of the toolbar, type its name (`kafka`), and press `Enter` to put it
down.

`Tab` accepts the faint next-shape suggestion and `Esc` waves it away. `]` and `[` cycle through
others, or pick the next shape when none shows. To stop suggestions, run **Turn off next-shape
suggestions** from `⌘K`, or use the switch on the **Canvas** tab of
[Appearance](shapes-and-connectors.md#appearance).

## Move around

| Key | Action |
| --- | --- |
| `⌥` + arrow | Select the nearest shape in that direction |
| `⌥⇧→` / `⌥⇧←` | Follow an outgoing / incoming connector |
| `G` | Go where the selected [linked junction](shapes-and-connectors.md#linked-junctions) continues, or where else a shape [drawn in more than one view](depth.md#draw-one-thing-in-more-than-one-view) is; with several places, list them |
| `⇧G` / `⌥G` | Back to where you were / forward again: every view you stepped into or out of, and every place you jumped to, as you left it |
| Arrow / `Shift` + arrow | Nudge the selection 1 / 10 units |
| Hold `⌥` while dragging or resizing | Turn off [snapping](layout.md#line-things-up) |
| Hold `Shift` and rest on a shape | Light up everything its data comes from and feeds |
| `⇧1` | Fit the diagram in view |
| `⌘+` / `⌘−` / `⌘0` | Zoom in / out / to 100%; the percentage in the canvas's bottom-right corner opens a slider, presets and **Fit to view** |
| `Space` + drag | Pan (scrolling also pans); **Back to the drawing** shows once you have scrolled away from all of it |
| `⌘↓` / `⌘↑` | [Look inside](depth.md) the selected shape / back out, to the view you left; `⌘↓` also steps into a selected sequence |
| `⌥O` | Outline: arrows move and expand, `Enter` edits, `Esc` closes |

## Edit

| Key | Action |
| --- | --- |
| `Enter` or `F2` | Edit the selected shape's or connector's text; `F2` with nothing selected renames the diagram |
| `Esc` | Step back: editing, a popover, a next-shape suggestion, the selection, then out of a shape |
| `⌘Z` / `⌘⇧Z` or `⌘Y` | Undo / redo |
| `⌘C` / `⌘X` / `⌘V` | Copy / cut / paste, also between diagrams |
| `⌘D` | Duplicate |
| `Delete` / `Backspace` | Delete |
| `⌥⌫` | Delete and join the connectors through it (`Client → Gateway → API` leaves `Client → API`) |
| `⇧S` `⇧D` `⇧Q` `⇧A` `⇧M` | Turn the selection into a Service, Data Store, Queue, Actor or Component |
| `⌘A` | Select all shapes |
| `⌘G` / `⌘⇧G` | Group into a boundary, ready to name / ungroup |
| `⌘B` / `⌘I` | Bold / italic on the selected Text |
| `⌘⌥F` (`Ctrl+H`) | Find and replace across every view. `Enter` in **Find** goes on to what replaces it |
| `Shift+F10` or Menu key | Context menu for the selection; with nothing selected, the canvas menu |
| `F` | Flows panel |
| `I` | Add an open point to the selection |
| `⌘⇧E` or `⌘E` | Export |

| While editing | New line | Finish | `Esc` |
| --- | --- | --- | --- |
| A shape's name | `Shift+Enter` | `Enter` | Restores the old name |
| Note, Text or Code | `Enter` | `⌘Enter` | Keeps your text |

While you edit on the canvas, `⌘+`, `⌘−` and `⌘0` still zoom it, and `⌘D`, `⌘G` and `⌘⇧G` finish the
name before they act.

On a touch screen, **Undo** and **Redo** are in the canvas's bottom-left corner. On a keyboard for
another script, such as Greek or Cyrillic, a letter key is the one in the same place on a Latin one.

Text also has [Markdown and format shortcuts](shapes-and-connectors.md#write-rich-text); `⌘K` there
inserts a link.

## Command palette

Press `⌘K`, type part of a command or a name, then press `Enter`. The palette runs editor actions,
jumps to named shapes, connectors and flows in any view, and inserts
[starters](getting-started.md#start-from-a-starter) once the gallery is loaded.

![The command palette finding Add Queue.](../media/guides/command-palette.png)

**Before you type**, it lists a few things to do next from where you are: the shapes to start with
on an empty view, what a selected shape or connector can do, and what a drawn view offers, with the
commands you ran last under **Recent**. **Show all commands** lists everything that applies, and
`Esc` steps back to the short list.

![The command palette before anything is typed, offering shapes to add and what the view can do.](../media/guides/command-palette-suggestions.png)

**Search by the words you would say.** `kafka` finds **Add Queue** and a Queue that is Apache
Kafka, `postgres` a Data Store that is PostgreSQL, `cleanup` **Tidy up** and `layout` **Arrange
diagram**. A row found by another word says which one. Capitals, accents and punctuation make no
difference, and a single slip in a longer word (`arrnage`) is forgiven when nothing else matches.

Results are listed under **Commands**, **In this view**, **In other views**, **Flows** and **Other
diagrams**, with the best match first. A shape says what it is and what it is built with, and one
in another view says where. The line under the list says what the highlighted command does.

`↑` and `↓` move through the list, `Page Up` and `Page Down` a screenful at a time, and `Home` and
`End` go to its ends while the search box is empty.

**From a right-click.** Every right-click menu on a diagram you can edit ends with **More…**, which
opens the palette on everything that applies to what you right-clicked, including what the menu
leaves out, such as **Connect to…**, **Copy**, **Bring to front** and **Attach code**. `Esc` steps out to the whole palette. On the empty canvas,
**More…** is the same as `⌘K`.

A few commands worth knowing, each explained in its own guide:

| With | The palette offers | See |
| --- | --- | --- |
| Shapes selected | Align, distribute and match sizes; **Tidy up selection**; **Lock position** | [Line things up](layout.md#line-things-up) |
| One Service, Data Store, Queue, Actor, Component or Artifact | **Draw this in another view…**, then **Where else is this?** and **Make this its own thing** | [Draw one thing in more than one view](depth.md#draw-one-thing-in-more-than-one-view) |
| Shapes or connectors selected | **Colour…**, one colour for all of them, picked by name | [Appearance](shapes-and-connectors.md#appearance) |
| Shapes or boundaries selected | **Put in boundary…**, **Take out of …**, **Fit to contents**, **Collapse** | [Boundaries inside boundaries](shapes-and-connectors.md#boundaries-inside-boundaries) |
| Shapes or boundaries selected | **Classify…**, then **Show classifications** and **Edit classifications…** | [Classifications](shapes-and-connectors.md#classifications) |
| A database, or a connector to one | **Add connection pooler**, **Add CDC connector**, **Insert connection pooler** | [Databases](shapes-and-connectors.md#databases-poolers-and-change-data-capture) |
| A service, once the view has a topic or a queue | **Publish to…** and **Consume from…** | [To a topic in a cluster](shapes-and-connectors.md#to-a-topic-in-a-cluster) |
| A connected shape | **What does this reach?**, **What reaches this?**, **What's around this?** and **Which flows include this?**, lit on the canvas until `Esc` | [Ask about one shape](checking-a-diagram.md#ask-about-one-shape) |
| Any diagram | **Connect a source…**, and **Sources** once the diagram lists one | [Connected sources](connected-sources.md#connect-a-source) |
| Any diagram | **View only**, to read without editing until you press **Edit** | [Where you can edit](viewing.md) |

**About Draft Canvas** says which version is installed and links to the website, the documentation
and the source. **What's new in Draft Canvas** and **Release history** open its other two sections:
what the installed release added, and every release with its notes, which you can search. In the
history, `↑` and `↓` move between releases, `Enter` opens one and `⌥←` goes back; `Esc` clears
a search, then closes About. It all ships with the app, so it reads the same offline.

## Keys of your own

Any command in the palette can have a key you choose, including the ones that come without one,
such as **Tidy up** or **Align left**.

1. Press `⌘K` and highlight the command.
2. Press `Tab`, or click the keys at the end of its row.
3. Press the keys you want. The row shows them, and they work as soon as you close the palette.

![The command palette recording a key for Tidy up.](../media/guides/keys-recording.png)

A key is a single press: a letter or digit alone, or with `⌘`, `⌥` and `Shift` in any combination.
While recording, `Esc` cancels and `Backspace` puts the built-in key back.

- **A key another command has.** The palette says which one, and `Enter` gives the key to the new
  command. The other is left without a key until you give it one.
- **A command's built-in key.** Giving a command a new key moves it: the built-in key stops
  working.
- **Keys that stay as they are.** `Enter`, `Esc`, `Tab`, `Space`, the arrows and `Backspace`; copy,
  cut, paste, undo, redo and select all; zoom; `⌘K` and `?`; `[`, `]` and `G`; and the keys the
  browser or the system keeps, such as `⌘W` and `⌘S`. A command that lives on one of those keeps it
  and gains yours beside it.

`?` lists the keys you chose first, under **Your keys**, each with **Reset**, and **Reset all** to
put every key back. You can also click any key in that list and press a new one.

![The shortcuts sheet with the keys you chose listed first.](../media/guides/keys-yours.png)

You can choose up to 40 keys. They are kept on this device, like your theme, never saved in a
diagram, and they are off while you present.

## Search the library

On Home and in the Library, `⌘K` or the search button opens the library's search. It finds diagrams
by their names and by the shapes, flows and connector words inside them, and it finds projects and
a few commands such as **New Quick Draft**. Each result says why it is there, for example **Name in
Checkout saga · inside Orders**.

- Choose a shape and its diagram opens on it, in the view it is drawn in, selected.
- Choose a flow and it opens in the **Flows** panel, in its view, without playing.

In a diagram, `⌘K` also lists matches in **Other diagrams**. Opening one leaves **Back to …** at the
bottom left, to return to the diagram you came from, until you open another diagram.

Diagrams are read for search in the background on Home and in the Library, never while one is open.
Until every diagram has been read, the search says how many it could look into.

## Keys in other guides

| Keys for | Guide |
| --- | --- |
| The Pencil (`P`) and its tools | [Sketching](sketching.md) |
| Presenting (`⌘Enter`), and your notes while presenting (`N`) | [Flows and presenting](flows-and-presentation.md#present) |
| Sequences | [Sequence diagrams](sequence-diagrams.md#keyboard) |
| The timeline | [Diagram history](history.md#the-timeline) |
| The Library | [The Library](library.md) |
| Files and windows in the desktop app | [Desktop app](desktop.md#keyboard) |
