# Flows and presenting

A flow is an ordered list of connectors, such as "Place an order", that you present one step at a
time. You don't need one to [present](#present): without a flow, **Present** follows the diagram's
arrows.

Shortcuts use Mac keys. On Windows and Linux, use `Ctrl` for `⌘`.

## Trace a flow

1. Press `F`, or choose **Show flows** in the menu beside **Present**, to open **Flows**.
2. Choose **Trace a flow** at the bottom of the panel (also in `⌘K`).
3. Name it and click connectors in order.
4. Choose **Finish**.

While tracing, **Remove last** (`Backspace`) takes back the last step, **Cancel** (`Esc`) discards
the trace and **Outline** picks connectors by keyboard.

To add steps one at a time instead, click a connector and choose **Add to flow**, then name the
flow. On the next connector, choose **Add to** *flow name*.

Click a flow in **Flows** to choose it: its connectors light up with step numbers and the rest
dims. To see everything again, choose **Whole diagram** (on the canvas or at the top of **Flows**),
or press `Esc` with nothing selected.

![The Flows panel with Place an order chosen and its two steps open; the canvas names the flow and offers Whole diagram.](../media/guides/flows-panel.png)

With a flow chosen, **Flows** edits it. Each change is one undo step.

| Control | Does |
| --- | --- |
| A step's caption | Click it to write what the step says. `Enter` keeps it, `Esc` cancels, and an empty caption removes it. Until a step has a caption of its own it shows its connector's label |
| Up / down arrows | Reorder a step |
| **⋯ → Note…** | Write what you want to remember to say at that step ([notes](#notes)) |
| **⋯ → + Selection** | Also highlight the selected shapes in that step |
| **⋯ → Pin this view** | Present the step showing what is on screen now |
| **⋯ → Selection down here** | Tell the step as an outage, with what is selected down ([a step as an outage](#a-step-as-an-outage)) |
| **⋯ → Go inside here** | Make the step [go inside its shape](#go-inside-a-shape) |
| **Remove step** | Remove a step |
| **Trace more steps** | Carry on clicking connectors to extend the flow |
| **Add this view** | Add a step that shows what is on screen now, with nothing singled out |
| **Add selection** | Add a step that lights the selected shapes and connectors. Take the last one off it and the step keeps its words, told over the whole view |
| **Build up** | Bring the picture in as it is told ([build up](#build-up)) |
| **New flow** (+) | Start another flow on the same diagram |
| **Rename** (`F2`) / **Delete** | Manage a flow |

A pinned view is a part of the diagram, not a zoom level: it is fitted into whatever window you
present in, so it shows the same thing on a laptop and on a projector. What is taken is what you
can see beside the **Flows** panel. It is outlined on the canvas for a moment when you take it, and
again whenever you point at that step.

### Go inside a shape

A step can go [inside a shape](depth.md) and come back.

1. Select the shape and choose **Add selection**.
2. On the new step, choose **⋯ → Go inside here**.
3. If the shape's inside has flows of its own, choose which to play there. **Show the whole view**
   shows its inside without one.

When you present, the step shows the shape with its caption, and **Next** on the bar wears the mark
a shape with an inside wears. From there:

- `→` goes inside and plays that flow from its first step. `→` past its end comes back out to your
  next step.
- `←` from the start of the inside comes back to the step itself.
- In a view shown whole, `R` fits it again after you pan.
- Leaving **Present** from inside puts you back in the view the flow began in.

The caption and the bar change when the new view has arrived, and a key pressed while it is on its
way is ignored.

![Step 3 of the online store example's walkthrough: Orders lit with its caption, and the bar's Next control showing the inside mark.](../media/guides/present-go-inside.png)

**⋯ → Stay outside** takes the step back to being about the shape alone. If the flow a step plays
is later deleted, the step shows the whole view and the bar says so. A shape with nothing inside
yet is presented as an ordinary step.

### Build up

With **Build up** on, a presentation starts with only what no step is about, and each step brings
in its own connector and shapes: a connector draws itself once from where it leaves, and the shape
it points at appears as the line reaches it. `←` takes back what the step you are leaving brought
in.

A flow with **Build up** on is always presented this way. For any other flow, choose **Unfold**
under [Focus](#focus) while presenting. Either way it changes only what you see while presenting:
the diagram, its exports and its picture in the Library always show everything.

### As it is and as proposed

In a diagram with [proposed changes](shapes-and-connectors.md#proposed-changes), a step can show
the design as it is or as proposed. On a step's **⋯** menu:

- **Show as it is** leaves what is drawn as proposed out of the picture, except what the step
  itself lights. A step about a proposed connector doesn't offer it.
- **Show as proposed** shows it, drawn as proposed.
- **Show everything** goes back to the step as drawn.

From one step to the next, what appears fades in and what goes fades out; nothing else moves. Like
build-up, this changes only what you see while presenting.

### A step as an outage

A step can be told as an outage: "the primary is lost while an order is being placed". Select what
is lost on the canvas (a shape that runs, or a Boundary) and choose **⋯ → Selection down here** on
the step. The step shows **If Orders DB is down**; the × beside it takes nothing
down again.

While that step is told, the view shows what the drawing says follows, read as an
[outage](outage.md) reads it: what is down is struck out, what stands in is marked, and a path
held in reserve comes into use. The step's words are your caption, then the outage's own sentence.
The flow lights nothing of its own at that step, and the next step shows the diagram as it is.

It is a scenario you present. Nothing in the diagram is marked as down, and the editor and every
export draw it as it is.

### Notes

A note is what you want to remember to say at a step. It is part of the diagram, saved like the
rest of the flow: anyone who has the file, a link to it or a [live session](collaborating.md) with
you can open **Flows** and read it. Write nothing in a note that you would not put in the diagram
itself.

While presenting, notes show only when you press `N`, in the strip at the bottom of your own
screen. That changes your screen only, never anyone else's. Anyone who can see your screen can read
them, so leave notes off when you share your whole screen.

## Present

Click **Present** (`⌘Enter`). The button appears in the toolbar once something is drawn. What it
walks through depends on what you have:

| You have | Present walks |
| --- | --- |
| One shape selected | From that shape onward, along its arrows |
| Two shapes selected | The way from one to the other |
| Several shapes, connectors or a boundary selected | That part, in arrow order |
| Nothing selected, and flows | The chosen flow, or the one you pick |
| Nothing selected, and no flows | The whole diagram, in arrow order |

![Two shapes selected; the toolbar button reads Present selection.](../media/guides/present-selection.png)

With an [outage](outage.md) open, **Present** shows that outage as it stands and walks nothing:
click another shape to take that down instead. `Esc` puts the outage away, and again leaves.

The button reads **Present selection** when the selection will be walked. A selection that makes
fewer than two steps, or that takes in every connector, is ignored. To choose for yourself, open
the menu beside **Present**: it lists the selection, the whole diagram and up to ten flows, with
**Show flows** for the rest.

![The menu beside Present, listing the selection, the whole diagram and Show flows.](../media/guides/present-menu.png)

A walk along the arrows is yours to steer. Click a connector to make it the next step, and the walk
carries on from there; click one already shown to go back to it. This changes the walk only, never
a saved flow. To keep the walk, choose **Keep as a flow** (`K`): it is added to **Flows** in the
order you took, as one undo step.

![The opening of a walk from Orders API to Fulfilment worker, with Keep as a flow on the bar.](../media/guides/present-walk.png)

### What a step shows

A presentation opens on the whole view, as drawn and with nothing dimmed, and names the flow and
the shapes it passes, with an arrow between two only where a step goes from one to the other. Each
step then lights one interaction and quietens the rest. The camera moves only when the step would
not otherwise be in view, and the end gives the whole view back.

![A presentation step highlighting its connector and showing the queue's note.](../media/guides/presenting.png)

**Its words** are set on the picture where the step leaves room for them: never over its shapes,
its connector or the connector's label. They stay where they are from step to step unless that
place is needed, and sit along the bottom when nowhere is free.

**A stroke** travels the step's connector, drawn by what the connector says it is:

| The connector is | The stroke |
| --- | --- |
| A call | One stroke to the far end; a reply comes back along its own line |
| Published, delivered or marked asynchronous | A short packet |
| Taken from a stream (a Queue whose kind is **Stream**, which assigning Kafka sets) | A longer, lighter stroke |
| A write | A longer stroke, and the store answers as it lands |
| Into a junction | Thins out before it gets there |
| Only a direction, or anything drawn as [proposed](shapes-and-connectors.md#proposed-changes) | A thin line and nothing more |

Each plays once and stops. Where one step both publishes to a queue, a topic or a stream and
delivers from it, the delivery waits until the publish has landed. That is the order the step
draws, not a length of time: a stroke illustrates what is drawn and says nothing of how often, how
fast or whether anything arrived. With reduced motion on, nothing travels and the step is carried
by what is lit.

**Small labels** under the words say what the connector is tied to, from what the diagram already
holds: the technology of a data store or messaging shape at either end, **read in source** or
**inferred from source** where the connector cites a [connected source](connected-sources.md), and
**proposed** where it is drawn as proposed. A connector that cites source also wears a small `<>`
mark near its far end. Nothing is checked when you present: the labels repeat what the diagram
says.

**Code** on the step's connector opens under the words with **Show detail** (`D`), and the same
press puts it away. It is never opened for you. For a long step, choose **Read full step details**.

A step through a [linked junction](shapes-and-connectors.md#linked-junctions) is told by the shapes it joins, with
the junction named as the way there: "Order Service → Partner Adapter", not "A → A". Where the
junction carries on in another view, or in more than one direction, the step says that and names
no destination.

### The bar

The strip at the bottom holds the controls: the flow and a menu of the others, the steps,
**Overview**, **Focus**, **Notes** when the flow has any, full screen, **More** (the pointer,
**Play this step again**, the next and previous flow, the shortcuts) and **Exit**. It fades back
while you talk and returns when you move the pointer or press a key.

Pan and zoom freely; `R` hands the camera back.

### Focus

**Focus** (`M`) chooses how much of the diagram stays in the picture while a step is told. It
changes your presentation only, never the diagram, and lasts until you leave **Present**.

| Focus | Shows |
| --- | --- |
| **Spotlight** | The whole diagram, with the step lit and the rest quiet |
| **Isolation** | Only the shapes this flow passes through, while a step is told |
| **Unfold** | Each part of the flow as it is told, like [build up](#build-up) |

![Step 2 of a flow through an online store, told in Isolation: only the shapes the flow passes through are drawn, and the Focus menu is open above the bar with Spotlight, Isolation and Unfold.](../media/guides/present-focus.png)

The opening and the end show the whole view in every one. A flow with **Build up** on is always
told that way, and **Focus** says so. People following you in a [live session](collaborating.md)
see the same choice.

### Keys

| Key | Action |
| --- | --- |
| `→` / `Space`, `←` | Next, previous |
| `Home` / `End`, `1`–`9` | First, last, jump to step |
| `⇧→` / `⇧←`, `⇧F` | Next flow, previous flow, choose a flow |
| `O` | Whole-flow overview |
| `R` | Re-centre and resume guided camera |
| `⇧R` | Play this step again |
| `M` | [Focus](#focus): Spotlight, Isolation, Unfold |
| `F` | Full screen, on or off |
| `D` | Show or hide the code on the step's connector |
| `P` | Pointer ring |
| `N` | Show or hide your [notes](#notes) |
| `K` | Keep the walk as a flow |
| `⌘↓` / `⌘↑` | Step back into the shape you last came out of / go back out |
| `Esc` | Close a reveal, then leave |

Full screen is offered where the browser or the app can give it. In a browser `Esc` leaves full
screen first and the presentation on the next press. Leaving **Present** gives the screen back if
presenting took it; a window you made full screen yourself stays that way.

### Other views while presenting

Click a [linked junction](shapes-and-connectors.md#linked-junctions) to travel to where the flow continues. `⇧G` or
the bar at the top left brings you back, and the presentation carries on from its step.
[Looking inside a shape](depth.md#present-and-export) and coming back out does the same, and a flow can
[do it for you](#go-inside-a-shape) as one of its steps.

A [sequence](sequence-diagrams.md#present) presents the same way, one message at a time.

## Draw a flow as a sequence

Run **Draw the flow as a sequence** in `⌘K` (**Draw a flow as a sequence…** when there are
several). It adds a [sequence](sequence-diagrams.md) beside the diagram: the flow's steps as
messages, in order, between participants that stand for its shapes. The flow itself is unchanged.

## Export a flow

With a flow selected, an image export (**Share → Export…**, `⌘⇧E`) numbers its connectors. For a
sequence diagram of a flow, [draw it as a sequence](#draw-a-flow-as-a-sequence) and export that as
a PNG or SVG. The `.draftcanvas` file carries every flow. See
[Saving and sharing](saving-and-sharing.md#export-a-file).
