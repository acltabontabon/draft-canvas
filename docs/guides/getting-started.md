# Getting started

Draw a small diagram, present it and share it, in the [web app](https://app.draftcanvas.dev/) or the
[desktop app](desktop.md). There is no account to make.

Shortcuts use Mac keys. On Windows and Linux, use `Ctrl` for `⌘`.

## Start a diagram

On Home, choose **Quick Draft**. On the blank canvas, double-click (long-press on a touch screen) to
choose a first shape, or point at the canvas and press `S`, `D` or `Q` for a Service, Data Store or
Queue. Clicking one of those keys where the canvas shows them does the same.

To look at a finished diagram first, choose **Try an example**. It opens a small online store,
yours to edit, with a view [inside](depth.md) one of its applications and a
[walkthrough](flows-and-presentation.md#go-inside-a-shape) that goes in there and comes back out.
**Play explanation** presents it.

The web app saves in your browser as you draw; in the desktop app, `⌘S` saves a file. `⌘K` finds
any command and `?` lists the shortcuts.

The editor needs a desktop, laptop or tablet-sized window. A smaller one opens diagrams in the
read-only viewer: see [Where you can edit](viewing.md).

![The blank canvas with drawing hints and the starters gallery.](../media/guides/empty-canvas.png)

## Draw Service → Queue → Worker

1. Point at the canvas and press `S`. Type `Orders API`, then `Enter`.
2. Drag from a dot on the service's edge into empty space and choose **Queue**. Name it `orders`.
3. A moment after you select the queue, a faint Worker suggestion appears beside it. Press `Tab`
   to accept it, then `Enter` to name it `Fulfilment worker`. If no suggestion shows, press `]`.

Connectors label themselves; click one to change it.
[See the result.](../media/guides/service-queue-worker.png)

## Add a note

Right-click the queue and choose **Attach note**. Type, then click the canvas to keep it (`Esc`
throws it away). Rest the pointer on the queue to read the note; click the paperclip tab, then the
chip, to edit it.

## Draw a boundary

Select all three shapes, press `⌘G`, then type a name for the
[boundary](shapes-and-connectors.md#boundaries) and press `Enter`.

## Present a flow

**Present** (`⌘Enter`) appears beside **Share** once something is drawn, and walks the diagram in
the order its arrows point. A flow is a walkthrough in an order you choose:

1. Click the API-to-queue connector and choose **Add to flow**. Name the flow `Place an order`.
2. Click the queue-to-worker connector and choose **Add to Place an order**.
3. Press `F` to open **Flows** and check the order.
4. Click **Present**. `→` or `Space` advances, `←` goes back and `Esc` returns to editing.

![The Flows panel with two ordered steps.](../media/guides/flows-panel.png)

More in [Flows and presenting](flows-and-presentation.md).

## Export

Open **Share → Export…** (`⌘⇧E`):

| Choose | For |
| --- | --- |
| **Share a link** | A read-only link anyone can open in a browser |
| **Save an editable file** | A `.draftcanvas` file to reopen or send |
| **Save an image** | PNG or SVG for a slide or chat |
| **Use in a README** | A picture for a Markdown page, with its editable file beside it |

[Saving and sharing](saving-and-sharing.md) covers each one.

## Start from a starter

Starters are ready-made architectures with flows: Monolith, Microservices, Event-Driven, CQRS,
sagas, data pipelines and more. They live in a public repository,
[draft-canvas-starters](https://github.com/acltabontabon/draft-canvas-starters), where each one's
page says when to use it.

1. On a blank canvas, choose **Browse the starters gallery**, or run **Browse starters…** from `⌘K`.
2. Choose **Load starters**. This reads the gallery from GitHub and sends nothing about your
   diagrams. The gallery is then kept on this device and works offline.
3. Pick a starter to preview it, then choose **Add to canvas**, or **Open as new diagram** to keep
   it apart. One `⌘Z` removes a starter you added.

Once the gallery is loaded, a blank canvas suggests up to five starters and `⌘K` finds any by name.
The dialog checks for changes when you open it (at most once a day) or press refresh, and marks
starters **New** or **Updated**.

A diagram made from a starter never changes by itself. When its starter is updated, a note on the
diagram offers **Open the new version** as a separate diagram, or **Dismiss** until it changes
again.

**Stop loading starters**, at the bottom of the dialog, removes the downloaded gallery and makes no
more requests. Diagrams made from starters stay. **Try an example** needs no gallery: its example
ships with the app.

## Make it yours

The palette button in the canvas's bottom-right corner opens
[Appearance](shapes-and-connectors.md#appearance) beside the canvas. Start from **Clean**,
**Draft**, **Sketch** or a style pack, then change lines, corners, colours, the canvas or how a
kind of shape is drawn.

## Where next

| To | Read |
| --- | --- |
| Learn every shape and connector | [Shapes and connectors](shapes-and-connectors.md) |
| Tidy up, arrange and lock a layout | [Laying out a diagram](layout.md) |
| Draw a system at more than one level | [System levels](depth.md) |
| Draw from a folder of source, and keep the diagram matched to it | [Connected sources](connected-sources.md) |
| See what the drawing says is unfinished | [Checking a diagram](checking-a-diagram.md) |
| Find and organise diagrams | [The Library](library.md) |
| Let your own coding agent read and propose changes | [Bring your own agent](connect-an-ai-agent.md) |
