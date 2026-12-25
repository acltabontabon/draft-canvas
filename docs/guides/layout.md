# Laying out a diagram

Line shapes up as you draw, and hand the rest to three tools when a diagram gets crowded. From the
least change to the most: [Make room](#make-room) opens space, [Tidy up](#tidy-up) fixes what looks
untidy and keeps your layout, and [Arrange](#arrange) lays the view out again. Tidy up and Arrange
show a preview and change nothing until you apply it. [Lock position](#lock-position) keeps a
shape exactly where you put it through all of them.

Shortcuts use Mac keys. On Windows and Linux, use `Ctrl` for `⌘` and `Alt` for `⌥`.

## Line things up

Shapes snap as you drag them: to where a connector runs straight, to their neighbours' edges and
centres, and to equal gaps. The edges of one you resize, or draw by dragging, snap to the same
edges and centres, and its width and height to a neighbour's, shown measured on both. Hold `⌥` to
turn snapping off, and press `Esc` to take back a resize before you let go. With shapes selected,
the bar at the bottom offers **Align**, **Distribute** (three or more), **Same width** and **Same
height**.

## Make room

Run **Make room** from `⌘K`, then drag across or down: everything past where you pressed moves away,
or back. A boundary the line crosses stretches with what it holds. The drag is one undo step, and
`Esc` cancels it.

## Tidy up

**Tidy up** (`⌘K`, or right-click the canvas) keeps your layout and fixes only what looks untidy:

- It nudges a shape up to 32 pixels to straighten a small step in a connector.
- It re-attaches a connector drawn through a shape so it goes round.
- It clears words a shape, other words, another line or an arrowhead still crowds, after the
  drawing has [moved what it could](shapes-and-connectors.md#connect-shapes): further along their
  own line, or by re-routing an automatic connector or nudging a shape.

Pinned ends, bends you drew and [locked shapes](#lock-position) stay as they are. A caption it
can't clear is named in the bar, and Tidy up never calls the diagram tidy while one is left.

**Apply** (`Enter`) is one undo step; **Cancel** (`Esc`) changes nothing. **Tidy up selection**
touches only the selected shapes and their connectors.

## Arrange

**Arrange diagram** in `⌘K` lays the whole view out again, so expect shapes to move. It is
**Rearrange layout** on right-click and **Arrange Diagram** in the desktop menu bar.

Its preview is one card. The top row counts the shapes that move and the connector crossings before
and after, beside **Cancel** and **Apply**. **Result**, **Before** and **Moves** compare the
layouts; **Moves** draws a trail from each shape's old place to its new one.

The row under it asks for the layout another way, and the preview is worked out again:

- **Across →** or **Down ↓** sets the reading direction.
- With flows, **Follow** (or **Arrange around a flow…** in `⌘K`) lays one flow out in a straight
  line and the rest around it.
- **Spacing** is **Snug**, **Standard** or **Roomy**.

`⌘K` also opens the preview already set one way: **Arrange left to right**, **Arrange top down**,
**Arrange with more room** and **Arrange snug**.

![The Arrange preview following the Order dinner flow across the page with Standard spacing: its steps in one line and the rest around it. The card's top row counts 14 shapes moved and offers Result, Before or Moves beside Cancel and Apply; the row under it has Across or Down, Follow and Spacing.](../media/guides/arrange-follow-flow.png)

**Apply** is one undo step; **Cancel** returns the view to where it was. **Rearrange selection**
lays out only the selected shapes.

**Check layout** in `⌘K` finds names, captions (cut short or crowded), boundaries and spacing that
read badly, and opens Arrange's preview with the fixes marked.

On a large diagram, Tidy up and Arrange run in the background with a **Cancel**. If the preview
says "Stopped early on a large diagram", apply what it found and run it again.

## Lock position

Once a shape is where it belongs, lock it: select it and click the padlock in its options, or
choose **Lock position** on right-click or in `⌘K`. It then stays exactly where it is and as big as
it is. Dragging, resizing, the arrow keys, Align, Distribute, Same width, Make room, Arrange, Tidy
up, a collaborator and your agent all leave it alone and work around it. **Unlock position** frees
it; nothing moves when you lock or unlock.

![A locked Orders Service, selected: a small padlock on its corner, no handles to resize it by, and the lock pressed among its options.](../media/guides/lock-position.png)

Everything else about it stays open: rename it, change what it is built with, restyle it, connect
to it, look inside it, delete it. A longer name no longer grows the box; unlock it, or use the
room it has.

- **Seeing the lock.** A locked shape looks like any other until you point at it or select it, when
  a small padlock shows on its corner. Try to move one and it says **Position locked**, with
  **Unlock** beside it.
- **Several shapes.** **Lock positions** locks the free ones in a selection and **Unlock
  positions** frees the locked ones. Dragging the selection moves only the free shapes.
- **Align and Distribute.** **Align** lines the others up on a locked shape instead of on the whole
  selection, and **Distribute** spaces them between the locked ones. If two locked shapes are on
  different lines, or there is no room between them, nothing moves and it says why.
- **Boundaries.** A locked boundary keeps its frame; what is inside still moves freely unless you
  lock that too, and dragging a boundary leaves a locked shape inside it where it is. Arrange and
  Tidy up go further: a locked boundary keeps everything inside it in place, and a locked shape
  keeps its boundary.
- **Copies and files.** A copy starts unlocked. The lock is saved with the diagram, belongs to that
  one drawing of a part, and never appears in a presentation, the viewer or an export.
