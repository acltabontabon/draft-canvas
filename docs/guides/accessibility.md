# Accessibility

Use Draft Canvas with a keyboard, a screen reader, touch or a pen.

Shortcuts use Mac keys. On Windows and Linux, use `Ctrl` for `⌘` and `Alt` for `⌥`.

## Keyboard

`⌘K` runs any command, `?` lists shortcuts, and `Shift+F10` opens the context menu (the canvas menu
when nothing is selected). [Keyboard shortcuts](keyboard-and-commands.md) lists the rest.

The canvas is one `Tab` stop. `⌥` + arrow keys move the selection from shape to shape, and the
**Outline** reaches every connector. Finishing a shape's name, or closing a toolbar or panel from
the keyboard, puts focus back on the canvas. In **Appearance**, `←` and `→` switch tabs, and `Home`
and `End` jump to the first or last tab.

## Screen readers

**Outline** (`⌥O`) shows the view as a tree of shapes, boundaries and connectors, in step with the
canvas. Names, kinds, relationships and selection changes are announced. The **Flows** panel is a
tree too: arrows move between flows, and `→` and `←` open and close one onto its steps.

## Touch and pen

On a tablet or a touch-screen laptop with room for the editor, tap to select, press and hold for
the context menu, and pinch to zoom. **Undo** and **Redo** come to the canvas's bottom-left corner
with your first change. On touch screens, handles, buttons, menu rows and the canvas's corner
controls are at least 40 px. To draw with a pen or a finger, see [Sketching](sketching.md).

A window too small for the editor shows the read-only [viewer](viewing.md) instead. Its controls
are at least 40 px too, it follows the same themes and reduced-motion setting, and its details,
**Contents** and menu close with `Esc` and return focus to where it was.

## Pointers

With a mouse or a trackpad, the pointer over a diagram is Draft Canvas's own: an arrowhead with a
curved back, and a small mark beside it or in its place for what a press would do there.

| Over | The pointer |
| --- | --- |
| Empty canvas | The arrowhead |
| A shape, a connector, a caption, a bend | The arrowhead with a dot beside it: this can be picked up |
| A shape being moved | The arrowhead with a small card beside it: it is held |
| A shape's connection point | A ring with a short wire and an arrowhead leaving it; while you drag, the ring alone, filled where the connector would land |
| An edge or a corner of a selected shape | Two corners facing apart, along the way it resizes |
| The canvas with a shape tool in hand | A cross with a small card beside it |
| The canvas with the pencil, the eraser or **Make room** | A pencil, a ring, a cross with a gap at its centre |
| A diagram you are reading or presenting | Four corners that frame the view, and close on it while you drag |

Each is the size of a system pointer, dark with a light edge on a light canvas and light with a
dark edge on a dark one, so it reads on any canvas colour. None of them moves by itself.

Everything that is not the diagram keeps your system's pointer: text you are typing, menus,
panels, buttons, dialogs, Home and the Library. So does the canvas within a pointer's width of
the window's edge, where browsers show the system's.

A page's own pointer does not always follow the pointer size or colour set in your system. To
keep the system's pointer on the canvas too, turn off **Draft Canvas pointers on the canvas** in
**Appearance → Canvas** (in the desktop app, also **Settings → Canvas**). The choice is kept on
this device. Draft Canvas's pointers are also off on touch screens and while the system's
forced-colours (high contrast) mode is on.

## Contrast and motion

Shape outlines and connectors reach at least 3:1 contrast in both themes, and interface text 4.5:1.

With the system's reduce-motion setting on, camera moves jump instead of animating, and Outage notes
and connector traces drop their movement.
