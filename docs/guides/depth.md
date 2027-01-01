# Explain a system at different levels

Keep the overview small, and draw each part's detail in a view of its own, inside its Service or
Component.

Shortcuts use Mac keys. On Windows and Linux, use `Ctrl` for `⌘` and `Alt` for `⌥`.

![Shop overview: Customer, Shop and Payment provider.](../media/guides/depth-overview.png)

## Look inside a shape

1. Select a Service or Component and press `⌘↓`, or right-click → **Look inside**.
2. Draw its detail on the empty canvas.
3. Press `⌘↑` to go back out, or `Esc` with nothing selected. You come back to the view you left,
   panned and zoomed as it was, with the shape you were inside selected.

A view you step into is shown whole and never larger than it is drawn: a small one sits in the
middle at 100%. `⇧1` fits it to the window.

To draw a boundary as one shape without giving its contents a view of their own,
[collapse it](shapes-and-connectors.md#collapse-a-boundary).

Views nest three levels deep. A Port has no inside. A view exists only while it holds a shape:
deleting its last shape removes the view with its sketches and flows, and undo brings them back.

## Move between views

Once a shape has something inside it, **Depth** appears at the top left of the canvas. Click a
plane to go up, across to a sibling view, or down.

![The Depth control showing the overview above the current Shop view.](../media/guides/depth-map.png)

`⇧G` goes back to where you were and `⌥G` forward again, through every view you stepped into or out
of and every place you jumped to: a search result, a Checks or Open points row, a linked junction,
another drawing of a part. Each place is found as you left it.

After a jump to another view, a bar at the top left says where **Back** leads. Stepping in and out
shows no bar, since `⌘↑` is already the way back. Moving about is not an edit, so undo doesn't take
you back.

## Draw one thing in more than one view

Orders in the overview and Orders inside the Shop can be the same thing, drawn twice.

1. Select a Service, Data Store, Queue, Actor, Component or Artifact and run **Draw this in another
   view…** from `⌘K`, or right-click it once the diagram has a second view.
2. Go to the view where it should also appear. A bar at the top says what is in hand; `Esc` stops.
3. Click the canvas or a boundary where it goes, or press `Enter` to place it in the middle of the
   view. A click on a shape selects it, so you can look inside it on the way to a deeper view.

![Inside the Storefront, with a bar at the top saying Click to place Orders here and an outline under the pointer where it will go.](../media/guides/same-thing-placing.png)

Each drawing of a thing wears a small **=** in its bottom-left corner. A thing drawn once shows
nothing. The mark is the editor's, never part of an exported image.

![Orders placed inside the Storefront and selected: a small = in its bottom-left corner, and its toolbar saying Also drawn at the top level.](../media/guides/same-thing-mark.png)

- **Shared by every drawing.** The name, the shape and its kind, its technology, its instances, who
  looks after it and its links. Change one drawing and the others follow, in every view, as one
  undo step.
- **Each drawing's own.** Where it sits, its size and colour, its description, notes and
  connectors.
- **Go to the other drawing.** **Where else is this?** (`G`, the toolbar's **Also drawn** line,
  right-click or `⌘K`) goes there, or lists the views when there are several. `⇧G` comes back.
- **Give one drawing its own name.** Rename it and its toolbar says **Called "…" elsewhere**, with
  **Keep this name here** and **Use this name everywhere**. **Use the shared name** takes a kept
  name back.
- **Settle a disagreement.** If drawings come to differ some other way, such as two people editing
  at once, the toolbar says what differs and offers **Use this everywhere**.
- **Copy or move.** Copy and paste, or duplicate, makes a separate thing. Cut and paste moves the
  drawing and keeps what it is a drawing of.
- **Separate or delete.** **Make this its own thing** stops one drawing following the others.
  Deleting a drawing leaves the rest as they are. If the deleted drawing held what is inside the
  thing, another drawing takes it over; undo puts it back.
- **One inside.** A thing is taken apart in one place. **Look inside** on a drawing that holds
  nothing reads **Go to where it's detailed** and opens the drawing that does. `⇧G` returns to the
  drawing you came from.

[Checks](checking-a-diagram.md#in-the-editor) and agents read the drawings of one thing as one part.

## Set the view level

Run **View level…** from `⌘K`, or click the level chip in the canvas's bottom-right corner. A level
only shapes suggestions; it never blocks anything.

| Level | Shows |
| --- | --- |
| **System context** | People, this system and external systems |
| **Containers** | Apps, services and data stores |
| **Components** | Parts inside a container |
| **Nothing in particular** | No level-specific suggestions |

The view inside a shape is one level finer than the view outside it, unless you set its own.

## Present and export

- Looking inside a shape doesn't end a presentation. `⌘↑` goes out while presenting, and `⌘↓` steps
  back into the shape you last came out of, since nothing is selected then. The story waits where
  you left it and carries on from the same step when you return, by either key or by `⇧G`. A flow
  can also [go inside a shape](flows-and-presentation.md#go-inside-a-shape) as one of its steps.
- Inside a shape, an image export offers that view or **The whole canvas**.
- A `.draftcanvas` file holds every view. Copying or deleting a shape takes what is inside it along,
  and diagram size limits count across all views.
