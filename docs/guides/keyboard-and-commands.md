# Keyboard shortcuts and the command palette

Draw, move around and edit from the keyboard, and find any command in the command palette.

Shortcuts use Mac keys. On Windows and Linux, use `Ctrl` for `⌘` and `Alt` for `⌥`.

In the app, `?` lists every shortcut and `⌘K` opens the command palette; both are also in the **?**
help menu. The keys below are the built-in ones: you can [choose your own](#keys-of-your-own). Single keys work when the canvas has focus (`Tab` from the toolbar), not in text fields
or dialogs.

## Add shapes

| Key | Adds | Key | Adds |
| --- | --- | --- | --- |
| `S` | Service | `N` | Note |
| `D` | Data Store | `C` | Code |
| `Q` | Queue | `T` | Text |
| `A` | Actor | `B` | Boundary |
| `M` | Component | `J` | Junction |
| `L` | [Sequence](sequence-diagrams.md) | | |

The shape appears under the pointer, ready to name; **Connect to…** in `⌘K` connects it. Over a
sequence, `S` `D` `Q` `A` `M` add a participant of that kind instead. For any other shape or a
technology, press `Enter` on **Shapes** at the end of the toolbar, type its name (`kafka`), and
press `Enter` to put it down.

`Tab` accepts the faint next-shape suggestion and `Esc` waves it away. `]` / `[` cycle through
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
| Hold `⌥` while dragging or resizing | Turn off [snapping](shapes-and-connectors.md#line-things-up) |
| Hold `Shift` and rest on a shape | Light up everything its data comes from and feeds |
| `⇧1` | Fit the diagram in view |
| `⌘+` / `⌘−` / `⌘0` | Zoom in / out / to 100%; the percentage in the canvas's bottom-right corner opens a slider, presets and fit |
| `Space` + drag | Pan (scrolling also pans) |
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
| `⌘G` / `⌘⇧G` | Group into a boundary / ungroup |
| `⌘B` / `⌘I` | Bold / italic on the selected Text |
| `⌘⌥F` (`Ctrl+H`) | Find and replace across every room |
| `Shift+F10` or Menu key | Context menu for the selection; with nothing selected, the canvas menu |
| `F` | Flows panel |
| `I` | Add an open point to the selection |
| `⌘⇧E` or `⌘E` | Export |

| While editing | New line | Finish | `Esc` |
| --- | --- | --- | --- |
| A shape's name | `Shift+Enter` | `Enter` | Restores the old name |
| Note, Text or Code | `Enter` | `⌘Enter` | Keeps your text |

Text also has [Markdown and format shortcuts](shapes-and-connectors.md#write-rich-text); `⌘K` there
inserts a link.

## Command palette

Press `⌘K`, type part of a command or name, then press `Enter`. It runs editor actions, jumps to
named shapes, connectors and flows in any room, and inserts
[starters](getting-started.md#start-from-a-starter) once the gallery is loaded. With shapes selected,
it also aligns, distributes and matches sizes.

Every right-click menu on a diagram you can edit ends with **More…**, which opens the palette on
everything that applies to what you right-clicked, including the steps a menu leaves out, such as
**Connect to…**. `Esc` steps out to the whole palette. On the empty canvas, **More…** is the same as
`⌘K`.

![The command palette finding Add Queue.](../media/guides/command-palette.png)

Before you type, it lists a few things to do next from where you are: the shapes to start with on
an empty view, what a selected shape or connector can do, and what a drawn view offers, with the
commands you ran last under **Recent**. **Show all commands** lists everything that applies, and
`Esc` steps back to the short list. Typing always searches everything.

![The command palette before anything is typed, offering shapes to add and what the view can do.](../media/guides/command-palette-suggestions.png)

Search by the words you would say. `kafka` finds **Add Queue** and a Queue that is Apache Kafka,
`postgres` a Data Store that is PostgreSQL, `cleanup` **Tidy up** and `layout` **Arrange diagram**.
A row found by another word says which one. Capitals, accents and punctuation make no difference,
and a single slip in a longer word (`arrnage`) is forgiven when nothing else matches.

What a search finds is listed under **Commands**, **In this view**, **In other views**, **Flows**
and **Other diagrams**, with the best match first. A shape says what it is and what it is built
with, and one in another view says where. The line under the list says what the highlighted
command does.

`↑` and `↓` move through the list, `Page Up` and `Page Down` a screenful at a time, and `Home` and
`End` go to its ends while the search box is empty.

With one Service, Data Store, Queue, Actor, Component or Artifact selected, **Draw this in another
view…** draws the same thing in a second view. Once it is drawn again, **Where else is this?** goes
to its other drawings and **Make this its own thing** separates one. While it is in hand, `Enter`
places it in the middle of the view and `Esc` puts it away. See
[Draw one thing in more than one view](depth.md#draw-one-thing-in-more-than-one-view).

Once such a shape is connected, **What does this reach?**, **What reaches this?** and **What's
around this?** light the answer on the canvas until you press `Esc`, and **Which flows include
this?** shows the flow it is in. The shape's toolbar says the same in one line when there is more
than its own arrows show. See
[Ask about one shape](checking-a-diagram.md#ask-about-one-shape).

**Connect a source…** opens the Sources panel to connect a folder of source or bring in a
snapshot. **Sources** opens it again once the diagram lists one. In its list, `↑` and `↓` move
between rows, `→` and `←` open and close one, `Space` ticks and `Enter` shows where a row was read.
`Esc` closes the panel; while a preview of what would be added is on the canvas, `Enter` adds it
and `Esc` cancels. See
[Connected sources](connected-sources.md#connect-a-source).

**About Draft Canvas** says which version is installed and links to the website, the
documentation and the source. **What's new in Draft Canvas** and **Release history** open its
other two sections: what the installed release added, and every release with its notes, which you
can search. In the history, `↑` and `↓` move between releases and `Enter` opens one; `Alt` `←`
goes back from a release to where you were. `Esc` clears a search, then closes About. It all ships
with the app, so it reads the same offline.

## Keys of your own

Any command in the palette can have a key you choose, including the ones that come without one,
such as **Tidy up** or **Align left**.

1. Press `⌘K` and highlight the command.
2. Press `Tab`, or click the keys at the end of its row.
3. Press the keys you want. The row shows them, and they work as soon as you close the palette.

![The command palette recording a key for Tidy up.](../media/guides/keys-recording.png)

A key is a single press: a letter or digit alone, or with `⌘`, `⌥` and `Shift` in any combination.
If another command already has the key, the palette says which one, and `Enter` gives the key to the
new command instead. The other command is left without a key until you give it one. While
recording, `Esc` cancels and `Backspace` puts the built-in key back.

Giving a command a new key moves it: its built-in key stops working. A few keys stay as they are
and cannot be given away: `Enter`, `Esc`, `Tab`, `Space`, the arrows and `Backspace`; copy, cut,
paste, undo, redo and select all; zoom; `⌘K` and `?`; and the keys the browser or the system keeps,
such as `⌘W` and `⌘S`. A command that lives on one of those keeps it and gains yours beside it.

`?` lists the keys you chose first, under **Your keys**, each with **Reset**, and **Reset all** to
put every key back. You can also click any key in that list and press a new one.

![The shortcuts sheet with the keys you chose listed first.](../media/guides/keys-yours.png)

Your keys are kept on this device, like your theme. They are not saved in a diagram, and they are
off while you present.

## Search the library

On Home and in your diagrams, `⌘K` (`Ctrl+K` on Windows and Linux) or the search button opens the
library's search. It finds diagrams by their names, the shapes, flows and connector words inside
them, projects, and a few commands such as **New Quick Draft**. Each result says why it is there,
for example **Name in Checkout saga · inside Orders**. Choose a shape and its diagram opens on it, in
the view it is drawn in, selected. Choose a flow and it opens in the **Flows** panel, in its view,
without playing.

In a diagram, `⌘K` also lists matches in **Other diagrams**. Opening one leaves **Back to …** at the
bottom left, to return to the diagram you came from, until you open another diagram.

Diagrams are read for search in the background on Home and in your diagrams, never while one is
open. Until every diagram has been read, the search says how many it could look into.

## Keys in other guides

| Keys for | Guide |
| --- | --- |
| The Pencil (`P`) and its tools | [Sketching](sketching.md) |
| Presenting (`⌘Enter`), and your notes while presenting (`N`) | [Flows and presenting](flows-and-presentation.md#present) |
| Sequences | [Sequence diagrams](sequence-diagrams.md#keyboard) |
| The timeline | [Diagram history](history.md#the-timeline) |
| Files and windows in the desktop app | [Desktop app](desktop.md#keyboard) |
