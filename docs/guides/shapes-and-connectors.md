# Shapes, connectors and boundaries

Everything you draw with: shapes and what connects them, boundaries, junctions, open points, text,
and how a diagram is drawn. [Laying out a diagram](layout.md) has the layout tools.

Shortcuts use Mac keys. On Windows and Linux, use `Ctrl` for `⌘` and `Alt` for `⌥`.

## Shapes and kinds

Press a shape's key over the canvas, or pick it from the toolbar and click where it goes. Drag
instead of clicking to draw it at the size you want, or drag it straight off the toolbar and let go
on the canvas. Select a shape to change its kind in its toolbar.

| Shape | Key | Kinds |
| --- | --- | --- |
| Service | `S` | Generic, API, Worker, External, Scheduler, Gateway, Load Balancer, Proxy, Database Proxy, Firewall, Function, Server, Web App, Mobile App, Internet |
| Data Store | `D` | Generic, SQL, NoSQL, Cache, File System, Object Storage, Search Index, Table |
| Queue | `Q` | Queue, Topic, Stream |
| Actor | `A` | Human, System, Device, Group, Third Party, AI Agent |
| Component | `M` | Generic, Module, Adapter, Port |
| Artifact | | File, Config, Secret, Certificate, Package, Schema, Policy, Model |
| Junction | `J` | |
| Boundary | `B` | See [Boundaries](#boundaries) |
| Text / Note / Code | `T` / `N` / `C` | |

**Shapes**, at the end of the toolbar, pictures the kinds of Service and finds any shape by what you
would call it: `cloud`, `cache`, `user`, `load balancer`, `cdn`, `vpn`, `email`, `sdk`, `openapi`,
`iam role`, `pod`. A technology gives its shape, with its logo where there is one: `kafka` gives a
topic or a whole [cluster](#clusters), `msk` an Amazon MSK cluster, `redis` a cache, `spring` a Service built with Spring. The same names
work in `⌘K` (**Add Load Balancer**, **Add TLS Certificate**).

![Eight kinds of Service side by side: the Internet drawn as a cloud, a web app as a browser window, a mobile app as a phone, a firewall as a wall with a flame, then a gateway, a load balancer, a server as a rack and a function with a lambda.](../media/guides/service-kinds.png)

To turn a shape into another, choose **Turn into…** on right-click or at the foot of its kind menu,
or press `⇧` with the new shape's key (`⇧Q` for a Queue). Its name, connectors, flows and notes
stay.

Which kind to use:

- **Internet** is the network between two sides. A line into or out of it needs no label.
- A **Web App** or a **Mobile App** is what people use, in a browser or on a phone.
- A **Function** is code that runs for each request or event, and a **Server** is a machine.
- A **Firewall** lets some traffic through and stops the rest, in front of a service or a store.
- A **Database Proxy** stands between services and their database: a connection pooler, or one that
  picks which database answers. See [Databases](#databases-poolers-and-change-data-capture).
- Use **External** for a service you don't own. For a sidecar, put the service and a Proxy in a
  Boundary (`pod` gives you one).

Draw an **Artifact** when a config, secret or certificate is part of what you are explaining. A
**Package** is a library, SDK or image several services are built with, so the coupling between them
shows; a **Schema** is the shape of an API or a message that two sides agree on; a **Policy** is a
rule that grants or denies, such as an IAM role; a **Model** is a trained model that one thing trains
and another loads and runs.

![The eight kinds of Artifact side by side: a file, a config, a secret, a certificate, a package drawn as a parcel, a schema, a policy and a model.](../media/guides/artifact-kinds.png)

![An online store drawn with them: a shopper uses a web app and a mobile app, both cross the Internet to a firewall and a load balancer, which distributes to three instances of an API with its config and database. The API writes receipts to a bucket, which triggers a function.](../media/guides/shapes-by-name.png)

## Names, technology and instances

- **Name.** Double-click, or select and press `Enter`. If a name is cut short, select the shape and
  run **Fit shapes to text** from `⌘K`.
- **Technology.** Click **Details** on the selected shape and enter a product or language, such as
  `Postgres` or `Rust 1.90`. The shape shows its icon, and a known product also sets the kind unless
  you chose one (Redis makes a Data Store a Cache, React a Service a Web App). Anything with no logo
  of its own, such as `Kotlin + Ktor`, is written under the name where the shape has a line for it;
  **Fit shapes to text** makes room.
- **Instances.** Type `×3` (or `x3`) after a Service's name, or use **− ×1 +** in its toolbar. It
  draws as a stack, and an [outage](outage.md#instances) loses one instance before all of them.

![Typing Postgres in a Data Store's Technology field suggests PostgreSQL.](../media/guides/technology-suggestions.png)

## Context

**Details** on a shape also holds a sentence of context. Every field is optional, and nothing asks
for it or marks a shape that has none.

- **Why it exists**: what the part is responsible for, in a sentence. It is the C4 description,
  drawn small under the name.
- **Looked after by**: a team or a person, in a few words. It is text: nothing checks it against an
  account.
- **Links**: up to five web addresses, such as a runbook or a design note. Only `http` and `https`
  addresses are kept. A link opens in your browser only when you click it; nothing is fetched or
  previewed.

Who looks after a part and its links belong to the part, so they are the same in every view it is
drawn in. They show in **Details**, in a presentation's callout when that shape's notes are shown,
and to [agents](../reference/agent-integration.md); never on the canvas or in an exported picture.

## Connect shapes

- Drag from a dot on a shape's edge onto another shape, or onto empty canvas to create one there.
- Or choose **Arrow** in **Shapes** (**Draw an arrow** in `⌘K`), then drag from anywhere on one
  shape to anywhere on another, or click one and then the other.
- With several shapes selected, drag from any of their dots to connect them all to one shape.
- From the keyboard, select a shape and run **Connect to…** from `⌘K`.
- Click a connector to change its relationship, and double-click it to write its words. Its condition
  and its reply are changed the same way, where they stand. Drag an end to reconnect it.
- The words on a connector keep clear of other connectors, of each other and of a boundary's edge:
  where one would run through them, they move along their own line or to its other side.
- A caption too long for its line is cut short: hover it to read all of it.

### To a topic in a cluster

Let an arrow go on a topic you can see and it ends there. Let it go on the
[cluster](#clusters) around the topics and it ends at the cluster, and a short list opens beside it:
the whole cluster, each topic in it, and **New topic**. Type to find one among many, or to name a new
one; `↑` `↓` and `Enter` choose, and the topic you are on is outlined on the canvas. `Esc`, or going
on with your drawing, leaves the arrow at the cluster, which is right when the topic is not known.

**Topic** in the connector's panel opens the same list later, as do **Choose topic…** and **Change
topic…** in `⌘K`. From a service, **Publish to…** and **Consume from…** list the topics and queues of the
view; each choice adds a connector and keeps the ones already there. RabbitMQ and Amazon MQ list
queues.

### Suggestions

A moment after you select a shape, a faint next shape may be suggested beside it. `Tab` accepts it
and `]` offers others. The suggestion follows what you already drew:

- It goes the way the work through a shape already runs: left or up as well as right or down. A
  shape's own data reads apart from its main flow, so a Data Store still goes where its others are.
- When a shape's branches stand in a steady row or column, the next one takes the next clear spot
  in it. Nothing you drew moves.
- A suggested Data Store is SQL or NoSQL only when most Data Stores in the view already are; its
  tooltip says so. Setting a technology later can still change it.
- From a Service, `]` and the picker offer **Queue → Worker**. If the Service already sends work to
  one Queue that nothing processes, the suggestion is **Worker for** that Queue instead.
- Where your drawing says nothing clear, suggestions go to the right or below. If one has changed
  by the time you accept it, it shows again as it is now, ready for `Tab`.

## Databases: poolers and change data capture

**A connection pooler** keeps a few connections to a database open and shares them among many
callers. Type `connection pooler`, `pgbouncer`, `rds proxy` or `proxysql` in **Shapes** or `⌘K`, or
add one to what is drawn:

- On a SQL Data Store, **Add connection pooler** puts one in front. What connected to the database now
  connects through it.
- On a connector from a service to a database, **Insert connection pooler** puts one between the two.
  The connector keeps its words, notes and place in flows. Where the database already has one, the
  connector offers **Connect through PgBouncer** instead, so several services share it.

The connectors say what happens: a service **connects through** the pooler, and the pooler **pools
connections to** the database. ProxySQL, MaxScale and others that choose a database for each query
**forward queries to** it. Both can be changed, like any relationship.

**Change data capture** reads a database's own log of changes, not its tables. **Add CDC connector**
on a database draws one, reading the change log; **Publish to topic** draws where the changes go. A
Worker built with Debezium or AWS DMS reads the log too, and so does one you name a CDC connector.
Kafka Connect alone says nothing about how it reads. A CDC connector stays connected to the database
itself when you add a pooler: poolers and change logs do not mix.

**Add source connector** and **Add sink connector** draw the other two ends of a pipeline: what
brings data into a topic, and what writes it out to another store. These connectors are programs
that Kafka Connect runs, not the arrows of the diagram.

Where they run is optional. **Put in connector runtime** draws a Kafka Connect boundary round one, or
puts it in the one already drawn; `msk connect` in **Shapes** gives a managed one.

## Sync, async and the reply

Between two services, choose **HTTP** or **Call** and **Sync** or **Async** in the
connector's panel, then describe the request (for HTTP, a method and path). **Add reply** draws an
editable return path with a suggested response; an async call has no reply. The colour wheel means
automatic colour; click it to choose one. The rest is under **Details**: a condition, the route, the
arrowhead, how the ends attach, and whether the connector is proposed.

![A call from Checkout to Customers with its reply drawn under it, and the connector's panel open clear of the line: its two ends in the header, Call and Sync, the operation and its reply, and Details.](../media/guides/connector-panel.png)

The panel keeps clear of the connector's ends, bends and words while it is open, so you can drag
them without closing it. Drag toward the panel and it folds to its header until you release. Drag
the header to keep the panel somewhere else; **×** or `Esc` closes it. When the window has no room
beside the connector, **Connector options** in the canvas's bottom-right corner opens it.

### Recovery (compensation)

To show how a successful step is counteracted later in a workflow, select its connector, open
**Details** and choose **Add** beside **Recovery**, then click the shape that receives the recovery action (`Esc` cancels).
Click the new dashed arrow to name the business action and set its operation and route. Each
recovery is a row under **Recovery** on the connector it counteracts: select one to edit it beside
the panel.

A step can have several recoveries. Each is a business operation, not an automatic HTTP retry or a
promise that the earlier state is restored exactly.

## Pinned and automatic ends

An automatic end follows its shape and moves to whichever side gives the cleanest line. A pinned end
keeps its side and point. A selected connector shows a pinned end filled and an automatic end as a
ring.

| Action | The end is |
| --- | --- |
| Drawn from any dot onto a shape or dot | Automatic |
| Dropped on empty canvas, to a shape chosen from **Add to canvas** | Automatic |
| An end dragged to a side or attachment dot | Pinned at that side and attachment point |
| An end dragged to the centre of a shape | Automatic |
| **Pin ends here** (`⌘K`) | Pinned where it is drawn |

**Attachment** in the connector's panel switches both ends between **Auto** and **Pinned**: under
**Details** while both ends are automatic, and in view once either is pinned. `⌘K` offers
**Auto attach start**, **Auto attach end** and **Auto attach both ends**, and **Auto attach all
connectors** frees every end in the view. When pinned ends leave no clear route, the line
is drawn anyway and its toolbar offers **Auto attach**.

## Bend a connector by hand

Select a connector, then:

| Route | Edit it |
| --- | --- |
| **Stepped** | Drag a bar on a straight run sideways. |
| **Straight** / **Curved** | Drag a faint dot to add a bend, drag a square to move it, double-click a square to remove it. |

**Reset route** (beside **Route** in **Details**, or in `⌘K`) restores automatic routing, and **Tidy
connectors** in `⌘K` resets every route. Switching a bent connector between Stepped and Straight or
Curved starts its route afresh, and one you point at another shape keeps only the bends that still
help it get there.

## More connector tools

- **Notes and code.** **Attach note** (right-click) or **Attach code** (`⌘K`), or drag a note onto the
  line and hold. Rest the pointer on the connector to read them; click a chip to edit one.
- **Dead-letter queue.** **Add DLQ** on a Queue adds one. Click its connector to set delivery
  attempts.
- **A shared route.** A Junction (`J`) joins several connectors: right-click a bundle → **Convert
  to junction**.
- **Put a shape in between.** Drop a shape with no connectors onto a connector: a Queue dropped on
  `Orders API → Billing` makes `Orders API → orders → Billing`. It lands on the connector's line,
  and pinned ends and bends stay as they were. This works for Queues, Data Stores, Services,
  Components and Junctions.
- **Take a shape out.** `⌥⌫` (**Delete and join connectors**) turns `Client → Gateway → API` into
  `Client → API`, keeping flows, notes and code. It skips a shape with several ways in and out, or
  one whose joined connector would hold more than four notes and code cards; `⌫` deletes those.
- **Data.** Draw data connectors the way the data moves. A data connector's panel sets its
  **Cadence** (Streaming, Hourly, Daily, Weekly, On demand).

### Portals

Select a connector that crosses the whole diagram and run **Draw as portal** from `⌘K`. Its line
becomes a short stub at each end naming the shape at the other end ("→ Billing"); click the words to
go there.

Flows, outages and agents still read it as a connector. **Draw as line** restores it. A connector
with a reply line can't be a portal.

![A portal between a Data Store and the gateway, and the legend.](../media/guides/portal-legend-held.png)

### Legend

**Show legend** in `⌘K` adds a key naming the kinds of line the diagram uses. While it is on, image
exports include it. The setting is kept on this device, not in the file.

### Large diagrams

Hold `Shift` and rest the pointer on a shape to light up everything its data comes from and feeds.
**Show lineage** (`⌘K`, with the shape selected) keeps it lit until you press `Esc`. For every kind
of connector, not data alone, [ask the shape what it reaches](checking-a-diagram.md#ask-about-one-shape).

Zoomed out below about 55%, connector captions hide; below about 28%, labels do too.

## Linked junctions

To continue a flow elsewhere without a connector across the diagram, end it at a Junction and link
that Junction to another. Linked Junctions are one point drawn in several places ("continues at
A"). A link is not a connector: nothing is routed along it, and flows, outages and exports ignore
it.

- **Add link** (a Junction's toolbar or right-click; **Add linked junction** in `⌘K`): pan, zoom or
  look inside a shape, then click where the flow continues. The new Junction gets the same label,
  colour and size.
- **Link junctions** links the selected Junctions. **Link to junction group…** in `⌘K` joins an
  existing group. **Unlink** takes one Junction out and leaves its connectors.
- Renaming a linked Junction renames all of them, in one undo step. Junctions are linked only by
  choice, never by matching labels.

Rest the pointer on a linked Junction to see where it continues. Press `G` or click **Go there** to
go; with several places, pick one with `↑` `↓` and `Enter`. `⇧G` returns to the view you left and
`⌥G` goes forward again. Following a Junction is not an edit, so undo doesn't take you back.

![Resting on Junction B shows the Notifications section it continues in, with Go there.](../media/guides/junction-peek.png)

## Boundaries

Select shapes, press `⌘G` and type the boundary's name. Or press `B` and draw it round them: a
boundary holds what it is drawn round, and any shape you drag in later, growing when one lands over
its edge. Contents move, copy and delete with it. Boundaries nest up to 32 levels deep.

Its toolbar sets a colour and a kind, and each kind is drawn its own way:

| Kind | For |
| --- | --- |
| Boundary, Group | Things that belong together, and nothing more |
| System, Domain | One system; one part of the business |
| Network, Availability zone | A VPC or VNet; a zone inside it |
| Subnet, Public subnet, Private subnet | Part of a network, and whether the internet reaches it |
| Cluster | Machines working as one, and what they hold or run |
| Deployment | A region, a cloud account, a host |

Networks, public and private subnets and clusters start in a colour of their own, so a nested
network reads at a glance. Pick another and it stays.

There are three quick ways to a kind:

- Type its name in **Shapes** or `⌘K`: `vpc`, `private subnet`, `availability zone`, `account`,
  `namespace`, `eks`.
- Select shapes, press `⌘K` and type **Group as**.
- Name a boundary "Shop VPC" or "msk": the kind is offered under the name. `Tab` takes it, `Enter`
  keeps the name alone.

What goes in and out of a network has names too: `internet gateway`, `nat gateway`, `vpn gateway`,
`ingress` and `egress` each give a Gateway.

### Boundaries inside boundaries

A selected boundary offers what usually goes in it: a subnet or a zone in a network, a namespace in a
Kubernetes cluster, a topic in a messaging cluster, a connector in a connector runtime. Each is an
offer, and any shape can go in any boundary.

- **Put in boundary…** (right-click or `⌘K`) lists every boundary of the view with where it is; type
  to find one. Its last rows draw a new one round the selection. Shapes, connectors and flows stay as
  they are.
- **Take out of …** moves the selection to stand beside the boundary it was in.
- **Fit to contents** takes out empty space. Nothing inside moves.
- The panel of a selected shape names the boundaries around it, outermost first. Click one to select
  it, or run **Select …** from `⌘K` for the one around it.

What you add goes where it belongs, and you can move it afterwards:

- By name, with a boundary selected, it goes in that boundary.
- Beside a shape, such as a connection pooler or the next service, it stays in the boundary that shape is
  in. A topic's consumer goes outside the cluster.
- People, the Internet and outside systems go beside the boundary.

A boundary grows to hold what you put in it and never shrinks by itself. The one around it grows with it,
so their edges stay apart. A [locked](layout.md#lock-position) boundary keeps its size.

### Clusters

Type `msk` in **Shapes** and place it. An Amazon MSK cluster arrives with its first topic, ready to
name. **Add topic**, in the cluster's panel, puts in the next. Its product and
its number of brokers are set in the same panel. RabbitMQ and Amazon MQ hold queues; Amazon EKS,
ECS, Google Kubernetes Engine and Azure Kubernetes Service wait for the services you add. Kafka
Connect and Amazon MSK Connect hold the connectors they run.

A topic takes its product from its cluster, so there is nothing to set on each one. Brokers are a
number, not shapes: a topic belongs to the cluster, never to one of its brokers.

### Collapse a boundary

Point at a boundary and press the arrow at the end of its name, or run **Collapse**. It is drawn as
one shape with its name, its product and what it holds, such as "4 topics". **Expand**, or the same
arrow, opens it to the size and the layout it had. Each is one undo step, saved with the diagram.

![A payments view with its Amazon MSK cluster collapsed: one card saying Amazon MSK, three brokers and four topics, with each connector still naming the topic it is about.](../media/guides/boundary-collapsed.png)

Collapsing changes only what is drawn:

- A connector to something inside ends at the card and says which: "publishes to orders.placed".
  Connectors that would lie on one another are drawn as one line, "publishes to 2 topics": select it
  to see each and choose between them.
- Flows, outages, checks, search and agents read everything inside as before. A flow step about a
  topic lights the card, and searching for the topic leads to it.
- You can move it, connect to it and put more in it with **Put in boundary…**. Expand it to edit what
  it holds.

To draw a part's own inside as another level, use [Look inside](depth.md) instead.

### Arrows to a boundary

Let an arrow go on a boundary and it ends there, with a small ring where it goes in. What it means
follows from the two ends:

| Arrow | Reads |
| --- | --- |
| Service → Kafka or RabbitMQ cluster | publishes to |
| Kafka or RabbitMQ cluster → Service | consumed by |
| Anything → network, subnet, zone, or a cluster that runs services | enters |
| Network, subnet, zone, or such a cluster → anything | goes out to |
| Person → system | uses |

An arrow to any other kind says nothing until you do. To make a new shape inside a boundary
instead, hold `⌥` (`Alt`) as you let go. In the boundary the arrow starts in, empty space always
offers a new shape.

## Classifications

A classification says what a shape is in words of your own, whatever boundary it stands in: a
security zone, a compliance scope, the sensitivity of its data, how critical it is. It is optional,
and a diagram without any looks as it always did.

1. Select one or more shapes or boundaries and run **Classify…** from right-click or `⌘K`.
2. Pick a value the diagram already uses, or type a name and a value: `Security zone: CDE`. Type the
   name alone to choose among its values.

A shape can have several, one value for each name. **Not classified** takes one off. The first one you
give shows the legend; **Show classifications** and **Hide classifications** in `⌘K`, or `Esc`, turn
it on and off.

![The same view with its security zones shown: shapes tagged CDE or NCDE, the collapsed cluster saying it holds both, and a legend counting each, what is not classified, and the connectors between the two.](../media/guides/classifications.png)

While it is shown, each shape carries its value as a small tag, and the legend counts them:

- Click a value to light what has it and dim the rest. Click **Not classified** for what has none.
- **Between CDE and NCDE** lights only the connectors that run from one to the other. Connectors with
  an end nobody classified are counted apart, not guessed.
- With several names in use, the legend's menu picks which is shown. `⋯` renames or removes one
  everywhere; renaming a value to one that exists joins the two.

Draft Canvas only repeats what you declared:

- Nothing is worked out from a name, a network or a neighbour, and no value implies another. NCDE does
  not mean out of scope.
- A boundary's classification is its own. To give it to what is inside, run **Classify what is
  inside…** on the boundary and choose between the shapes that have none and all of them; it says how
  many would change.

An exported picture shows classifications, with a key, while they are shown on the canvas. The legend
stays up while you present, in the top left corner, and a reader can turn it on in a shared diagram.
Whether it is shown is not saved with the diagram; the classifications are.

## Replicas, standbys and peers

A diagram can say that two parts stand in for one another, which holds the work, and what is lost
together. All of it is optional: a plain shape stays plain, and nothing asks for it.

Select a shape and choose one of three, from the shape's panel or `⌘K`:

| Action | Adds | Says |
| --- | --- | --- |
| **Add replica** (data stores, queues) | A copy, and a connector that copies to it | Nothing more. A replica for reads or reports stays just that, unless you tick **Can take over** |
| **Add standby** (services, data stores, queues) | One that waits | They stand in one set; the first holds the work and the standby is next in line |
| **Add peer** (services, data stores, queues) | Another that does the same work | They stand in one set and both hold the work |

A preview shows where it would go before anything changes. Choose a place: beside it, in a
Boundary that is already drawn, or **Another zone**, which draws one for it. In a zone it goes in the
subnet that matches its own, where there is one. Then say what you know: whether a write waits for the
copy, and **Path from** a caller, which draws the way that caller would reach it. Nothing is assumed
for you. `Enter` adds it as one undo step; `Esc` cancels. With several shapes selected, they are added
as one block.

What it draws, you can also set by hand, in a shape's **Details** → **Role and recovery**:

- **Role**: a word above the shape, such as primary, replica, standby, leader or follower, or your
  own. It is a label and decides nothing.
- **Stands with**: the set it is in. There is no box round a set; select a member and the others
  are ringed. Select several shapes and run **Stand in for each other** to make one.
- **When one is lost**: whether it holds the work, may take it over (with its place in line), or
  never does. Left unset, nobody has said, and an [outage](outage.md#what-stands-in) asks.
- On a data store or queue, what it **keeps** when it comes back; and a **recovery objective**, in
  your own words, which is quoted and never interpreted.

On a connector:

- **Failover** (a behaviour, beside Retry and Fallback): a path held in reserve, used only when
  what it stands in for is lost. It is drawn as a pale lane under a thin line. A condition says
  when.
- **Copies**, on a connector that replicates: **Synchronously** (a write waits for the copy),
  **Asynchronously**, or **Not said**.
- **Delivery**, from a queue to what processes it: at most once, at least once, exactly once, or
  not said.

### What fails together

A Boundary can say that everything in it is lost together. In its panel, **Fails together** takes
zone, region, data center, site, rack, host or cluster, or your own word; the word is written by
its corner. A zone inside a region nests as Boundaries do. With one selected, **Add another
zone** in `⌘K` draws the next, empty, the same size and beside it.

A Boundary without it never fails as one: that is not read from its name or its kind. Picking
**Availability Zone** or **Region** by name in **Shapes** or `⌘K` sets it, and you can take it off.

## Open points

An open point marks an unresolved question on a shape, connector or boundary. Its kind is
**Tentative** (a working assumption), **Awaiting input** (an answer or review you need) or
**Parked** (put off on purpose).

1. Select one or more shapes or connectors. Several can share one point.
2. Press `I`, or right-click → **Add open point…**.
3. Choose a kind and add context if you like. `Enter` closes; `Shift+Enter` adds a line.

![Choosing an open-point kind beside a service.](../media/guides/open-point-raise.png)

Click a marker to change its kind, edit the context, delete it or **Resolve** it. **Resolve** hides
the marker and moves the point to the resolved list, where you can add a note, reopen or delete it.
On a shared point, **Not this one** takes it off this shape or connector only.

Click the open-point count in the canvas's bottom-right corner to list the points in every view,
and choose a row to go to what it marks. **Spotlight open points** dims everything else; `Esc` or
**Exit spotlight** ends it.

![The Open points list.](../media/guides/open-point-review.png)

- While presenting, click a marker to read it.
- PNG and SVG exports show markers and a key; untick **Open point markers** to leave them out.
- Deleting a shape or connector detaches it from a shared point. A copy gets its own point.
- Anyone can [reply](collaborating.md#replies) under a point to talk it over, alone or in a live
  session. Replies are saved with the diagram.

## Proposed changes

Sketch a change in the diagram it would change, and say which parts are proposed. Select shapes or
connectors and say so: **Status**, in **Details**, is **Existing** or **Proposed** for one of them, and
**Mark as proposed** in `⌘K` is for everything selected. **Mark as existing** takes it back. Each is one
undo step.

A proposed shape is drawn as an outline over a hatched fill, with the word **PROPOSED** above it. A
proposed connector keeps its own line, arrowhead and, for an asynchronous one, its dashes, over a
faint band of the same hatching. Nothing moves and nothing changes size. The marks show in every
style, in light and dark, while presenting and in exported images.

![Pricing and Tax rules drawn hatched under PROPOSED, their connectors over a hatched band, and the Checks list saying the proposed parts and relations are not read.](../media/guides/proposed-change.png)

- A connector to a proposed shape is proposed too, marked or not. So is a Junction that only led
  to or from what is proposed, with its other connectors.
- The mark belongs to one drawing. A part drawn in several views is proposed only where it is
  marked, and it exists if any view draws it as existing; its proposed drawing says **Exists
  elsewhere**.
- [Checks](checking-a-diagram.md#what-is-proposed), impact, [outages](outage.md), the command line and agents read
  what exists, and list what is proposed on its own. Each can read the design as it would be when
  you ask.
- A [walkthrough](flows-and-presentation.md#as-it-is-and-as-proposed) can show the design as it is, then as proposed.
- An [alternative](history.md#alternatives) in history is a whole other version of a diagram; a proposed mark
  shows the change and what it changes in one picture. Merging an alternative brings its marks as
  they are.

## Write rich text

Press `T`, then `Enter` to edit Markdown. **Aa** sets font, alignment and background (**Card**,
**Marker**, **Banner**).

| Write | Get |
| --- | --- |
| `#`, `##`, `###` | Headings |
| `**bold**`, `_italic_`, `~~struck~~`, `==highlight==` | Emphasis |
| `` `code` ``, fenced block with a language | Code |
| `- item`, `1. step`, `- [ ] todo` | Lists |
| `> quote`, `> [!WARNING]` | Quote, callout (NOTE, TIP, IMPORTANT, WARNING, CAUTION) |
| `\| A \| B \|` + `\| --- \| --- \|` | Table |
| `---` | Divider |
| `[words](https://…)`, `[words]{.rose}` | Link, coloured words |

| Keys while editing | Does |
| --- | --- |
| `⌘B` `⌘I` `⌘E` `⌘⇧X` `⌘⇧H` `⌘K` | Bold, italic, code, strikethrough, highlight, link |
| `⌘⇧8` `⌘⇧7` `⌘⇧9` | Bulleted, numbered, checklist |
| `⌘⌥1`–`⌘⌥3` | Heading 1–3 |

![A Text shape's Markdown editor and format bar.](../media/guides/rich-text-editing.png)

## Layout

Shapes snap as you draw, drag or resize them, and a selection offers **Align**, **Distribute**, **Same width**
and **Same height**. [Laying out a diagram](layout.md) covers those and the tools that do more:
**Make room**, **Tidy up**, **Arrange**, **Check layout** and **Lock position**.

## Appearance

**Appearance** sets how diagrams are drawn. Open it with the palette button in the canvas's
bottom-right corner, or from `⌘K`. In the desktop app
it is also in **Settings → Appearance**, for when no diagram is open.

It opens beside the canvas, so the diagram is the preview. The tools, **Present**, **Share** and
the canvas's corner controls step back until you press **Done**. It has three tabs:

- **Styles**: pick **Clean**, **Draft**, **Sketch** or one of your own. Your first change on the
  other tabs saves a copy as a style of your own, kept on this device. **Export…** saves it as a
  `.draftstyle` file, which holds no diagram, and **Import style…** brings one in.
- **Canvas**: a colour set, a canvas colour (any colour; words and shapes stay readable on it), a
  brand colour for what is selected and what to press, and a backdrop pattern or **Your SVG…**.
  Image exports draw the backdrop, except transparent ones. The next-shape suggestions switch is
  here too, and so is **Draft Canvas pointers on the canvas** ([Pointers](accessibility.md#pointers)).
- **Drawing**: drawing hand, line weight, corners and shadows, for everything or for one shape or
  kind, and the arrowhead, weight and colour rule for connectors. What a line means is never part
  of a style: an asynchronous call is dashed in every style.

![Appearance open beside the canvas: a gallery of styles, Clean, Draft and Sketch, each a card with a small diagram drawn in it, and the diagram still in view.](../media/guides/appearance.png)

A style changes how shapes look, never what they are, how big they are or where they sit.

### Style packs

**Style packs**, on **Styles**, are ready-made styles from the
[starters gallery](https://github.com/acltabontabon/draft-canvas-starters#style-packs), each with
drawings, colours and a backdrop of its own. **Load style packs** downloads them from
GitHub and sends nothing about your diagrams; **Add** makes one a style of your own. Some packs use
a dark canvas or a light one whatever your device is set to, in exports too.

![The style packs in Appearance, each a card with a small diagram drawn in the pack on its own canvas and an Add button, beside a diagram now drawn in High seas.](../media/guides/style-packs.png)

To draw a shape with your own picture, pick it under **Shapes** on **Drawing**, then **Choose
SVG…** or **Paste SVG**. The shape keeps its size, its name's place and its connection points.
Text, images, effects and outside references in the SVG are left out. Boundaries, sequences, and
Text, Note and Code shapes take no picture.

### Which style a diagram uses

A diagram keeps a copy of the style it was made with, so its exports and everyone you share it with
see the same picture.

- A diagram drawn in your style follows your changes.
- One with a different look keeps it until you choose **Use my style in this diagram**; undo takes
  that back.
- One with no style of its own is drawn in the style of whoever opens it.

To make new shapes start your way, select one you have set up and run **Save as my default
Service** from `⌘K` (or whichever shape it is): new shapes of that type start with its kind and colour.
**Reset my default Service** goes back. This is a preference on this device, not part of a style.
