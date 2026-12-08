# Connected sources

A diagram can be connected to source you have on your own machine, such as a repository folder.
Draft Canvas reads it and lists what it found: the applications, stores and brokers a Compose file
declares, and the kinds of project there are. You look at the list and choose what to bring into
the diagram.

Nothing is run, built, downloaded or uploaded, and nothing in the diagram changes unless you add
it. What was found is kept beside your device, never inside the diagram.

Connecting a source is optional. A diagram that is never connected to one shows nothing about
sources anywhere.

## Connect a source

Run **Connect a source…** in `⌘K`, or right-click the canvas and choose it there. The **Sources**
panel opens in the corner of the canvas.

In a browser that can read folders, you can also drop a folder of source on the canvas: it is
connected as if you had chosen it in the folder dialog, and the panel opens on it. Dropping a
snapshot file brings it in the same way. In the desktop app, a file dropped on the window opens
only if it is a diagram: use **Connect a folder…** or **Import a snapshot…** instead.

- **Connect a folder…** opens the system's own folder dialog. The diagram lists the folder as a
  source, named after it. Nothing is read yet. A folder that is more than one project, or no
  project's, cannot be a source: a whole disk or drive, a volume mounted on a folder, your home
  folder or a folder it is in, iCloud Drive's top folder and the Library folder in your home, and
  a folder whose name begins with a dot (`.ssh`, `.aws`, `.gnupg`) or is never read
  (`node_modules`, `secrets`). A project inside iCloud Drive can be a source. When a folder is
  refused, the panel says why.
