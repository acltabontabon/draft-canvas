# Outage

Take a shape, Boundary or connector down and see what the drawing says happens next: what fails,
what absorbs the failure, and what the diagram leaves open.

An outage is read from the drawing alone: shapes, kinds, technology, instance counts, what each
connector means and the order of your flows. It assumes no load, timing or likelihood, so it can't
tell you capacity, latency or how long an outage lasts. Where the drawing is silent, it asks rather
than guesses. It changes nothing by itself, and nothing about it is saved, shared or exported.

## Take something down

**Try an outage** appears in the canvas's bottom-right corner once the view has a runtime
connector: a service calling a service, reading or writing a data store, or publishing to or
consuming from a queue. Then:

- Select a Service, Queue, Data Store, Boundary or connector and click **Try an outage**.
- Or run it from `⌘K`: **Take down** for a shape, **Take everything inside down** for a Boundary,
  **Take this connection down** for a connector.
- Click **Try an outage** with nothing selected to
  [see every outage at once](#see-every-outage-at-once).

While it is open, click another shape or connector to take that down instead. The card at the
bottom left says what the outage does to [your flows](#what-it-does-to-your-flows) and what the
colours mean.

To end it, press `Esc`, click **Try an outage** again or choose **Bring it back up**. The view
goes back to where it was, unless you moved it or changed the diagram meanwhile. Opening another
diagram or turning on a spotlight also ends it.

Press **Present** while it is open and the outage stays on screen, with the editor out of the way:
click another shape to take that down instead. Nothing in it edits while presenting, and a flow
you start puts it away. To keep an outage as part of a story, make it
[a step of a flow](flows-and-presentation.md#a-step-as-an-outage).

![An outage on the canvas: the payment provider struck out, the worker that calls it failing, its queue retrying into the dead-letter queue, and handwritten notes beside each.](../media/guides/outage-overview.png)

## Read the canvas

| On the canvas | Means |
| --- | --- |
| Struck out in red | Down |
| Red outline, dashed red connectors | Fails, because it waits on something down or failing. A failure travels back along calls that wait for an answer, up to whoever started them |
| Amber outline | Absorbs the failure or is partly hit: a queue holds or redelivers, a drawn fallback or dead-letter route comes into use, a store goes stale |
| Green outline | Stands in, or carries on by a stand-in. See [What stands in](#what-stands-in) |
| Grey outline | Not settled: a way round is drawn, and the drawing does not say it is taken |
| Faded | Goes quiet, because everything that reached it came through the outage, or takes no part |
| Everything else | Carries on; the handwritten headline names it |

A note beside each affected shape says what happens to it. Click a note, or `Tab` to it and press
`Enter`, to unfold the full sentence; `Esc` folds it.

## See every outage at once

With nothing selected, **Try an outage** lists everything whose loss would change something drawn,
under **If it goes down**:

- **Fails together**: each Boundary you said is a zone, a region or another
  [failure domain](shapes-and-connectors.md#what-fails-together), lost whole.
- **A person sees it**: the failure travels back to someone drawn at the start of a chain, in red.
- **No one drawn waits on it**: the rest.
- **Connections**: the same reading for each connector, folded at the end.

Point at a row, or `Tab` to it, to circle what it names on the canvas; click it to take that down.
The order follows the drawing: it is not a ranking of likelihood or severity.

![The list before anything is taken down: Storefront, Orders and Catalog reach the Shopper, then the queue, the payment provider and the rest, with Connections unfolded. Pointing at Order events circles it on the canvas.](../media/guides/outage-review.png)

## Answer the questions

A dashed loop marks something the drawing leaves open. It may only be something not drawn yet, not
a gap in the system. Each question offers its answers:

- Draw the answer, where one edit settles it: **Add a dead-letter queue**, **Draw the replay route**
  or **Run two instances**. It is an ordinary edit that `⌘Z` undoes, and the outage is read again at
  once.
- **Keep as open point** leaves the question on that shape as an
  [open point](shapes-and-connectors.md#open-points) for the review.

Neither is offered where the diagram can't be edited: a read-only copy, a past revision in
[History](history.md#look-at-the-past), or a flow you are tracing.

## What the shapes say

| Drawn | Read as |
| --- | --- |
| A call or read/write that waits for its answer | The caller fails too, unless a **Fallback** connector is drawn from it |
| A call nobody waits on | The caller carries on, and it asks what becomes of the calls that don't arrive |
| A Queue in front of something down | Holds messages, then delivers the backlog at once. With no product named, it says the drawing doesn't show how long or how much it keeps |
| A Queue in front of something failing | Redelivers, then dead-letters after the attempts drawn. With no dead-letter queue, it asks |
| A dead-letter queue | Asks how messages are replayed, unless a route is drawn out of it |
| A Topic delivering straight to a service | Asks whether events are kept for a subscriber that is down |
| A Stream | Keeps the log; the consumer resumes where it left off |
| A Cache | Its readers are degraded, not failed, and it asks whether they fall through to the store |
| A Data Store nothing writes to any more | Goes stale for whoever still reads it |
| An External system | Its callers fail, and recovery isn't yours to speed up |
| The Internet | It is on the way and nothing more: a failure behind it reaches whoever sends over it. Where it leads to several places, only some of what they send fails, and the drawing doesn't say whose. Taken down itself, everyone who goes through it fails |
| A bucket that sets off a Function | What was put in it is kept. The bucket waits for nothing, and it asks what becomes of what arrives while the Function is down |

A walk reads what exists. A part [marked as proposed](shapes-and-connectors.md#proposed-changes),
and every connector to or from it, is left out, unless the part is drawn as existing in another
view.

### Several at once

An arrow that ends at a Boundary is lost when that Boundary is taken down. When only something inside
it is, the walk says it doesn't know: which part the arrow needs is not drawn. A topic in an Amazon MSK or Kafka
cluster is read with the facts of that product.

Right-click another shape or Boundary → **Also take down** to lose it together with what is
already down. The card lists what is down; click a name there to bring that one back.

### A connection down

Take a connector down and both shapes stay up but can't reach each other. The same rules apply to
that one route, and the notes say "can't be reached", never "is down".

### Instances

A Service drawn with several instances (`Fulfilment ×3`) loses one first: the rest keep running and
nothing else changes, though the drawing can't say whether they can take all the work. To lose them
all, switch to **All 3** in the card at the bottom left, or choose **Take all 3 instances down** from
the shape's menu. A Service drawn as a single instance that something depends on asks whether it
should run more than one; **Run two instances** answers it. The Internet, a Mobile App and a Function
are never asked: nobody runs a number of those.

![One of two Checkout instances down: a single stroke, "1 of 2 still running", and the One instance / All 2 switch.](../media/guides/outage-instances.png)

### Technology

When a shape names a known product, such as Kafka, Amazon SQS, RabbitMQ, Google Pub/Sub, Redis or
Memcached, its notes add that product's documented default. Unfold the note and **Source** links to
the vendor's page. A default is not your setting, so the question stays.

![A cache taken down: the service that reads it is degraded, and the unfolded note asks whether every read falls to the catalog, says what Redis does on restart and links to its source.](../media/guides/outage-cache.png)

## What stands in

Where the diagram says parts [stand in for one another](shapes-and-connectors.md#replicas-standbys-and-peers),
an outage reads it, and only what was said:

- **Carries on at a peer**: another member that holds the same work, already reached for it, keeps
  answering. Reads that carry on never stand for writes that do not.
- **Drawn to take over**: what is down holds the work, and a member is next in line. A caller goes
  to it only over a path drawn to it; without one the caller fails, and the outage asks how it gets
  there. **Draw the path to it** answers it.
- **Not settled**: a path with a condition, or several in line with no order. The outage says so
  and counts it as neither a recovery nor a failure.
- A stand-in that is down too, that waits on the same thing that is down, or that sits in the zone
  that was lost, stands in for nothing.
- Where nobody said who holds the work or who takes over, it asks once and guesses nothing. A role
  word such as "primary" is a label: nothing is read from it, from a product or from where a shape
  sits.

A stand-in never promises availability. The headline says what is drawn to stand in, and whether
the drawing settles it.

### Still open once it's back

Service coming back does not settle what happened to data and work. The card lists it under
**Still open once it's back**, whatever took over:

- A copy that does not wait: nothing drawn says the last writes arrived. One that waits says only
  that a write waits for the copy. Not said: it asks.
- A queue's delivery as drawn: at least once may hand out again what was not finished; at most once
  does not hand it out again; exactly once is said of that hand-off, and of nothing past it.
- What a store or queue keeps: durable keeps what it had accepted, and nothing is said of what was
  in flight; ephemeral loses what it held.
- A recovery objective, quoted as you wrote it.

### Other views

An outage reads one view. Where what is down stands with something drawn in another view, or is
drawn again there, the headline says so and the card lists it under **Not read in this view**,
with the way there. It concludes nothing about those parts, either way.

## What it does to your flows

The card lists each [flow](flows-and-presentation.md) under **Your flows**:

- **breaks at step 3 of 5**: the first step, in the flow's order, that can no longer happen as
  drawn. Hover it for the reason.
- **comes into use**: no step breaks, and the flow runs over a fallback or dead-letter route the
  outage brings into use, usually the failure path you drew.
- **carries on**: none of its own steps is hit.

A flow can carry on through a shape the canvas shows failing, when its own steps from that shape
still work. A later step counts as hit only when its own connector fails or goes quiet.

## Work caught half-done

A shape that fails on one step may already have finished another. The outage checks every connector
the drawing says changes something: one labelled as a write, a publish or a command, or a call with
a [recovery action](shapes-and-connectors.md#recovery-compensation). A plain call or an unlabelled
data connector doesn't count, since it may only read.

- **half-done — what undoes it?**: a service wrote to its store, then a step it waits on failed. A
  recovery action drawn for the write answers it and lights up.
- **runs again on each redelivery**: behind a queue that redelivers, the work before the failing
  step repeats, so it asks whether the consumer is safe to run twice on the same message.
- A write and a message come apart: a service writes to a store but can't publish to its queue, and
  nothing drawn keeps the two in step.

Only a flow says which step comes first. With one, the note says the write "has already happened";
without one, it says "if that comes before". A write that every flow puts after the failing step
never happens, so the note says nothing about it.

## With your agent

A connected agent can ask the same questions through `read_diagram`:

- `outage: { element: "<id>" }` takes a shape or Boundary down and returns what the canvas shows,
  including the open questions, where each flow breaks and the vendor sources behind any note.
  Add `allInstances: true` to lose every instance of a Service drawn with several.
- `outage: { elements: ["<id>", …] }` takes several shapes or Boundaries down at once.
- `outage: { connector: "<id>" }` does the same for a connection.
- What stands in is listed under `standsIn`, apart from `affected`. A note with `lasts: true` is
  still true once service is back. `partial: true` with `notRead` says part of what is down stands
  with something in another view, which was not read.
- `outage: {}` returns the list of everything whose loss changes something drawn.

Reading an outage changes nothing, and you still review every change the agent proposes. See
[connecting your agent](connect-an-ai-agent.md).
