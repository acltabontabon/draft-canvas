# Changelog

Notable changes to Draft Canvas. Web and desktop share one version; **Shared**, **Desktop** and
**Web** identify who each change is for. Release notes and in-app What's New are generated from
this file. See [Release notes](docs/reference/releases.md#release-notes).

## [Unreleased]

Beyond boxes and arrows.

Draw freely, the way you would on a whiteboard. Then, when you choose, hold the drawing to the code
it describes: connect a folder of source on your own computer, and the diagram says when the two
no longer match.

Go inside any shape without losing the big picture, and present the result one step at a time. No
account, no server that sees a diagram, and no method you have to follow.

<!-- illustration: grounded -->

### Shared

#### Added

- **Replicas, standbys and peers** — Say that parts of a system stand in for one another. Select a
  shape and choose **Add replica**, **Add standby** or **Add peer**: a preview shows where it would
  go, beside it or in another zone drawn for it, and adds it as one step. A role is written above
  each shape; a path held in reserve is drawn as a pale lane. Each action adds only what it says: a
  replica is a copy until you say it can take over. See
  [Replicas, standbys and peers](docs/guides/shapes-and-connectors.md#replicas-standbys-and-peers).
- **Zones and regions** — A Boundary can say that everything in it is lost together: a zone, a
  region, a data center, or your own word. **Add another zone** draws the next one beside it. See
  [What fails together](docs/guides/shapes-and-connectors.md#what-fails-together).
- **An outage reads what stands in** — Take a primary down and the outage says what is drawn to
  take over, which callers reach it, and what the drawing does not settle. Take a whole zone down,
  or several things at once. A stand-in never reads as a promise: a path with a condition is
  "not settled", and where nobody said who takes over, it asks. See
  [What stands in](docs/guides/outage.md#what-stands-in).
- **What is still open once service is back** — An outage now keeps data and work apart from
  service: a copy that had not arrived, a message handed out twice or not at all, what a store
  keeps. You can say whether a write waits for its copy, how a queue delivers and what a store
  keeps; none of it is guessed from a product's name.
- **Present an outage** — An outage open when you press **Present** stays on screen, and a click
  still takes something else down. A step of a flow can be an outage too: select what is lost,
  choose **Selection down here** in the step's menu, and that step shows what follows. See
  [A step as an outage](docs/guides/flows-and-presentation.md#a-step-as-an-outage).
- **Agents can draw and read all of it** — A connected agent has the same fields, one `standIn`
  step that adds a replica, a standby or a peer the way the editor does, and a `resilience`
  reading of what the diagram says and leaves unsaid. See
  [Resilience](docs/reference/agent-integration.md#resilience).
- **Packages, schemas, policies and models** — An Artifact can now be a **Package** (a library, an
  SDK, a container image), a **Schema** (an OpenAPI description, a protobuf file, an event's
  shape), a **Policy** (an IAM role, an RBAC rule, a network policy) or a **Model** (a classifier,
  an embedding model, model weights). A Package is drawn as a parcel, and each says what it is to
  its neighbours: a service is *built with* a package, *conforms to* a schema, is *governed by* a
  policy and *loads* a model. Find them by name in **Shapes** and `⌘K`: `sdk`, `openapi`,
  `protobuf`, `iam role`, `embeddings` and more. See
  [Shapes](docs/guides/shapes-and-connectors.md#shapes-and-kinds).
- **Source changes in the architecture review** — The GitHub Action now also says what a pull
  request makes the source read differently for every diagram connected to it, in the same job
  summary as the review. It never fails a build, and is one line when there is nothing to look
  at. `source-changes: false` leaves it out. See
  [As a GitHub Action](docs/guides/checking-a-diagram.md#as-a-github-action).
- **Source changes before a diagram exists** — In a repository where no diagram is connected to a
  source, `draftcanvas changes` and the GitHub Action now read the source on its own and say, in
  a few lines, what a pull request adds or takes away between the parts of the system. It ends by
  saying how to draw what was read. See
  [With no diagram](docs/reference/command-line.md#with-no-diagram).

#### Changed

- **File format 42** — Diagrams from 2.0.0-rc.1 and from 1.x open unchanged. One saved by this
  version does not open in 2.0.0-rc.1.
- **A fallback that is down no longer absorbs an outage** — An outage used to say work "falls back
  to" a shape that was itself down. It now reads that route as lost too.
- **An AsyncAPI document joins its application to its channels** — The application an AsyncAPI
  document describes is now linked to each channel it sends to or receives from, where only its
  operations were. A pull request that adds or takes away one is told so, with or without a
  diagram. The first read of such a source after updating says the reader changed.
- **A shorter source report** — `draftcanvas changes` says a sentence once when two readers found
  the same thing, and names a connector by its two ends. Something drawn from a file that is not
  read to its end is listed only when the change touches that file, and counted otherwise.
  `--brief` writes one line when nothing is to be looked at.
- **Spring Boot applications are read more as they are** — An application behind a config server
  is called by the name its own configuration gives it, and one that keeps its name in
  `bootstrap.yml` is read by that name. An application written the way Spring Boot first was, and
  a Feign client under its older name, are now found. The first read of a source after updating
  says the reader changed.
- **An agent sees what it drew** — A new diagram from an agent comes back to it with a picture of
  the result, where it used to get numbers and had to ask for a picture in a second call, which
  most did not. It is told to look before reporting.
- **Fewer connector labels cut short** — When the arrangement chosen for an agent's new diagram
  leaves a connector too short for its words, the same arrangement with more room is tried and
  kept where it shows them, hides nothing more and crosses nothing more.
- **A long fan stands in two lines** — One shape calling six or more that call nothing else used
  to be drawn as a single file, a strip down a diagram taller than the screen. A new diagram from
  an agent now staggers them in two lines where that fits the screen clearly better and crosses
  nothing more: about half as deep.
- **Shapes in a row sit level** — In a diagram that reads down the page, a Data Store or another
  shape drawn as a glyph stood a little above the cards beside it, its box centred on theirs. Its
  drawing is centred on them now. Arrange and agents' diagrams both. A view is also turned the
  other way when that reads better and fits the screen better, each by a little, where it used to
  need one of them by a lot.
- **A step an agent adds to a path goes into the path** — When an agent puts a new shape between
  two that were connected (a gateway between an app and its API), what stands past it slides along
  to make room, as **Make room** does, and the new shape sits on the line. It used to be set down
  beside the path with the path doubling back through it. Nothing is laid out again, a shape whose
  position you locked stays, and the agent is told what moved.
- **A technology with no logo is written on its shape** — "Kotlin + Ktor", "Go, gRPC" or
  "In-house rules engine" used to show as the same plain mark, with the words only in Details. They
  are now written under the shape's name wherever it has a line for them, and a shape sized by an
  agent or by Arrange is given that line. A product with a logo is still its logo, and a name
  that already says the technology ("SendGrid") does not repeat it.
- **An agent knows how to draw before its first call** — A connected agent is now shown every
  operation with its arguments, each shape type by name, and how long a name and a description
  read well, where it was shown one tool and had to ask twice. The Draft Canvas skill says what it
  is for, so an agent reaches for it when you ask for a diagram without naming it, and it opens
  with the handful of rules that decide how a diagram comes out, and how to draw one from a
  description. Agents you have already connected pick both up when the app updates.
- **An agent is steered to the shapes that say more** — A request that sends everything as a plain
  service is answered with the kinds its own names point to (an API, a gateway, a worker, a cache,
  a queue), each with the change to make. A connector that runs round the whole diagram comes with
  the pair of linked junctions that would replace it. And a type written as the thing is called
  ("mobile-app", "orders-db", "payments-api") is drawn as what it ends in, where it was refused.
- **A shape keeps its size under its words** — A Data Store or an Artifact with a description is
  drawn at the size of one without, with the description under it at a readable width. It used to
  grow with its caption, to twice the size of the store beside it. A Service with a long
  description gets a wider box before a taller one, and of two shapes of a kind side by side the
  one with fewer words is no longer drawn the larger. This is for shapes sized from now on, by an
  agent or by Arrange: a diagram you already have is drawn as it was.
- **What an agent adds lands beside what it belongs with** — Each shape an agent adds to a diagram
  is placed beside the shape it connects to, on the end of the row that shape's other targets
  stand in when there is one, and the way the diagram already reads. Several added at once used to
  be set down together in one row, often far from all of them. When there is no good place for
  one, the agent is told so with the arrange that makes room, where it was told nothing was wrong.

#### Fixed

- **Arrange and adding from a source in Firefox** — In Firefox on a Mac, the part of the
  app that arranges a diagram measured text in a different font from the one drawn, up to a sixth
  narrower. Boxes came out sized for words that were not the ones shown. It now arranges with the
  measurements the page itself makes.
- **A new shape no longer lands on another** — A shape added from `⌘K`, the toolbar or its key,
  before the mouse had moved over the canvas and with nothing selected, went to the exact middle
  of the view even when a shape was already there, which is where a diagram just opened usually
  has one. It now goes beside it.
- **`⌘K` leads with the shape you named** — Typing a shape's name now finds that shape first:
  `tls` is Add TLS Certificate, not Add Reverse Proxy, and `firewall` is Add Firewall, not Add
  WAF. A shape that had the word as one of its other names used to come out ahead.
- **A build file that does not parse is no longer read as a removal** — A `pom.xml` whose tags
  stop matching is read up to there and said to be not read to its end. What it declares after
  that is not compared, where it used to read as no longer found.
- **Large changes are arranged in about half the time** — An agent's change, a new diagram from an
  agent and what you add from the Sources panel routed every connector again for each arrangement
  they tried. A change of fifty shapes now gets twice as far in the time it has, and comes out
  with fewer connectors left crossing a shape.
- **A connector no longer runs through its own shape's words** — A line leaving the side of a
  shape drawn as a picture (a gateway, a service, a data store) could turn inside that shape's box
  and cross its own name or description. It now keeps clear of the words, on the canvas and in
  exports.

## [2.0.0-rc.1] - 2026-12-11

Beyond boxes and arrows.

Draw freely, the way you would on a whiteboard. Then, when you choose, hold the drawing to the code
it describes: connect a folder of source on your own computer, and the diagram says when the two
no longer match.

Go inside any shape without losing the big picture, and present the result one step at a time. No
account, no server that sees a diagram, and no method you have to follow.

<!-- illustration: grounded -->

### Shared

#### Added

- **A viewer for reading diagrams** — Where a window is too small to draw in, and wherever a
  diagram is read-only, it opens in the viewer: pan and zoom, tap a shape for its details and
  links, what it reaches and the flows it is in, go between levels with Back and Forward, and
  follow a walkthrough. Share links, your own diagrams and a view-only place in a live session all
  read the same way. Choose **View only** from `⌘K` to look without editing in any window; **Edit**
  brings you back. See [Where you can edit](docs/guides/viewing.md). <!-- highlight -->
- **Keys of your own** — Give any command a key you choose. In `⌘K`, press `Tab` on a command (or
  click its keys) and press the keys you want; `?` lists yours first, each with **Reset**. If
  another command has the key, you are asked before it is taken. Kept on this device. See
  [Keys of your own](docs/guides/keyboard-and-commands.md#keys-of-your-own).
- **An Evidence lens** — **Evidence lens**, in the Sources panel and `⌘K`, marks every shape and
  connector with how what it cites stands in what was last read: matched, reads differently, not
  found, or not compared. Click a mark for its references. What you kept as drawn or left out is
  still read and compared, and shows there without being offered. See
  [The Evidence lens](docs/guides/connected-sources.md#the-evidence-lens).
- **Source changes for a pull request** — `draftcanvas changes --base origin/main` says what a
  change to the source means for every diagram connected to it, in the same words the review uses,
  as Markdown or JSON. It reads the repository's history itself, runs no `git` and changes no
  diagram. See [Changes for a pull request](docs/guides/connected-sources.md#changes-for-a-pull-request).
- **The editor and the viewer are one canvas** — Making a window smaller while you work finishes
  what you were doing first, then shows the viewer; growing it brings the editor back. The camera,
  the level you are in, what is selected and your undo history are exactly as they were, and
  nothing is reloaded or saved by the change.
- **Search the library** — `⌘K` on Home finds diagrams by name and the shapes, flows and words
  inside them, with projects and a few commands. Each result says why it is there, and choosing a
  shape opens its diagram on it, in the view it is drawn in; a flow opens in the **Flows** panel.
  In a diagram, `⌘K` reaches **Other
  diagrams** too, with a way back. See
  [Search the library](docs/guides/keyboard-and-commands.md#search-the-library).
- **Related diagrams** — Quick Look lists other diagrams that name the same parts or are
  connected to the same source, each saying which, and lets you dismiss one. **Connections** shows
  one diagram with what relates to it, grouped by why, one step out at a time.
- **Versions in Quick Look** — Quick Look lists a diagram's saved versions, shows one as it was,
  and opens it as a copy, without opening or changing the diagram. See
  [From the Library](docs/guides/history.md#from-the-library).
- **Projects as folios** — A project opens on the diagram you choose with **Start here**, shows
  the cover you pick on Home, says what it holds and what it is connected to, and can be pinned.
  Nothing on disk moves. See [Projects](docs/guides/library.md#projects).
- **Home, at a glance** — Home shows **Continue working** and **Projects** together, no tabs to
  switch: pinned diagrams first, then what you worked on last, each called by its name or by what
  it draws. Draft Canvas can also open on the diagram you had open last.
- **A library that keeps itself in order** — An unnamed diagram is called by what it draws, with a
  name to keep or dismiss in Quick Look. **Smart** places list unfinished thoughts, architectures,
  interactions, diagrams connected to code, ones with changes to review, older ones and duplicates,
  each by a stated rule. A search can be saved as a collection. See
  [Names, smart places and duplicates](docs/guides/library.md#names-smart-places-and-duplicates).
- **Recently deleted** — Deleting a diagram, or a Quick Draft in the desktop app, moves it to
  **Recently deleted** for 30 days, with **Undo**; **Restore** puts it back with its pins and
  collections. A project's file in the desktop app goes to the system's Trash, after asking. See
  [Delete and restore](docs/guides/library.md#delete-and-restore).
- **One Library** — The web and desktop apps share one Library. Find a diagram by its name or the
  shapes inside it, **Browse** projects, folders and your own collections, **Filter** by project
  and date, and switch between a gallery and a list. Pin what you use most, archive what you're
  done with (nothing is deleted), and press `Space` for **Quick Look** at a diagram without opening
  it. Select several to pin, archive or collect them at once; every change can be undone. See
  [The Library](docs/guides/library.md).
- **Your diagrams as they look** — Home and the Library show each diagram in its own style, with
  its shapes, words and connectors, instead of an outline. A large diagram is framed on its
  architecture; nothing in it is hidden. Previews are drawn in the background, kept on this device,
  and follow light and dark.
- **Draft Canvas Preview** — Try what's next at `preview.draftcanvas.dev`, before it reaches
  Stable. Preview says so beside its name and in About, keeps its diagrams apart from your
  everyday ones, and has a relay of its own. **Bring to Stable** copies the diagrams you want to
  keep, and optionally their history and your styles, tab to tab, after you confirm in Stable.
  Nothing is replaced, and trying again never brings anything twice. See
  [Draft Canvas Preview](docs/guides/preview.md).
- **A welcome to 2.0** — The first time an existing workspace opens in 2.0, Home says so once:
  your workspace is ready, and your diagrams are upgraded as you work with them. Each copy
  of a 1.x diagram is kept as it was. It's put away for good with one click, and **Explore what's
  new** opens What's New.
- **Bring your own relay** — Run a live session through a relay you, your organization or someone
  you trust runs: paste its address in **Collaborate**, connect, start. The whole session goes
  through it, encrypted end to end, and never through Draft Canvas. The relay is one small program
  to deploy with Docker, Kubernetes or as a binary, no account needed. See
  [Run your own relay](docs/guides/relay.md). <!-- highlight -->
- **Your relays** — **Settings → Collaboration** keeps the relays you use, tests them, and imports or
  exports a `.draftrelay` file to hand one to your team. Access tokens never leave the keychain or
  the tab they were entered in.
- **Keep a diagram matched to its source** — A diagram connected to a source is looked at again
  by itself, and the Sources chip says when something you drew reads differently there: **3 to
  review**. Review each change on the canvas, drawn over the diagram, and **Apply** it, **Keep as
  drawn**, mark it **Not relevant here**, or put it off for **Later**. Formatting and comments say
  nothing, a file that moved keeps its reference, nothing unread is ever called gone, and switching
  branches is never taken for a change. See
  [Keep a diagram matched to its source](docs/guides/connected-sources.md#keep-a-diagram-matched-to-its-source). <!-- highlight -->
- **One thing in more than one view** — **Draw this in another view…** puts the same Service, Data
  Store or other part in a second view. Rename it or change its kind or technology in one place and
  every drawing follows; each keeps its own position, colour and notes, and one can keep a name of
  its own. `G` goes to where else it is. See
  [Explain a system at different levels](docs/guides/depth.md#draw-one-thing-in-more-than-one-view). <!-- highlight -->
- **Walkthroughs across views** — A step of a flow can go inside a shape, play that shape's own
  flow, and come back out to the next step, so one presentation explains a system at more than one
  level. In **Flows**, choose **⋯ → Go inside here** on a step. See
  [Go inside a shape](docs/guides/flows-and-presentation.md#go-inside-a-shape). <!-- highlight -->
- **Write a flow in the Flows panel** — Click a step's caption to write it. **Add this view** adds
  a step that shows what is on screen with nothing singled out, and **Add selection** one that
  lights the shapes and connectors you have selected.
- **Build up** — Turn it on for a flow and its picture arrives as you tell it: each step brings in
  its own shapes, and its connector draws itself once.
- **Presenter notes** — **⋯ → Note…** keeps what you want to remember to say at a step. Press `N`
  while presenting to show your notes in the bar. They are part of the diagram and show on the
  screen you present from, so anyone who can see it can read them.
- **What a shape reaches** — When there is more to a shape than the canvas already shows, its
  toolbar says so in one quiet line: the parts inside it, how far its arrows reach, what reaches
  it, the flows it is in and its references. Click one to see the answer lit on the canvas; `Esc`
  leaves it, with the selection, the camera and the drawing untouched. See
  [Ask about one shape](docs/guides/checking-a-diagram.md#ask-about-one-shape).
- **What's around this?** — Select a shape and choose it in `⌘K` or the right-click menu to light
  everything it reaches and everything that reaches it, by any relation.
- **A fuller example** — **Try an example** now opens a small online store that shows what a
  diagram can hold: a view inside one of its applications and another inside that, one part drawn
  in two views, and a walkthrough that goes inside and comes back out.
- **Proposed changes** — Mark shapes and connectors as proposed to sketch a change in the diagram
  it would change: a proposed shape is drawn hatched with the word **PROPOSED**, a proposed
  connector over a faint band of the same hatching. Checks, impact, outage walks, the command line
  and agents read what exists and list what is proposed on its own; **Include proposed** in **Checks**,
  `--with-proposed` and `include: ["proposed"]` read the design as it would be. A step can
  **Show as it is** or **Show as proposed** while presenting. See
  [Proposed changes](docs/guides/shapes-and-connectors.md#proposed-changes).
- **Context on a part** — **Details** holds why a part exists, who looks after it and up to five
  links, all optional. See [Context](docs/guides/shapes-and-connectors.md#context).
- **Replies on open points** — Reply under an open point to discuss it; two people replying at
  once both keep their reply. See [Replies](docs/guides/collaborating.md#replies).
- **Checks** — The status bar counts what the drawing itself says is unfinished or loops back on
  itself: a queue nothing consumes, services that call each other in a loop, connectors that lead
  nowhere, each said as a fact about what is drawn. Open the list to go to each one, in any view.
  <!-- highlight -->
- **Check a diagram from the command line** — `draftcanvas` reads a diagram with the editor's own
  code and reports what it finds: `inspect`, `check`, `impact`, `diff`, `review`, `render` and
  `discover`. It never changes a diagram and has no network code. See
  [Checking a diagram](docs/guides/checking-a-diagram.md).
- **Rules of your own** — Declare what must hold in a `draftcanvas.json` (a client goes through
  the gateway, one writer per data store, nothing outside a boundary reaches its database) and
  `draftcanvas check` reports what breaks them. A waiver needs a reason and can expire.
- **Evidence that is checked** — `draftcanvas check --repo` holds the files and names a diagram
  cites against the repository, and says which are gone, moved or no longer there. A Docker Compose
  file the diagram refers to is compared with it too.
- **What a change would touch** — `draftcanvas impact` lists what a part reaches and is reached by,
  what it shares and crosses, and what the outage walk says fails if it stops.
- **Architecture review for pull requests** — `draftcanvas review --base main` writes what each
  diagram changes about the architecture since the base revision, and the findings that came with
  it, as Markdown for a job summary.
- **A GitHub Action, and a download** — Each release attaches the command-line tool as one file,
  with a checksum and a build attestation. `uses: acltabontabon/draft-canvas@<release>` reviews a
  pull request with it and writes the report to the job summary.
- **Linked Junctions count** — A connector drawn in two halves that meet at a linked Junction is
  read as one relation by checks, impact, rules and the architecture diff, in one view or across
  views.
- **Checks and impact for agents** — An agent can ask `read_diagram` for what the checks find
  (`include: ["checks"]`) and for what a change to one element touches (`impact: {element}`).
- **Connected sources** — Connect a diagram to a folder of source on your own computer and see
  what it holds: applications, stores, brokers and project folders, with what was inferred said to
  be inferred. Nothing is run or sent anywhere. Run **Connect a source…** in `⌘K`. See
  [Connected sources](docs/guides/connected-sources.md#connect-a-source). <!-- highlight -->
- **Add what a source holds** — Tick what you want from the list and see it on the canvas before
  it is added, as one undo step. Shapes you already drew do not move, and **This is…** attaches a
  reference to one of them.
- **Read again** — A second read says what is new, changed, no longer found or not compared.
- **Read a Spring Boot project** — A connected source that holds Spring Boot applications is read
  as an outline: its applications and how each is organised, where requests come in, what it
  talks to, what it stores and what it publishes and consumes, each with the file and line it
  was read from. It is read as text and no build is run; what the source does not say is listed
  as not resolved, never guessed. See [Spring Boot](docs/reference/source-readers.md#spring-boot).
- **Across sources** — With two sources or more connected, the Sources panel lists what in one may
  talk to what in another, but only where both declare the same host, service name or channel on
  the same brokers, and that key points at one thing only, and says why. Confirm one to see it
  drawn as a connector carrying both sides' references, set it aside, or pick the other end
  yourself; nothing is joined until you do. OpenAPI and AsyncAPI documents are read too. See
  [Across sources](docs/guides/connected-sources.md#across-sources).
- **Read a repository from the command line** — `draftcanvas discover` lists what a folder holds
  (the applications, stores and brokers a Compose file declares, a Spring Boot application's
  outline, and the kinds of project there are) as a snapshot of names and locations, never file
  contents. `--compare` says what two snapshots hold differently, and `--across` lists the
  candidates between sources. Nothing is run or sent anywhere.
- **References you can check** — A shape's Details shows where each reference was read, from which
  source and at what commit. With the folder connected, **Check now** says whether each is still
  there.
- **Source references stay on your device** — A live session, a read-only link, an editable PNG or
  SVG and the download for Use in docs leave out the files and lines your shapes cite unless you
  tick **Include source references**. The `.draftcanvas` file, backups and history keep them, and
  a collaborator's change to one is dropped unless you share them. See
  [Privacy and security](docs/reference/privacy.md#connected-sources).
- **Arrange your way** — The Arrange preview has **Spacing** (Snug, Standard or Roomy) and always
  offers both reading directions. `⌘K` has **Arrange left to right**, **Arrange top down**,
  **Arrange with more room** and **Arrange snug**.
- **Suggestions that follow your drawing** — The next-shape suggestion goes the way the work
  through a shape already runs, left or up as well as right or down, and takes the next clear spot
  in a row or column of branches you already drew. Nothing you drew moves. See
  [Connect shapes](docs/guides/shapes-and-connectors.md#connect-shapes). <!-- highlight -->
- **Queue → Worker** — From a Service, `]` and the connector picker offer a Queue and the Worker that
  processes it. When the Service already sends work to a Queue nothing processes yet, it offers a
  **Worker for** that Queue instead.
- **Data Stores that match** — A suggested Data Store is SQL or NoSQL when most of the view's Data
  Stores already are, and its tooltip says so. Setting a technology later can still change it.
- **Tidy up clears crowded captions** — A caption a shape, another caption, a line or an arrowhead
  crowds is moved along its own line, or, if that can't help, its connector is re-routed or a shape
  nudged a little. Pinned ends, bends you drew and locked shapes stay as they are. A caption it can't
  clear is named, and **Check layout** counts crowded captions too. See
  [Tidy up](docs/guides/layout.md#tidy-up).
- **Lock position** — Once a shape is where it belongs, lock it with the padlock in its options, on
  right-click or in `⌘K`. It stays exactly where it is and as big as it is: dragging, resizing, the
  arrow keys, Align, Make room, Arrange, Tidy up, a collaborator and your agent all work around it.
  You can still rename it, restyle it and connect to it. Align lines the other shapes up on a
  locked one, and dragging a selection moves only its free shapes. See
  [Lock position](docs/guides/layout.md#lock-position).
- **File format 41** — Every 1.x diagram opens with its meaning unchanged. Diagrams saved by this
  version do not open in 1.x. Before its first save here, each 1.x diagram is kept exactly as it
  was.
- **Pointers of its own on the canvas** — With a mouse or a trackpad, the pointer over a diagram
  is now Draft Canvas's: an arrowhead with a curved back that says what a press would do there. It
  gains a dot over what can be moved, becomes a ring with a wire where a connector can start and a
  filled ring where one would land, shows which way an edge resizes, and is a pencil, an eraser or
  a frame for panning when those are in hand. It is light on a dark canvas and dark on a light
  one, and never moves by itself. Text, menus, panels and buttons keep your system's pointer, and
  **Draft Canvas pointers on the canvas** in **Appearance → Canvas** turns it off everywhere. See
  [Pointers](docs/guides/accessibility.md#pointers).
- **More… in every right-click menu** — The last row of a shape's, a connector's or a selection's
  menu opens `⌘K` on everything that applies to it, including what the menu leaves out, such as
  **Connect to…**. On the empty canvas it opens `⌘K` itself. See
  [Command palette](docs/guides/keyboard-and-commands.md#command-palette).
- **Connect a source from the canvas** — **Connect a source…** is on the canvas's right-click
  menu, and in a browser that can read folders, a folder of source or a snapshot file dropped on
  the canvas connects it. See [Connect a source](docs/guides/connected-sources.md#connect-a-source).

#### Changed

- **Hold in place is now Lock position** — A shape you held in place for Arrange and Tidy up is
  now locked: it also stays put when dragged, nudged or resized. **Unlock position** frees it, and
  **Let go** is gone from `⌘K`.
- **A quieter `⌘K`** — The command palette opens on a few things to do next from where you are:
  the shapes to start with on an empty view, what a selected shape or connector can do, and the
  commands you ran last, with **Show all commands** for everything else. Search answers to the
  words you would say (`kafka`, `postgres`, `cleanup`, `layout`), forgives a slip in a longer word,
  and lists what it finds under **Commands**, **In this view**, **In other views**, **Flows** and
  **Other diagrams**, best match first. Each row leads with the shape it is about, and the canvas
  stays readable behind the palette. See
  [Command palette](docs/guides/keyboard-and-commands.md#command-palette).
- **Diagrams open in one piece** — Opening a diagram no longer cuts to a canvas still putting
  itself together, shapes first and connectors a moment after. The screen you are leaving fades
  out, the canvas stays covered while it is drawn, with a small diagram drawing itself and the
  name of what is opening if the wait is long enough to read, and then the whole picture fades
  in. The same sign now shows wherever something is on its way: the Library, a folder being
  opened, history, proposals and style packs.
- **A Library that knows where it is** — The Library's page is named for what you are looking at
  (a project, a collection, **Recent**) and says that place's own numbers. One row finds, filters,
  orders and switches between gallery and list; one **New diagram** makes a diagram where you are;
  and what is done to a place is in its **⋯** menu. The sidebar starts open as an index of your
  places, and **Browse** puts it away. The list shows a small drawing, where each diagram is and
  when it was edited, and a blank diagram says **Still a blank page** instead of showing an empty
  frame. A diagram found by something drawn in it opens there. See
  [The Library](docs/guides/library.md).
- **A canvas to the edge** — The status bar is gone. Two small groups float in the canvas's bottom
  corners: the diagram's state on the left, the canvas's own controls on the right. At rest the left
  shows only the history clock; a dot while a change is being stored, **Saved** for a moment after,
  and a failed save, a live session, a connected source or agent access only while each is true.
  The zoom is one percentage that opens a slider, presets and **Fit to view**; `⌘+`, `⌘−` and the
  wheel work as before.
- **Arrange's preview, as one card** — What the arrangement does sits beside **Result**, **Before**,
  **Moves**, **Cancel** and **Apply**. Under them are the reading direction, the flow to follow and
  the spacing. What it could not finish is said inside the card, and the result is framed above it.
- **History, as a journal** — The history clock opens a short journal: the current version, what is
  kept from before, **Explore timeline** and **History settings…**, and where the diagram is kept.
- **Present appears when there is something to present** — On an empty canvas **Share** stands
  alone; **Present** arrives beside it with the first thing drawn. **Flows** (`F`) is always there.
- **Presenting puts the diagram first** — **Present** opens on the whole view as it is drawn, with
  nothing dimmed and no column kept aside for words, tells each step with its words set on the
  picture where the step leaves room, and gives the whole view back at the end. The stroke along a
  step's connector follows what the connector says it is (a call, a reply, an event, a write), once;
  a step through a linked junction names the shapes it joins, not the junction's letter twice. The
  strip at the bottom holds every control, with one **Exit**, and steps back while you talk.
  **Focus** (`M`) chooses how much stays in the picture: Spotlight, Isolation or Unfold. `F` makes
  the window full screen and `⇧R` plays a step again. Nothing new is written into a diagram. See
  [Present](docs/guides/flows-and-presentation.md#present).
- **What a step is tied to** — Under a step's words, labels say the technology of a data store or
  messaging shape at either end of its connector, **read in source** or **inferred from source**
  where the connector cites a connected source (with a small mark on the connector), and
  **proposed** where it is. An event taken from a stream is drawn apart from one handed over by a
  queue or a topic, and a step that publishes and delivers through one shape plays them in that
  order. Code on a step's connector is under the words when you ask for it (`D`), where it used to
  show in the strip with every such step. In a sequence, the point that crosses follows the message's kind.
- **Reading a flow in the viewer** — A walkthrough read in the viewer, from a share link too, draws
  each step's connector by what it is, as **Present** does, and can be read full screen (`F`).
- **Editing a connector** — The connector's panel opens clear of its ends, bends and label, in open
  canvas near it, so you can drag them without closing or moving it. Drag toward the panel and it
  folds to its header until you let go. Shape and connector panels share one header: drag it to move
  the panel, and **×** or `Esc` closes it. A recovery action opens beside the panel from its row, and
  less-used options, including **Existing** or **Proposed**, are under **Details**.
- **Panels and menus over the canvas** — They keep the app's own colours and look over any diagram
  style, so they never read as part of the drawing.
- **Finding your way back** — Coming back out of a shape returns you to the view you left, panned
  and zoomed as it was, where it used to refit the whole view. `⇧G` and `⌥G` now go back and forward
  through every room you stepped into and every place you jumped to, and going to a search result,
  a Checks row or a linked junction in another view is one move, where it used to land and then
  move again. A view you arrive in is never shown larger than it is drawn.
- **Pinned views fit the window** — A view pinned on a step is now a part of the diagram and not a
  zoom level, so it shows the same thing on a laptop and on a projector. The part taken is outlined
  on the canvas when you take it and when you point at its step.
- **Presenting** — Looking inside a shape no longer ends the story: come back out and it carries on
  from the same step.
- **Comparing versions** — Changing what kind of boundary a group is now counts as a change of
  meaning, not of style.
- **Editing together** — Two people can change the same shape or connector at the same moment and
  both keep their change when they changed different things about it: one renames it while the
  other moves it. Undo takes back only the detail you changed. Everyone in a session needs this
  version: copies on different file formats are told so, in either direction, and don't join.
- **Accepting a suggestion** — What you accept is what the suggestion showed. If the diagram changed
  under it, such as someone else giving that Queue its Worker, it shows again as it is now, ready
  for `Tab`.
- **About, What's New and Release History, as one place** — **About Draft Canvas** now has three
  sections a press apart, in a panel that keeps its size. What's New leads with the release you
  have installed, and tells 2.0 in five chapters, each with a picture drawn from the **Online
  store** example and one thing to try; every release has a page of its own with its full notes,
  read inside the app and offline; and Release History lists them all by month and can be
  searched, notes included.
  Going back from a release returns to the line, and the search, you left. About itself says what
  Draft Canvas is and which version and channel you have installed, and holds the one link for
  supporting its development, which nothing else in the app brings up. `⌘K` reaches **What's new
  in Draft Canvas** and **Release history** directly, on Home and in a diagram. See
  [Command palette](docs/guides/keyboard-and-commands.md#command-palette).

#### Fixed

- **The canvas's foot** — The Tidy up, Arrange and source review bars, the selection strip, a
  playing flow's bar, the bar for following someone in a session and the Evidence lens's card sit
  above the status corners, not over them. The selection strip steps aside while a layout preview
  is up.
- **Dragging** — A shape let go of quickly, or while the app was busy, is saved where you let go
  of it. It could be drawn there while the diagram kept it short of that place, or where it
  started, and it jumped back at the next change.
- **Hints** — A hint waits for you to move the pointer when a click moves a button under it, so
  opening a shape's colours no longer brings up the hint of the button that slid into place, over
  the colours you were about to pick.
- **Arrange around a flow** — Following a flow lays its steps out in one straight line again, and
  finishes on a small diagram. Following Order dinner on the Microservices starter said "Stopped
  early on a large diagram" at every spacing, with one of its steps out of line.
- **Gateway** — A Gateway no longer draws a small arrow of its own leading in, which read as a
  second arrowhead on the end of any connector into it. The gate now stands on the shape's edge,
  so a connector arrives at it. Its connection points have not moved.
- **Connection points** — A shape's connection points answer where a connector's words lie across
  them. On a short connector the caption fills the gap between its two shapes, and reaching for a
  point there did nothing or selected the connector: most often between shapes packed close
  together inside boundaries, and not in a diagram just opened and still zoomed out, which made it
  look as if restarting had fixed it. The words still select their connector everywhere else.
  Connection points also answer straight after a shape is selected, nudged or moved by Undo.
- **Find and replace** — Replacing part of a connector's label leaves no stray space behind, and
  replacing all of it removes the label.
- **A release that goes missing** — A shape being dragged, a connector being drawn, a Make room
  drag or a Pencil stroke ends when its release never arrives, as when you let go over another
  window or a system dialog takes the pointer. The shape or line followed the pointer with no
  button held until the next click, and the keyboard did nothing meanwhile. Now the drag is given
  up at the next move, with nothing changed; a stroke is kept as far as it got.
- **A save that failed, in a browser** — Closing the tab asks first while a save has failed. The
  edits since the last good save were dropped without a word.
- **The viewer on a phone** — A walkthrough's start button fits a phone's width. On a screen
  narrower than about 400 points it ran past the right edge and was cut.
- **An empty canvas, previewing** — "Start drawing." steps aside while a change is shown
  before it is written: rows ticked in a connected source, an agent's work, a proposal under
  review. It used to show through the shapes that would be added until you chose **Add**.
- **A change from source, applied** — The view stays where it was when you apply the last change
  under review. It slid sideways by about a shape's width as the review closed, leaving the
  leftmost shapes half out of the window.
- **Collaborate in a small window** — **Start session** stays in view. With a relay's address open
  in a window about 720 points tall it was scrolled out of the dialog, with nothing to say so. The
  note for a relay on this device now says what it means: the connection to it has no TLS.
- **Select all on a large diagram** — Selecting everything on a diagram of hundreds of shapes, and
  clearing that selection, no longer freezes the canvas for seconds. The connection points of many
  shapes selected together appear and go at once; one shape's still fade.
- **Live sessions** — A collaborator who joined by session link is brought back, or told within
  two minutes that the session was lost, when the connection that was bringing them back drops
  too. They could stay on "Reconnecting…" for good. A slow connection that is still sending is
  kept, not replaced part-way, and collaborators keep their credit in History when a session ends
  because its owner opened another canvas.

#### Removed

- **Smart Ink** — The Pencil no longer turns a rough box, cylinder or arrow into a shape or a
  connector, and **Convert to shape** is gone from the right-click menu and `⌘K`. The Pencil keeps
  **Sketch**, **Highlight** and **Erase**; `P` picks up the pencil and no longer switches modes.
  Your diagrams are unchanged: shapes and connectors Smart Ink made stay ordinary shapes and
  connectors, and every sketch and highlight stays as drawn, including a drawing it never
  converted. The inks and widths you chose are kept. To add a shape or a connector, use the shape
  tools and a shape's handles. See [Sketching](docs/guides/sketching.md).
- **Editing on phones and in small windows** — The editor is shown in a window of at least
  713 × 500 (733 × 546 on a touch screen); a smaller one shows the viewer instead of a squeezed
  editor. Tablets and touch-screen laptops with that much room edit as before, with a finger, a pen
  or a mouse. Your diagrams are unchanged: open them in a larger window to edit. A new diagram is
  offered on Home only where there is room to draw one. See
  [Where you can edit](docs/guides/viewing.md#what-the-editor-needs).
- **Export to other tools' formats** — Draft Canvas no longer writes Mermaid sequence diagrams,
  Mermaid flowcharts, PlantUML, C4-PlantUML, Structurizr DSL or draw.io, and **Other formats** and
  **Copy source as…** are gone. The `.draftcanvas` file is the open format for an architecture;
  pictures export as PNG and SVG. Importing Mermaid still works. See
  [What 2.0 no longer has](docs/guides/saving-and-sharing.md#what-20-no-longer-has).
- **Agents** — `read_diagram` no longer returns the diagram as Mermaid, PlantUML or C4-PlantUML
  text: its `mermaid`, `plantuml` and `c4` formats are refused, with a hint naming the formats that
  remain. Ask for `draft` (the default), `edit` or `outline` instead, and `render_diagram` for a
  picture. The tool contract is now 4. Sequences are still sent and read as Mermaid text.

### Desktop

#### Added

- **A thought for the day** — Home's headline changes from day to day: forty of them, each set by
  hand with its own emphasis and pencil mark, one a day and none twice until all have had a turn.
  It begins with *It starts with a thought.* and stays the same all day. Kept on this computer
  only; nothing to set.
- **Changes waiting, on Home** — When the folder of a closed diagram's source has changed, Home
  reads it again and the diagram's tile says **3 changes to review** without the diagram being
  opened. Nothing is changed or kept but that line, and a branch you have not reviewed in that
  diagram is left for you to compare. See
  [When it looks](docs/guides/connected-sources.md#when-it-looks).
- **Join live sessions** — **Join a live session…** opens a session link on a custom relay right in
  the app. The diagram you had open is closed first, as opening any other is, and nothing of the
  owner's diagram is saved on your computer unless you keep a copy.
- **Organization policy** — Administrators can limit live sessions to their own relays and turn
  peer-to-peer off with a policy on the machine. See
  [Organization policy](docs/guides/relay.md#organization-policy).

#### Changed

- **Projects keep themselves in step** — **Scan again** is gone: a project's folder is followed
  without being asked, and a diagram added, renamed, moved or deleted by something else shows in
  the Library shortly after. Only the project that changed is looked at again. When a folder can't
  be reached the Library says so and keeps what it last knew; **Refresh** in the project's **⋯**
  menu looks at once. **Remove from Home** is now **Disconnect project…**, which asks first and
  says the files stay. **New canvas here** is the same **New diagram** as everywhere else, and
  **Add project…** is the **+** beside **Projects**. See
  [Folders keep themselves in step](docs/guides/library.md#folders-keep-themselves-in-step).
- **Home, a studio** — Home is the headline with **Quick Draft**, and under it one small shelf:
  the diagrams you were working on and your projects, each group as wide as what is in it and
  centred together. It fits one screen in an ordinary window, shrinking the picture before the
  previews, and scrolls only in a very small or zoomed one. With nothing to come back to, the
  headline stands alone. **Library**, beside the search, is the way to everything else: all
  diagrams and projects, **Add project…**, **Clear recent** (in **Recent**) and Recently deleted;
  the same are in `⌘K`. Diagrams you have drawn on come before blank Quick Drafts (nothing is
  deleted) and a long title keeps to one line. The connectors draw themselves in as Home opens,
  **Quick Draft** straightens when you reach for it and a project's sheets fan out; none of it
  moves when motion is reduced.
- **Connect your agent** — Settings → AI agents opens on whether an agent is connected, with
  one-click setup for an agent found on your computer.

#### Fixed

- **A file changed while it is being saved** — A save asks before replacing a file that Git, a sync
  client or another program changed while the save was being written. The file was checked only
  before the write began, so a change that landed during it, most likely on a slow or network
  disk, was replaced without a question.
- **Quit from the Dock, and logging out** — On a Mac, **Quit** in the Dock's menu, logging out and
  shutting down ask about unsaved changes first, as **Quit** in the menu does. They closed Draft
  Canvas at once: nothing was asked, and edits from the last few seconds were not in the recovery
  copy.
- **A recovery copy that can't be written** — When the copy kept of unsaved work can't be written
  (a full disk, for one), the corner of the canvas says so until one is, and Draft Canvas keeps
  trying. It failed silently, which for a Quick Draft meant nothing was kept at all.
- **Connected sources of a file that is away** — A diagram that is not in its folder when Draft
  Canvas starts, as on a Git branch that is not checked out, keeps the folders connected to it.
  They were forgotten, to be picked again one by one when the file came back.
- **AI agents and a busy canvas** — Home, Open and New answer at once while an agent's change is
  waiting for you to finish a drag or a word; they did nothing for up to 8 seconds. An agent is
  told at once that a diagram being presented is busy, and no longer writes over a file that
  would be repaired on opening before you have seen what the repair is.
- **No browser menu on right-click** — Right-clicking where Draft Canvas has no menu of its own
  (Home, the toolbar, the empty part of a panel) showed the webview's: Back, Refresh, Save as and
  Print. It no longer appears. Text fields keep the system's menu for cut, copy, paste and spelling.
- **Recovery** — A copy you keep of a live session's diagram can be recovered from the moment you
  keep it, and unsaved changes stay recoverable when **Don't Save** is followed by **Cancel** at
  the next file's recovery question.

#### Removed

- **Nodi** — The built-in companion is gone, and `⌘J` with it. Your own coding agent does the same
  work once connected in **Settings → AI agents**: it reads your diagrams, and you review what it
  proposes on the canvas. Nodi's layout skills are now Arrange's own choices; **Straighten
  connectors** and **Present** are in `⌘K` as before. Earlier conversations stay in your agent's
  own history.

### Web

#### Fixed

- **A first visit** — Home appears at once the first time Draft Canvas opens in a browser. It used
  to show "Opening local storage…" until the whole app had been saved for offline use: about a
  second on a fast connection, up to six on a slow one. Upgrading from 1.x still waits for that, as
  it must.

## [1.22.1] - 2026-11-27

### Shared

#### Changed

- **Faster Tidy up and Arrange** — On a 300-connector diagram, Tidy up runs up to twice as fast and
  Arrange about three times as fast. Past 800 connectors, Tidy up stops in seconds; run it again.

#### Fixed

- **Outage follows loops** — Taking something down follows work round a loop, so what lies beyond
  it is no longer called quiet. The list of what each outage would do opens at once on large
  diagrams. <!-- highlight -->
- **Appearance** — The diagram is framed beside the panel, your own canvas colour is always drawn
  as that colour, Strong backdrops are stronger than Regular, and a style's picture stays inside
  its shape.
- **Export** — Exports match the canvas after a shape changes kind or words, each room's SVG has
  its own ids, and recovery actions and numbered labels look as they do on the canvas.
- **Delete and join** — `⌥⌫` keeps every note and code on the connectors it joins, or leaves the
  shape and says why when they won't fit.
- **Compensating actions** — A broken HTTP recovery action no longer gains "POST" on reopen, and
  Ungroup keeps the compensating actions of connectors drawn to the boundary.
- **Near the canvas edge** — Turning a shape, Make room and adding a starter keep shapes inside
  the canvas, and keys pressed during a Make room drag wait instead of being lost.
- **Sketches and rooms** — Converting a long sketch no longer freezes the canvas, and deleting a
  room's last shape takes its sketches and flows along until one undo brings them back.
- **Presenting** — Zooming with ⌘+, ⌘− or ⌘0 keeps your camera until you press R, coming back from
  a linked Junction resumes its step, and step marks are larger targets.
- **Keyboard and screen readers** — Delete on a toolbar button no longer deletes shapes, Escape
  closes only what it was pressed in, and controls are named by the words they show.
- **Live collaboration** — Collaborators stay connected through clock changes, relay drops and
  Make room on large diagrams, and shared undo keeps a shape's inside and its level.
- **History** — Changes made while recording is paused are kept when you switch alternatives, and
  Import history… accepts named revisions and refuses crafted bundles.
- **Sequences** — Reply answers the call above it, critical sections keep their branches, and
  removing a reference's only participant removes the reference.
- **Mermaid and Structurizr** — Long sequence imports no longer freeze the tab, more of Mermaid's
  syntax is read as Mermaid reads it, and nested boundaries load in Structurizr.
- **Older diagrams** — A diagram from an older version no longer opens "with repairs".
- **Canvas** — The Shapes word reads clearly on light canvases, tabs sit at the corner of glyph
  shapes, and flying into a room shows its latest sketches.

### Desktop

#### Fixed

- **Nodi and agents** — An answer ends an agent's access at once. Its changes no longer steal focus
  while you type or get overwritten by ⌘S, and sequences it sends back keep their participants and
  groups. <!-- highlight -->
- **Saving on Windows** — Diagrams in deeply nested folders save, rename and move again, and names
  Windows keeps for devices, such as CON, are refused.
- **Opening and recovery** — Files with non-Unicode names open, large diagrams no longer flash
  "Unsaved changes", Overwrite replaces only the version you saw, and Recent keeps offline files.
- **Quick Drafts** — A Quick Draft started just after going back to Home keeps its edits.
- **Connecting agents** — Retried requests succeed, settings files with Windows line endings are
  read, the skill installs into a linked folder, and Nodi skips all that `.gitignore` ignores.

#### Security

- **Finding agent CLIs on Windows** — The check no longer runs in a double-clicked diagram's
  folder, where a planted `node.exe` could run.

### Web

#### Fixed

- **Lighter editor** — The web editor no longer loads Nodi's desktop-only parts.
- **Restore** — Restoring a file that isn't a backup, or a damaged one, says so in plain words.

## [1.22.0] - 2026-11-26

Every version of your diagram, in a style of your own.

Each diagram now keeps its history in standard Git on your own device: scrub back, compare,
restore and try alternatives. A style gives a diagram its own hand, colours and shapes, saved with
it, and linked junctions carry a line on wherever it continues.

<!-- illustration: history -->

### Shared

#### Added

- **History** — Every diagram keeps its history as you work, in standard Git on your own device,
  and nothing is uploaded. Scrub back through the timeline, compare any two versions, and restore
  a whole revision or just the shapes you pick. Nothing earlier is lost. <!-- highlight -->
- **Alternatives** — Try another direction as an alternative, switch between them, and bring one
  into another. Where both changed the same thing, you choose on the canvas.
- **Revisions, your way** — Choose how often revisions are added or turn recording off, and
  export or import a diagram's history as a Git bundle. Agents can compare revisions; restoring
  stays yours.
- **A style of your own** — **Appearance** opens beside the canvas, so every choice shows on your
  diagram: the drawing hand, lines, corners, colours, shadows and the look of any shape, even a
  picture of your own. The style is saved in the diagram, so it looks the same for everyone.
  <!-- highlight -->
- **Canvas and backdrop** — Pick any canvas colour and a brand colour, and repeat a built-in
  pattern or your own SVG behind the diagram. The whole editor wears the style.
- **Style packs** — Ten illustrated styles from the starters gallery, each with a drawing for every
  shape, its own colours and its own backdrop. Export a style as a `.draftstyle` file to take it to
  another device.
- **Linked junctions** — Two or more Junctions can be one continuation point drawn in different
  places. Rest the pointer on one to see where it goes, press `G` to travel there and `⇧G` to come
  back, even while presenting. Agents can create and link them too. <!-- highlight -->
- **File format 34** — Junctions keep their link, and APIs and External systems are saved as they
  are now drawn. Diagrams saved by this version do not open in older versions.

#### Changed

- **API and External, redrawn** — An API is a body holding out three operations, and a connector
  into its side lands on one. An External system is a dashed card again and resizes like one.
  Saved diagrams keep their lines. <!-- highlight -->
- **Glyphs** — A Data Store, Load Balancer or any other glyph fills the box you drag it to. Its
  connection points sit on the drawing at any size, and a connector dropped mid-side stays there.
- **A quieter status bar** — The undo and redo buttons are gone; `⌘Z` and `⇧⌘Z` still work. On the
  web a small lock means your diagram is saved, and words show only when something needs you.
- **A calm place to style** — While Appearance is open, the tools and the status bar step back.
  Canvas settings live there now, and the web's separate Settings dialog is gone.
- **Diagrams drawn by an agent** — More connector ends are left automatic, so they follow their
  shapes when you move them.
- **Arrange** — A cleanup that may turn the diagram tries the other direction too, and turns only
  when that reads clearly better.

#### Removed

- **Background images** — A diagram's canvas is now part of its style. A diagram that had a
  background image opens without it, and the image is removed from your device.

#### Fixed

- **Sketches and copies** — Duplicating copies shapes and their strokes together, and pasted rooms
  count toward the diagram's limits, so the file reopens with everything that was pasted.
- **Sequences and export** — Find and replace reaches notes on sequence messages, Mermaid keeps
  codes such as `#lt;`, and Structurizr export keeps what is inside a person's room.
- **Smaller fixes** — The gallery no longer flashes a GitHub error before the starters load,
  Cancel in Arrange responds at once, and previews respect reduced motion.

### Desktop

#### Added

- **Publish your history** — Copy a diagram's history to a Git repository of your own, on GitHub,
  GitLab or any Git server, with your own sign-in and never a force-push. A diagram inside a
  project can be committed there, on a branch of its own by default. <!-- highlight -->
- **Moves and renames** — A diagram's history follows a file you rename or move in the app and a
  Quick Draft you save, and a change made outside the app becomes a revision of its own.
- **Connect any agent** — **Settings → AI agents** connects OpenCode in one click, alongside Claude
  Code, Codex, Cursor, Gemini CLI and Junie, and takes every agent through the same three steps.
- **Sort your diagrams** — **Find a diagram** lists the most recently edited first, or sorts by
  name. The choice is remembered.

#### Fixed

- **Recovery and moves** — A recovery copy opens as a Quick Draft when the original is unreadable,
  and a moved or renamed file switches to its new place even if Recent files can't update.

### Web

#### Fixed

- **Autosave** — A failed save offers retry and recovery, and moving the camera no longer changes
  a diagram's edit date in the Library.

## [1.21.1] - 2026-11-23

Clearer sequences, and fixes for opening files, keyboard handling and agents.

### Shared

#### Added

- **Outage: every outage at once** — opening an outage with nothing selected lists what losing each
  shape, boundary and connector would do: whom it reaches, which flows break and what it leaves
  open. Point at a row to circle it on the canvas, click it to take it down.
- **Outage: a connection down** — click a connector during an outage, or choose **Take this
  connection down** from its menu, to see what happens when two shapes stay up but can't reach
  each other.
- **Outage: which flows break** — an outage says what it does to each flow: the first step that can
  no longer happen, a failure path that comes into use, or that it carries on.
- **Outage: work caught half-done** — an outage asks what undoes a write that happened before the
  step that failed, whether a consumer is safe to run twice when its queue redelivers, and what
  keeps a store and a message in step when the publish fails. A recovery action drawn for the
  earlier step answers it.
- **Outage: sources** — a note that quotes a product's documented behaviour (Amazon SQS, Kafka,
  Redis and the rest) links to the vendor's page it was read from. Unfold the note to see it.
- **Outage: one card** — the strip along the bottom of an outage is now a card: what the outage
  does to each flow, what the colours mean, and the way out.
- **Outage for agents** — `read_diagram`'s `outage` returns each flow's reading, takes a
  `connector`, and with `{}` returns the whole list.

#### Changed

- **Sequences that read better** — Each kind of frame has its own colour and mark, long messages,
  conditions and notes wrap instead of being cut short, and a new message is seen to arrive. <!-- highlight -->
- **Replies by dragging back** — Drag from whoever was called back to its caller and the line is
  the reply: dashed, and tied to the call it answers. <!-- highlight -->

#### Fixed

- **Outage: a queue's limit** — a queue with no product named no longer reads as holding messages
  "until it's back". It says the drawing doesn't show how long or how much it keeps.
- **Outage: calls nobody waits on** — an asynchronous call to something that is down no longer
  passes without comment: the outage asks what becomes of the calls.
- **Outage: a store that is only read** — a data store nothing reaches any more says "is no longer
  read", and "stops being updated" only when something wrote to it.
- **Outage: Redis, Valkey and Memcached** — a cache taken down no longer says Redis or Valkey come
  back empty: by default they reload their last snapshot. Memcached's note now allows for a warm
  restart.
- **Outage: unfolded notes** — a note's full sentence no longer covers a neighbouring shape or its
  own answers.
- **Participants with a technology** — A lifeline no longer runs through the kind written under a
  data store, queue or external service.
- **Files that would not open** — A diagram with sequence fragments nested extremely deep, or a
  shape name of hundreds of thousands of lines, now opens instead of being refused.
- **Shared links keep sequences linked** — A lifeline in a shared copy still points at the shape
  it stands for.
- **Deleting mid-drag** — Starting to drag a shape while a connector is selected no longer lets
  Delete remove the shape being dragged.
- **Tidy up and Arrange previews** — Enter and Escape in a dialog opened over a preview now answer
  the dialog, not the preview behind it.
- **Going home** — A diagram still loading when you go home no longer opens afterwards, and a
  reload at home no longer brings back a diagram opened earlier.
- **A panel that fails to load** — An invite that cannot be fetched says so instead of blanking
  the app.
- **Diagrams dated in the future** — A file with a date years ahead no longer stays first in the
  library.
- **Flow variants and open points** — A variant of a flow whose id is used twice attaches to the
  right flow, and an open point keeps the attachment that is still there.
- **Sketches while sharing** — A stroke a collaborator erases is no longer left selected.

### Desktop

#### Fixed

- **Agents told what went wrong** — An agent that named a shape by its label, or a shape in
  another view, is now told which id or view to use and that nothing was changed, instead of
  retrying an update that could not work.
- **Typing to Nodi with an input method** — The Enter that confirms a conversion no longer sends
  the prompt.
- **Rename File** — Pressing Enter twice renames once, and the dialog stays until the rename has
  answered.

#### Security

- Web address handling is updated past a stack overflow advisory.

## [1.21.0] - 2026-11-22

Take a shape down. Present any diagram.

Outage replaces Traffic: take a shape down and read what fails, what absorbs it and what carries
on. Present walks a diagram that has no flows, more shapes are drawn as what they do, and Arrange
works around the shapes you hold in place.

<!-- illustration: outage -->

### Shared

#### Added

- **Outage** — Take a shape down and see what the drawing says happens next: what fails with it,
  what absorbs the failure and what carries on. Each open question offers the edit that settles
  it. It reads the drawing alone and invents no numbers. <!-- highlight -->
- **Present without a flow** — **Present** walks any diagram by following its arrows, or only the
  shapes you select. Click a connector to tell it next, then keep the walk as a flow. One button
  lists everything it can walk. <!-- highlight -->
- **Shapes drawn as what they do** — Gateway, Worker, Scheduler, External, Module, Adapter and Port
  have their own drawings, joined by two new Service kinds: Load Balancer and Proxy. In a diagram
  you already have they grow taller; check the spacing around them. <!-- highlight -->
- **Hover to read** — Rest the pointer on a shape or connector to see its notes and code beside
  it. Hold `Shift` to light everything a shape's data comes from and everything it feeds.
  <!-- highlight -->
- **Arrange your way** — Hold shapes in place and Arrange and Tidy up lay the rest out around
  them. Arrange can follow one flow in a straight line, and its preview counts connector crossings
  before and after. <!-- highlight -->
- **Artifact** — A new shape for what a system reads, mounts or presents: a File, a Config, a
  Secret or a Certificate.
- **Add by name** — Type what a thing is called in **Shapes** or `⌘K`, such as `load balancer`,
  `cdn` or `api key`, and it arrives already set to that kind.
- **Make room** — Drag across or down and everything past the pointer moves away, or back, in one
  undo step. A boundary the line passes through stretches.
- **Portals** — Draw a long connector as a short labelled stub at each end. Click a stub's words
  to go to the other end.
- **Legend** — Show a legend that names the kinds of line a diagram uses, on the canvas and in
  exported images.

#### Changed

- **Technology sets more** — About 150 more product names set a shape's kind. Kafka makes a Queue
  a Stream, a database *streams changes to* a change-data-capture tool, and a CDN *serves from*
  the storage behind it.
- **Finer connectors** — Lines are lighter, arrowheads slimmer, and a rerouted connector eases to
  its new line instead of jumping. Zoomed far out, the small print beside connectors steps back.
- **Smart Ink reads more** — A box drawn in one hurried stroke becomes a box, and a stroke drawn
  from one shape round to another becomes a connector that keeps the path you drew.
- **No border round the canvas** — The coloured frame that appeared round the canvas after a
  keyboard shortcut is gone. Selected shapes still show which ones the arrow keys will move.
- **File format 29** — Held shapes and portals are new in the file. Older versions say they cannot
  open a file saved by this one rather than drop them.

#### Removed

- **Traffic** — Traffic, its example rates and its field notes are gone. What it found worth
  knowing, such as a missing fallback or a queue with no replay route, now shows in an outage.

#### Fixed

- **Longer names on a Data Store** — A name that wraps to a second line now grows the shape down
  under its glyph instead of stretching it across its neighbours.
- **Shared-link attachment cards** — A card with no room beside its shape now settles where it
  covers nothing, when there is such a place along the bottom of the diagram.
- **Dragging a connector out to a new shape** — The new shape lands clear of its neighbours, every
  selected shape is connected to it in one undo step, and the connector's ends stay automatic.
- **The Add to canvas picker scrolls in a short window** — It no longer runs past the bottom edge,
  and the highlighted choice is always brought into view.
- **Presenting to collaborators** — A follower sees the presenter's own step, a late arrival can
  be let in to view or to edit, and someone who joined to view is no longer told their edits are
  shared.

### Desktop

#### Added

- **Agents read outages** — An agent can ask what an outage affects and which questions it leaves
  open. A shape an agent draws takes its kind from its technology, as it does when you type it.

#### Fixed

- **New File asks about unsaved changes once** — It used to ask again after the new file was
  already created. It now asks once, before the Save dialog.
- **Rendering a large selection** — An agent rendering the current selection failed above
  200 shapes. The limit now applies only to shapes an agent lists itself.
- **Agents can begin from a starter again** — An agent asked to start from most gallery starters
  was refused, because its readability check judged the starter's own hand-made layout. It now
  checks only what the agent adds or changes.
- **A failed agent change no longer ends a live session** — A diagram an agent asks to show now
  opens only after its change is made, and never over a canvas you are sharing.
- **Keyboard Shortcuts opens on Home** — **Help → Keyboard Shortcuts** did nothing on Home, then
  opened over the next diagram you started.

### Web

#### Fixed

- **Restore a backup into an empty browser** — A browser with no diagrams had no way to restore a
  backup ZIP. **Import a file** and a drop now restore one, on Home and in the Library.

## [1.20.0] - 2026-11-16

Draw sequences. Sketch over any diagram.

Sequence diagrams and a Pencil join the canvas, Arrange and Tidy up show a preview before anything
moves, and starters now come from a public gallery you load when you want them.

<!-- illustration: sequence -->

### Shared

#### Added

- **Sequence diagrams, on the canvas** — Press `L` to start with a participant. Drag between
  lifelines to add messages; replies and work bars lay themselves out. Wrap messages in a condition,
  loop or parallel branches, drop in a Service, Data Store or Queue to use its name and technology,
  and present one message at a time. <!-- highlight -->
- Export a sequence to Mermaid or PlantUML, paste a Mermaid sequence to edit it, or draw an existing
  flow as a sequence. Notes and code attach to a message, and AI agents can add, read and change
  sequences.
- **Sketch and Smart Ink** — Pick up the Pencil (`P`) to draw over a diagram: circle a service,
  underline a risk, highlight a name. Smart Ink turns rough boxes, cylinders, circles and arrows into
  real shapes and connectors as you draw; `Esc` or undo puts your drawing back. Works with a mouse,
  a finger or a pen, offline. <!-- highlight -->
- **Tidy up, with a preview** — In `⌘K` and on right-click. It keeps every shape where you put it,
  straightens connectors that just miss level and re-attaches ones drawn through a shape. **Apply**
  is one undo step; with shapes selected it tidies only that corner.
- **Starters gallery** — Starters now live in a public repository,
  [draft-canvas-starters](https://github.com/acltabontabon/draft-canvas-starters), so they improve
  between releases. Load them once from a blank canvas or `⌘K`, preview what each is for, then add
  it or open it as a new diagram. Nothing about your diagrams is sent. <!-- highlight -->
- **Put a shape in between** — Drop a Queue, Data Store, Service, Component or Junction onto a
  connector and it goes in the middle, with both lines captioned on their own.
- **Delete and keep the line** — `⌥⌫` removes a shape from the middle of a path and joins the line
  back up, keeping its flows.
- **Turn into another shape** — `⇧Q` turns the selection into a Queue, `⇧D` into a Data Store, and
  so on. Name, connectors, flows and notes stay.
- **Fan-in in one drag** — With several shapes selected, drag from any one of their dots onto a shape
  to connect them all.
- **Data pipelines read as data** — The Medallion starter runs left to right, sources to Gold to
  readers. Connectors can say how often they run (Streaming, Hourly, Daily…), and **Show lineage**
  lights up everything a shape's data comes from and feeds.
- **Instances** — Name a Service `Fulfilment ×3`, or set the count in its toolbar, and it draws as a
  stack. Traffic reads the instances as competing consumers.
- **Technology sets the kind** — Redis makes a Data Store a Cache, Kafka a Queue a Topic, Stripe a
  Service External, and Snowflake or BigQuery a Table. A kind you picked stays.

#### Changed

- **Export by what you want to do** — **Share a link**, **Save an editable file**, **Save an image**
  and **Use in a README**, with Mermaid, PlantUML, C4 and draw.io under **Other formats**. Click the
  image preview to inspect it large, or at 100%. <!-- highlight -->
- **A shorter toolbar** — It keeps the shapes most diagrams use. **Shapes** lists every one with
  what it is for and its key, and finds a shape by any name you'd use (`cache`, `user`, `topic`).
  Every key still works over the canvas.
- **Search by technology** — Type `kafka`, `redis`, `postgres` or `s3` in **Shapes** to get that
  technology as a shape, kind set and logo on. `spring`, `rust` or `node` gives a Service built with
  it.
- **Connectors that pick a better side** — A connector that would cross another, cut through a shape
  or take a long way round tries the other sides of its two shapes and takes the cleanest line.
  Clean connectors, pinned ends and bends you placed stay where they are.
- **Connector words in their place** — Labels and captions are larger and brighter on the dark
  canvas and keep clear of corners, arrowheads and the shapes they join. Neighbouring reply labels
  slide apart, and notes, code and open points line up in one row beside the words. Exports match.
- **Marks in one row** — A shape's technology logo, attachments and open points sit in one row above
  its top-right corner, in one style. Attachments show as a paperclip tab.
- **Quieter shapes** — A Service's top band takes its outline's colour, and the card behind a Worker
  or replicated Service is lighter, so services no longer outweigh queues and data stores.
- **The canvas shows what changed** — A new shape settles in, a new connector draws itself, a
  deleted one fades. Undo and redo glide shapes back and briefly light what changed. All of it
  follows your system's Reduce motion setting.
- **Arrange, with a preview** — Shows the diagram laid out again before anything moves, with
  **Across →** or **Down ↓** (the better fit suggested). **Before** flips to the current diagram,
  **Moves** shows where every shape goes, and **Apply** is one undo step. Long names get wider boxes,
  gaps fit their captions, and nothing runs through a boundary's title. <!-- highlight -->
- **Check layout** — New in `⌘K`. It reports names stacked into tall columns, captions with no room,
  boundaries that are mostly header and diagrams too small to read, and opens the Arrange preview with
  the fixes marked.
- **Arrange and Tidy up run in the background** — A bar shows progress with **Cancel**, and the
  canvas stays usable. The same diagram gives the same preview on any computer, and a very large one
  says when it stopped early.
- **Tidy up leaves straight connectors alone** and straightens real steps up to 32 px.
- **Next-shape suggestions line up** — A suggestion sits level with the shape it follows and waits
  until you rest on a shape. A User offers a Web App; the Worker after a Queue, Topic or Stream is
  named for it. The setting is now "Suggest the next shape while drawing".
- **Snapping pulls the same distance at every zoom.** Hold `⌥` while dragging or resizing to turn it
  off.
- **A failed save says why** — browser storage full, or the connection lost — and offers **Retry**,
  **Export** and **Leave without saving**, also while presenting.
- **Mermaid import is more forgiving** — Several arrows between the same two shapes become one
  connector, long file names and deeply nested subgraphs import, and errors are in plain words. A
  diagram saved by a newer Draft Canvas says so and is left untouched.
- **Easier on touch screens and for screen readers** — Controls are at least 40 px on touch screens,
  the Flows panel is a tree, the canvas shows where focus is, and danger and faint text have more
  contrast.
- A blank canvas is quieter: one line for the starters gallery, an example and search. Buttons lose
  their stacked outlines, selection and focus rings are heavier, and **Saved locally** stays in the
  background unless something needs you.
- **Attach note** opens ready to type, and `⌘K` tells **Attach note** (to the selection) from
  **Add note** (on the canvas). `Shift+F10` with nothing selected opens the canvas menu.

#### Fixed

- A click that wobbles a few pixels no longer moves a shape or leaves an undo step. Holding an arrow
  key no longer stalls large diagrams, and moving shapes in them plans connectors faster.
- Typing `constructor` or `__proto__` as a technology no longer stops every save.
- Grouping stops at 32 levels instead of being undone on reload. Undo no longer moves the saved
  camera, and panning and zooming save less often and never show "Unsaved".
- Shared and view-only copies no longer show draggable connector handles, and the empty canvas shows
  the normal arrow.
- A connector routed round a shape from a Queue no longer starts with a spike at the tube, and Arrange
  no longer lays a boundary's heading over a shape on very large diagrams.
- Smart Ink: undo removes a stale **Make it** strip, a highlighter no longer blocks **Convert**, an
  abandoned stroke no longer stalls a drawing, and `Esc` leaves a sketch drag in place.
- The shape popover no longer cuts off "Generic" and "Details". Bare `Enter` on Home no longer starts
  a diagram, and toasts no longer cover the create rail on a phone.
- Restoring a backup skips one bad entry instead of failing, and a clashing diagram is titled
  "… copy". New diagrams are named "Untitled diagram".

### Desktop

#### Changed

- **Nodi is cheaper and quicker on simple edits** — Renames, descriptions, added shapes and
  connection edits resolve locally with no extra model call, and Nodi reads the diagram or earlier
  chat only when needed. Ambiguous, out-of-scope or stale edits are still refused, and the diagram
  changes only when you accept. <!-- highlight -->
- AI agents can rename a shape in one call without reading whole rooms.
- **Arrange Diagram** in the menu, and Nodi's layout skills, now show a preview first, like `⌘K`.

## [1.19.0] - 2026-11-11

Diagrams for your docs. Connectors that snap straight.

Put any diagram in a README as a plain SVG with its editable file beside it, drag shapes into
straight lines and even gaps, and on desktop give Nodi a `/` to tidy the layout for you.

### Shared

#### Added

- **Use in docs** — Put a diagram in a README or any Markdown page as an ordinary SVG in light,
  dark or transparent, with the editable `.draftcanvas` beside it. <!-- highlight -->
- **Straight snapping** — Drag a connected shape and it snaps to where its connector runs perfectly
  straight, through the middle of a queue or a Data Store. <!-- highlight -->
- Dragging also shows matching gaps (← 80 → … ← 80 →) and snaps to an even spacing with the shapes
  in the same row or column.
- **Straighten connectors** in `⌘K` nudges shapes a few pixels so nearly straight connectors run
  straight, without rearranging the layout. One undo step.
- **Same width** and **Same height** beside Align and Distribute give the selected shapes the
  largest size among them.

#### Fixed

- The EXTERNAL and WORKER captions sit inside their shapes again instead of on the border.
- A connector's caption sits on its longest straight stretch instead of a short jog, and never over
  the arrowhead. A caption too long for its line is cut short, with the whole caption on hover.
- A connector that steps around a shape no longer bends right into its arrowhead.
- The example diagram lines up by its arrows, so every connector is straight and its first caption
  is no longer cut off.
- A Mermaid chart with an arrow from a shape back to itself imports, with that arrow listed as not
  drawn, instead of being refused whole. So does a label made only of invisible characters.
- Pasting or dropping a malformed Mermaid chart or SVG no longer freezes the editor.
- Restoring a backup keeps only what a project needs from it, with a clean, shortened name.
- Text on a connector from an older file keeps reading as it did when it becomes a Text shape.

### Desktop

#### Added

- **Nodi's skills** — Type `/` in Nodi's box to lay the diagram out across, down or along a flow,
  roomier or snug, or tidy its connectors. Each previews first and is one undo step. <!-- highlight -->
- Publish a diagram's picture beside its file, add it to a Markdown file you pick, and have every
  save redraw it. Each level gets its own picture, so one README can show context and containers.

#### Changed

- Nodi waits at the end of the status bar between conversations and jumps up to say hello, bring
  news or answer a click, instead of standing on the canvas.

#### Fixed

- Accepting an agent's proposal applies exactly what its preview showed, without pausing the editor
  to work it out again.
- An agent's preview leaves the canvas as soon as its change lands, not after the save.
- When an agent removes a shape that holds a diagram of its own, it is told how much goes with it.
- An agent can run several reads at once without being told the app is busy, and a request that
  times out is cancelled in the app too.
- A Codex run in Nodi waits as long for a slow change as a connected Codex does.
- An agent's change is never refused because tidying the request log failed, and a log cut short by
  a full disk no longer loses the next request.
- Agents reading code skip more secrets (Terraform state and variables, Kubernetes and Docker
  configs, more SSH keys) and follow `.gitignore` path patterns.

### Web

#### Added

- The Draft Canvas website now has six interactive architecture examples based on published
  systems. Explore C4 levels, trace data lineage, and open notes and code on the diagrams.
- Search the documentation from any guide. The sidebar groups related guides and opens the current
  topic, and privacy and security are covered on one page.
- **Download for docs** gives a ZIP of the picture and its editable source, in a `diagrams` folder to
  put next to your Markdown file.

#### Changed

- Rename, duplicate or delete a diagram straight from Home, without opening the gallery.
- The backup reminder waits until you have a few diagrams, or one more than a day old.

## [1.18.1] - 2026-11-06

### Shared

#### Changed

- **Reset route** — Bent connectors go back to automatic routing in one click, and switching between
  stepped, straight and curved starts a fresh route. <!-- highlight -->
- A shape without a colour shows the default colour in its options; picking it clears the colour.
- New shapes land centred under the pointer, even after zooming or panning, and pressing the same
  shape key again puts the next one beside the last instead of on top of it.
- Shapes added, pasted or placed with a tool inside a boundary belong to it.
- **Group** also wraps a single shape. `⌘Enter` finishes a code card, and `F2` with nothing selected
  renames the diagram.
- A starter or a titled Mermaid flowchart added to a blank canvas gives it a name.
- New canvas and Import from a project's view put the diagram in that project.
- Importing Markdown reads its first Mermaid flowchart and says how many other blocks it left out.
- Enter creates a protected share link once the passphrase is confirmed, and `⌘K` offers it once,
  as **Share read-only link…**.
- Arrange says when a diagram is already tidy.

#### Fixed

- Refreshing right after an edit no longer overwrites newer changes saved in another tab; you're
  asked which copy to keep. An edit made just as another diagram opens is no longer lost.
- Popovers, Presentation callouts and note drops line up with connectors that share a path or
  route around shapes.
- Escape or clicking away from a shape's details keeps the description or technology you typed.
- Align and Distribute keep a selected boundary's contents inside it.
- Adding a bend to a connector that already has the most it can hold no longer drops its last bend.
- Enter on a recovery connector edits the name it shows.
- Pin view pins the camera you see.
- The example diagram opens without a flow selected, and the command palette no longer offers jumps
  while presenting.
- View-only collaborators no longer see editing controls, suggestions or drags that do nothing, and
  Undo and Redo show as unavailable while a flow is being traced.
- Compensating actions stay linked to their connector in live sessions and shared links.
- **Exports match the canvas** — Exports caption connectors as the canvas does and keep shared
  labels and condition chips where the canvas shows them. <!-- highlight -->
- C4-PlantUML and Structurizr exports keep connectors through junctions, people inside a system,
  and shapes whose names differ only in case.
- Mermaid exported from Draft Canvas imports back with its `<`, `>`, `&` and junctions intact, and a
  shape named like a Mermaid directive can no longer change how a sequence diagram renders.
- Large diagrams respond faster: suggestions on Queues and Topics, label grouping on busy hubs, and
  opening files with thousands of nested boundaries.
- Keyboard focus returns where you were after closing shape details or Share dialogs, screen readers
  hear menu shortcuts by name, and flow trace badges follow the theme.

### Desktop

#### Changed

- **Agent workflows** — The agent skill has focused workflows for creating, refreshing, editing and
  reviewing diagrams, and draws runtime boundaries and execution order more accurately.
  <!-- highlight -->

#### Fixed

- Renaming or moving a diagram can no longer lose an agent's change made at the same moment.
- Forgetting a project no longer stops the open diagram in it from picking up outside changes.
- Moving a diagram to a project on another drive keeps its file permissions.
- Escape while converting text in Find a Diagram no longer clears the search or leaves Browse.
- Picking up a diagram tile right after dropping another no longer cancels the drag.
- Repository drafts keep separate deployables that share a package name apart, don't mistake a
  service named `user` for a person, cite paths when a sub-folder is surveyed, say when a folder
  has no running parts, and work on Windows across drives.
- The draft checker reads type words as the app does and catches notes and flow steps the app
  refuses.
- Agents get clearer answers: a diagram closed mid-request asks them to read it again, failed saves
  can be retried, read-only diagrams aren't reported as busy, and created notes and code are
  reported where they were attached.

#### Security

- Agents reading code can no longer read `.envrc`, `.dev.vars` or `.git-credentials`.

## [1.18.0] - 2026-10-27

Connectors find their own way. Traffic shows what a diagram carries.

Arrows route around shapes and attach to the nearest clear side, and Traffic explains how requests
cross boundaries and what recovery work each replay adds. Agents can set connector ends too.

<!-- illustration: routing -->

### Shared

#### Added

- **Smart arrows** — Connectors route around shapes and attach to the nearest clear side. Ends follow
  their shapes as you move them, and a pinned end stays exactly where you put it. <!-- highlight -->
- **Sculpted Ink** — Connectors now have sweeping corners and carved arrowheads, following the Clean,
  Draft and Sketch setting. Sketch adds visible graphite drift. <!-- highlight -->
- **Traffic notes** — Traffic explains boundary crossings, which calls wait for replies, and the work
  a replay adds. It uses your diagram as drawn, with no extra inputs. <!-- highlight -->
- Traffic shows short notes for nine common database and messaging technologies, including SNS.

#### Changed

- Connector inspectors use aligned Operation, Reply, Recovery, Route, Style and Attachment controls.
  Choosing Pinned from Auto fixes the drawn ends.
- Diagrams save in a newer file format. Older versions of Draft Canvas won't open a canvas saved by
  this one, and say so rather than losing what's inside it.
- Shared diagrams open in a calmer reader, with an editorial title, a framed canvas and handwritten
  notes on attachments.
- Zooming into a shape and back out is smoother, with no competing camera move in empty rooms.
- Presentation keeps the current step's enclosing boundaries in focus, including nested ones.
- Dead-letter queues default to a muted amber outline and message icon.

#### Fixed

- Traffic findings stay above connector labels and arrows, and deleting every shape while Traffic is
  open no longer crashes the editor.
- Traffic flows in the correct direction on parallel connectors drawn in opposite directions,
  including through Junctions.
- Dragging a connector end to a specific side pins it there, and attachment dots stay visible on a
  valid target while you drag.

### Desktop

#### Added

- **Move to Project** — Move a diagram to another project from its tile on Home or in Find a
  Diagram, by dragging it onto a project, or with **File → Move to Project…**. When the name is
  already taken there, it asks before keeping both. <!-- highlight -->
- Agents can set connector ends to automatic or pinned, and get advice about unresolved routes and
  crowded sides. Hand-routed connectors stay as authored.
- Agents can set a boundary's or note's colour when adding it, and read colours back.

#### Changed

- Agent tool descriptions and diagram reads are smaller, so each conversation spends fewer tokens.

#### Fixed

- Nodi's proposed-change card offers Show me only when the change is out of view, and Show me reaches
  a change proposed in another view of the diagram.
- Nodi starts fresh when you open another diagram, instead of carrying over typed text and the last
  reply's highlights.
- Nodi notices an agent you install while the app is running.
- Stop always ends Nodi's turn, even when the agent has already gone away.
- An accepted proposal no longer comes back as waiting for review, and saving no longer makes a
  prepared change out of date.
- Nodi's animation pauses while the window is hidden, and long replies no longer slow the canvas.
- Quitting stops an agent that ignores the request to stop.

## [1.17.0] - 2026-10-25

See where traffic meets. Plan the recovery for every call.

Traffic shows how paths converge, with findings written on the canvas. Compensating actions draw
the recovery for each call, and agents can edit them too.

### Shared

#### Added

- **Traffic** — See where a diagram's traffic meets: drawn paths, flowing light, handwritten
  findings and open questions. Nothing is saved or shared. <!-- highlight -->
- **Compensating actions** — Add the recovery for any interaction, then edit its protocol and route
  in a compact card. Hover either arrow to light up the linked pair. <!-- highlight -->

#### Changed

- Connector editing keeps an operation and its reply together, with route, arrowhead, colour,
  condition and flow controls in one compact rail.
- A selected shape shows a compact card with its colour, kind, technology and quick edits above its
  canvas actions. Clicking empty canvas dismisses it.
- When a live session ends, a collaborator's canvas closes behind a card that says why, with the
  choice to keep a copy or go home.
- Diagrams save in a newer file format. Older versions of Draft Canvas won't open a canvas saved by
  this one, and say so rather than losing what's inside it.

#### Fixed

- Long collaboration outages no longer let edits waiting for confirmation pile up without limit.
  Earlier pending work is kept, and non-ASCII text is paced correctly.
- Resized actor, queue and data store artwork fills its shape.

### Desktop

#### Added

- **Agent editing parity** — MCP agents and Nodi can create and edit a compensating action's parent
  call, business name, protocol, description and arrow state. <!-- highlight -->

#### Fixed

- Stalled agent connections release their queued calls and close cleanly. Stopping an agent or
  turning access off also cancels work still connecting.
- Nodi keeps streamed replies in order when you cancel, and keeps long conversations from growing
  memory without limit.
- Agent skill updates keep customized links and backups, and skip special files when scanning a
  repository.

## [1.16.1] - 2026-10-25

Fixes for diagram editing, saving, collaboration and Nodi.

### Shared

#### Fixed

- Closing or reloading waits for the latest edits to finish saving.
- Find and Replace preserves custom names and text limits without empty undo steps; Markdown editing
  handles blank first lines and literal fences.
- Flow search frames every participating shape, including extra connectors.
- Collaboration rolls back edits that cannot be shared and keeps all valid references in large flows.
- Share dialogs use a clearer starting-view selector.

### Desktop

#### Fixed

- **Nodi fixes** — Project setup includes folder access and Codex can use diagram tools. Switching
  agents keeps each conversation, while questions and follow-ups avoid unintended edits. <!-- highlight -->
- Layout requests honor rows, columns and spacing; short confirmations and layout feedback continue
  the task instead of stopping at an answer or an unchanged proposal.
- Proposal previews show text styling changes and keep review controls clear of Depth and Nodi.
- Agent reviews protect newer attached work, and replacing elements clears stale selections.
- Stopping an agent stays consistent while its process finishes exiting.
- **Clearer token usage** — Totals count each turn once, with a breakdown on hover or focus. <!-- highlight -->
- The update dialog opens changelog links once in the system browser.

## [1.16.0] - 2026-10-25

Draw together. Think with your own agent.

Nodi brings Claude Code and Codex onto the canvas, live collaboration connects your team directly,
and a calmer editor makes room for the architecture.

<!-- illustration: together -->

### Shared

#### Added

- **Live collaboration** — share a session link and approve each person who asks to join. Edit
  together, see pointers and selections, follow the presenter, control editing access and take back
  one person's changes. Your copy hosts and saves the diagram; no account or diagram server.
  <!-- highlight -->
- **Rich text** — write Markdown in Text shapes, including headings, code, tables, checklists and
  callouts. A format bar, fonts and backgrounds help explain the diagram, with the same rendering
  on the canvas and in exports. <!-- highlight -->
- Actors can represent AI agents as robots. Connectors between people, agents, devices and services
  suggest the appropriate relationship, and an untouched actor name follows its kind.

#### Changed

- **A calmer editor** — floating controls leave more room for the drawing. Present and Flows sit
  together; Share brings live collaboration, exports and read-only links into one place. Canvas
  preferences live in Settings, with clearer drawing-style previews. <!-- highlight -->
- **Guided sharing** — share a read-only diagram with level navigation, flow playback and notes.
  Passphrase protection is on by default, links are prepared locally in a cancellable background
  worker, and diagrams without a playable flow open in Focus view. <!-- highlight -->
- **Smoother large diagrams** — panning, dragging, selecting, search and Arrange do less work, and
  the first screen loads less code. Export tools load when needed. <!-- highlight -->
- Flows offer **Whole diagram** and Escape to leave the chosen flow; the blank canvas has a
  searchable starter collection, and long titles wrap clear of the controls.

#### Fixed

- Presentation keeps manual camera framing, avoids saving camera moves, and shows step cards and
  note chips without clipping or covering their controls.
- Nested boundaries remain clickable; leaving a nested presentation and undoing across levels keep
  the correct camera. Copy, cut and connector conversions preserve open points and source evidence.
- Text edits no longer revert external renames, resurrect empty Text shapes or share code highlights
  between snippets of the same length.
- Exports keep distinct level filenames, code indentation and literal punctuation in C4-PlantUML.
- Dialogs, IME composition, Library search and file drops respect the active control. Read-only
  diagrams hide editing commands, failed imports and Arrange report errors, and Saved reflects
  completed writes.
- Agent previews preserve connector bends and reply lines, and diagrams with parallel calls to the
  same services route without being refused as unreadable.

#### Security

- Collaboration validates crafted connection addresses and deeply nested patches, bounds traffic
  before admission and during reconnects, and replays held edits in short batches. Offline edits
  wait for proof of the owner's identity on encrypted peer connections; stale retries cannot
  reconnect a different session.
- Take-back history and validation work stay bounded through repeated joins, large inputs and long
  sessions. The owner is told when older changes are no longer available to undo.

### Desktop

#### Added

- **Nodi** — ask your own Claude Code or Codex about the diagram or selected parts, directly on the
  canvas. Answers point at the architecture; changes arrive as a proposal with **Now / Proposed**
  comparison and one-step acceptance. Token usage stays visible. <!-- highlight -->
- During a live session, **Share on your local network** serves the editor to nearby browsers.
  Each person still needs your approval; use a trusted network or VPN because LAN traffic is
  unencrypted.

#### Changed

- Proposal review groups changes in plain language, shows moved shapes on a tracing sheet and keeps
  Accept and Reject in reach. Checks run in the background only when needed.
- The agent skill draws the C4 levels and real request paths supported by the code, cites source
  evidence and keeps failure variants specific to implemented behavior.
- Agent validation explains unknown fields, operation order and layout problems with actionable
  fixes. Semantic review distinguishes a queue's dead-letter path from a stream consumer parking
  failed records.
- Native menus expose commands, Arrange, Find and Replace and Canvas Settings. Agents wait while
  you type or trace, and project rescans ignore generated folders.

#### Fixed

- Nodi stops throughout startup, releases finished processes and restores replies in the correct
  order after reload. Conversations and diagram snapshots no longer retain old files indefinitely.
- Concurrent saves, agent writes, Save As and renames no longer overwrite a newer file or the wrong
  destination. Recovery follows the latest edits and renamed file, and clears when no longer needed.
- Proposals stay with their diagram, handle no-op acceptance and interrupted review, and clear stale
  previews. Agent edits preserve new content and flow references and report refused changes honestly.
- Unchanged sync-client writes no longer trigger reloads or block agents. Folder watching, concurrent
  Windows agent connections, update links and stalled-download recovery are more reliable.

#### Security

- Companion turns are limited to their diagram, with tool authority closed on Stop or completion.
  CLI probes and process output are bounded, and oversized requests fail independently. Windows
  owns each process tree from startup, so stopping a turn or probe leaves no child holding its pipes.
- Codex companion turns ignore user configuration to prevent other configured MCP servers, hooks
  or skill helpers becoming available. Sign-in and sessions are retained, but Codex's default model,
  provider and credential-store settings are used.

### Web

#### Changed

- The website is now [draftcanvas.dev](https://draftcanvas.dev/) and the editor is
  [app.draftcanvas.dev](https://app.draftcanvas.dev/). Existing links forward to the same content.

#### Fixed

- Backups, restores and background-image cleanup preserve the images each diagram and undo history
  need. Unsaved edits survive a refresh even after a failed save or a rename in another tab.
- Successful diagram operations remain successful when only a Library refresh fails. About's
  licence list opens offline.

#### Security

- The hosted editor refuses embedding in other pages to prevent clickjacking.

## [1.15.2] - 2026-10-21

A new Home, a file explorer, and every technology logo.

Home and the gallery are redrawn around your sketches, the desktop app browses files in its own
explorer, and technology logos cover the whole Simple Icons catalog. Gemini CLI and Junie join the
agents you can connect in one click.

### Shared

#### Changed

- **A new Home** — Home opens on Quick Draft, examples and files, with a compact shelf of recent
  diagrams and projects. **View all** leads to a matching gallery with larger previews.
  <!-- highlight -->
- **Every technology logo** — suggestions and logos cover the full Simple Icons catalog, Rust
  included, with common aliases and version recognition. Logos load on demand and work offline.
  <!-- highlight -->
- New Actors are a borderless symbol and label, with a **Framed** option in their bar. Existing
  diagrams keep their frames, and image exports show both styles.
- Automatic connector cleanup removes bends it doesn't need while keeping neighbouring routes clear.
- The Troubleshooting icon left Home and the gallery. Diagnostic reports are in the editor's More
  menu and, on desktop, **Settings → Support**.

### Desktop

#### Added

- **Gemini CLI and Junie** — **Settings → AI agents** connects them in one click, alongside Claude
  Code, Codex and Cursor, and installs the agent skill for both. <!-- highlight -->

#### Changed

- **A built-in file explorer** — Add project, Open file, Save As and a draft's first Save share one
  explorer with Places, breadcrumbs, filtering, hidden files, **New folder** and a preview of the
  selected diagram. Save As adds the `.draftcanvas` extension and asks before replacing a diagram.
  <!-- highlight -->
- Settings matches the new Home, with grouped choices and consistent switches. Agent connection
  details show while access is on, and the client picker fits small windows.
- Agent-drawn diagrams lay out look-inside views around their own flows and pick a clearer reading
  direction, with fewer crossings.
- Project galleries no longer repeat the root folder's name above its heading, and About drops its
  paragraph about local diagrams and update connections.

#### Fixed

- Queued agent reads and proposals can no longer act on a different diagram after you switch files.
- Overlapping project folders no longer make a diagram ambiguous to agents, and a remembered diagram
  path can't follow a replaced folder outside agent scope.
- Failed or abandoned agent requests release their timers, fast agent updates stay safe to retry
  after a crash, and agent request logs stay bounded in long sessions.
- The bundled agent skill stops its fallback survey at the file limit, validates source evidence
  paths, and no longer reads whole source files into memory.

#### Security

- Updated certificate validation and bundled trust roots for RUSTSEC-2026-0382 and
  RUSTSEC-2026-0383, which could accept certificate chains through distrusted emSign intermediates.

### Web

#### Changed

- Web Home pairs a sketchbook heading with a Quick Draft card, and you can create a project before
  your first diagram.

## [1.15.1] - 2026-10-19

Safer saves, steadier typing.

Backups of any size restore, undo survives a quick reload, and the desktop app stops pulling you out
of the field you are typing in. Agents have less to read before they start, and the editor loads
less up front.

### Shared

#### Fixed

- **Backups of any size restore** — a library backup over 24 MB could be written but never read
  back. <!-- highlight -->
- **Undo survives a quick reload** — undoing and then reloading no longer brings the undone edit
  back. <!-- highlight -->
- Dropping a file onto an open canvas no longer carries that canvas's unsaved or conflicted state
  over to the one it opens, and the size warning now measures the file as it is written.
- Toast messages are announced to screen readers and can be clicked while a dialog is open.
- Pasting a very long Mermaid line no longer freezes the tab, and an out-of-range character code no
  longer makes an import silently do nothing.
- Dragging several shapes at once keeps the bends of the connectors between them steady, and long
  drags no longer slow the connectors that follow.
- Typing in a label on a busy canvas no longer rebuilds every shared connector label, and dragging a
  connector's end or bend no longer leaves stale arcs on it.
- The Find and replace shortcut (⌘⌥F) is recognised where Option changes the letter typed.
  "Reload to update" works in a second tab, and reduced motion is respected when paging the shape
  rail.
- Deleting a project keeps keyboard focus in the sidebar.
- Copy as image starts the copy inside your click, which Safari requires.

#### Changed

- Opening the editor loads less up front: exporters and the Mermaid reader arrive when used, and the
  Library's dialogs load with the first one you open.

### Desktop

#### Fixed

- **Typing is no longer interrupted** — switching back to Draft Canvas, or another app touching a
  file in a watched folder, no longer drops you out of the text field you are typing in.
  <!-- highlight -->
- Renaming a file only by capitalisation no longer deletes its background image.
- Quitting from the tray with unsaved changes asks about them instead of quitting, even if the
  window was asleep.
- A settings or Recent file that is briefly unreadable (a roaming profile's share) is left alone
  instead of being replaced by defaults, and saving catches an outside edit even when the file kept
  its size and timestamp. A partly failed save on Windows no longer deletes the only copy.
- Large exports (a 100-megapixel PNG, an SVG with its background) no longer hit the document size
  limit, and a project too big to scan in full says so on every folder it is missing from.
- Draft Canvas does less in the background when other apps change files in watched folders, and
  starts faster with many projects.
- An agent no longer gets a "not found" for a diagram it just created in a very large folder.

#### Changed

- **Agents read less** — the tool list is about a third smaller, an error names the field that is
  wrong, diagram reads and page cursors are shorter, and a preview of a layout change counts the
  shapes it moved instead of listing every coordinate. Panning no longer invalidates a preview.
  <!-- highlight -->
- The draft-canvas skill's checker accepts every shape name the app does.

## [1.15.0] - 2026-10-19

Shape connectors by hand, and let your agent draw the whole repository.

Drag any connector into the path you want, see each shape's technology at a glance, and ask your
agent to draw a repository at C4 levels you can look inside. Menus and the shape toolbar are simpler
too.

### Shared

#### Added

- **Bend connectors by hand** — select a connector and drag its line into place. A stepped
  connector's runs slide and stay square; a straight or curved one takes bends you add, move or
  double-click away. Bends follow when you move the shapes together, and **Reset route** in the
  right-click menu goes back to automatic routing. <!-- highlight -->
- **Technology at a glance** — the Technology field suggests matching names with their logos.
  Shapes show a small corner logo, or a generic chip for a custom technology; click it for the full
  name and version. Image exports include the same icons, offline. <!-- highlight -->

#### Changed

- **One slim toolbar for shapes** — clicking a shape shows its colour, its kind and its own actions,
  such as **Add consumer** or **Look inside**. **Edit details…**, **Spotlight**, **Duplicate**,
  **Delete** and the full menu are under **⋯**. <!-- highlight -->
- Right-click menus are shorter and name what they act on. The empty canvas offers a grid layout,
  Undo, Fit to view and Tidy up layout; a multi-selection aligns from one row of icons.
- About is redrawn with a small diagram sketch and author credits, with Licences behind its link
  icons. Diagnostic reports move to **Settings → Support** on desktop, and to **Troubleshooting** on
  the web home screen or **More → Diagnostic report…** in the web editor.

#### Fixed

- Connectors that detour around a shape check their whole path, and custom labels flip or slide
  along their connector to stay clear of nearby shapes, on the canvas and in exports.
- Response labels stay beside their request labels as you move shapes, and turning off a response
  line or switching a connector to Async no longer leaves its label behind.
- Sync and Async behave the same from the inspector, the right-click menu and commands.
- Reconnecting onto a shape that's already connected says why it was refused, and connector ends
  are easier to grab when zoomed out.

### Desktop

#### Added

- **Draw a repository with your agent** — install the Draft Canvas skill for Claude Code, Codex or
  Cursor from **Settings → AI agents**, then ask your agent to "draw this repository in Draft
  Canvas". It surveys the code in one pass and draws the system at C4 levels you can look inside,
  with the main request path and its failure paths as flows, notes on the decisions it found, and
  the source files behind each shape. The skill updates with Draft Canvas and never overwrites one
  you've edited. <!-- highlight -->
- **Agents place and route exactly** — ask your agent to put a shape somewhere specific or beside
  another, or to take a connector a particular way. It moves just what you asked, and still refuses
  to stack shapes on top of each other.

#### Changed

- An agent drawing views inside shapes is told how readable every level came out, not only the top
  one, so it can tidy each before handing the diagram over.

#### Fixed

- The updater no longer carries unused ZIP extraction code, removing three RustSec advisories in
  that dependency. Signed update formats are unchanged.

## [1.14.0] - 2026-10-16

Your agent draws like you do.

Connect Codex or Claude Code in one click. Your agent can now set up presentations, add notes and
code, draw inside a service and cite the code behind each part, then check a change before it lands.
On a Mac, install with Homebrew.

### Shared

#### Added

- **Agents cite their sources** — shapes and connectors an agent drew from your code can list the
  files and lines behind them, marked observed or inferred. Open **Source evidence** in Details to
  check them. <!-- highlight -->

#### Changed

- Selecting and dragging shapes does less work, so large diagrams stay responsive.

#### Fixed

- A connector's label and its reply line's label no longer draw over each other on a vertical
  connector, on the canvas or in exports.
- Typing into a Note or Text shape you enlarged no longer shrinks it back.
- Renaming an architecture shape edits the name where it's drawn, keeping the shape's symbol and
  kind caption in view.
- Small Service, Worker and Component names stay clear of their corner dots.
- Question, Warning and Decision notes keep room for their tag and one line of text when resized.
- Shift-clicking a connector adds it to a selection of several shapes, even when its other end isn't
  selected.
- Screen readers stay inside an open dialog, and the page behind it no longer scrolls.

### Desktop

#### Added

- **One-click agent setup** — **Add to Codex** and **Add to Claude Code** in **Settings → AI agents**
  connect Draft Canvas for every project. The Codex app, CLI and IDE extension all pick it up, and the
  rest of your Codex settings stay as they were. <!-- highlight -->
- Settings shows whether Claude Code and Codex are already set up, and offers **Update** when they
  still point at a moved or reinstalled copy of Draft Canvas.
- **Agents author what you can** — an agent can set up a presentation with captions and steps that
  show part of the diagram, add notes, code snippets and labels beside or attached to anything, and
  style, re-point or reverse a connector without losing its place in your flows. <!-- highlight -->
- **Agents look inside** — an agent can draw what's inside an existing service or component, and move
  shapes a level down into it or back out, keeping their notes and flows. <!-- highlight -->
- **Agents check before they change** — an agent can prepare a change, look at the picture and the
  differences, revise it, then apply exactly what it checked as one undo step. <!-- highlight -->
- **Install with Homebrew** — on a Mac, run `brew install --cask acltabontabon/tap/draft-canvas`. It
  picks the build for Apple silicon or Intel, and the app keeps updating itself. <!-- highlight -->

#### Changed

- An open diagram or project folder that changes on disk — after a `git pull`, or an edit in another
  app — updates straight away, even while Draft Canvas is in the background. A diagram with unsaved
  edits is still never replaced.

#### Fixed

- The Claude Code setup command in Settings adds Draft Canvas for every project, not only the folder
  it was run in.
- Reviewing an agent's proposal catches every change made to the diagram since it was written,
  including removed shapes, attachments and flows, and shows the actual before and after values.
- A failure path an agent creates with its diagram stays linked to the flow it varies, and a note an
  agent attaches to a starter's shape is kept.
- An agent's addition to a view keeps the C4 level it names, and an agent can no longer give a data
  store or a person an inside view the app can't open.
- Agents can describe shapes inside an inside view and read very large diagrams in full, and are told
  when a field they send is misspelt instead of having it ignored.
- An agent adding shapes to two existing boundaries in one step is asked to add them separately,
  instead of both landing in the first.

### Web

#### Fixed

- Pressing Enter on the home screen starts a blank canvas as soon as the screen appears.

## [1.13.1] - 2026-10-10

Draw. Keep going.

The blank-canvas controls get out of your way as soon as your first shape appears. Keep tracing
your story, reading the full names, and sharing the right starting point with everything from 1.13.

### Shared

#### Fixed

<!-- launch -->

- **Clicks reach the canvas** — the fading **Try an example** control stops intercepting clicks
  as soon as the first shape appears, so the next click reaches the diagram. <!-- highlight -->

## [1.13.0] - 2026-10-10

Explain the architecture. Keep the detail.

Trace a flow directly on the canvas, tidy the part you're working on, and keep long names readable.
Choose where a shared story begins and keep portable backups with clearer recovery feedback.

### Shared

#### Added

- **Trace a flow** — choose connectors on the canvas or in the Outline in the order you want to
  explain them. Preview the step numbers, then finish a new or extended flow in one undoable change.
  <!-- highlight -->
- **Try an example** — open an editable Order processing diagram with a three-step explanation
  and a note explaining the queue. Play it, edit it, and reuse the same controls for your own work.
  <!-- highlight -->
- **Arrange selection** — tidy selected shapes and boundary contents while keeping surrounding
  shapes and free notes fixed, with one undo step. <!-- highlight -->
- **Fit shapes to text** expands selected architecture shapes and boundaries to show their full
  labels, including existing small shapes, as one undoable change.
- **Diagnostic report** — preview and download local troubleshooting information from About,
  without diagram content or file paths. Nothing is uploaded. <!-- highlight -->

#### Changed

- **Read the full name** — long diagram and flow names wrap in the toolbar, panels, menus and command
  palette. Edited architecture names grow their shapes; boundary names gain width. Use **Fit shapes
  to text** for existing small shapes. <!-- highlight -->
- Presentation captions retain the full explanation in a bounded, keyboard-accessible scrolling
  area instead of cutting it off after a few lines.

#### Fixed

- Inspector menus keep keyboard-highlighted options in view, and Canvas settings no longer has
  an invisible image-picker tab stop.
- Escape no longer cancels a flow trace while composing text with an input method.
- Read-only shared flows and open points show editing controls as unavailable instead of offering
  changes that cannot be saved.
- Long playback names no longer squeeze into narrow columns or cover connector attachment chips;
  the **Next flow** button grows with its name.
- Advancing or returning to a presentation step starts its explanation at the top, cancels the
  previous step's scrolling, and preserves keyboard focus.

### Desktop

#### Changed

- Long file names, folder paths and agent activity text wrap in Home, Find a Diagram and agent
  panels instead of being shortened.

### Web

#### Added

- **Share the starting point** — open a share link at a chosen level or a playable flow's
  introduction. Readers still receive the whole diagram; existing links keep their behavior.
  <!-- highlight -->

#### Changed

- Diagram and project names wrap in the Library and project menus instead of being shortened.
  The move-to-project menu lists projects alphabetically, matching the sidebar.
- Backup reminders also apply to persistent browser storage.

#### Fixed

- Project-menu triggers toggle closed correctly, keyboard navigation keeps the highlighted project
  visible, and clicking outside a menu keeps focus on the control you clicked.
- Partial backups report unreadable diagrams and do not reset the complete-backup date.
- Failed browser saves keep the previous stored diagram intact.

## [1.12.1] - 2026-10-04

More accurate diagrams, with suggestions that respect the view you're drawing and connectors that
keep up when a shape changes. This patch also makes deep Junction chains faster and more reliable.

### Shared

#### Fixed

- Junction chains no longer lose ambiguity from mixed endpoint categories behind nested branches,
  or hit recursive stack limits when resolving a deep chain.
- **Suggestions respect the view.** System Context suggestions consistently leave out infrastructure,
  including Topic alternatives and connections to existing shapes. <!-- highlight -->
- **Reads don't imply uploads.** Bucket notification suggestions require a write before appearing
  unprompted; read-only access no longer implies an upload, including when a notification queue is
  already drawn nearby. <!-- highlight -->
- **Connector styles follow the shape.** Changing a node's subtype clears obsolete inferred connector
  dashing. Explicit connector choices stay intact, and undo restores the original subtype and
  connector together. <!-- highlight -->
- Documentation now describes the current browser storage, Mermaid import, connector defaults and
  complete relationship vocabulary accurately.

#### Changed

- Deep Junction chains resolve without repeatedly scanning the full diagram: each traversal indexes
  nodes and connectors once.
- Patch release pages lead with the changes and download links, without repeating the demo GIF;
  first-time desktop installation notes are available in an expandable section.

## [1.12.0] - 2026-10-02

A smaller, more focused Draft Canvas that gets diagrams in and out: share links, Mermaid import,
architecture export to C4, Structurizr and draw.io, connectors that say what actually happens, and a
long list of fixes to saving, editing and exporting. Every diagram you already have still opens.

### Shared

#### Added

- **Share a diagram with a link.** Copy share link (⌘K, or the Export dialog) puts the whole diagram
  in the address itself — nothing is uploaded, and anyone with the link can read it. It opens
  read-only, with **Make an editable copy**. Links hold up to 32 KB of diagram. <!-- highlight -->
- **Bring a Mermaid flowchart in.** Paste `flowchart`/`graph` text onto the canvas, drop a `.mmd`
  or Markdown file on the Library or the canvas, or import one: shapes, boundaries, labels and
  direction come through and are laid out; what Draft Canvas doesn't draw is listed before the
  diagram opens. <!-- highlight -->
- **Get the architecture out, not only the flows.** Source export now also writes a Mermaid
  flowchart, C4-PlantUML, Structurizr DSL and an editable draw.io file; the Source panel shows the
  text, with Copy beside Download. Copy as image, Copy as SVG and Copy source are commands too.
  <!-- highlight -->
- **A picture that is also the file.** An SVG export carries the diagram inside it (on by default)
  and a PNG can (off by default); either opens again in Draft Canvas by import or drop.
- **Arrange diagram** (⌘K) lays the current level out in place, keeping every id, note and flow,
  as one undo step. **Find and replace** (⌘⌥F, Ctrl+H on Windows and Linux) works across every
  level, and the command palette's jump rows reach shapes inside other levels and take you there.
- **An Outline, and a canvas that talks.** ⌥O opens an Outline of the current level — shapes in
  reading order, boundaries holding their members, each shape's connectors under it — navigable
  entirely from the keyboard and kept in step with the selection. Screen readers hear what is
  selected ("Orders API, API service, 2 connectors") and what a connector says, in the canvas's own
  words. <!-- highlight -->
- **Touch and pen:** a long press opens the same menu a right-click does, a tap on empty canvas
  clears the selection, and handles are easier to hit with a finger.
- **Name a shape as it arrives.** Every new shape opens ready to type its name; F2 renames, like
  everywhere else.
- **Open points** — mark what a discussion hasn't settled on the shape or connector it concerns:
  select it and press `I`, or right-click and choose **Add open point…**. The status bar counts what
  is still open. <!-- highlight -->
- **PNG at the size you meant.** Choose 1×, 2× or 3× in the Export dialog (remembered); the file
  carries its resolution, so it pastes into a document at its drawn size instead of twice it; the
  dialog says when a very large diagram had to be fitted to a smaller scale.
- **Every level, one export.** A canvas with levels inside its shapes can export one image per
  level, zipped, and the Mermaid/PlantUML source carries every level's flows.
- A new **reads / writes** relationship: a service and the store it owns, on one connector.
- **Agents see the picture.** MCP gains `render_diagram` (PNG or SVG), `read_diagram` can answer
  as Mermaid, PlantUML or C4-PlantUML, every `update_diagram` op has its own strict shape (unknown
  fields are refused, `inside` is typed), and a receipt says how many advisories it left out.
- A **Third-party licences** page (linked from About, shipped beside the app) lists every package
  the app carries, with its licence text.
- An [Architecture examples](https://github.com/acltabontabon/draft-canvas/blob/v1.12.0/docs/guides/examples.md) guide pictures every starter.

#### Changed

- **Connectors say what happens.** A service and its data store are joined by **reads / writes**
  (the new Service → Data Store default; *reads* and *writes* are a pick away), a cache is *read
  from*, and a work queue carries a *command* — dashed, handed off and not waited for — while a
  topic still *publishes*. Protocols are no longer captions on their own: *calls over HTTP*,
  *calls over gRPC*, *emits*, *sends command to*, *streams changes to*. Every arrow in the starters
  starts at whatever does the work. <!-- highlight -->
- **Five starters up front** — Monolith, Microservices, Event-Driven, Hexagonal and CQRS. The rest are
  a name away in the command palette (`⌘K`). The starters were also redrawn to be more accurate:
  the sagas finish (the orchestrator's steps carry their reply; the choreography's outcome reaches
  the Order Service over a topic, for the confirmation and the cancellation). <!-- highlight -->
- **Streams are their own kind.** A stream is read by each consumer group in full ("read by",
  never "consumed by"), and the dead-letter suggestion goes to the consumer that needs it, not to
  the stream, which never dead-letters.
- **Sequence exports send each message from the doer.** A connector that reads passively on the
  canvas (*Database → Worker: read by*) exports as the worker reading the database.
- **A connector you just drew stays out of the way.** Its panel opens when you click it or press
  Enter, not over the shapes you are still looking at; panels also keep clear of the shapes they
  belong to.
- **The address keeps your place.** The open diagram is in the URL, so a refresh, Back and a
  bookmark come back to it.
- **Escape is predictable.** In a note, text or code block it keeps what you typed; in a name it
  puts the old one back.
- **Files that diff.** A `.draftcanvas` file is written with one fixed key order, so saving an
  unchanged diagram gives identical bytes, and a background image of up to 2 MB travels inside the
  file and comes back on import.
- **Browser storage is no longer encrypted.** It protected little, needed HTTPS to save, and one
  lost key lost every diagram. Your diagrams still open and nothing is rewritten on upgrade. For a
  protected copy, export a passphrase-protected `.dcenc`. [Why](SECURITY.md#browser-storage).
  <!-- highlight -->
- Document format **v18**: a *writes* connector labelled "reads / writes" becomes the relationship
  itself. Diagrams migrate on open; an older build refuses a v18 file by name rather than reading it
  wrongly.
- Presenting lights a shape along its own outline instead of drawing a box around it.
- A connector from an Adapter or Service to a Port can say **implements**.
- **The documentation opens on the Draft Canvas website.** Documentation in the More menu, and
  Help → Documentation in the desktop app, now open readable pages at
  acltabontabon.com/draft-canvas/docs instead of files on GitHub.

#### Fixed

- **Undo no longer comes back after a save.** An undo made while the edit it undid was still being
  written was lost on the next open; a failed save no longer turns into a camera-only one; and
  closing a canvas after undoing a failed edit no longer refuses.
- **A refresh keeps the last few seconds of work.** The browser aborts storage writes as a page
  unloads, so edits made just before a reload were lost; they are now carried across and saved.
- **Text is held to the limits a file can be opened with**, with a notice when something is cut,
  and control characters never reach a file. Opening a repaired file says what was repaired. You are
  warned before a diagram gets too big to export and import again.
- Another tab's new background image is no longer deleted by this one's cleanup.
- **Moving shapes keeps boundaries honest:** nudging, aligning, distributing and resizing a boundary
  all update what is inside it, and grouping shapes from different boundaries keeps them inside the
  one they shared.
- **The clipboard says what it's doing:** ⌘C and ⌘X work outside secure contexts, copying only
  connectors says it needs their shapes, pasting text that isn't shapes says so, and repeated pastes
  start over when you paste somewhere else.
- **Connectors never run through their own shapes**, whatever anchors were saved, and captions sit
  where the exported image puts them. Attachment chips and badges now appear in exported images.
- **Right-to-left text and emoji** wrap and truncate by character, not by byte, and lay out in their
  own direction, on the canvas and in exports.
- **Exports survive other tools.** An SVG's ids are scoped to the diagram, so two exports on one page
  keep their own shadows and arrowheads; the shadow uses SVG 1.1 primitives; images carry
  `xlink:href`; code keeps its columns in any monospace font. Mermaid keeps colons in labels, escapes
  `%` so a label can never smuggle in a directive, and avoids aliases Mermaid treats as keywords;
  PlantUML disarms Creole, HTML and preprocessor markup in labels.
- **Outlines you can see.** The neutral shape outline (and dark mode's violet) now reach 3:1 contrast
  against the canvas in both themes, and the command palette's hints are readable on the highlighted row.
- **The canvas holds still while you draw.** Placing the first shape inside an empty shape, or the
  first shape after fitting an empty canvas, no longer slides the view out from under the pointer.
- A presented note no longer lingers on screen after its step when its fade-out is interrupted.
- Letter shortcuts no longer fire while a toolbar or panel button has keyboard focus.
- The C4 fields in the details panel follow undo instead of showing what was there before.
- A duplicate connector selects the one that exists and says so; dragging a connector's end onto a
  boundary attaches it.
- On narrow windows the toolbar scrolls with visible cues, the title keeps its width, and the empty
  canvas shows its starters three and two.
- iPhones and iPads no longer get a blank PNG past their canvas limit.
- "Reload app" in the crash screen activates a downloaded update first, so a stale-chunk crash no
  longer reloads into the same crash.
- **Export's Source formats fit their picker.** Mermaid flowchart, C4-PlantUML, Structurizr DSL and
  draw.io no longer wrap out of their pills.

#### Removed

- **Takeaways.** Your actions become notes on the diagram when it opens, so nothing is lost. Use open
  points instead.
- **The Learn drawer.** Its content is now in the [documentation](docs/index.md), reachable from the
  More menu. The shortcut sheet (`?`) stays.
- **GIF export.** Present the flow live or record your screen. PNG, SVG and the other exports are
  unchanged.

### Web

#### Added

- **Back up all diagrams** writes one zip of `.draftcanvas` files from the Library; **Restore from
  backup** brings them back without overwriting anything. When the browser hasn't promised to keep
  storage and the last backup is over a week old, the Library says so. <!-- highlight -->

#### Changed

- An unknown path is a 404 offline as well as on, instead of quietly becoming the app.

### Desktop

#### Changed

- **The tray menu is simpler:** show the window, agent status, Settings and Quit. Closing the window
  still keeps connected agents running.
- Home has **Connect an agent…** under More ways in.
- **Panning or zooming never marks a file changed or rewrites it**; only an edit does.

#### Added

- A connected agent can read, raise and resolve open points when you ask it to.

#### Fixed

- **An agent works on the file as it is on disk.** A file changed by `git pull` or another editor is
  reloaded before an agent reads or changes it, and an agent's change is refused rather than
  applied to a stale copy when there are unsaved edits; agents can ask to rebase an edit onto
  changes that don't overlap.
- **Recovering after a crash is honest** about a file that changed on disk since, and a save no
  longer throws away the recovery snapshot of edits made while it ran.
- Saving a new file never overwrites one that appeared at the same path; a file starting with a
  byte-order mark opens; folders such as `node_modules`, `vendor` and `target` are skipped when
  looking for diagrams, and an agent is told when a search stopped early.
- **Home's dotted background is quiet again in the dark theme.** A second layer of brightly coloured
  dots covered the whole window and made the page hard to read.
- **Documentation in the More menu and the command palette opens your browser.** On Windows it did
  nothing.

## [1.12.0-beta.2] - 2026-09-26

A second beta of Draft Canvas Desktop 1.12: presenting a flow now tells it as a story, an agent's
proposal shows on the diagram itself, and agent-drawn diagrams lay out more clearly.

### Shared

#### Added

- **Follow the signal** — presenting a flow tells it as a story. It opens on the flow's whole path;
  each step sends one signal along its connector and lights up where it arrives, then holds still
  while you talk. A caption names the step and what the connector means — a condition, an event, a
  retry, a failure path, a reply, a boundary crossed. The last step closes on the whole path again,
  with Replay and the next flow one click away. <!-- highlight -->
- **A calmer camera** — it stays put while the next step is already in view, slides a little when it
  has to, and only reframes for a long jump. Pan or zoom whenever you like: **Re-centre** (`R`) hands
  the camera back, and **Overview** (`O`) shows the whole flow without losing your place.
- A control strip that fades back while you talk, with a mark for each step (jump with `1`–`9`,
  `Home`, `End`), and a pointer (`P`) that follows your cursor as a soft ring.

#### Changed

- While a step is shown, the rest of the diagram stays readable instead of fading almost away, and a
  connector you coloured keeps its colour while it's the one being explained.

#### Fixed

- Dragging a Note or Code card no longer hides the connectors attached to it until you let go.
- Long editing sessions on large diagrams with bundled connectors use much less memory.

### Desktop

#### Added

- **See an agent's proposal on the diagram** — what it would add is outlined, what it would remove is
  crossed out, with a legend and a button to focus the camera on the changes. The review panel leads
  with a summary and the agent's reason, with the full list of changes a click away.
  <!-- highlight -->
- **Clearer agent-drawn diagrams** — notes are attached to the shape or connector they describe and
  move with it, several labelled connectors leaving one shape bundle into one trunk, external systems
  sit beside the part of the system that calls them, and "Clean up the layout" turns the whole
  diagram when it reads better the other way. <!-- highlight -->

#### Changed

- **Settings has a page for each part** — General, AI agents and Updates. AI agents reads top to
  bottom: access and connection status, the folders an agent may use, one agent's setup at a time,
  and Disconnect set apart.

#### Fixed

- A proposal interrupted part-way through Accept can be finished or dismissed, and is recognised as
  applied if it already was — no longer offering a Reject that could never work.
- Accepting a proposal can no longer land on top of a change made to the diagram at the same moment.
- Sending a large proposal no longer freezes the editor.
- An agent limited to your selection can no longer change flows or actions outside it.

## [1.12.0-beta.1] - 2026-09-25

A beta of Draft Canvas Desktop 1.12: connect an AI coding agent and it draws and edits diagrams
with you. Shapes can name their technology, and each boundary kind now looks like itself.

### Shared

#### Added

- **Technology and description on shapes** — services, data stores, queues, actors and components
  can show a technology (`[Spring Boot]`) and a one-line description under their name, C4-style.
  Edit both from **Details**. <!-- highlight -->
- Diagrams that use them are saved as format v15. An older Draft Canvas says the file is from a newer
  version instead of opening it without them.

#### Changed

- **Boundaries show their kind** — System, Domain, Network, Deployment, Group and Boundary each have
  their own outline and header, and some a small mark. <!-- highlight -->
- A boundary's colour shows at full strength, and stays on its outline while it's selected.
- The boundary kind picker previews each kind, and a boundary's name is edited in its header.

#### Fixed

- A connector's note chip no longer covers the connector's label.
- Two connectors drawn in opposite directions between the same shapes sit further apart, so they no
  longer read as one bent line.
- Punctuation at the end of a wrapped line stays with its word instead of starting the next line.

### Desktop

#### Added

- **AI agents can draw diagrams** — turn it on in Settings → AI agents, choose the project folders an
  agent may use, and connect Claude Code or Cursor. The agent describes the system; Draft Canvas lays
  it out as an ordinary diagram you can edit. Off until you turn it on, and nothing leaves your
  computer from Draft Canvas. <!-- highlight -->
- **Review an agent's change before it lands** — an agent can send a proposal instead of editing. The
  review panel lists every addition, change and removal, with before-and-after values and the agent's
  reasoning. Accept applies it as one undo step; Reject leaves the diagram as it was.
  <!-- highlight -->
- Follow-ups edit the same diagram — add, rename, remove, notes, flows — whether or not it's open, one
  undo step each, without moving what you arranged.
- "Clean up the layout" re-arranges a whole diagram or one boundary, keeping every shape, note and flow.
- A line above the status bar shows what an agent is doing, with Cancel, and its change is drawn
  faintly over the diagram until it's applied.
- An agent can edit only the selection you gave it, and read a flow's steps as context for
  implementing a change in your code.
- A flow can be a variant of another — a failure path beside its normal one — and you can switch to it
  mid-presentation.
- Agent-drawn diagrams keep the main path straight, set retry and dead-letter paths aside, and draw a
  topic's fan-out as one trunk.

#### Fixed

- About and What's New in a desktop preview name the preview's own version and news, not the last
  release's.

## [1.11.1] - 2026-09-24

Big diagrams open in a fraction of the time, and stay quicker to point at once they are open.

### Shared

#### Changed

- **Large diagrams open much faster.** A diagram of 500 shapes opens in under a second instead of
  nearly three, and one of 1,000 in about a second instead of ten, without the page freezing while
  it appears. <!-- highlight -->
- **Pointing at a large diagram does less work.** Clicking a shape selects it sooner, and moving
  the pointer over connectors no longer costs a few milliseconds on every move.

#### Fixed

- A shape's connection points no longer react before the pointer reaches the shape: the empty canvas
  just outside it stopped showing a connect cursor for handles you couldn't see. They appear as soon
  as you point at the shape or select it, as before.

## [1.11.0] - 2026-09-24

Walk a room through several flows without leaving presentation mode, and every connector keeps the
words it was already showing.

### Shared

#### Added

- **Move between flows without leaving presentation mode.** The bar names the flow you are in and
  where it sits — `Payment processing · Flow 2 of 4`. `Shift+→` and `Shift+←` move to the next and
  previous flow, and the title (or `Shift+F`) opens the list to jump straight to any of them. At the
  end of a flow the next one names itself, so you can hand over mid-sentence; at the end of the last
  it says **End**, and never loops back round. <!-- highlight -->

#### Fixed

- **Default arrow labels now stay visible while presenting.** Adding a connector to a flow used to
  replace what it said — "writes to", "publishes to", "after 3 attempts" — with a bare step number,
  on the canvas and in exported images and GIFs. The words and the number now sit side by side, and
  the presentation bar and Flows panel say the same thing. <!-- highlight -->
- **Fit to view** frames the flow you are presenting instead of the whole diagram, and leaving a
  presentation returns you to the view and selection you were editing.
- Losing the last step of the flow on screen no longer ends the presentation when other flows remain.
- A connector that shares its label with others keeps its step number visible.
- A panel that won't open because Draft Canvas has been updated now offers a Reload, instead of
  failing every time you try. It saves your work first.

#### Changed

- While presenting, `Shift+→` and `Shift+←` change flow. They used to move a step, like the plain
  arrow keys.

### Desktop

#### Added

- **Draft Canvas Desktop now runs on Intel Macs.** The Releases page carries a second `.dmg`, and
  Intel copies update themselves like any other. <!-- highlight -->

### Web

#### Added

- **A front door.** <https://acltabontabon.com/draft-canvas/> is now a page about Draft Canvas —
  what it is, what it draws, and where to get it. The editor has moved behind it, to
  <https://acltabontabon.com/draft-canvas/editor/>. <!-- highlight -->

#### Changed

- Your diagrams are untouched by the move: they are saved per browser, not per address. A bookmark
  to the old address lands on the new page, which takes you straight to your work.

## [1.10.0] - 2026-09-22

Draft Canvas Desktop leaves preview: the same editor in its own window, with your diagrams as files on
your disk. Connectors are easier to pick out and click on every platform.

### Shared

#### Fixed

- **Click a connector anywhere along it** — its straight runs, bends and curves, the gaps in a dashed or
  dotted line, and its arrowhead now select it, labelled or not, at any zoom. Before, the last stretch of
  every arrow sat under the shape's invisible connection points, and beside some lines half of the area
  you could click didn't respond, so often only the label worked. <!-- highlight -->
- Where connectors run close together, a click takes the one nearest the pointer instead of whichever
  happened to be drawn last. Where several run as one line, click again for the next of them.
- Two clicks near two arrowheads no longer draw a new connector between their shapes, and Shift-clicking a
  connector adds it to the selection instead of starting a selection box.

#### Added

- **See which connector you're pointing at** — hovering one gives it a faint highlight and marks its two
  ends, so it's clear what a click will select. It's quieter than selecting it, opens nothing, and stays out
  of the way while you pan, drag or draw. <!-- highlight -->
- **One label where connectors leave together** — when connectors leave a shape along the same line with
  the same label, it's shown once on the stretch they share instead of once per connector. Each keeps its
  own label in the file and in text exports, and is still selected and edited on its own: click the shared
  label to pick one, and again for the next. Exported images show it once too. <!-- highlight -->

### Desktop

#### Fixed

- **Projects with subfolders open reliably** — going back to a project's folders after opening a diagram
  from one crashed the app with "Something went wrong". Diagrams now open from a project's top level or any
  subfolder, and you come back to the folder you were in — including when files in different folders share
  a name. <!-- highlight -->

#### Changed

- In dark mode, Home's dotted background is quieter, so the headline, **Quick Draft** and your diagrams
  stand out against it. Light mode looks as it did.

### Web

#### Changed

- In dark mode, the dotted canvas behind the welcome screen is quieter, so the starters and the words
  around them come first. Light mode looks as it did.

## [1.10.0-alpha.2] - 2026-09-22

### Shared

- **Diagrams open framed to fit** — opening one now centres it and zooms to show all of it, instead of
  starting wherever the file's camera was last left, which could put its content off to the side or out
  of view entirely. <!-- highlight -->
- The editor now eases in as a diagram opens, instead of cutting straight to it — off entirely if your
  system asks for less motion.

### Desktop

#### Added

- **Every project, on Home** — keep as many projects as you work in. **Add project…** puts a folder on
  Home, and it stays there beside the others until you remove it; opening another no longer closes the
  last. <!-- highlight -->
- Home's **Projects** row shows each project as a small stack of its diagrams, with how many and when it
  last changed. Choose one to see every diagram in it, drawn.
- **Find a diagram** — `⌘F` searches every project, your recent files and your unsaved drafts at once, by
  name or folder. <!-- highlight -->
- **Find a diagram** can browse into a project's subfolders — folders show as tiles, with breadcrumbs back
  up, and **New canvas here** for whichever one you're in. Searching inside a folder covers everything
  below it; searching Everything covers every project, your recents and your drafts, and says so, so it's
  never a guess how far a search reaches.
- **Rename in place** — from **Rename File…** on the File menu or from its own action in Find a Diagram,
  without leaving Draft Canvas or touching the diagram's own title. <!-- highlight -->

#### Fixed

- Starting a canvas from inside a project ("New canvas here", or a project's **Start one**) no longer
  writes an `Untitled canvas.draftcanvas` file to disk before you've drawn anything. The canvas opens at
  once; the folder you started in is only offered to the Save dialog once you actually save.
- **Everything** in Find a Diagram no longer lists the same diagram twice when it's both a project file
  and a recent one — it shows once, with its project and folder.
- Closing a diagram and returning to Find a Diagram leaves it exactly where you left it — same scope,
  same search, same scroll position.
- Switching scope, or a folder, in Find a Diagram now starts the new list at the top, instead of wherever
  the last one happened to leave the scroll.

#### Changed

- Home makes room for your work once there is some: the motto steps down to one line, and your drafts
  and recent files are drawn larger, right under **Quick Draft**. A first visit keeps the full welcome.
- **Unsaved** on Home and in the menu bar is now **Drafts**, since a Quick Draft is kept on this computer
  until you save it. **New Canvas…** is now **New File…**, which says what's different about it: it asks
  where the file goes before you draw.
- An empty Drafts or Recent row says what would be there, instead of disappearing.
- Home no longer says `⌘N` works "from anywhere": it works while Draft Canvas is in front. Its footer only
  mentions the menu bar or system tray when the icon is actually there, and **About** says what the app
  does and doesn't send: nothing you draw, only a look for updates you can turn off.
- Home stays quick however much you have: a project is only listed once something shows it, and a
  diagram is only drawn once it's on screen. Building the full list across every project — what Find a
  Diagram's Everything needs — no longer happens on Home's own render, or on every keystroke while
  browsing a single project.
- Moving between Home and Find a Diagram now eases in, instead of cutting straight across — off entirely
  if your system asks for less motion.

## [1.10.0-alpha.1] - 2026-09-22

The first alpha of Draft Canvas Desktop, a preview of what ships in 1.10.0: the same canvas as the web
app, in its own window, a click away in your menu bar, with your diagrams as ordinary files on your
disk. It's early — expect rough edges, and please tell us about them.

### Desktop

#### Start drawing in a second

- **Quick Draft** (`⌘N` / `Ctrl+N`, or from the menu bar) opens a blank canvas with nothing to name or
  choose. It's kept on your computer as you draw, and offered back if the app closes before you save it.
  <!-- highlight -->
- **Home is itself a diagram**: New Quick Draft at its centre, a connector running to your unsaved
  drafts, recent files, open project or the starters — each drawn as the diagram it is, so you know "the
  checkout one" before you open it.
- **The menu bar icon opens a small panel**: New Quick Draft, your drafts and recent files as
  silhouettes, and the other ways in. On Windows, right-click the tray icon for the same things as a
  plain menu. The icon wears a dot while a draft is unsaved. <!-- highlight -->

#### Your diagrams are files

- **Open, Save and Save As** work with `.draftcanvas` files, and so do drag and drop, recent files, and
  double-clicking a file in Finder or Explorer.
- **Open a folder as a project** to see every diagram in it, drawn, and add new ones beside them.
- **Saving can't damage a file**: each save is written to a temporary file first and swapped in, and a
  file changed by something else is never overwritten without asking.
- **Nothing unsaved is lost**: quitting, restarting and updating all keep it first, and a file with
  changes asks before it closes.

#### Stays out of your way

- **Closing the window keeps Draft Canvas in the menu bar or tray**, so the next diagram is instant.
  Quit really quits, and Settings lets you choose.
- **Updates itself, only when you say so**: it looks for a newer version once a day (you can turn that
  off), shows a small notice when there is one, and downloads and restarts only when you choose. Every
  download is checked against a signature built into the app before it can be installed. <!-- highlight -->
- **Private by design**: it never looks through your disk, never uploads what you draw, and touches only
  the files and folders you choose.

#### Good to know

- For macOS on Apple Silicon and Windows (x64).
- The installers aren't signed with a paid certificate, so your OS asks once before opening it — see
  below.
- This alpha updates to later alphas and then to 1.10.0 on its own.

## [1.9.4] - 2026-09-21

### Fixed

- A saga's compensation can be drawn by hand, not only through the Saga starter. Drag a second
  arrow onto a service the first one already calls, or use **Add compensation** on the step's
  connector. **Compensates** is also on a Service → Service connector's Interaction menu.

## [1.9.3] - 2026-09-21

### Added

- Pressing `]` on a shape Draft Canvas has no suggestion for, like a Table or a Cache, now opens the
  add-element menu beside it with a line saying why, instead of doing nothing.
- A Table another table feeds (Bronze → Silver → Gold) offers the pipeline's next stage on `]`.
- A saga coordinator offers **Compensate …** on `]` for steps it drives but can't undo yet.

### Changed

- A System actor is now drawn as a computer, and a Third Party as an office building, so each
  reads for what it is at a glance. Diagrams that already use them pick up the new look.
- A new Data Store starts narrower and taller, and its cylinder, folder, bucket or card fills more of
  the box. Stores already in a diagram keep their size.

## [1.9.2] - 2026-09-20

### Changed

- A suggested shape now steps clear of the connectors and captions already drawn there, not just
  the other shapes. It stays a preference: where nothing is clear, the shape appears exactly where
  it used to.
- A Data Store is drawn a little larger by default, so a cylinder, folder, bucket or card holds its
  own beside a Service. The starters use the new size; a store already in a diagram keeps its own.
- A Service's suggestions read what points at it. One behind a Gateway leads with its own store and
  a cache, one fed by a Queue leads with where the result lands, one a Scheduler wakes reaches
  outward. The same alternatives are all still in the cycle — only the order changes.
- A Service that writes to a Data Store can add a **Search Index** to it — offered only once there
  is something to index.

### Fixed

- A connector now meets a Data Store's own shape instead of stopping at the empty edge of its box,
  and the anchor dots sit on the shape too.
- A Data Store's drawing resizes with its box, instead of a small shape floating in a big one.
  Anchors and exports follow it; stores at the default size or smaller look as before.
- Table cards printed the word "Table" on top of the description beneath them. Name and kind now
  get the same room as every other Data Store, in the Medallion, Kappa and Transactional Outbox
  starters.
- The CQRS, Hexagonal, Medallion, Kappa, CDC and Transactional Outbox starters line their stores up
  on the connections, so those arrows run straight into the shape instead of stepping.
- A connector's label is set exactly like a relationship caption — the same size, tone and distance
  from the line — and comes back to full strength while you hover or edit it. Replies and exports
  match.
- **Projects** is no longer a connector type. A projection writing into a read store is an ordinary
  *writes to*; the CQRS, Kappa and CDC starters say so, and a diagram that used *projects* opens
  with *writes to* instead.

## [1.9.1] - 2026-09-19

### Fixed

- Pressing Enter on a selected Boundary now edits its caption, as the command palette's **Edit
  caption** row already said it would.
- ⌘Enter (Ctrl+Enter) now starts presenting the way the Present button does: it plays the flow and
  fits it to the screen, instead of only switching to the presenting view.
- Long connector labels, conditions, responses and shape text are held to the length a saved file
  keeps, so nothing you type is quietly cut short the next time the diagram opens.
- **Detach** on a note or code card keeps the text you had just typed, instead of the older text.
- Copying a shape out of a Boundary and pasting it back inside now keeps it in the Boundary.
- A connector in a fan no longer runs through another shape in the same fan, and a line jump over a
  shared trunk no longer disappears when a second connector joins it.
- The Draft and Sketch looks now reach every shape — API, Gateway, Module, Adapter, Cache, File
  System and Object Storage were staying crisp — and tabs in code cards line up the same in every
  language.
- Alt+Shift+←/→ can walk on past a shape that has two connectors to the same neighbour, and a
  step number sits on a straight connector where it appears in exported images.
- Pressing Delete after naming a flow no longer removes the flow you just clicked away from.
- Dialogs opened from the command palette give focus back to where you were, and clicking the
  palette's edge no longer drops your typing.
- Export's **Selection only** no longer stays ticked from an earlier open, and the passphrase
  prompts can't be dismissed halfway through encrypting or decrypting.
- While presenting, the arrow keys and Space no longer advance the flow behind an open dialog,
  ⌘K closes the More menu instead of opening over it, and the Move menu closes on Tab.
- A starter added inside a shape can no longer push a file past its flow limit, and the save
  indicator settles back when you undo an edit before it saved.

## [1.9.0] - 2026-09-19

### Added

- **Takeaways.** Press `I` to capture what needs to happen next — decisions, questions, and open
  actions — without stopping the drawing. A quiet count in the status bar opens Takeaways, each
  diagram shows how many actions remain, and you can copy them as Markdown to paste anywhere.
- When a canvas still has open actions, a small note points them out for a few seconds on open,
  then folds into the status bar count.
- **Line jumps.** Where two connectors cross, one now hops over the other with a small arc, so a
  crossing reads as a crossing rather than a join. Nothing to turn on and nothing to place — they
  appear, move and disappear as you draw, they keep working in dense diagrams of hundreds of
  connectors, and they show up in exported images too.
- ⌘0 (Ctrl+0) resets the zoom to 100%, alongside the existing zoom in and out.
- Escape now cancels a drag. The shape goes back where it started, and nothing is moved,
  attached or added to the undo history. It cancels a connector you are drawing out too, and
  switching to another window mid-drag puts the shape back instead of leaving it wherever it stopped.

### Changed

- Dragging a Note or Code card onto a connector now shows a small tag (`NOTE`, `TYPESCRIPT`) as
  soon as you reach something it can attach to. The connector's target line is forgiving about a
  few pixels, tells you where the note will land, and picks the nearest line when several run
  close together. A connector carrying several notes now rests as a row of small dots and spells
  them out when you reach for it.
- Your diagram list no longer counts elements and connectors on each row. The little thumbnail
  beside a diagram already shows how big and how tangled it is, and shows it faster.
- Big diagrams are smoother. On a diagram of around 500 shapes and 800 connectors, clicking a shape
  takes about a third of the time, panning and zooming hold much closer to 60 frames a second, and
  the pause after dropping a shape, drawing a connector or renaming one is roughly halved or better
  — on a 200-shape diagram it is gone.

### Fixed

- Two shapes left slightly out of line no longer get a small kink in the connector between them —
  it draws as the single straight line you meant.
- An attachment's popover and the Flows panel list now work correctly with screen readers and
  keyboard navigation. Arrow keys move between popover buttons, and all interactive elements are
  properly announced.
- A dropdown next to a shape near the edge of the canvas no longer squeezes itself into the gap
  and hides options behind a scrollbar — it opens where there is room for all of them, and moves
  out of the way again if the window is made smaller while it is open.
- Dragging several shapes, or a boundary, out of the boundary they are in now takes them out of it
  for real. Before, deleting that boundary afterwards deleted them with it, even though they were
  nowhere near it.
- A shape's toolbar no longer ends up off the screen when the shape is bigger than the window, such
  as a large boundary at high zoom.
- Panning or zooming in one tab no longer makes another tab with the same diagram report that it
  "changed in another tab" the next time you edit.

## [1.8.0] - 2026-09-17

### Added

- Two new Actor kinds: Group (several people acting together) and Third Party (a person
  representing an organization outside your own system).
- Dragging a connector off an Adapter now suggests the Port it sits behind.
- A Worker connected to a dead-letter queue now reads "dead-letters to" and draws as the same
  dashed failure path a queue's own dead-letter route does.

### Changed

- Connector captions now always read in the direction of the arrow. Queue → Worker reads
  "consumed by", Database → Service reads "read by", and Topic → Database reads "ingested by",
  where these used to read backwards. Everyday verbs are a little more natural too: "reads from",
  "writes to", "publishes to", "routes to". Saved diagrams pick this up without being changed.
- Reversing a connector keeps a relationship you picked and turns its caption around to match. A
  relationship Draft Canvas worked out for you is worked out again for the new direction.
- Picking a relationship no longer copies its words into the connector's label, so the label is
  only ever what you typed.
- "Depends on" is no longer suggested where it would read backwards, such as from a data store, a
  queue or a port.
- "Change relationship…" in the command palette lists what fits the connector first.
- A long name typed into a shape now wraps onto more lines, and shrinks a little if it still
  doesn't fit, before it's ever cut short with an ellipsis — so the name you typed usually stays
  fully visible.
- Shapes are neutral by default now, instead of Service, Data Store, and Queue always starting out
  teal, blue, or violet. Colour is still yours to apply — and when you do, it shows up on the
  border, the cap and the small edge details rather than flooding the whole shape.
- The colour palette has been reworked to be quieter and more grown-up: deeper, lower-saturation
  pigments in place of the old mint, sky and gold, in both themes. Every colour is still as easy to
  tell apart, and the selection highlight has come down to match.
- An Actor card now carries a short bar on its top edge, shared across the whole family, so
  people, systems and devices read as one set.
- Gateway is now a full chevron rather than a rectangle with a small nick taken out of its side.
- A dead-letter queue now draws as a normal queue holding one delivered and one undelivered
  message, instead of the whole queue being dashed.
- A Stream's messages are now ruled record tiles with arrows between them, so a stream is easier to
  tell apart from a queue at a glance.
- A System actor is now an ID badge rather than an application window, which reads more clearly as
  "an identity that isn't a person."
- Every Data Store kind has been redrawn and now reads at a glance: a cylinder with three dots for
  a plain store, stacked discs for SQL, offset documents for NoSQL, layered chips for a Cache, a
  folder for a File System, a bucket for Object Storage, rows under a lens for a Search Index, and
  a grid with a header row for a Table. All eight are laid out the same way — the shape on top,
  the name and kind beneath it — so the family reads as a set.
- Service and Component shapes stay flat and icon-free: their kinds are told apart by silhouette —
  a notch for an API, a double card for a Worker, a dashed outline for a Port — which stays
  readable when a diagram is zoomed out, as a small icon does not.
- A Port's PORT tag now sits in the bottom-right corner, the same place every other kind keeps
  its tag.

### Fixed

- On a laptop-width window, the toolbar's shapes no longer run underneath the Flows button when a
  flow is selected. The row of shapes now scrolls when it runs out of room instead.
- A shape's type menu (a Data Store's SQL/NoSQL/Cache/etc. picker and others like it) no longer
  gets cut off when the shape sits near the top of the canvas, hiding the first option or two.

## [1.7.0] - 2026-09-17

### Added

- **Look inside: C4-aware depth.** Draw the big picture, then look inside a service or component
  to draw what runs there, all in the same canvas.
  - ⌘↓ looks inside and ⌘↑ or Escape comes back out. The Depth map in the corner shows where you
    are, the shapes beside you and the ones below. Click any of them to go there.
  - Say what a view shows (System context, Containers or Components) and suggestions stay at that
    level.
  - Undo takes you back to where the change was made, and exporting from inside asks whether you
    want that part or the whole canvas.
  - A new Learn recipe shows how.
  - Thanks to [@thepipeman](https://github.com/thepipeman) for the idea.

### Changed

- Diagrams save in a newer file format. Older versions of Draft Canvas — including
  an older tab left open — won't open a canvas saved by this one, and say so rather than losing
  what's inside it.

### Fixed

- Picking a plate in the Depth map with the keyboard, then pressing Enter right away, now reliably
  goes there instead of occasionally doing nothing.
- ⌘↑ and ⌘↓ work again right after picking a plate in the Depth map, instead of being swallowed by
  it.

## [1.6.2] - 2026-09-14

### Fixed

- Fixes for an integration that has since been retired.

## [1.6.1] - 2026-09-14

### Fixed

- Sequence diagram exports no longer drop a note or code attachment that was on a connector merged
  into a junction.
- A canvas conflict from another tab can be resolved while presenting, instead of staying hidden
  until you exit.
- Loading a canvas and saving again right after no longer sometimes reports a conflict with
  yourself.
- Dropping a connector on empty canvas and then opening the command palette no longer leaves a
  stray suggestion stuck on the canvas.
- The toolbar's More menu now closes when the window resizes, like other menus.
- Renaming a canvas in another tab while dragging a shape here no longer makes the shape jump for a
  frame.
- "Reload to update" no longer reloads when your latest changes couldn't be saved. It asks first,
  so you can export them.
- Clicking away from a just-placed, empty Text box now also removes it from the saved copy.
- A DLQ, consumer, worker or duplicate added inside a boundary now belongs to it, so it moves and
  is deleted with the boundary.
- Keys pressed while the Quick Connect menu is open no longer create or delete shapes behind it.
- Delete on a flow step's own button no longer deletes the whole flow.
- A long note or code card on a connector scrolls with the wheel instead of panning the canvas.
- Shortcuts keep working after ticking a flow checkbox in a connector's popover.
- Escape while dragging a connector's end cancels the drag without deselecting the connector.
- Double-clicking a shape's attachment badge or Copy button no longer opens its text editor.
- Pressing Delete (or another shortcut) while dragging a shape no longer breaks undo for the rest of
  the session. Shortcuts wait until the drag ends.
- After a box selection, clicking, double-clicking and right-clicking the selected shapes work
  again.
- Escape with a shape's colour or text panel open closes just that panel, and keeps the suggestion
  beside the shape.
- Pressing Escape while editing a Text box puts the box back to its size.
- Adding a selection to a flow step is now a single undo.
- On a phone-width window the canvas title no longer runs under Undo and Redo.
- If the browser closes its connection to local storage, Draft Canvas now says it can't save and
  asks you to export and reload.
- A duplicate whose background image couldn't be copied is no longer left half-made.
- A background image chosen just before opening another canvas stays with the canvas it was chosen
  for.
- Code and note cards on shapes whose ids use non-Latin characters no longer clip to each other.
- A passphrase-protected export whose file extension changed to .json still opens with the
  passphrase prompt.
- Long right-click menus scroll on short windows, so every item stays reachable.
- A lone carriage return in a label can no longer break a Mermaid or PlantUML export.
- Choosing a background image while storage is full says so, and no longer undoes a Dim or Blur
  change made while it was saving.
- Home opens a little faster: About and the release notes load when first opened.

## [1.6.0] - 2026-09-14

### Changed

- Your work is safer across tabs. A canvas deleted in another tab no longer comes back when this tab
  saves, and a tab holding an older copy no longer overwrites newer work. The status bar asks which
  copy to keep.
- Toasts appear below the toolbar instead of over it. A repeated message replaces the one already
  showing, and only the three newest stay up.
- "Reload to update" saves your work first and reloads only the tab you clicked it in. Other open
  tabs get a message with a Reload button instead of reloading on their own.
- The browser tab shows the name of the canvas you have open.
- Connectors are called connectors everywhere, including the status bar, the Inspector and the
  Library.
- Tooltips open when you tab to a control, not when you click it. A tooltip with a description stays
  open while you move the pointer onto it.
- Canvas settings radios, checkboxes and sliders use the app's colours.
- Sequence diagram exports for Mermaid show participant names without quotation marks.

### Fixed

- Arrow keys, letters and Enter pressed in the toolbar's More menu no longer move or create shapes
  behind it.
- Choosing a right-click menu item with Enter no longer also starts editing the selected shape's label.
- Escape closes only the topmost thing: the command palette, a menu or a dialog, not an open
  attachment card behind it too.
- Recolouring several selected shapes is now a single undo step.
- Dropping a connector end back where it started, bringing a shape that's already in front to the
  front, or making an edit and then reverting it within the same moment no longer leaves an empty
  undo step.
- Reversing a connector no longer stacks it on top of an existing one pointing the other way.
- Grouping, adding a dead-letter queue or companion, and detaching an attachment respect the diagram
  size limit, so nothing is dropped the next time the canvas opens.
- A connector used again at a later step of a flow now lights up at that step too.
- Resizing a shape from a top or side handle snaps the edge you're dragging, and the opposite edge
  stays exactly where it was.
- Exported images include connector labels that extend past the shapes.
- GIF exports pulse the reply line of a request/response connector that has no reply text.
- PlantUML exports keep note lines starting with `'`, `!`, `@` or `end note`, and show them without
  an extra `~`.
- A suggested next shape is never placed inside a boundary it doesn't belong to.
- Importing a file never replaces a local canvas whose data couldn't be read.
- Closing a canvas no longer removes a background image another tab is using.
- A secure import with the wrong passphrase keeps the dialog open to try again. A secure export
  can't run twice from a quick double Enter.
- "Return home" on the error screen now returns home.
- The code card's Copy button shows an error when the browser has no clipboard (for example over
  plain HTTP), instead of doing nothing.
- The diagram title field shows the saved title after you clear it or add trailing spaces.
- The flows shortcut, F, works with Caps Lock on.
- Confirming a Japanese, Chinese or Korean input conversion in Learn's search no longer opens a recipe
  in Safari.
- Presentation callouts no longer stay squeezed after the window grows back.
- Loading local storage for a long time now suggests closing other Draft Canvas tabs.
- Small buttons (About, Back, flow step actions) are easier to hit, and focus rings on the search and
  title fields are easier to see.
- Choosing "Discard" when another tab changed the canvas no longer makes that other tab report a
  conflict on its next save.
- Renaming or moving a canvas in another tab while you drag or nudge shapes here is no longer undone
  by the next undo.
- Connector labels, attachment chips and the handles for dragging a connector's end stay on top of
  shapes that were brought to the front or are selected, so a connector's end can always be moved.
- In Saga – Orchestration, a connector that shares its two shapes with another can be moved to a
  different point on the same shape.
- Deleting a shape or connector whose attachment card is open closes the card, so Enter, Tab and
  `[` `]` work again afterwards.
- The clipboard permission prompt no longer carries over to the next canvas you open. It now says
  what it pastes: shapes copied in another Draft Canvas tab.
- Opening a canvas while another is still loading opens the one you picked last, and double-clicking
  New canvas creates one canvas.

## [1.5.1] - 2026-09-14

### Fixed

- Fixes for an integration that has since been retired.

## [1.5.0] - 2026-09-14

### Added

- Support for an integration that has since been retired.

## [1.4.0] - 2026-09-14

### Added

- Presenting a flow now shows notes and code attached to each step on their own. A step's
  connector, or a shape the flow reaches for the first time, shows its attachments in a small
  callout joined to it by a thin line, clear of the diagram and the controls. The callout moves on
  with the step. Clicking a chip or a shape's attachment badge while presenting shows that one
  instead.
- Learn Draft Canvas is now a handbook you open beside the canvas (More → Learn Draft Canvas).
  Search "how do I…", or browse the short version: each answer is a small animated diagram, a
  sentence, and the keys to press. Your canvas stays live next to it.
- Learn recipes show up in the command palette as you type, and a small "?" on the connector
  editor, the Flows panel and the sequence diagram export opens the matching one.
- When nothing in the command palette matches, it offers to ask Learn instead.
- Suggestions have alternatives: press `]` or `[` to step through them, then Tab to add the one
  showing. On a shape with no suggestion, `]` asks for some.
- Keep pressing Tab to keep sketching. Suggestions continue after each one you add and stop when
  there's no clear next step.
- A suggestion can be a small group, like a topic's queue and worker, added and undone in one step.
- Suggestions connect to a matching shape that's already nearby instead of drawing a duplicate.
- Suggestions follow what you've drawn: a topic with a subscriber offers another like it first,
  and a queue with a consumer offers a dead-letter queue first.
- A worker added after a queue named "Billing Queue" is named "Billing Worker".
- Three new Data Architecture starters: Medallion (progressive data refinement), Kappa (a durable
  event stream for both live and historical processing), and Change Data Capture (propagating
  database changes downstream without polling), each with a built-in
  flow. Starters are now grouped into Architectures, Data Architectures, and Patterns.
- A new "transforms" relationship for data refined from one store into another, like raw files
  into a table.
- New connector suggestions: Database → Service can be change data capture, a Topic can feed a
  search index or database directly, and Object Storage → Database defaults to "transforms".

### Changed

- Export's shortcut is now ⌘⇧E (Ctrl+Shift+E), which browser extensions don't intercept. ⌘E
  still works wherever it reaches the page.
- The home screen's starters are now an index: one category open at a time on the connector's
  spine, the others just a name, so the page stays calm as starters are added. ↑/↓
  move between categories, ←/→ between starters. Starter previews are centred and their
  boundaries drawn lighter.
- The toolbar for a multi-selection works with the arrow keys, and its colour swatches are easier
  to hit and show which colour the selection already has.
- "Browse all starters" is calmer: each starter shows its description right under its name when
  you hover or focus it, instead of in a line at the bottom. Categories read as quiet dividers.

### Fixed

- Opened over plain `http://` from another address, Draft Canvas now says up front that it needs
  HTTPS or `localhost` to save diagrams, instead of New canvas quietly failing.
- Pressing ? to open Keyboard shortcuts no longer types a "?" into its filter.
- If Export can't load (for example, offline after an update), it says so instead of taking the
  editor down with it.
- Inserting a starter or accepting a suggestion into a diagram at its size limit now tells you
  nothing was added, instead of quietly losing the newest shapes the next time it opens.
- Hovered buttons, menu rows and list items are visible again in the light theme.
- The connector editor stays inside the visible canvas when the Flows panel is open.
- Attachment chips on connectors show a focus ring when reached with the keyboard.
- Escape in a dialog no longer also dismisses the suggestion behind it.
- Opening a diagram that has exactly one flow no longer dims everything outside that flow — every
  diagram now opens showing the whole picture, and a flow is only highlighted once you pick it.
- Clicking into a connector label and away again without changing it no longer adds an undo step
  or clears Redo.
- Moving a connector's end onto two shapes that are already connected that way no longer stacks a
  second, identical connector.
- "Connect to → New …" in the command palette is one undo step, instead of leaving an unconnected
  shape behind after the first ⌘Z.
- A tool picked on one canvas no longer stays armed when you open another, where the first click
  would have placed a shape.
- Presenting closes an attachment card left open while editing.
- Pasting or duplicating into a diagram at its size limit says nothing was added, instead of
  claiming part of it was.
- If a starter can't load (for example, offline after an update), choosing it says so instead of
  doing nothing.
- Deleting a project whose canvases can't all be moved out keeps the project and says so.
- "Restore last-known-good" after a canvas error steps back past the last change, instead of
  reloading the saved copy that caused it.
- While presenting, a note or code callout you open by clicking no longer flashes onto the next
  step. Click the same chip or badge again, or press Escape, to close it without leaving the
  presentation.
- A docked callout on a short window no longer covers the flow bar's Previous and Next buttons.
- Arrow keys and Space scroll a focused code block in a callout instead of changing the step, and a
  shape's attachment badge can be reached with Tab while presenting.
- Leaving Presentation, Focus or a flow highlight fades the diagram back in instead of snapping.
- The colour palette in shape and connector popovers marks the current colour.
- The highlighted row in right-click and Quick Connect menus is easier to follow with the arrow keys
  in the dark theme.
- Flow rows in the Flows panel and project rows on the home screen show their hover state properly
  in the light theme.
- Smoother dragging and resizing on large diagrams.

### Removed

- The Learn mode toggle and the hints it added to shape and connector popovers — Learn now lives in
  its own drawer instead. The "New" dots on the Learn and Commands buttons are gone too.

## [1.3.0] - 2026-09-13

### Fixed

- Copying, cutting, or duplicating a boundary now brings what's inside it. Cutting one used to
  delete its contents and paste back an empty frame.
- Nudging a boundary with the arrow keys, or aligning and distributing it, moves its contents
  with it.
- Ungrouping a boundary also removes connectors drawn to the boundary itself, instead of leaving
  them pointing at nothing.
- Converting a fan of connectors to a junction no longer repeats the shared connector in a flow,
  which lost a step the next time the diagram was opened.
- Inserting a worker on a connector keeps the connector's label, condition, and attachments.
- Renaming a diagram or moving it to a project in another tab is no longer undone when the diagram
  is open and saves in this one.
- Undoing or redoing an unrelated edit no longer reverts a rename or project move made in another
  tab.
- Enter and Space on a focused button now press that button instead of editing the selected shape
  or advancing a presentation, and holding a shape key or ⌘D no longer adds a pile of copies.
- Confirming Japanese, Chinese, or Korean input with Enter no longer submits the field.
- A connection dot no longer jumps off its spot when hovered, and connection dots, resize handles,
  and connectors are easier to grab when zoomed out.
- Right-click and quick-add menus close when you pan or zoom the canvas, and closing the
  right-click menu returns keyboard focus to the canvas.
- The Library's "move to project" menu supports arrow keys, Home, and End, and returns keyboard
  focus to the button that opened it when you close it.
- Notices no longer stay on screen for good after you dismiss another one from the keyboard.
- Tab can no longer move focus out of a dialog after a step change inside it.
- The version and What's New link in About now line up.
- Screen readers no longer announce every save, and do announce each step while presenting.

## [1.2.0] - 2026-09-13

### Added

- Deleting a flow shows an Undo button right in the confirmation, and notices stay on screen while
  you hover over or tab into them.

### Fixed

- The "New" indicator on Learn Mode and the Command Palette could reappear after every update,
  even for features that have been around for a long time.
- About → What's New → a release's detail view could send you back to Release History instead of
  What's New, if that's not where you came from.
- Reconnecting a connector's endpoint could be dropped onto its own other end, leaving it pointing
  at the same shape on both sides.
- Bring to Front, Send to Back, Send Forward, and Send Backward no longer add a wasted step to
  your undo history when nothing is actually selected.
- The homepage's search, sort, and per-project counts recalculated more than they needed to, most
  noticeably once a minute from the "time ago" labels refreshing.
- Importing a file of a diagram you still have locally now adds it as a new diagram instead of
  replacing your newer local copy.
- Dropping a note or code card onto a shape or connector that already has the most attachments it
  can hold no longer deletes the card.
- Converting a fan of connectors to a junction keeps their flow steps, and a flow step with a
  pinned view survives deleting what it pointed at.
- Keyboard shortcuts no longer act on the canvas behind an open dialog, and no longer edit the
  diagram while presenting.
- Grouping inside a boundary keeps the new group inside it, and ungrouping an inner boundary keeps
  its contents in the outer one.
- Panning or zooming no longer counts as an edit, so it doesn't move a diagram to the top of
  Recently edited.
- Leaving a diagram whose latest changes couldn't be saved now warns you instead of going back to
  the homepage without them.
- Removing or replacing a canvas background can be undone.
- Deleting everything in Focus mode now leaves Focus mode instead of dimming the whole canvas.
- Connector arrowheads no longer disappear while a coloured flow is selected or presented.
- Long connector labels wrap onto two lines on the canvas, matching exports, instead of running
  across the diagram on one line.
- The "Reconnect source/target" commands no longer offer the connector's other end.
- Resizing a shape from its top or left edge keeps where you dragged it to, instead of snapping
  back and growing the other way.
- A connector's popover points at its label on parallel and detoured connectors, not beside it.
- Undo no longer brings back an empty Text element you clicked away from, nudging one selection
  and then another undoes as two steps, and dragging a background slider is one undo step.
- Exported Mermaid source no longer breaks on a `;` or `#` in a label or note (such as code), and
  PlantUML notes containing a line reading `end note` stay intact.
- A junction reached along two paths no longer shows up as its own participant in sequence exports.
- Closing or deleting one diagram can no longer remove another diagram's background image.
- Pasting near the element limit no longer leaves pasted shapes pointing at a boundary that didn't fit.
- Renaming or moving a diagram from the homepage no longer overwrites changes saved in another tab,
  and opening an updated Draft Canvas no longer hangs while an older tab is still open.
- New flow and Add to flow aren't offered when there is no room for another flow or step, and
  importing a file past those limits now says what was left out.
- Paste from the menu or palette tries the clipboard again after the browser blocked it once.
- Escape in the passphrase prompt closes just the prompt, not Export with it, and dialogs with a
  text field start with the cursor in it.
- The toolbar's More menu closes on Tab and no longer reacts to Space typed elsewhere.
- About and Keyboard Shortcuts open fresh each time, and the "New" indicator stays until you've
  actually seen the feature.
- Library row actions are visible on touch screens, and a long element name in a flow step no
  longer pushes its remove button out of view.
- A junction that fans out through another junction is no longer exported as a single message to
  just one of its destinations in sequence diagrams.
- Mermaid exports keep text like `Map<String, Order>` in message labels and participant names, and
  PlantUML notes with a line starting `!` or `@`, or reading `end hnote`, no longer break the diagram.
- Clicking away from an empty Text that was part of a duplicated or pasted selection removes only
  that Text, not everything else that came with it.
- Opening the context menu from the keyboard works again after a right-click menu was dismissed.
- Animated GIF export no longer slows to a crawl when you switch to another browser tab.
- Dropping a note or code card onto its own connector no longer deletes the card.
- Renaming or moving a diagram no longer overwrites a pan or zoom saved in another tab.

### Changed

- Connector, element, and attachment popovers stay the same readable size at every zoom level and
  always sit above the shapes around them.
- The app opens faster: the editor, Export, and the starter catalog load when you first need them.
- Large diagrams stay smoother while editing: connectors only re-route when something near them
  changes.
- Flow rows in the Flows panel expand and collapse with the Right and Left arrow keys, and the
  context menu closes on Tab.
- Attachment cards work better with screen readers, and a connector's attachment chips only join
  the Tab order once that connector is selected.
- Animated GIF export shows its progress and can be cancelled, and the rest of the app stays
  responsive while it renders.
- Hidden panels and dialogs no longer redraw while you drag, and stepping through a presentation
  only redraws the connectors that change.
- Error notices and save failures are announced to screen readers, and search and title fields
  show a clearer focus ring.
- Menus, popovers, and dialogs share one set of corner radii and layering.
- Connectors keep routing around shapes while you drag something else, instead of all straightening
  out until you let go.
- The homepage loads about half as much code: the canvas engine now waits until you open a diagram.
- Popovers follow panning and zooming without redrawing, and do no work at all while closed.
- Faint text and the light theme's accent colour have more contrast.
- Screen readers now hear whether a toggle is on, whether a menu or palette is open, the current
  value of each dropdown, the homepage view you're on, and when code has been copied.
- A code card's Copy button shows when you reach it with the keyboard, and Focus mode's close
  button is easier to hit.

## [1.1.0] - 2026-09-13

### Added

- Every starter now ships with pre-built flows: Monolith, Modular Monolith, Microservices,
  Event-Driven, Hexagonal, and Backend for Frontend join CQRS, both Sagas, and Transactional
  Outbox in offering a ready-made walkthrough of the diagram.

### Changed

- Export rebuilt around what you want out of it: choose Document, Image, Animated or Source, set
  only what that format needs, and export with one button. Beside the settings sits the file you
  are about to get — its name, its size, and for images a live preview that follows the palette,
  transparency and "Selection only" as you change them.
- Sequence diagram files are now named `.mmd` and `.puml`, dropping the `.sequence` in the middle.
- Long notes in exported sequence source wrap onto several lines instead of stretching the diagram
  sideways. Line breaks you typed yourself are kept as they are.

### Removed

- "Copy source" and "Copy as Markdown" from the sequence export — exporting the file is the one
  way out, and your own tooling takes it from there.

### Fixed

- A name or flow title containing certain character combinations could break out of its quoting in
  exported Mermaid/PlantUML source. Both are escaped correctly now.
- Dragging a note or code card onto overlapping shapes could attach it to the wrong one after using
  "Bring to front"/"Send to back". It now attaches to whichever shape is actually on top.
- "Paste" now always appears in the right-click menu and command palette, even when you copied
  something outside Draft Canvas without copying inside it first.

## [1.0.0] - 2026-09-12

The first stable release. Draft Canvas has understood shapes for a while; this is the release
where it understands what you are about to draw — suggesting the next element, turning a flow into
sequence-diagram source, and letting the whole canvas be driven from the keyboard.

### Added

- Home screen redesigned with interactive starter previews—hover or arrow-key to explore.
- Blank canvas redesigned: four suggested starters drawn as miniature architectures, with "Browse all starters" for the rest.
- Text formatting: semantic roles (Body, Label, Heading, Title, Technical), Bold/Italic, alignment, and multiline editing (Enter for newline, Cmd+Enter to commit).
- New shape: **Table** for logical tables inside a store.
- **Projects** semantic relationship for write-model projections.
- One-click continuations: "Connect Data Store" on Services, "Route to Service" on Gateways.
- **Intent Continuation**: smart suggestions appear as you draw (queues beside topics, workers beside queues, services beside routes). Press Tab to accept or Escape to dismiss.
- **Quick Connect picker**: drop a connector on empty canvas to get ranked suggestions with live preview. Supports dead-letter queue suggestions.
- **Compensates** relationship for saga compensation flows.
- **Sequence Diagram export** to Mermaid or PlantUML, with flows, participants, messages, and attached notes.
- Five new starters with pre-built flows: Backend for Frontend, CQRS, Saga Orchestration, Saga Choreography, Transactional Outbox.
- Full keyboard navigation: Alt+Arrow to select neighbors, Alt+Shift+Arrow to follow connections. Elements created from keyboard open ready to name.
- Searchable Keyboard Shortcuts sheet organized by task.
- Keyboard-driven popovers (arrow keys navigate, Home/End jump).
- Release history in About with curated notes per version.

### Fixed

- Quick Connect now infers the correct relationship type.
- Person-to-Service connectors support `query` relationship.
- Escape reliably exits presentation mode.
- Dialogs return focus to the previously focused element.
- F key now focuses the Flows panel immediately.
- Non-US keyboard layouts work with Shift+1 and Shift+/.
- Escape in note/code editing discards changes instead of committing.

### Changed

- Connector anchors on Queues/Topics/Streams sit on the tube itself.
- Connector labels positioned clearly relative to their route, never straddling bends.
- Near-straight connectors render as single lines instead of stepped paths.
- Unified visual design across element and connector popovers.
- Connector nudging only happens when routes actually overlap.
- Starter grouping and layout improved in ⌘K and home screen.
- Light and dark always follow your system appearance; the theme toggle is gone.
- Editor toolbar rebuilt around four zones: the canvas name, the creation tools as one centred rail, Flows and Present beside undo/redo, and the occasional settings behind a More menu.
- Every toolbar tooltip now shares one design at two densities, and shortcut keys finally show the right modifier on Windows and Linux.

## [0.8.0] - 2026-09-10

### Added

- Every diagram in your library now shows a small fingerprint of its topology beside its name —
  the services, stores, queues, and boundaries and how they connect, drawn from the diagram's
  shape rather than a screenshot — so "the checkout one" is recognisable at a glance in a list of
  untitled canvases. Diagrams saved by an earlier version get theirs filled in quietly the first
  time the app opens.
- A brand-new workspace offers the five Architecture Starters (Monolith, Modular Monolith,
  Microservices, Event-Driven, Hexagonal) right on the home screen. Picking one creates a canvas
  already holding that architecture, titled after it and opened in view.
- The home screen has a theme toggle, and `/` jumps to the search box. Searching now says how
  many diagrams matched, a miss quotes what you typed, and "Clear search" is one click.
- One "draft thought" at the foot of the home screen — a single line about how Draft Canvas
  thinks, which changes daily.

### Changed

- The home screen introduces the product by being it: the tagline from the About panel (the
  page used to say something different) and a second line with a little more attitude.
- The large "Stored on this device" panel is now one quiet line at the foot of the page —
  "Stored on this device — nothing you draw leaves it." — with the honest detail (site data,
  export, how much local storage is in use) one click away. When a browser is blocking storage
  the line becomes the warning and starts open.
- A workspace with no diagrams and no projects no longer shows the sidebar — three views of the
  same empty list — until there is something to organise.
- The library re-reads itself when you return to the tab, so a diagram created or deleted in
  another tab shows up without a reload, and "just now" stops being stale.

- Notes are now plain multiline text that behaves like it: Enter starts a new line, clicking
  away, Escape, or Cmd/Ctrl+Enter finishes the note, and a new Note (`N`, the toolbar, the
  palette, or the double-click picker) opens ready to type into. An empty note shows a quiet
  "Add a note…" hint that is never saved or exported. Opening an existing note puts the caret at
  the end instead of selecting everything.
- A note grows taller as you type, up to a sensible cap, and never shrinks on its own — a note
  you resized by hand keeps that size. Long words wrap; indentation at the start of a line (a
  nested bullet) is drawn as typed. Pasted Windows line endings and tabs are tidied on commit.
- Plain notes are quieter: no "NOTE" tag above the text and no drop shadow, so a remark sits
  beside a service instead of competing with it. Question, Warning and Decision keep their tags.
  Entering edit mode no longer changes the note's background or shifts its text.
- Inside any node's text editor, a mouse drag now selects text (it used to move the node), and
  scrolling a long editor scrolls it instead of zooming the canvas. A box being typed into stays
  fully legible while a flow is selected or Focus is on.
- A Queue's right-click menu offers "Edit text" like every other node (double-click and Enter
  already did).

- Flows now live in one place. The toolbar's "Flows" button (or `F`) toggles the Flows panel,
  which replaces the old dropdown, "Manage flows…", and the separate flow-edit mode. Click a
  flow to make it the active one, click "Diagram" to step back out; Present, Rename and Delete
  appear when you hover or focus a row.
- Naming a flow is part of creating it: "New flow" — from the panel, the command palette, or a
  connector — opens the new row's name field with the default selected, so you just type and
  press Enter. Existing flows rename in place: double-click the name, use the pencil, or press
  F2. Escape keeps the old name.
- Adding a connector to the flow you're working on is one click: with an active flow, a selected
  connector's chip reads "Add to Checkout". Once a connector is in a flow the chip shows which
  step it is ("Checkout · 3"), and opens the membership list — now with step numbers — for
  joining or leaving other flows.
- Present starts the active flow when it has steps, instead of always asking which one.
- The Flows panel's empty state now explains what a flow is and offers "New flow" directly.
- A step's spotlight and pinned-view tools sit behind a "⋯" on the step instead of always showing.
- Default flow names are numbered ("Untitled flow 2") so untouched flows stay tellable apart.

### Fixed

- Long diagram titles no longer wrap into several lines on the home screen; they truncate and
  show in full on hover. Long project names no longer overflow the "Move to project" menu, and
  the home screen's toolbar no longer runs off the edge of a phone-width window.
- The home screen's sort control was quietly restyling every dropdown in the app.

- Selecting a flow with no steps no longer dims the entire diagram.
- Inserting a worker on a connector that is a flow step keeps the story: the step becomes
  `A → Worker` followed by `Worker → B` instead of silently disappearing.
- Ungrouping a boundary that a flow step spotlit no longer leaves the step pointing at a node
  that is gone.
- Leaving a flow from a connector's membership list only removes that connector, even when it
  was one of several the step spotlights.
- The command palette's "Add to flow…" no longer offers a flow the connector is already part of
  as an extra member.
- Flows and the Present picker never offer an empty flow, and "1 steps" reads "1 step".
- A long flow name no longer pushes the toolbar off the edge of the window.
- A tagged node's name (API, WORKER, EXTERNAL, GATEWAY, SCHEDULER, MODULE, ADAPTER) no longer
  crowds its own kind tag: the name is centred in the room above the tag row, so a long name like
  "Integration Service" reads as a title with a small tag beneath it instead of two lines jammed
  together.

## [0.7.0] - 2026-09-10

### Added

- A Port kind for Components — a dashed contract box with a PORT tag. Draft Canvas knows what a
  port is: a Service calls it, a Component uses it, and the connector leaving it reads
  "implemented by", so a ports-and-adapters diagram states dependency inversion without drawing
  arrows backwards. Wiring a port straight to a data store gets a gentle note.

### Changed

- A connector's condition chip is now edited in place: double-click it, type, press Enter —
  the same gesture a connector's label already has.
- The Monolith starter is now the classic layered shape: API, Business Logic and Data Access as
  components inside one deployment, a generic data store below, and notes on what "one artifact"
  means and how the schema ships. The Modular Monolith keeps its composition and gains a generic
  store plus notes on build-time module boundaries and one-database-three-schemas.
- The Microservices starter now shows how services integrate: Orders publishes to an Order
  Events topic that delivers to Payments, so no service calls another or reads its tables. The
  gateway's routes carry their route rules, the services are API services, the stores are generic
  data stores, and three click-to-reveal notes cover what the gateway owns, why a store is
  private, and when an event may be emitted.
- The Hexagonal starter now shows real ports: REST API and Message Consumer call one Inbound port
  inside the Application Core, Use Cases owns Persistence and Integration ports, and each is
  implemented by its adapter outside the core. The core's subtitle says the rest: "Dependencies
  point inward". The database is a generic Data Store.
- The Event-Driven starter is now a production-shaped baseline: a producer publishes `OrderCreated`
  to a topic, the topic fans out to a queue per consumer, three Worker services react
  independently (one builds a read store, one calls an external system), and the integration path
  shows retry and a dead-letter queue. Click the chips on the publish and dead-letter connectors
  for an example event payload and an operational note.
- Queues, Topics, Streams and DLQs can be given a name again — double-click one (or press Enter)
  and type. The name sits above the kind caption, and the box grows to fit it; leave it empty and
  the node stays the compact caption-only shape it has today.
- Drawing a connector from a Queue to a dead-letter queue now infers the same dashed
  "dead-letters to" route the Add DLQ command creates, and aiming one at a Topic gets a gentle
  note that retries and DLQs belong to each consumer's own queue.

## [0.6.0] - 2026-09-09

### Added

- Architecture Starters — press ⌘K and type a pattern's name (Monolith, Modular Monolith,
  Microservices, Event-Driven, Hexagonal) to drop in a ready-made starting diagram you can change
  right away. An empty canvas offers the same starters under its hint.
- A new Component shape (Generic, Module, or Adapter) for the logical building blocks inside a
  boundary, deliberately smaller and lighter than Service. Press `M` or search "component" in ⌘K.

### Fixed

- Large diagrams with many connections fanning into or out of one component could freeze the tab.
- Interrupting a drag or resize with another gesture could bake the change in with no way to undo it.

## [0.5.0] - 2026-09-06

### Added

- Connections that fan out from one component, or converge on one, are now routed through a shared
  trunk with evenly spaced branches instead of a tangle of near-identical lines, and their repeated
  relationship label collapses onto it. It applies itself automatically when the pattern is clear;
  your connections stay independent underneath. Right-click a bundled connector for "Convert to
  junction" to take manual control, or "Use direct routing" to opt one out — "Tidy connections" in
  the command palette resets every opted-out connector at once.
- Data Store now has seven distinct silhouettes — SQL, NoSQL, Cache, File System, Object Storage,
  Search Index, and generic — each offering only the relationships that make sense for it.
- Service now has six distinct silhouettes, including two new kinds: Scheduler and Gateway.
- The Service, Queue, Actor, and Data Store kind pickers now show a live shape preview instead of
  plain text.
- A new node's name follows its kind (e.g. "Worker," "External System") until you rename it
  yourself.

### Changed

- A new Service → Service connection no longer draws a response arrow by default. Turn it on with
  the Response toggle; connections that already had one keep it.

### Fixed

- Changing a node's kind now re-evaluates its existing connections' relationship labels instead of
  leaving a stale one in place.
- Contextual hints no longer appear unless Learn Draft Canvas mode is turned on.

## [0.4.0] - 2026-09-05

### Added

- Right-click a Queue to add a compact, connected Dead Letter Queue, or a Consumer worker, in one
  step — positioned and labelled automatically, with a "after N attempts" caption you can adjust
  from the connector itself. Topics and Streams get a narrower set of these actions on purpose:
  failure handling in a pub/sub system usually belongs to the subscription or consumer path, not
  the Topic itself.

### Changed

- Cmd/Ctrl+V now reads the native paste event directly and never prompts for clipboard access.
  Right-click → Paste and the ⌘K palette's Paste, which have no native paste event to read from,
  now ask once with a small dialog before their first clipboard read, and remember your answer.

### Fixed

- Fixed contextual shape menus sometimes truncating options after switching variants.
- Fixed detaching a note or code attachment producing a tiny, oversquashed node instead of its
  normal size.
- Fixed a request/response connector's auto "requests" caption landing on the wrong side of a
  vertical connector, overlapping the dashed reply line instead of sitting clear of it.
- Fixed a rendering hitch in Safari where a connector could flicker while selecting shapes near
  it — the shared arrowhead definitions were being torn down and rebuilt on every canvas render,
  and Safari's own native text-selection highlight could briefly flash over a connector's line or
  caption during the same drag.
- Fixed the canvas crashing when a marquee selection didn't settle cleanly — most reliably
  triggered by selecting nodes connected by more than one connector, but any similarly
  unsettled selection is now caught before it can crash the canvas.
- Fixed a further variant of that same instability surfacing after the fix above shipped: React
  Flow's own selection reporting could still oscillate on some selections. A runaway burst of
  selection-change reports now coalesces onto animation frames as a backstop, instead of each one
  committing synchronously forever.
- Fixed the canvas crashing when dragging or resizing an element right at the pixel where the
  element inspector popover's preferred side stopped fitting — resolving its placement mid-gesture
  could flip it back and forth every frame and exhaust React's update-depth limit. The popover now
  hides for the gesture's duration instead of chasing a moving target.
- Fixed the "learn the command palette" hint reappearing on nearly every selection even with Learn
  Draft Canvas turned off, once an element's own hint had already been learned or dismissed.

## [0.3.1] - 2026-09-04

### Changed

- The About dialog's support entry is now a single line — "☕ Buy the builder a coffee" — instead
  of an expandable section.

## [0.3.0] - 2026-09-04

### Added

- Added an optional way to support Draft Canvas's development — a subtle "♥ Support Draft Canvas"
  entry in the About dialog, never surfaced anywhere else.
- **Draft Canvas is more opinionated about what a connection probably means.** A Topic now reads
  as its own thing rather than just another Queue: Topic → Queue defaults to "fans out," Topic →
  Service to "delivers to," and each offers only the messaging interactions that make sense —
  no more sifting through HTTP, Query, or Reads/Writes for a message-broker connection. A
  database-to-database connection defaults to "ingests," with replicate/CDC/sync as alternatives,
  instead of the generic service-call list.
- **An unusual connection gets a gentle nudge instead of staying silent.** Connect a Queue directly
  to a Topic and Draft Canvas explains why that's atypical and offers a one-click "Insert Worker"
  fix — inserting a service between them and correctly relabeling both new connections — while
  still letting you keep the connection exactly as drawn if you meant it.
- A fresh Service → Service connection now shows a subtle "requests" caption instead of no label at
  all; picking a more specific interaction (HTTP, gRPC, Command, …) replaces it.
- **Right-click for a contextual menu.** Right-click a service, connector, junction, boundary,
  a selection, or empty canvas for a small menu of just the actions that make sense there —
  duplicate, layer, add a note or code snippet, reverse a connection, select everything inside a
  boundary, and more — each with its keyboard shortcut shown alongside it. The same menu opens
  from the keyboard too, with Shift+F10 or the Menu key.
- **Paste exactly where you click.** Right-click anywhere on the canvas and choose Paste to drop
  a copied selection precisely at that spot — handy for moving an architecture fragment into a
  different part of the canvas, or into a different diagram entirely.
- A boundary can now be added directly with the `B` key, alongside the other shapes.
- **Draft and Sketch look like genuinely different personalities now, not just more or less
  jitter on the same lines.** Draft stays restrained — tight corners, gently curved lines, a
  lightly hand-drawn arrowhead. Sketch goes further: databases, queues, and junctions get a
  retraced, doubled outline; boundaries draw with a bolder stroke whose corners deliberately
  overshoot, like someone circling part of the diagram; and every connector gets its own
  individually hand-drawn arrowhead instead of a stock one.
- The Personality setting (Canvas Settings → Personality) now shows a small live preview next to
  each option, so you can see the difference before choosing.

### Fixed

- Re-pointing a connector onto a different kind of node (say, a Database connection dragged onto a
  Topic) could leave it labelled with an interaction that no longer made sense there, with nothing
  to notice unless you happened to read it closely. It's now flagged with a one-click fix to
  relabel it correctly, without silently changing anything you chose on purpose.
- Reversing a connection's direction could leave it labelled with the wrong relationship (a
  reversed "writes" connector stayed labelled "writes" instead of becoming "reads"). It now
  relabels correctly, unless you had chosen the label yourself.
- A drop shadow could silently disappear from services, notes, code cards, and junctions the
  moment Draft or Sketch personality was active.
- A request/response connector's reply line didn't match its request line's hand-drawn look in
  exported files, even though it already did on the live canvas.
- A straight-routed connector never picked up any Draft/Sketch hand-drawn character at all.
- A settings dialog (Canvas Settings, Export, and others) could steal keyboard focus back to
  itself while you were still typing or adjusting a control inside it, if anything else on screen
  happened to update at the same time.
- Interrupting a resize or a connector drag — most commonly by switching into Presentation Mode
  before releasing the mouse — could leave undo unable to record your next several edits, with no
  visible sign anything was wrong.
- Pasting or duplicating a very large selection repeatedly, or into an already-large diagram,
  could grow it past the size a diagram can reliably stay responsive at. Draft Canvas now stops at
  that limit and tells you, the same way it already does for an imported file.
- Undoing a deleted Flow brought its connectors back but not which Flow's step badges were
  showing, or that you'd been presenting or editing it — you'd have to reselect it by hand. Undo
  now restores that too.

## [0.2.0] - 2026-09-04

### Added

- **Command palette.** Press `⌘K` (`Ctrl+K` on Windows/Linux), or use the search button in the
  toolbar, and type what you want to do — add a service, connect it, spotlight it, start a flow,
  present, export. The list changes with what you have selected, and two-step commands like
  "Connect to…" pick their target right there.
- **Find anything by name.** Type a node, flow, or connection name in the palette to jump to it.
- The palette remembers your recent commands, so `⌘K` then `Enter` repeats the last one.
- A connection can be reversed with "Reverse direction".
- A canvas that fails to render now shows a recoverable screen ("Something went wrong while
  rendering this canvas.") instead of going blank, with options to reload the canvas, restore the
  last saved version, or return to your diagrams.

### Fixed

- A rare interaction sequence involving a marquee (rubber-band) selection over a connector could
  crash the canvas to a blank screen. Fixed at the source rather than just contained.
- The app could get stuck indefinitely on "Opening local storage…" if reading your local diagrams
  failed on startup, with no error shown and no way to retry.
- Renaming, duplicating, deleting, or moving a diagram between projects could fail without telling
  you anything went wrong.
- Undo/redo could leave a flow selection, a flow-edit session, or Focus Mode referencing something
  that no longer existed in the restored diagram, with no way to get back out.
- Opening a diagram file whose format-version field was corrupted could skip the repair process
  that upgrades older files entirely, instead of running it.
- Malformed or hand-edited diagram files could slip a duplicate flow, a connection pointing a node
  at itself, or a reference to a project from a different browser profile past import.

## [0.1.2] - 2026-09-02

### Changed

- Connectors touching a Junction now expose the same interaction-type options (HTTP, Call, Async,
  Event, Command, Query, etc.) as any other connector, instead of hiding the Interaction section
  entirely. A Junction is treated as transparent routing: an outgoing connector's options and
  default follow whatever the Junction actually connects to on either side — inheriting a single,
  unambiguous incoming type as a (freely overridable) default, and falling back to the normal
  full picker when incoming types disagree or nothing feeds the Junction yet — while still
  respecting the same endpoint-compatibility rules as a direct connection.

## [0.1.1] - 2026-09-02

### Changed

- Selecting a flow now makes it stand out more clearly against the rest of the diagram: unrelated
  nodes, connectors, labels, and attachment chips dim further, while the selected flow's own nodes
  gain a subtle ring (the flow's colour, if it has one) and its connectors read slightly bolder.
  Attachment chips on connectors outside the selected flow now dim along with everything else,
  instead of staying at full opacity.

## [0.1.0] - 2026-09-02

The first production-ready release. Everything below `0.1.0` (`alpha.1` through `beta.2`) was a
pre-release milestone; this is the one meant for real use.

### Added

- Optional Projects for organizing diagrams once you have more than a handful: group canvases into
  flat, un-nested Projects from the homepage sidebar, or leave them Unorganized — nothing is ever
  required before creating a new canvas. Move a canvas into a project (or back out) from its row's
  folder icon; deleting a project moves its canvases back to Unorganized rather than deleting them.
- A homepage search box filters by diagram title and project name, and a sort control (Last edited,
  Created, Name) reorders the visible list — both entirely local, so the homepage stays usable once
  you have dozens or hundreds of diagrams instead of a handful.
- Copy (⌘C), cut (⌘X), and paste (⌘V) now work across diagrams, not just within one — select part
  of a diagram, open a different diagram, and paste it there. A copy only ever carries the
  connectors between elements you actually selected, so pasting never leaves a dangling connection
  to something left behind; every pasted element gets a fresh identity, positioned around your
  current view rather than wherever it started, and pasting the same thing again nudges each copy
  slightly so they don't stack exactly on top of each other.

### Changed

- Icon-only toolbar buttons (Undo, Redo, Present, Export, and others) now have a proper accessible
  name instead of relying on their tooltip alone.
- Flow rows in the Flows dropdown are now reachable and selectable by keyboard (Tab, then
  Enter/Space), not just by mouse.

### Fixed

- Typing a space into the diagram title (in the canvas toolbar, not the homepage rename dialog)
  was silently dropped — the title was committed to the document, and trimmed, on every keystroke,
  which deleted a space the instant it became the trailing character mid-sentence. The title field
  now edits locally and commits once you're done, like every other text field in the app.
- Opening a different diagram right after presenting one could carry Presentation Mode over,
  landing the new diagram straight into it with no editing chrome. Opening a diagram now always
  starts in edit mode.
- The connector/double-click type picker could render off-screen near a canvas edge, with no
  clamping to keep it on screen.
- The element and connector popovers could sit behind the toolbar once it wraps to two rows on a
  narrow window, instead of measuring its actual height.
- A contextual hint's dismiss (×) button did nothing while "Learn Draft Canvas" mode was on —
  Learn Mode's own "resurface hints you've already dismissed" behavior was overriding the
  dismissal on every render, so the hint stayed put no matter how many times you clicked ×.
  Dismissing a hint now always hides it right away and keeps it hidden for the rest of the
  session, without turning Learn Mode off. Also reworded the attachment hint copy ("Add context →
  Note · Code.") into a plain sentence explaining what it does.

## [0.1.0-beta.2] - 2026-09-01

### Changed

- Refreshed the shared-link preview image with a bigger brand mark and punchier copy calling out
  what Draft Canvas actually is — an opinionated, developer-focused canvas built for mid-meeting
  speed, not a generic diagramming app.

## [0.1.0-beta.1] - 2026-09-01

### Added

- Draft Canvas now works offline. After the first successful visit, refreshing or reopening the
  app with no internet connection loads normally from a cached app shell — your diagrams were
  already local (IndexedDB), and now the app itself is too. A newer version downloads quietly in
  the background when you're online and never interrupts a session in progress; a small
  "Update ready" indicator appears once it's safe to reload.
- Selecting a Service node or a connector for the first time now surfaces a small, dismissible
  explanation of what you can do with it — attach notes or code, describe HTTP/event/callback
  semantics — right inside the panel that selecting it already opens, instead of leaving those
  capabilities to be found by accident.
- Hints retire themselves once you've demonstrated the behavior they teach (attach something once
  and attachment hints stop; set a connector's semantics once and that hint stops), not only when
  dismissed by hand.
- A small "New" badge marks newly discoverable capabilities that don't warrant a full hint.
- An opt-in "Learn Draft Canvas" mode (toolbar lightbulb button) surfaces every contextual
  explanation across the canvas at once, for anyone who wants a deliberate pass instead of picking
  hints up incidentally.

## [0.1.0-alpha.4] - 2026-09-01

### Added

- Sharing the app's link now shows a title, a "For meetings that suddenly need a diagram." tagline,
  and a branded preview image in Slack, iMessage, and other link previews, instead of a bare URL
  with nothing else.

## [0.1.0-alpha.3] - 2026-09-01

### Added

- Actor now has three kinds — Human, System, and Device — each drawn with its own distinct glyph
  (a bust silhouette, a small system window, or a device outline) inside a shared, lightweight
  outlined card, instead of one generic head-and-shoulders figure with no container.
- Selecting a single shape now shows a compact, collision-aware popover anchored right at the
  shape (color, type, Focus, Delete), matching how selecting a connector already works. Multi and
  mixed selections keep the existing bottom bar.
- A connector's Interaction dropdown is now narrowed to what that specific pairing actually
  supports (e.g. Service-Queue only offers Publish/Event) instead of always listing every
  semantic.

### Changed

- Both the connector and element popovers show their full relevant editor as soon as you select
  something, instead of requiring an extra click on a "..." to reveal it.
- Database is now labeled "Data Store" throughout the UI (the underlying `database` type is
  unchanged, so existing diagrams are unaffected); its SQL/NoSQL/Cache subtype now reads as a
  quiet line under the primary label instead of a corner badge.
- Queue, Topic, and Stream now look visually distinct from one another (waiting/broadcast/flowing)
  instead of sharing one identical tube glyph.
- Actor is now sized and composed as a proper participant card — a large glyph filling most of
  the container with its name close beneath it — instead of a small icon lost in empty space.
- Data Store gets its own default footprint (narrower, taller) and a shallower cylinder cap,
  instead of inheriting the generic node size and reading as a stretched database icon.
- The generic "Circle" shape is now "Junction" — a compact routing/convergence point sized to read
  as punctuation in a diagram, not a component on par with Service or Data Store.
- A connector into or out of a Junction now shows a lightweight editor — label, flow membership,
  route, and style only — instead of the full Interaction editor (protocol, request/response,
  condition) built for connections between real components. Leaving a Junction, the label field
  is now framed as a branch label, since that's what a connector fanning out of a routing point
  almost always is.
- Dropdown menus (in the connector popover and elsewhere) now flip or shrink to stay clear of the
  viewport and the element they're editing, instead of sometimes covering it.
- Toolbar buttons now distinguish creation tools from utility actions, with a clearer active-tool
  state and ellipsis truncation for long titles; "Flows" is now visually separate from "Diagram"
  mode.

## [0.1.0-alpha.2] - 2026-08-31

### Added

- Export a Presentation Mode flow as an animated GIF — the same camera moves, connector pulse,
  and step-by-step highlighting you see on screen, dropped straight into a ticket or chat without
  reopening Draft Canvas.
- A compact flow switcher (`Flows · ⟨name⟩ ▾`) always visible in the toolbar, with "Diagram" as
  its own explicit state — press `F` to jump between flows without opening the full drawer.
- Selecting a flow now acts as a lens on the diagram: its connectors and nodes stay lit, everything
  else gently dims, with a brief one-time pulse when you switch — no need to enter Presentation
  Mode just to see what belongs to a flow.
- A contextual control anchored right at a selected connector, for editing its type, flow
  membership, and other details in place instead of from a panel docked at the bottom of the
  screen.
- A connector can belong to several flows at once, joined or left from a simple checkbox list on
  that same contextual control.
- An explicit "Editing: ⟨flow⟩" mode, entered deliberately from the flow switcher, for
  restructuring a flow's membership with the state clearly visible on screen.
- During Presentation Mode, click a connector's attachment indicator to reveal it as a temporary
  card — it collapses automatically on the next step unless you reveal it again.
- Flows can carry an optional accent color, shown only while that flow is the active lens
  (selected, or being presented) — existing flows are unaffected.
- A direct Service-to-Service connection now defaults to a synchronous request/response
  interaction — a solid request line with a quiet, dashed reply line — instead of a generic arrow,
  since that's what a direct service call overwhelmingly means. Every other shape pairing keeps
  its own sensible default.
- The connector popover is compact by default (type, flow membership, and a single "⋯"), with the
  full editor tucked behind "⋯" and grouped into clear Interaction, Request, Response, Route, and
  Style sections instead of one flat grid of controls. The connector's label is editable right from
  the compact row.
- Service-to-Service connectors get their own focused Interaction editor: a Protocol choice (HTTP
  or Generic Call) and a Mode choice (Sync or Async). HTTP splits its Request and Response into a
  method or status dropdown plus free text; Generic Call stays a single free-text field. Switching
  to Async hides the Response section — it isn't part of that interaction — without ever dashing
  the primary request line, since sync/async is a semantic choice, not a visual style.
- A small "//" marker appears directly on an async connector, on both horizontal and vertical
  routes, as a subtle at-a-glance cue for how a call happens — the label still says what happens.

### Changed

- A connector's attached notes and code now reveal on click instead of on hover, and open
  read-only first — a separate edit glyph switches to editing, so opening one to look at it no
  longer drops you straight into an editable text field.
- Double-clicking empty canvas with no tool armed now opens a type picker instead of instantly
  placing a shape, matching how dropping a connector on empty canvas already worked.
- Dropdowns inside the connector popover are now custom-styled controls consistent with the rest
  of the popover's chrome, instead of the browser's own unstyled native select menus.
- Request and response lines sit a little further apart, so a busy diagram with several
  request/response connectors reads as clearly separated pairs rather than a tight, crowded cluster.

### Removed

- The Card shape, and the never-user-facing `rounded` type it duplicated. Draft Canvas no longer
  has a generic, semantics-free box — Note, Text, and the developer presets already cover what a
  blank box was standing in for. Existing diagrams are unaffected: any Card on load becomes a Note,
  keeping its text, position, size, and color exactly as they were.

### Fixed

- A Queue (or Topic/Stream) in Presentation Mode's step breadcrumb, or in the Flow panel, showed
  as "Untitled" instead of its kind — a Queue has no editable name field at all, so the fallback
  that assumed blank text meant an unnamed node was always wrong for it.
- A request/response connector's reply line was rendered at an opacity too low to actually see
  against the canvas background, and — once fixed — sat too close to the request line and its
  label to read as two distinct things. Both now have proper contrast and spacing.
- Selecting a different connector while one of its popover's sub-panels (flow membership,
  connection type, ⋯) was open no longer leaves that sub-panel showing the *previous*
  connector's data — it now closes automatically on selection change, matching every other
  popover in the app.
- A response connector's label could render well below its own line instead of hugging it, because
  its position was nudged twice by two different spacing rules; it now derives directly from the
  reply line's own path.
- Two real edges sharing the same pair of shapes could interleave — a reply line drifting into the
  neighboring connector's lane instead of staying paired with its own request line.
- The connector popover could end up covering the very connection it was editing; it now measures
  itself and flips above or below to stay clear.
- Pressing Escape to close an open dropdown inside the popover's editor could close the whole
  editor panel instead of just the dropdown.
- The Generic Call request field rendered noticeably shorter than every other row in the editor;
  it now matches the height, padding, and type of the rest of the form.

## [0.1.0-alpha.1] - 2026-08-31

### Added

- A small, deliberate set of shapes to draw with: cards, text, notes, code snippets, and
  developer presets for services, databases, queues/topics/streams, actors, and groups.
- Drag from the edge of a shape to connect it to another — or drop on empty canvas and the shape
  you were heading for is created for you, already connected.
- Resize any shape freely.
- Group related shapes inside a labeled boundary (system, domain, network, or deployment).
- Focus Mode — highlight just the part of the diagram you're talking about, without hiding the
  rest.
- Syntax-highlighted code cards for Java, JSON, YAML, XML, SQL, shell commands, HTTP, and log
  output.
- Full keyboard shortcuts for drawing, undo/redo, copy, paste, and duplicate, plus a discoverable
  shortcuts reference.
- Connections that carry real meaning — pick a relationship (synchronous, asynchronous, event,
  callback, conditional, retry, failure, fallback) and Draft Canvas suggests a sensible color and
  default for you, always overridable.
- Labels that automatically sit on whichever side of a connection reads best.
- Attach a note or a code snippet directly onto a connection to add detail without cluttering the
  diagram.
- Drag an existing connection to reconnect it elsewhere, with a live preview as you drag.
- Flow storytelling — turn a diagram you've already drawn into a named, ordered, step-by-step
  narrative, and build as many flows over the same diagram as you have scenarios to explain.
- Presentation Mode — step through a flow one connection at a time, with the active path lit up
  and everything else quietened, not hidden.
- Conditional branches, callback/response arrows, and dedicated steps that can spotlight a whole
  group of shapes or a specific view of the canvas.
- Export your diagram as a native Draft Canvas file, an SVG, or a PNG — pixel-identical to what
  you see on screen.
- Password-protected encrypted export and import, for sharing a diagram securely outside your
  device.
- Everything autosaves as you work, with full undo/redo history.
- Fully local and private by design — no accounts, no cloud sync, nothing you draw ever leaves
  your device. Documents are encrypted at rest in your browser.

[Unreleased]: https://github.com/acltabontabon/draft-canvas/compare/v1.22.1...main
[2.0.0-rc.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.22.1...v2.0.0-rc.1
[1.22.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.22.0...v1.22.1
[1.22.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.21.1...v1.22.0
[1.21.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.21.0...v1.21.1
[1.21.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.20.0...v1.21.0
[1.20.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.19.0...v1.20.0
[1.19.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.18.1...v1.19.0
[1.18.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.18.0...v1.18.1
[1.18.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.17.0...v1.18.0
[1.17.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.16.1...v1.17.0
[1.16.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.16.0...v1.16.1
[1.16.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.15.2...v1.16.0
[1.15.2]: https://github.com/acltabontabon/draft-canvas/compare/v1.15.1...v1.15.2
[1.15.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.15.0...v1.15.1
[1.15.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.14.0...v1.15.0
[1.14.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.13.1...v1.14.0
[1.13.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.13.0...v1.13.1
[1.13.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.12.1...v1.13.0
[1.12.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.12.0...v1.12.1
[1.12.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.11.1...v1.12.0
[1.12.0-beta.2]: https://github.com/acltabontabon/draft-canvas/compare/desktop-v1.12.0-beta.1...desktop-v1.12.0-beta.2
[1.12.0-beta.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.11.1...desktop-v1.12.0-beta.1
[1.11.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.11.0...v1.11.1
[1.11.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.10.0...v1.11.0
[1.10.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.9.4...v1.10.0
[1.10.0-alpha.2]: https://github.com/acltabontabon/draft-canvas/compare/desktop-v1.10.0-alpha.1...desktop-v1.10.0-alpha.2
[1.10.0-alpha.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.9.4...desktop-v1.10.0-alpha.1
[1.9.4]: https://github.com/acltabontabon/draft-canvas/compare/v1.9.3...v1.9.4
[1.9.3]: https://github.com/acltabontabon/draft-canvas/compare/v1.9.2...v1.9.3
[1.9.2]: https://github.com/acltabontabon/draft-canvas/compare/v1.9.1...v1.9.2
[1.9.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.9.0...v1.9.1
[1.9.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.6.2...v1.7.0
[1.6.2]: https://github.com/acltabontabon/draft-canvas/compare/v1.6.1...v1.6.2
[1.6.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.5.1...v1.6.0
[1.5.1]: https://github.com/acltabontabon/draft-canvas/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/acltabontabon/draft-canvas/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/acltabontabon/draft-canvas/compare/v0.8.0...v1.0.0
[0.8.0]: https://github.com/acltabontabon/draft-canvas/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/acltabontabon/draft-canvas/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/acltabontabon/draft-canvas/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/acltabontabon/draft-canvas/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/acltabontabon/draft-canvas/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/acltabontabon/draft-canvas/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/acltabontabon/draft-canvas/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/acltabontabon/draft-canvas/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/acltabontabon/draft-canvas/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/acltabontabon/draft-canvas/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/acltabontabon/draft-canvas/compare/v0.1.0-beta.2...v0.1.0
[0.1.0-beta.2]: https://github.com/acltabontabon/draft-canvas/compare/v0.1.0-beta.1...v0.1.0-beta.2
[0.1.0-beta.1]: https://github.com/acltabontabon/draft-canvas/compare/v0.1.0-alpha.4...v0.1.0-beta.1
[0.1.0-alpha.4]: https://github.com/acltabontabon/draft-canvas/compare/v0.1.0-alpha.3...v0.1.0-alpha.4
[0.1.0-alpha.3]: https://github.com/acltabontabon/draft-canvas/compare/v0.1.0-alpha.2...v0.1.0-alpha.3
[0.1.0-alpha.2]: https://github.com/acltabontabon/draft-canvas/compare/v0.1.0-alpha.1...v0.1.0-alpha.2
[0.1.0-alpha.1]: https://github.com/acltabontabon/draft-canvas/commits/v0.1.0-alpha.1