- **Import a snapshot…** brings in a snapshot file made [from the command line](#read-a-repository).
  See [Bring in a snapshot](#bring-in-a-snapshot).

Once a diagram lists a source, the canvas's bottom-left corner shows **1 source**. Click it, or run **Sources** in
`⌘K`, to open the panel again. `Esc` closes it.

Each source has a name you can change in place, and one line that says how it stands:

| It says | It means |
| --- | --- |
| **Connected on this device** | A folder is picked for it here, and it can be read |
| **Not connected on this device** | The diagram lists it, and no folder is picked for it on this computer. **Connect…** lets you pick one |
| **This folder does not hold the revision it was last read at** | The folder you picked again is at another commit than the last read. **Continue** keeps it, **Pick another…** opens the dialog again. Nothing is said when it cannot be told |
| **Not connected on this device. The folder is not where it was.** | A folder was picked here, and it has moved or gone. **Connect…** lets you pick it again |
| **This browser needs you to allow reading the folder again.** | The browser asks again before a folder picked earlier is read. **Allow** lets it |
| **This browser cannot read a folder. Bring in a snapshot made with the command line.** | The browser has no folder dialog. **Import a snapshot…** takes one, and **How to make one** opens this guide |

A connection belongs to this computer and this diagram. It is never written into the diagram, so a
diagram opened elsewhere lists the same sources and reads **Not connected on this device**.

### Read it

**Read** lists the folder and reads the files its readers choose. While it runs, one line says how
far it is (**Reading 14 of 120 files**), with **Cancel**. Reading changes nothing in the diagram.

- **Read 3 minutes ago at a1b2c3d** names the commit the folder was at. **from the folder as it
  was** means no commit could be told. Neither says the working tree was clean.
- **Stopped. What was reached is shown below; it is not kept.** A read you cancel is shown until
  the next one, and is not stored.
- A read that could not start says why in one sentence, with **Try again**.

### What was found

What was found is a tree under headings. A heading holds what is part of nothing; what a reader
said is part of something is listed under it, set in. Nothing is ticked for you.

![The Sources panel beside the online store example, listing a Spring Boot source: two applications, their modules marked inferred, and a Feign client marked not resolved.](../media/guides/sources-spring.png)

| Heading | Holds |
| --- | --- |
| **Applications**, **Stores**, **Brokers and channels**, **Outside systems** | What the source declares: the services of a Compose file, a Spring Boot application, the stores and channels it names |
| **Projects in the folder** | A folder that holds a build file and is part of nothing |
| **Other** | Anything else |

The list opens on the overview: each application and how it is organised, where requests come in,
what it talks to, the channels and the stores. An application shows its modules; a module shows its
controllers and clients. The rest is detail, shown when you ask for it:

- the triangle before a row opens it. A module that holds only component candidates, producers,
  consumers and schedules is closed until you open it, and so is a controller with its endpoints;
- **Show more (3 left)** under an open module shows the detail it holds beside its controllers and
  clients, or more of a long list.

After its name, a row says what it is, and the one thing that tells it from another row of the same
name:

| A row says | It is |
| --- | --- |
| **application**, **module**, **a Gradle project** | An application, a module of one, or a build module of the kind the reader could tell |
| **entry point · REST controller** | What serves requests. Its endpoints are under it, each named by its method and path |
| **client · Feign · payments.internal** | A declared client, how it is declared, and the host where the source gives one |
| **producer · Kafka**, **consumer · RabbitMQ** | What sends or receives, and through what |
| **channel · Kafka**, **store · PostgreSQL** | A named topic or queue and what carries it; a store and its product |
| **component · repository of Order** | A component candidate and its kind |
| **schedule · every 15 minutes**, **schedule · cron 0 0 3 \* \* \*** | What runs on a timer, and how often where the source says so in the annotation itself |
| **inferred** | Worked out from what is written, such as a store from the image a service runs. Open the row to see from what |
| **not resolved**, **more than one fits**, **only under a condition** | A name the reader could not settle to one thing |
| **Drawn** | A shape already cites it from this source. **Go to it** selects that shape. It cannot be added again |

A row that says nothing about how it is known is written in a file that was read. The **i** at the
end of a row opens it: **Found in source.**, why it is taken for what it is, and the file and line
it was read at. In the desktop app, once an editor is chosen under **Settings → General → Open
source files in**, the file and line open in that editor.

An endpoint, a producer, a consumer and a schedule are details of what they belong to. They have no
box to tick, and the opened row says so: **Drawn as part of OrdersController.**

One thing read twice is one row. A build module is read by the reader of project kinds and again by
the Spring Boot reader: the row lists each reader's place. An application and a project are one row
when both were read from the same folder and nothing else of their kind was. Two things are never
taken for one because they share a name.

With the keyboard, the list is one stop for `Tab`: `↑` and `↓` move between rows, `→` opens a row
or steps into it, `←` closes it or steps out, `Space` ticks, and `Enter` shows where a row was
read.

Under the list, one line says what was not read: **12 files were not read: 9 skipped, 3 not
supported.** Open it for the files. It counts files: one that two readers chose is one file, and
was read if either read it. **The listing stopped early, so this is not everything** means the
folder holds more files than one read lists.

### After a second read

**Read again** compares with the read before, and says so in one line:

**Since the last read: 2 new · 1 no longer found · 3 not compared**

Each part is a filter on the list, and the rows carry the same words. They mean what they mean
[from the command line](#compare-two-snapshots): **no longer found** is said only when the file was
read to its end without it, or is gone; **not compared** is everything that could not be
compared. When the reader itself changed between the two reads, the panel says so, since a
difference may then come from the reader.

### Add to the diagram

Tick what you want, then choose **Add to the diagram** at the foot of the panel.

Nothing is written yet. The canvas shows what would be added, where it would go, and a bar says
what it is: **4 shapes and 3 connectors from shop**. A connector is added for a link between two
things you ticked, or between one of them and a shape that is already drawn from this source.

- **Add** adds them as one undo step. Shapes that were already there do not move. The panel comes
  back with the view moved, so what was added is beside it and not under it. Nothing is selected.
- **Cancel**, or `Esc`, adds nothing and returns to the view you had.

When nothing can be added, no bar is shown and one sentence says why.

What is part of something goes inside it. Tick an application with its modules and their
controllers and one shape is added to the view: the modules are inside it, and each module's
controllers, clients and components are inside the module. A part ticked later goes inside the
shape that already stands for what it is part of, including one you named with **This is…**. Where
that shape cannot hold a view of its own, or the view would be more than three deep, the part is
put beside it, and a line over the bar says so: **Some of it is placed differently: …**

The bar counts what goes inside too: **1 shape, with 9 more in 3 views inside it, and 4 connectors
from shop**. The canvas shows the view you are in. A view inside a shape that is already drawn can
be looked into while the preview is up (**Look inside to see them**); one inside a shape that is
itself new has nowhere to look yet (**Look inside after adding**).

A connector joins two shapes of one view, never across views. A link between two things in
different views is drawn where the views meet, between the shapes that hold each: a dependency
between a component in one module and a component in another is one connector between the two
modules, however many such dependencies there are. A link between a shape and something inside it
is not drawn: where the shape is already says it.

Two more choices appear when the canvas selection makes them plain:

- **This is Orders**: with one row ticked and one shape selected that it could be. The shape gains
  the row's references. Nothing is drawn and nothing else about the shape changes.
- **Add inside Orders**: with one Service or Component selected, and rows ticked that are parts of
  one thing. The preview opens inside that shape.

### More for a source

The **⋯** beside a source's name:

| Choose | Does |
| --- | --- |
| **Change what is read…** (when connected) | Keeps the next read to one folder inside the source. Type its path; folders the last read saw are offered as you type |
| **Export the last snapshot…** (once read) | Saves what the last read found as a file |
| **Import a snapshot…** | Takes a snapshot file of this same source as its last read |
| **Disconnect from this device…** (when connected) | After saying so: this device lets go of the folder and of what it read from it. The diagram keeps the source in its list, and every reference |
| **Remove from this diagram…** | Takes the source off the diagram's list, after saying how many references name it. They stay, and can still be read. What this device kept for the source is let go too |

### Bring in a snapshot

Where a browser cannot read a folder, or the source is on another machine, read it
[from the command line](#read-a-repository) and choose **Import a snapshot…** with the file it
wrote. The diagram lists it as a source under the name in the snapshot. A source that came in this
way has no folder here, so it is read again by importing a newer snapshot of it.

A snapshot belongs to the source it was read as. One made under another name, or of another
connection, is another source: nothing matches the two.

## Keep a diagram matched to its source

Once a diagram cites a source, Draft Canvas looks at that source again by itself and tells you
when what you drew and what the source reads have come apart. It never changes the diagram on its
own: every change waits for you.

### When it looks

- In the desktop app, the folder is watched while the diagram is open. A change is looked at once
  the folder is quiet, and not while a checkout, merge or rebase is part way through, so switching
  branches is one look, not hundreds.
- When a diagram with sources opens, and when you come back to the window.
- In the desktop app, Home looks at closed diagrams too. When the folder of a diagram's source has
  changed since it was last looked at, the source is read again and compared with what you last
  reviewed, and the diagram's tile says **3 changes to review** without the diagram being opened.
  A few at a time, only while Home is on screen, and it stops when you open a diagram. A branch
  you have not reviewed in that diagram is not compared: its tile says what was last known.
- In a browser there is no watcher. It looks when you come back to the tab, at most once a minute,
  and only while the browser still lets it read the folder. The panel says so.

**Settings → Canvas → Watch connected sources** turns it off on this device.

### What it says

Only what changes something you drew:

- Something **new** is offered only where the diagram already shows that level: a new topic beside
  the application that consumes it, a new part beside parts already drawn inside the same thing. A
  diagram of five of a project's two hundred parts is not offered the other hundred and ninety-five.
- Something **no longer found** is said only of a file that was read to its end. A folder that is
  gone, a file that could not be read, or a read that stopped early is never taken for a removal:
  it is **could not be compared**, and is not counted.
- A label or a technology that **reads differently** is offered only while the drawing still says
  what the source used to: a name you wrote yourself is never proposed against.
- A file that **moved** with its contents, or a type that kept its unique name, keeps its
  reference: the shape still reads as matched. When more than one place could be it, the reference
  is kept and the change says **may now be at one of 3 places**.

Formatting, comments and code inside a method change nothing a reader reports, so they say
nothing.

The first complete reading checks every reference the diagram already has. A reference that was
already off says so then, and goes on saying so until it is fixed or kept.

### Review on the canvas

The Sources chip says **2 sources · 3 to review**. Click it, choose **Review changes from source**
in `⌘K`, or open the diagram from a library tile that says **3 changes to review**. One change at a
time, the canvas goes to it:

- **Existing**, **Proposed** and **Result** show the diagram as it is, what the source reads over
  it (new shapes as ghosts, what is no longer found under a quiet wash, a new label beside the
  drawn one), and the diagram as it would be.
- **Apply** makes the change as one undo step. Undo brings the change back to review.
- **Keep as drawn** keeps that one thing the way you drew it: a name kept as drawn still hears
  about a new relationship or a new technology.
- **Not relevant here** leaves something new out of this diagram. It is listed in the Sources panel
  under **Left out of this diagram**, with **Bring back**.
- **Later** puts it off on this device until it reads differently.

![Reviewing the first of three changes on a diagram of a shop: a queue that is new in the source drawn as a ghost marked From source, with the connector that would consume from it, and a bar at the foot with Existing, Proposed and Result, Later, Not relevant here and Apply.](../media/guides/sources-review.png)

Something uncertain (a pairing, a reader that changed version, a removal) is marked with **?** and
applied on its own, never with others. Before Apply, Draft Canvas looks at the source again; if it
changed in the meantime, nothing is changed and the change is shown as it is now.

**Keep as drawn** and **Not relevant here** are written into the diagram, so whoever has the file
gets them, and only the diagram's owner can change them in a live session. What was reviewed and
what was put off for later stay on this device.

### The Evidence lens

**Evidence lens**, in the Sources panel and in `⌘K`, shows on the canvas what every shape and
connector cites and how each stands in what was last read. It is a view: it changes nothing, and
it is never saved, shared or exported.

![The Evidence lens over a diagram of a shop: a mark under each shape counts its references, a store that the source no longer has is marked Not found, and a card lists the three places it cites and which of them are in the reading.](../media/guides/sources-evidence-lens.png)

Each drawing that cites a connected source gets a mark:

| Mark | It means |
| --- | --- |
| **✓ 2 references** | A place it cites is in the reading, and nothing about it is waiting. |
| **≠ Reads differently** | A name, a technology or a relationship reads differently in the source. |
| **? Not found** | The source no longer has it, or it is not where it is cited. |
| **– Not compared** | It could not be compared: a file was not read to its end, or nothing in the reading is at the places it cites. |
| **… Not read yet** | Its source has no reading on this device, or is on a branch that is not compared. |

Click a mark to list its references: each file and name, whether it was found, where a reference
that moved is read now, and what the change waiting for it says. The bar sums the diagram up in one
line. `Esc` lets go of the drawing, then closes the lens.

What you decided is still read and compared, and the lens is where that shows:

- A drawing you **kept as drawn** says **kept as drawn**, and lists what the source reads
  differently, against what was last reviewed, about what you kept. Nothing is offered for it, and
  what was last reviewed stays where it was while what you kept still reads differently, so this
  stays true in later sessions too.
- **Left out** lists what is new in the source and was left out of this diagram.

A shape drawn by hand, with no reference to a connected source, gets no mark.

### Changes for a pull request

```bash
draftcanvas changes --base origin/main --output changes.md
```

`changes` reads the repository twice, as a connected source is read: at the base revision, and as
it is in the folder. It sets the two against every diagram in the repository that is connected to a
source, and writes Markdown with the same change records the review shows: what is **new in** the
source, **no longer found in** it, or **reads differently in** it, each with the file it was read
from. Name a diagram to compare only that one.

```text
## Source changes

### docs/shop.draftcanvas — shop

**To review** (3)

- “fraud.flagged.v1” is new in shop. — `notifications/src/main/java/com/shop/notifications/email/OrderEmails.java`
- “payments\-mongo.internal” is no longer found in shop. — `payments-service/build.gradle.kts` and 2 more
- “payments\-service” depends on “payments\-mongo.internal” is no longer found in shop. — `payments-service/build.gradle.kts` and 2 more

**Read, and raising nothing**

- 2 new in the source with no connection to what this diagram draws.

Compared with `main` (e2367e3f728c). Read from source as written; nothing here was measured, and no diagram was changed.
```

- The base stands for what was reviewed, so a pull request says what its source changes mean for
  the diagram. The terminal remembers nothing: nothing was put off for later, and every record is
  one to look at.
- **Keep as drawn** and **Not relevant here** are in the diagram, so they are kept to here too. What
  they hold back is counted under **Read, and raising nothing**.
- A diagram that lists one source is compared with that. One that lists several needs
  `--source <id or name>` to say which of them the repository is; without it, it says so and is not
  compared. `--scope <sub-path>` reads one folder of the repository.
- The base revision is read from the repository's own history with a Git library. No `git` program
  runs, nothing is checked out and nothing is fetched: in CI, fetch the base branch first. What a
  `.gitignore` of that revision hides is not read, as it is not read from a folder, and nor is a
  file the folder holds under a second name. A base that was not read to its end says so.
- It changes no diagram, and exits `0` whatever it found: a record is something to read. `--json`
  gives the records themselves (`draftcanvas.changes/1`).
- Every name in the report is escaped, as in [`review`](checking-a-diagram.md#reviewing-a-pull-request).
  Run it in the main checkout: a linked worktree keeps its history elsewhere.

### Branches

What was reviewed is kept for each branch the folder has been on. On another branch at another
commit, nothing is compared until you choose **Compare on this branch**; back on the first branch,
what was waiting there is waiting again. A branch made where you stand carries over what was
reviewed, and says nothing.

## Read a repository

`draftcanvas discover` reads a folder and writes a snapshot of what it found. See
[Checking a diagram](checking-a-diagram.md#from-the-command-line) for how to get `draftcanvas`.

```bash
draftcanvas discover --repo . --output shop.discovery.json
```

```text
shop: 6 facts, 3 links from 3 files read, of 412 listed.
```

| Option | What it does |
| --- | --- |
| `--repo <folder>` | The folder to read. Nothing outside it is read |
| `--output <snapshot.json>` | The file the snapshot is written to. The only thing written. It may be inside the repository: it is then left out of what is read. A file a reader reads (a `compose.yml`, a `package.json`) is refused as the output |
| `--scope <sub-path>` | Keep to one folder of the repository |
| `--name <display name>` | What the snapshot calls the source. The folder's own name when absent |
| `--previous <snapshot.json>` | An earlier snapshot of the same source, so a file read then that is gone now is said to be. Without it, a comparison cannot say that what was in a deleted file is no longer found |

A run from the command line gives its source an id worked out from the name, beginning `cli_`. It is
not the id of a source connected in the editor, and two names are two sources: nothing compares or
merges them.

## What is read

| Reader | Reads | Finds |
| --- | --- | --- |
| `compose` | Docker Compose files (`compose.yml`, `docker-compose.*.yaml`), the 12 nearest the top | Each service as an application; a service whose image is a well-known database or cache as a store, and one whose image is a well-known message broker as a broker, both marked as inferred; each `depends_on` as a link |
| `manifest` | `pom.xml`, `build.gradle(.kts)`, `settings.gradle(.kts)`, `package.json`, `go.mod`, `Cargo.toml`, `openapi.{yaml,yml,json}`, up to 400 | A module for each folder that holds one, and which kind of project it is |
| `spring` | Maven and Gradle build files, `src/main/resources/application*.{properties,yml,yaml}` and `src/main/java/**/*.java`, up to 4,000 | What a Spring Boot project declares: see [Spring Boot](#spring-boot) |
| `openapi` | `openapi*.{yaml,yml,json}` anywhere, and `openapi.*` and `swagger.*` at the top or under `api/`, `docs/`, `spec/`, `specs/` or `contracts/`, up to 32 | An application for each document, the hosts its servers list, and its operations: see [Specifications](#specifications) |
| `asyncapi` | `asyncapi.{yaml,yml,json}` at the top or under `api/`, `docs/`, `spec/`, `specs/` or `contracts/`, up to 32 | An application for each document, its channels, and what it sends and receives on each: see [Specifications](#specifications) |

A broker (Kafka, RabbitMQ, NATS) is the service that carries topics and queues, not one of them.
A Compose file names no topic or queue, so none is found there. Redis is listed as a store: an
image does not say how it is used.

A module is named for its folder. The one at the top of the source has no folder to be named for,
and is called what you call the source.

No reader takes a file under `node_modules`, a build's output folder or a test folder for a
specification: those are fixtures and dependencies, not the source's own.

The `manifest` reader reads a build file as text, to see that it is the kind of file its name
says. It takes no name, dependency or setting from it, and nothing in it is run or resolved.

### Spring Boot

The `spring` reader reads a Spring Boot project from its source, as text. It never runs a build:
no Gradle, no Maven, no annotation processing, no class is loaded and nothing is downloaded. So
everything it lists is what the source declares, never what happens when the application runs.

What is read:

- **Build modules.** The projects a `settings.gradle(.kts)` includes and the modules a `pom.xml`
  lists, each inside the build that names it. They are listed beside the folders the `manifest`
  reader found, since two readers read them.
- **Applications.** A class with `@SpringBootApplication`, or with `@SpringBootConfiguration` and
  `@EnableAutoConfiguration`. It is named by `spring.application.name` where its configuration
  settles one, else for its build module, else for the class, and says which. A name set to a
  setting that is not settled is listed under that setting's key, not resolved. Its reach is the
  packages it scans (`scanBasePackages`, `@ComponentScan`, or its own package), in its own build
  module and the modules that one is built with: `project(":name")` under `implementation`,
  `api`, `compileOnly` or `runtimeOnly` in Gradle, a sibling `artifactId` in Maven that is not in
  the `test` or `provided` scope and not optional. A module only a test depends on is not part of
  the application. A class a reached `@Configuration` imports or scans for is within reach. Up to
  64 applications are read in one run.
- **How it is organised.** A package whose `package-info.java` carries Spring Modulith's
  `@ApplicationModule` is a module, found in source. Otherwise each package directly under the
  base package that holds a declared part is listed as a module and marked as inferred: a naming
  convention, not a declared boundary. One level, never deeper.
- **Where requests come in.** `@RestController` and `@Controller` classes, each with its
  endpoints: a method and a path template for every `@RequestMapping`, `@GetMapping` and the
  like, with the class's path and the method's joined. Mappings declared on an interface the
  controller implements are read, and so is an annotation of the project's own that stands for
  others (`@ApiController` for `@RestController` and `@RequestMapping("/api")`). Methods with
  `@KafkaListener`, `@RabbitListener`, `@JmsListener`, `@SqsListener`, `@EventListener` or
  `@Scheduled` are listed as consumers and schedules. A schedule says when where the source
  writes it out: the cron expression, or how often.
- **What it talks to.** `@FeignClient` and `@HttpExchange` interfaces, and classes that build a
  `RestClient`, a `WebClient` or a `RestTemplate` with a base address. Of an address only the
  host and the port are kept. Sends through `KafkaTemplate`, `StreamBridge`, `RabbitTemplate`,
  `JmsTemplate` and `ApplicationEventPublisher` are listed as producers, with the topic or queue
  each names. Inside one application, a producer and a consumer of one name share one channel.
  Across two applications they share one only when both are set against the same brokers
  (`spring.kafka.bootstrap-servers`, `spring.rabbitmq.host`) in a way the files settle; otherwise
  each application has its own channel of that name, listed under it. A RabbitMQ exchange that is
  published to is not the queue of the same name, and a binding between the two is not read.
  The brokers an application is set against are listed too, once the files settle them: one broker
  for one set of hosts, named for the first of them, whichever order they are written in. A Feign
  client given a name and no address (none in the annotation, none in
  `spring.cloud.openfeign.client.config.<name>.url`) says that name as the service it asks for.
  Nothing is matched between two sources here: see [Across sources](#across-sources).
- **What it stores.** One store for an application whose configuration sets an address
  (`spring.datasource.url`, `spring.data.mongodb.uri` and the like) or whose build names a
  `spring-boot-starter-data-*` dependency the application runs with (a test's dependency and an
  `exclude` do not count), marked as inferred. The product is read from the scheme of the address
  (`jdbc:postgresql:`). Flyway or Liquibase is noted when files sit under `db/migration` or
  `db/changelog`; those files are never opened. An interface that extends one of Spring Data's
  repository interfaces, directly or through an interface of your own, is listed as a repository,
  unless it is marked `@NoRepositoryBean`. It names what it holds only where it extends Spring
  Data's interface directly.
- **Declared parts.** `@Service`, `@Component`, `@Repository` and `@Configuration` classes and
  `@Bean` methods, under their module. These are detail: the list starts from applications,
  modules, entry points, clients, channels and stores. What a part is injected with (its
  constructor, an `@Autowired` field or method, Lombok's `@RequiredArgsConstructor`, a `@Bean`
  method's parameters) is listed as a declared dependency. Which declaration it is, is said only
  when every file that could declare a candidate was read: with a Java file in the application's
  reach left unread or read in part, or Kotlin, Groovy or Scala sources in one of its modules,
  every such dependency is listed as not resolved. An abstract class is never a candidate, and a
  candidate declared with other type arguments than are asked for (`Handler<Customer>` for a
  `Handler<Order>`) is not one. `@Transactional` is noted on the part that carries it.

A name is read where it is a string in the source, or a constant that is one: a `static final
String`, joined with `+` from strings and other such constants. Inside a method a name is what it
is there: a parameter or a local variable is never read through a field or a constant that shares
its name, and a field is read through `@Value` only when it carries it, or when a constructor
sets it to a parameter that carries it and to nothing else.

A `${placeholder}` is resolved from the configuration of the application's own module:
`application.properties`, `application.yml` and `application.yaml` under `src/main/resources`
and its `config` folder, in the order Spring reads them where that order is plain. The last of a
key in a file stands; a later YAML document overrides an earlier one; `config/` overrides the
folder it is in; `.properties` overrides YAML beside it. A key is the same key however it is
spelled (`orders.topic-name`, `orders.topicName`, `orders.topic_name`). A value is used only when
nothing in the files could make it another: no `application-<profile>` file and no document for a
profile or a platform sets the same key, and nothing is imported with `spring.config.import`.
When a value depends on how the application is started (profiles, imported configuration, the
environment), it is shown as not resolved. A default written after a key (`${orders.topic:orders}`)
is never taken for the value: it is noted beside the key when it is a name that may be kept. A
key the files do not set is said to be not set in the files read, since the environment may set
it.

How far each thing is known is said with it:

- **not resolved**: the source names a setting the files do not set or do not settle, a setting
  whose value is not kept, a constant that is not a string in the files read, a type that is not
  in the files read, or a destination or address worked out by code. It is listed under the key
  or name it would come from, never a value.
- **more than one fits**: an injected type has several declarations and neither one `@Primary`,
  a `@Qualifier` nor the name of what is injected decides. Two that are both `@Primary` decide
  nothing.
- **only under a condition**: a part with `@Profile` or a `@ConditionalOn…` annotation, a module
  only a Maven profile lists, a store set only in a profile's configuration. The profile's name
  or the property's key is kept, never the value asked for.

What is not read, and cannot be from source alone:

- Run-time wiring: which beans are created and in what order, what a proxy, an aspect or a
  `BeanPostProcessor` does, what is registered by code. A bean is a declaration; an injection is
  a declared dependency, not a call.
- Which profile is active and which condition holds. A profile's `application-<name>` file is
  read for what it declares and never used to resolve a value.
- Auto-configuration, and anything a starter or a library adds without a line of your source.
- Reflection, SpEL (`#{…}`), and names put together when the application runs: a destination or
  an address built in a method, read from a local variable, or returned by a call.
- Generated code: what an annotation processor writes at build time (a MapStruct mapper, most of
  Lombok), classes marked `@Generated`, and a module folder called `generated`, `build`, `target`,
  `out`, `dist`, `node_modules` and the like. Only folders above `src/main` are left out by name: under it these are the
  names of packages (`adapter.out`, `com.shop.build`), and every `.java` file there is read.
- A Gradle script's logic: includes a loop works out, `projects.name` accessors, version
  catalogs, convention plugins, and anything in `buildSrc`. A POM is not resolved: no parent is
  followed and no property expanded.
- Method bodies, apart from the sends and client calls above, which are found by their shape.
  Entities, data classes, mappers, exceptions and utilities are not listed. Security annotations
  are not read.
- Kotlin, Groovy and Scala. Where such files sit beside an `application.*` file they are listed
  as not supported, up to 500 of them, so the gap is visible.
- Tests, and anything kept with them. A module's own sources are under its `src/main`; a path
  whose first `src` folder is followed by anything else (`src/test`, `src/integrationTest`) is not
  read, whatever comes after it, so a sample project under a test's resources is not taken for
  part of this one.
- Configuration values. A setting whose key says it holds a credential or a sign-in (`password`,
  `username`, `secret`, `token`, `key`, `jwt`, `hmac`, `salt`, `cookie`, `session`, `dsn`,
  `connection-string`, `sas`, `otp`, `seed`, `encryption`, `cipher`, `webhook`, `license`, words
  for a password in other languages such as `Kennwort` or `contraseña`, and the like) is dropped as
  its line is read, before
  anything looks at the value. Other values are used in memory to resolve a placeholder or to
  read a host out of an address, and are stored only when they are a name, a topic, a host or a
  path. An address that carries a sign-in is not kept at all, host included.

A Java file is read by a small reader of declarations, not by a compiler. Unicode escapes
(`\u002f`) are translated first, as the language does, so what an escape spells is what is read.
Where the reader meets something it does not understand it steps over that one member, and where
a file stops making sense it stops, keeps what it read before, and marks the file as not read to
the end with the line. A file that reaches one of the reader's own limits (10,000 of the calls it
looks for, 64 values in one annotation) is marked the same way. A block under `if (false)` is
stepped over.

### Specifications

The `openapi` and `asyncapi` readers read a specification as data, with nothing printed and
nothing run. No `$ref` is followed, whether it points into the same file or another one, and
nothing is fetched: what a reference points at is listed under the name of where it points
(`orders.yaml`), not resolved, and the file is marked as not read to the end. A specification says
what an API or an application is meant to offer, send and receive; it never says that anything
answers or was sent.

- **The document.** One application for each document, named by its `info.title`. A title with
  spaces is named with dashes for them, and says so; with no title that can be kept, the document
  is named for its folder.
- **Where it is served.** The host and the port of each of an OpenAPI document's `servers` (a
  Swagger document's `host`), up to four. The scheme, the path, the query and the fragment are
  dropped unread, and an address that says who to sign in as is refused whole, its host with it. An
  address written with server variables (`https://{region}.payments.internal`) is not read as a
  host, and says so.
- **Its operations.** Each `METHOD /path` of an OpenAPI document, with its `operationId`, as a
  detail of the application.
- **Channels and operations.** Each channel of an AsyncAPI document by its address, and each
  operation as what the application sends (a producer) or receives (a consumer). AsyncAPI 3 says
  so with `send` and `receive`. AsyncAPI 2 says it the other way round, as its specification
  defines: a channel's `subscribe` is what the application sends, and `publish` what it receives;
  each operation says which version it was read as. A channel with no address, or with a
  parameter in it (`orders.{id}`), is listed under its key, not resolved. The protocol and the host
  of the servers are listed with the application.

A specification longer than 512 K characters (524,288) is not parsed, and is listed as skipped.

## What is never read or stored

- Nothing outside the folder. A link is never followed, whether it leads out of the folder or to
  somewhere inside it, and a file is read only under the exact name its folder lists it by, written
  the one way a path is: `a//b`, `./a`, a backslash or a space after a name is not a path of the
  source.
- No file that has a second name (a hard link). The other name can be anywhere on the disk, so
  the file is not this folder's alone. The app and the command line refuse these. A browser is
  told nothing about links, and reads only the folder you picked in it.
- Nothing of `.git` or any other version-control folder, and nothing of `node_modules` and other
  folders of downloaded code.
- Nothing whose name begins with a dot, such as `.env`, `.npmrc` or `.vscode`. Four folders that
  hold a project's own build files are read: `.github`, `.gitlab`, `.circleci` and `.devcontainer`.
  A file with one of those names is not.
- No file whose name says it holds credentials: `.env` and its variants (`prod.env` too), SSH keys
  (`id_rsa`, `ssh_host_…` and the like), `*.key`, `*.p8`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`,
  `credentials` and `secrets` files and folders and names that end in them (`db-credentials.yml`,
  `app_secrets.json`), `.netrc`, `.htpasswd`, `terraform.tfstate`, `*.tfvars`, Terraform and
  Vault sign-in files, kubeconfig files and `admin.conf`, service-account and OAuth client files,
  `token.json`, `auth.json`, `key.properties`, `local.settings.json`, `wp-config.php`, and anything
  in a folder called `.ssh`. Source code and prose are not refused for a word in their name:
  `CredentialsProvider.java` and `secrets.md` are read.
- No file that holds a private key, whatever it is called: a PEM, OpenSSH, PGP, PuTTY or age key,
  written out or base64-encoded. This is how a `.pem` file is decided, since as many hold a
  certificate as a key: it is listed, and read unless a private key is in it.
- The list is of names and of the forms keys take; a password written in a file with an ordinary
  name is not noticed by it, which is why a snapshot keeps no file contents.
- Nothing a `.gitignore` hides, in any folder of the source, whatever case its name is written
  in. A line that brings a file back (`!keep.txt`) is not honoured, so a hidden file stays hidden.
  Build output (`target`, `dist`, `build`) is left out when a `.gitignore` says so, not by its
  name. Of one `.gitignore` the first 1,000 patterns are used, and a pattern longer than 256
  characters is skipped. Matching is given a fixed amount of work: a file whose answer runs out
  is treated as hidden, and a listing that runs out says it is not complete.

The app, a folder picked in a browser and `draftcanvas discover` all read a folder by these rules,
so one folder gives one snapshot whichever read it. `draftcanvas check --repo` is different: it
reads the files a diagram cites, wherever they are, except that it never opens one whose name says
it holds credentials, or that holds a private key.

- No file contents. A snapshot holds names and where each was read: a path, a line, the name there.
- No absolute path, and nothing about the machine: not the folder's location, the user or the
  environment.
- No environment value, port, image, volume or command from a Compose file. An image is looked at
  once, against a short built-in list, to say that a service is PostgreSQL or Kafka.
- Nothing in the shape of a secret. A name is kept only if it is short and made of name
  characters: letters and digits of any language, joined by `-`, `_`, `.`, `:` or camel case, with
  no space and nothing a reader does not see. Words like `token` or `password` are fine in a name:
  `auth-token-service`, `auth:events` and `OAuth2AuthorizationCodeGrant` are kept. What is refused
  is the shapes secrets take: a credential assigned a value (`password=…`, `token: …`), an address
  that carries a sign-in, an authorization header value, a private key or a token that says what it
  is by its form, a digest or an id, and a run of 20 or more letters and digits that reads as an
  encoded value and not as words, whole or cut up by `-`, `_`, `.` or `:`. A name that fails is
  left out, and its file is marked as not fully read.
- That last rule is a judgement, not a proof. An encoded value is told from words by its mix of
  cases, its digits and its vowels. A long value in one case with few digits can read as words run
  together and be kept; a name of initials and digits can read as encoded and be left out.
- No sentence from a file. Where a snapshot explains itself (why a service is taken for
  PostgreSQL, why a file was not read), the sentence is one of a short list each reader declares,
  around names that passed the rule above. A snapshot file with any other sentence in it is
  refused, so nothing written into one reaches a diagram, or an agent reading the diagram, as an
  explanation.
- A setting that is not resolved in the file, such as `${ORDERS_TOPIC}`, is kept as its key
  (`ORDERS_TOPIC`), never as a value.

## What a snapshot says

A snapshot (`draftcanvas.discovery/1`) is JSON:

- `facts`: what was found. Each has a `kind` (an application, a module, a store, a broker, a
  channel and so on), a `name`, where it was read (`refs`), whether it was `found` in the text or `inferred`
  from it and why, and which reader read it.
- `links`: how facts relate, such as one depending on another. A link to something the run did not
  find names what it asked for and says it is `unresolved`.
- `units`: every file a reader chose, and how far it got: `scanned`, `skipped` (too large, not
  text, past the reader's limit), `unsupported`, `unresolved`, `budget`, `cancelled`, `failed`,
  `not-scanned`, or `absent`. Every chosen file has one: a file is never just missing from the
  list.
- `listing`: whether every file of the scope was listed, and how many paths were refused.
- `revision.content`: a hash of the files that were read.

A snapshot never says a thing is not there. It says what was read and what was not. A file is
`absent` only when an earlier snapshot read it and this run listed every file and did not find it.

### What `revision.content` covers

`revision.content` is a hash over the path and the text of exactly the files the readers read, and
nothing else. Two snapshots with the same value read the same Compose and build files. That does
not mean the repository is unchanged: any other file may have changed, appeared or gone, and the
value would be the same. It is worked out from each file as text, so it is not a checksum of the
bytes on disk, and the same file with other line endings gives another value. A snapshot written
from the command line carries no commit: nothing runs Git.

From the command line the value is a plain hash of file text. Anyone who holds the snapshot can
test a guess at the exact text of a file that was read against it, so a snapshot is as confidential
as those files, not only as their names. A source connected in the app is read under a key kept
with that connection (`revision.keyed`): its value compares only with other reads of the same
connection, and confirms no guess to anyone else.

### File and folder names

A path is a location, and a snapshot keeps it as it is: file and folder names are part of what a
snapshot holds. A path is held to being a location and nothing more (relative, inside the scope,
at most 500 characters, with no control character and nothing that changes the direction text
reads in); a file whose path is not is not read, and is counted in `listing.refused`. Treat a
snapshot as you would the layout of the repository it was read from.

The same repository gives the same snapshot on any machine, apart from `taken`: when it ran and
how long it took.

A snapshot file is read back only by a version that has the readers it names, at the versions it
names: the sentences in it are held to what those readers write. One written by a reader this
version does not have is refused, and says so.

## Across sources

A system is often more than one repository. When a diagram is connected to two sources or more
and each has been read, **Across sources** sits at the top of the Sources panel, closed until you
open it. Its heading says how many candidates there are to look at, and nothing else.

A candidate puts two things from two sources side by side, with the key both declare:

```text
orders-api calls payments-service
  same host payments.internal:8080
```

Open a row to see where each side says it (`orders: PaymentsClient.java:8`,
`payments: openapi.yaml:3`) and why the two were put side by side.

### When a candidate is offered

Only from a key both sources state explicitly, and only when every file under each side was read
to its end:

| Candidate | Offered when |
| --- | --- |
| **calls**, by host | A declared client in one source (a Feign client, an `@HttpExchange` interface, a `RestClient`, a `WebClient`) whose address the files settle to a host and a port, and an OpenAPI document beside an application of code in another source that lists that host and port among its servers |
| **calls**, by service name | A Feign client given a name and no address (none in the annotation, none under its name, its `contextId` or `default` in `spring.cloud.openfeign.client.config` or `feign.client.config`), and an application in another source whose `spring.application.name` the files settle to that name |
| **publishes, consumes** | A producer in one source and a consumer in another on the same topic or queue name, carried the same way (Kafka, RabbitMQ), on brokers both sources' files settle to the same set of hosts, and for RabbitMQ the same virtual host. An exchange is never a queue |
| **describes** | A specification in a source with no application of code and no build file but a specification's, whose server host an OpenAPI document beside an application of code in another source lists too |

The end in the other source is its application of code. Where that source holds more than one,
which one the document is of is not said, so the end is the document itself, and the sentence
says so: `orders-api calls what the payments-service specification describes`. Confirming then
uses a shape already drawn for the document, or for the one application whose files sit beside
it, before it draws one for the document; the preview says when it does.

And only when the key points at exactly one thing on the other side, read to its end:

- A host that more than one specification lists is a gateway or a shared front, and a service
  name more than one application carries is no one's: nothing is offered for it.
- One that also states it and was not read to its end (a path it did not follow), or one that
  might state it (a document whose servers are not all known: more than this reader keeps, an
  alias, a variable, or none at all; an application named by a setting the files do not settle,
  or not named in them) leaves it unsettled: nothing is offered for it.
- A source the diagram lists that has not been read, or was read only in part, could state any
  key: nothing is offered until it is.
- Two sources read from the same files (one repository connected twice) say nothing of each other.

Each is said once in the section, in plain words:

```text
payments.internal:8080 is listed by 2 specifications, so it does not say which one is which.
shop-gateway has not been read, so nothing is offered yet.
orders and orders-copy were read from the same files.
```

#### Hosts

A host is compared as it is kept: lower case, no trailing dot, an international name only as
punycode, and with its port. An address of the web without a port is on the one its scheme
implies (`https` 443, `http` 80). A host written with no scheme and no port is not compared.

A host is never a key when it is a different machine wherever it is read: this machine in any
spelling (`localhost`, `127.1`, `0177.0.0.1`, `localhost.localdomain`, a name with an address
inside it such as `127.0.0.1.nip.io`), a private or link-local address (`10.0.0.0/8`,
`172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10`), a name a container
network, a cluster or the local network resolves for itself (one label such as `kafka`,
`host.docker.internal`, `payments.default.svc`, `*.cluster.local`, `*.local`, `*.lan`,
`home.arpa`), or a name kept for examples and tests (`example.com`, `*.test`, `*.invalid` and the
like). The section says once which host was
not used, and why.

#### Brokers

Two sources are on the same brokers when their default configuration settles the same set of
hosts, in any order: `spring.kafka.bootstrap-servers`, or `spring.rabbitmq.addresses` or
`spring.rabbitmq.host` with the same `spring.rabbitmq.virtual-host` (unset is `/`, and settled only
when no configuration is imported). A Kafka producer, consumer, stream or binder set against
brokers of its own leaves the brokers unsettled. A RabbitMQ message sent with one name through a
template given `spring.rabbitmq.template.exchange` goes to that exchange: it is not the queue of
that name.

### When it never is

- From names alone: two applications called `orders` in two repositories are two applications,
  and a specification titled `orders-api` says nothing about an application named `orders-api`.
- From a topic name on brokers that are not set, not settled, or not the same set of hosts.
- From the same endpoint path on two hosts, or on one host and another port.
- From a host that is a different machine wherever it is read (see [Hosts](#hosts)).
- From a setting the files do not settle (`${PAYMENTS_URL}`), or one set only for a profile: what
  holds in one environment is never a key.
- From a library: a source with no application in it has no end. A client a library declares is
  not one an application is built with.
- From a Compose service name: no snapshot says which network a Compose file puts a service on,
  and without that the same name in two files says nothing.
- From an endpoint path matched to a document: nothing read says which document a client's
  configuration names.
- From a file that was not read to its end, or from a snapshot of a source this diagram does not
  list.

### Deciding

- **Confirm** shows what it would add before anything is written: the two shapes where they are
  not drawn yet, and one connector between them. **Add** puts it in as one undo step; confirming
  what is already drawn adds no step. A shape already drawn for an end is used, never drawn a
  second time. A connector that already joins the two shapes the same way round is used instead of
  drawing a second, when it says nothing of what it is or says the same kind of thing (a call for a
  call; an event, a publish or a consume for a message), whoever gave it that meaning. One saying
  something else (`reads`, `replicates`) is never relabelled or cited: it is left as it is, and
  since a diagram takes one ordinary connector each way between two shapes, nothing is drawn and
  the row says so. One that already holds 8 references has no room for both sides: nothing is
  joined, and the row says so.
- **Not the same** sets the candidate aside. Nothing in the diagram changes.
- **Pick another…** lists the other source's applications of code (and its documents, where the
  end offered is one), up to 40, for when the other end is something else than the one offered.
  What you pick is shown first, like a confirmation. A **describes** candidate does not offer it.
- Decided rows move under **Decided**, each saying what was decided and when: **Confirmed**,
  **Not the same** or **Joined to** another end. **Reconsider** takes a decision back and offers
  the candidate again; a decision whose candidate is no longer offered has **Clear** instead. It never removes what confirming drew: delete
  the connector yourself if you want it gone.

### What confirming means, and what it does not

A confirmed connector carries the references of both sides, each exactly as its reader wrote it,
and is marked as one you confirmed (`confirmed` in the [file](../reference/schema.md)). That mark
records your reading of two references. It does not make either of them stronger: each still
says only what its source declares, and a client is still a declaration, not an observed call. A
later read of either source never changes the connector. The mark holds only while it is true: it
goes when the connector is re-pointed, turned round, copied or its references change (by you or
an agent), and when one of the two sources is taken off the diagram's list, and a file whose
connector no longer cites two listed sources does not keep it on load. Only you make it: an agent
cannot, and in a live session neither can a collaborator. It travels only with the references:
wherever they are left out (a share link, a picture, a session that does not share them) it is
left out too.

### Where decisions live

On this device, with everything else kept for the diagram's sources, under the source of the
first end and the candidate's id. Never in the diagram, so a copy of it, a collaborator or an
agent sees none of them. Reading a source again keeps every decision. A decision whose candidate
is no longer offered (the topic was renamed, the host moved, an end was renamed) stays under
**Decided**, marked **no longer offered**, until you clear it, and is never applied by itself.
A source keeps up to 400 such decisions and a diagram 1,600; past that the oldest are let go, and
the section says how many were. A decision is kept before anything is drawn: one this device
cannot keep draws nothing.

### From the command line

```bash
draftcanvas discover --across orders.json payments.json notifications.json
```

```text
Across 3 sources: 2 candidates to look at.

orders-api calls payments-service
  same host payments.internal:8080
  orders: src/main/java/com/shop/orders/payments/PaymentsClient.java:8
  payments: openapi.yaml:3
  A declared client is set to the host payments.internal, and a specification in the other source lists that host among its servers.
```

It takes snapshots written by `draftcanvas discover --repo`, one for each source (two snapshots of
one source are refused). The terminal keeps no decisions, so every candidate is listed. `--json`
prints them as `draftcanvas.discovery-across/1`. It exits `0` whatever it found.

## Compare two snapshots

```bash
draftcanvas discover --compare before.json after.json
```

```text
shop — before.json and after.json
Facts: 1 new, 1 no longer found, 0 changed, 4 the same, 0 not compared.
Links: 0 new, 0 no longer found, 0 changed, 2 the same, 0 not compared.

new               application "notifier"  docker-compose.yml:12
no longer found   application "mailer"  docker-compose.yml:12
```

Each fact and each link is compared on its own:

- It is compared only when both runs could have read it: the same reader ran both times, and the
  files it was read from are inside the `--scope` of both.
- **new**, **no longer found** and **changed** are said only when both runs then read those files
  to their end.
- **no longer found** means one of two things: the file was read to its end this time and the
  fact is not in it, or the file is gone. A run can say a file is gone only when it was given the
  earlier snapshot with `--previous` and listed every file.
- **not compared** is everything else, on either side: a file one of the two runs did not reach
  or was not handed, a run that was stopped, a file outside one of the scopes, a reader that ran
  only once, or two different sources. Each says why. Nothing is guessed.
- A narrower `--scope` or an added reader does not stop the rest from being compared.
- When a reader's version differs between the two snapshots, the comparison says so, and marks the
  differences in what that reader found: they may come from the reader, not from the source.
- A fact that only moved to another line is the same fact.

`--json` prints the comparison as `draftcanvas.discovery-compare/1`. A comparison exits `0`
whatever it found: a difference is something to read, not a failure.

## Limits

- Files over 2 MB and files that are not text are skipped, and listed as skipped.
- A Compose file longer than 512 K characters (524,288) is not parsed, and is listed as skipped. The same
  holds for a Java, build or configuration file the `spring` reader reads.
- The `spring` reader reads up to 4,000 files in one run: build files and configuration first,
  then Java. Files past that are listed as skipped, and every Java file it did read is marked as
  not read to the end, because which declaration an injected type is cannot be settled from part
  of a project. The same holds when a run stops at its budget or is cancelled, while files are
  read or while what they hold is worked out: that work is counted in the same budget.
- A Compose file is read as far as its first 200 services. One with more is marked as not fully
  read, so nothing is concluded from a service not being among them.
- A snapshot holds at most 20,000 units. Files a reader chose past that are not read; they are
  counted in `listing.overflow`, and the listing is then not complete.
- A listing stops at 50,000 files, and the snapshot says it was not complete.
- A run stops after a fixed amount of work, counted in files and their size and never in time, so a
  slow machine reads exactly what a fast one does. Files it did not reach are marked `budget`.
- A snapshot holds at most 5,000 facts and 10,000 links.

## Sources and copies of a diagram

The diagram lists each connected source by an id and a name. The id means something only inside
that diagram. Duplicating a diagram, or importing a copy of it, keeps the list, so the copy shows
the same names; it does not carry the connection, which belongs to the diagram it was made for.

In the desktop app a connection belongs to the file the diagram is saved in, not to anything
written inside it. Renaming or moving the file from inside Draft Canvas keeps its connections, and
so does saving a draft for the first time. A copy of the file made in Finder or Explorer, or sent
to you by someone, has none: connect it yourself if you want it to read a folder.

## What is known and what is not

- **The commit.** A reference carries a commit only when the folder is the top of a Git
  repository whose checked-out commit could be read from its own files. Nothing runs Git. A linked
  worktree, a submodule and a folder inside a repository report no commit.
- **Uncommitted changes.** Whether the working tree is clean is never worked out, because that
  would take running Git. So a reference from the app never says the tree was clean: it carries a
  commit, or it does not.
- **Stopping.** Stop ends a run between files, at once, and keeps what was read up to then. A
  file that is being parsed when you press Stop is finished first; one file's parse cannot be
  interrupted.
- **Windows.** On macOS and Linux each folder and file is opened by name from the folder above
  it, so nothing can be swapped for a link in between. Windows has no such call: there a file is
  opened and then checked to be where it was asked for, before any of it is read, and a folder is
  listed through the handle that was checked. A folder being read is held, so it cannot be swapped
  meanwhile. That is the weaker of the two. Its tests run on Windows on NTFS; network shares,
  ReFS and FAT are not tested. A `git checkout` that removes a folder at the moment it is being
  read can ask whether to try again. On macOS a file so deep that the system cannot say where it is (a path past 1,024 bytes) is not
  read.
- **Cloud folders.** A file that is in iCloud Drive or OneDrive but not on the disk is meant to
  be skipped, since reading it would download it. That has not been verified with a real one.
- **Opening a file in your editor.** The desktop app opens a file of a source only in an editor
  you chose from its list, and asks you in a dialog of its own before that choice takes effect.
  It opens one file a second at most, and never a workspace or project file (`*.code-workspace`,
  `*.sln`, `*.xcodeproj` and the like), which an editor may act on when it opens it. In IntelliJ
  IDEA that includes the build scripts it offers to import as a project (`pom.xml`,
  `build.gradle`, `settings.gradle` and their `.kts` forms), since an import runs the build.

## Source references in a diagram

A shape or connector brought in from a source cites it as [evidence](checking-a-diagram.md#evidence):
the file, the line and the name there, which source it was, the commit if known, and which reader
read it. Each reference stands on its own;
one read from two repositories is two references.

Select the shape and choose **1 reference** in its toolbar, or open **Details**. Each reference
shows:

- the file and line, and the name there;
- the source's name, which opens the Sources panel on it. A reference written by hand or by an
  agent reads **no source named**;
- **read in source** or **inferred**, with why when it was inferred;
- what it was read at: a commit, or **the folder as it was**;
- what read it, such as `compose/1`.

All of that is in the diagram, so it reads the same on a computer with no connection at all. With
the source connected on this device there is more.

**Check now** holds this shape's references against the folder, by the same check as
[`draftcanvas check --repo`](checking-a-diagram.md#evidence), and says of each one: **still
there**, **moved to line 48**, **no longer found** or **could not be read**, with when it was
checked. A name still in a file means the reference still points at something. It does not mean the
relationship holds. Nothing it says is stored, and the answer goes when the shape's references, the
connection or the diagram changes.

In the desktop app, **Open in editor** opens the file at that line in the editor chosen under
**Settings → General → Open source files in**. Until one is chosen it reads **Choose an editor…**,
which opens that setting.

When the source is not connected here, it says **Not connected on this device**, with **Connect…**.

The diagram itself lists a connected source by an id and a name, and nothing else: no path, address
or revision. See [Document schema](../reference/schema.md#the-file).

### Sharing them

Source references are file paths and names from your source. For a diagram that cites or lists a
source, one option appears wherever the diagram leaves the editor:

**Include source references**: File paths and names from your source. Off: they stay on this
device.

| Where | What it covers | It starts |
| --- | --- | --- |
| [Starting a live session](collaborating.md#start-a-session) | What collaborators are sent. The owner can turn it on later, from then on | Off |
| [A share link](saving-and-sharing.md#share-a-diagram) | The diagram in the link | Off |
| [An editable picture](saving-and-sharing.md#export-a-file) | The diagram inside the PNG or SVG | Off |
| [Download for docs](diagrams-in-docs.md#on-the-web) | The `.draftcanvas` in the ZIP | Off |
| [An exported file](saving-and-sharing.md#export-a-file) | The `.draftcanvas` or `.dcenc` file you export | On |

What is made for other eyes leaves them out unless you ask. The file is your own copy and keeps
everything, as a backup, the diagram's history and what you publish of it to Git do; untick the
option when you export a file to send to someone. Choosing never changes your own diagram. See
[Privacy and security](../reference/privacy.md#connected-sources).

Connecting your own coding agent is a different kind of choice. An agent you
[connect to a project](connect-an-ai-agent.md) reads its diagrams whole, references included, as it
always has, and may send what it reads to its AI provider. That is decided when you connect the
agent and choose its folders, not diagram by diagram. `read_diagram` gives it every reference's
file, line, name, commit and which source and reader it came from, and the diagram's list of
sources by id and name; never where a source is on your machine, and nothing from the folder
itself. To give an agent a diagram without them, export a copy with **Include source references**
off and let it read that copy. See [Agent integration](../reference/agent-integration.md#security).
