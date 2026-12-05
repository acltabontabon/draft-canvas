# Where you can edit, and the viewer

Draw where you have room to think. Read wherever you are.

Draft Canvas is drawn in a window with room for its tools. In a smaller one, and wherever a diagram
is read-only, it opens in the **viewer**: the same diagram, to look at, move about and understand,
with nothing that changes it.

## What decides

| Where | What you get |
| --- | --- |
| A desktop or laptop window with room for the editor | The editor |
| A large tablet, with a finger, a pen or a mouse | The editor, while the window has the room; the viewer when it does not (split view, a narrow window) |
| A phone, or any window too small | The viewer |
| A window you make narrower or shorter while editing | The viewer, once what you were doing has finished; the editor again when the window grows |
| A share link, a view-only place in a live session, a session that ended | The viewer, at any size |
| **View only**, chosen from `⌘K` | The viewer, until you press **Edit** |

Only the room in the window decides, never the kind of device: nothing looks at what browser or
model it is running on. A phone gets the viewer because its window is small, and a small window on
a desktop gets it for the same reason.

Home, the Library and projects work at every size. In a window too small to draw in, Home offers
no blank diagram to start; opening, importing and the example stay.

## The viewer

![A diagram in the viewer on a phone-sized window: one bar with the title and View only, the diagram to every edge, and a shape's details risen from the foot of the screen.](../media/guides/viewer-phone.png)

- **Move about.** Drag to pan, pinch or use the wheel to zoom. The pill in the corner zooms and
  fits the diagram to the window.
- **Read a shape.** Tap or click a shape or a connector for its name, technology, description and
  links, what it reaches and what reaches it, and the flows it is in. **Look inside** opens the
  level drawn inside a shape; a linked Junction offers **Go to where it continues**.
- **Go between levels.** **Contents** lists every level of the diagram and its shapes. Back and
  Forward retrace where you have been, as in the editor.
- **Follow a flow.** A diagram with flows offers its walkthrough at the foot of the viewer.
  `→`, `←` and `Space` step through it, and each step's connector is drawn by what it is, as it
  is when [presenting](flows-and-presentation.md#present). Where the window can be made the whole
  screen, the walkthrough's controls offer **Full screen** (`F`); leaving the viewer gives the
  screen back if the walkthrough took it.
- **Share and export.** The `⋯` menu holds **Share a read-only link…** and **Export…**, the same
  as the editor's. Nothing is uploaded: see [Saving and sharing](saving-and-sharing.md).

Your diagram is exactly as you left it. The viewer keeps the camera, the level you are in and what
is selected, so going back to the editor puts you where you were looking. Changes from a live
session keep arriving while you read, and a save that failed can still be retried or exported from
the viewer.

## What the editor needs

The editor is shown in a window of at least **713 × 500** CSS pixels with a mouse or trackpad, and
**733 × 546** when the primary pointer is a finger. Those are not round numbers because they are
measured from the editor itself:

| Part | Mouse or trackpad | Finger |
| --- | --- | --- |
| Toolbar | 46 high | 56 high |
| Status bar | 37 high | 49 high |
| Title and Back, beside the tools | 174 wide | 186 wide |
| Present and Share | 140 wide | 148 wide |
| The panel that edits a shape | 302 × 125 | 330 × 149 |
| A shape as first drawn | 176 × 68 | 176 × 68 |

**Width** is what the toolbar needs to show its essential tools on one row without paging: Select,
the Pencil, Text, Note and Boundary, then Service, Data Store and Queue, with the title on one side
and Present and Share on the other.

**Height** is the toolbar and status bar plus the least canvas worth editing on: room for one whole
editing task without panning. That is a shape with its panel above it and a second shape a
connector's length (96) below, with 24 clear around them: **417 high** with a mouse, **441** with a
finger. Controls are larger under a finger, so the same task needs a slightly larger window.

Once a window has become too small, the editor returns when it is **24** larger than the minimum in
both directions, so a window resting on the edge does not flip back and forth. A change is believed
after the size has held for a fifth of a second, so dragging a window's edge or turning a tablet
changes experience once.

Some things that follow:

- Zooming the browser gives the window fewer CSS pixels. A small laptop window zoomed to 150% can
  fall below the minimum and show the viewer; zooming out, or enlarging the window, brings the
  editor back.
- An on-screen keyboard is not a smaller window. The editor is not taken away because you began to type.
- A mouse does not make a small window editable, and touch does not make a large one view-only.
- The desktop app's window cannot be made smaller than 800 × 560, which is always enough.

## Editing on a phone

Editing on a phone was removed in 2.0. A phone's window has no room for the tools and the diagram
together, and the squeezed editor it used to show was not a good place to draw. Everything you
could read there you still can, more comfortably, and nothing about your diagrams changed: open
them in a larger window to edit.
