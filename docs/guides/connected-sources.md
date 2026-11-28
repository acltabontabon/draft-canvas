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

Run **Connect a source…** in `⌘K`. The **Sources** panel opens in the corner of the canvas.

- **Connect a folder…** opens the system's own folder dialog. The diagram lists the folder as a
  source, named after it. Nothing is read yet.
- **Import a snapshot…** brings in a snapshot file made [from the command line](#read-a-repository).
  See [Bring in a snapshot](#bring-in-a-snapshot).

Once a diagram lists a source, the status bar shows **1 source**. Click it, or run **Sources** in
`⌘K`, to open the panel again. `Esc` closes it.

Each source has a name you can change in place, and one line that says how it stands:

| It says | It means |
| --- | --- |
| **Connected on this device** | A folder is picked for it here, and it can be read |
| **Not connected on this device** | The diagram lists it, and no folder is picked for it on this computer. **Connect…** lets you pick one |
| **This folder does not hold the revision it was last read at** | The folder you picked again is at another commit than the last read. **Continue** keeps it, **Pick another…** opens the dialog again. Nothing is said when it cannot be told |
| **This browser cannot read a folder** | The browser has no folder dialog. Bring in a snapshot instead |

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

What was found is listed under headings, each true of what is under it. Nothing is ticked for you.

| Heading | Holds |
| --- | --- |
| **Applications**, **Stores**, **Brokers and channels**, **Outside systems** | What a file declares, such as the services of a Compose file |
| **Parts inside them** | What a reader said is part of something else, set in under that thing's name |
| **Projects in the folder** | A folder that holds a build file and is part of nothing. The row says what kind where the reader could tell: **a Gradle project**, **a Node package** |
| **Other** | Anything else |

A row says only what is worth saying about it:

| A row says | It means |
| --- | --- |
| nothing more than its name | It is written in a file that was read. Open the row and it says **Found in source.** |
| **inferred** | It was worked out from what is written, such as a store from the image a service runs. Open the row to see from what |
| **not resolved**, **more than one fits**, **only under a condition** | A name the reader could not settle to one thing |
| **Drawn** | A shape already cites it from this source. **Go to it** selects that shape. It cannot be added again |

The arrow at the end of a row opens it: how it is known, why it is taken for what it is, and the
file and line it was read at. In the desktop app, once an editor is chosen under **Settings →
General → Open source files in**, the file and line open in that editor.

An application and a project are shown as one row, under **Applications**, when both were read
from the same folder and nothing else of their kind was: the row then lists both places. Two things
are never taken for one because they share a name.

Under the list, one line says what was not read: **12 files were not read: 9 skipped, 3 not
supported.** Open it for the files. **The listing stopped early, so this is not everything** means
the folder holds more files than one read lists.

### After a second read

**Read again** compares with the read before, and says so in one line:

**Since the last read: 2 new · 1 no longer found · 3 not read this time**

Each part is a filter on the list, and the rows carry the same words. They mean what they mean
[from the command line](#compare-two-snapshots): **no longer found** is said only when the file was
read to its end without it, or is gone; **not read this time** is everything that could not be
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

Two more choices appear when the canvas selection makes them plain:

- **This is Orders**: with one row ticked and one shape selected that it could be. The shape gains
  the row's references. Nothing is drawn and nothing else about the shape changes.
- **Add inside Orders**: with one Service or Component selected, and rows ticked that are parts of
  one thing. The preview opens inside that shape.

### More for a source

The **⋯** beside a source's name:

| Choose | Does |
| --- | --- |
| **Change what is read…** | Keeps the next read to one folder inside the source. Type its path; folders the last read saw are offered as you type |
| **Export the last snapshot…** | Saves what the last read found as a file |
| **Import a snapshot…** | Takes a snapshot file of this same source as its last read |
| **Disconnect from this device…** | After saying so: this device lets go of the folder and of what it read from it. The diagram keeps the source in its list, and every reference |
| **Remove from this diagram…** | Takes the source off the diagram's list, after saying how many references name it. They stay, and can still be read |

### Bring in a snapshot

Where a browser cannot read a folder, or the source is on another machine, read it
[from the command line](#read-a-repository) and choose **Import a snapshot…** with the file it
wrote. The diagram lists it as a source under the name in the snapshot. A source that came in this
way has no folder here, so it is read again by importing a newer snapshot of it.

A snapshot belongs to the source it was read as. One made under another name, or of another
connection, is another source: nothing matches the two.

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

A broker (Kafka, RabbitMQ, NATS) is the service that carries topics and queues, not one of them.
A Compose file names no topic or queue, so none is found there. Redis is listed as a store: an
image does not say how it is used.

A module is named for its folder. The one at the top of the source has no folder to be named for,
and is called what you call the source.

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
  `@EnableAutoConfiguration`. It is named by `spring.application.name` in its default
  configuration, else for its build module, else for the class, and says which. Its reach is the
  packages it scans (`scanBasePackages`, `@ComponentScan`, or its own package), in its own build
  module and the modules that one depends on: `project(":name")` in Gradle, a sibling
  `artifactId` in Maven. A class a reached `@Configuration` imports or scans for is within reach.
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
  `@Scheduled` are listed as consumers and schedules.
- **What it talks to.** `@FeignClient` and `@HttpExchange` interfaces, and classes that build a
  `RestClient`, a `WebClient` or a `RestTemplate` with a base address. Of an address only the
  host and the port are kept. Sends through `KafkaTemplate`, `StreamBridge`, `RabbitTemplate`,
  `JmsTemplate` and `ApplicationEventPublisher` are listed as producers, with the topic or queue
  each names. A topic named by a producer and by a consumer anywhere in the source is one
  channel; nothing is matched between two sources.
- **What it stores.** One store for an application whose default configuration sets an address
  (`spring.datasource.url`, `spring.data.mongodb.uri` and the like) or whose build names a
  `spring-boot-starter-data-*` dependency, marked as inferred. The product is read from the
  scheme of the address (`jdbc:postgresql:`). Flyway or Liquibase is noted when files sit under
  `db/migration` or `db/changelog`; those files are never opened. Spring Data repository
  interfaces are listed with the name of what each holds.
- **Declared parts.** `@Service`, `@Component`, `@Repository` and `@Configuration` classes and
  `@Bean` methods, under their module. These are detail: the list starts from applications,
  modules, entry points, clients, channels and stores. What a part is injected with (its
  constructor, an `@Autowired` field or method, Lombok's `@RequiredArgsConstructor`, a `@Bean`
  method's parameters) is listed as a declared dependency. `@Transactional` is noted on the part
  that carries it.

A name is read where it is a string in the source, or a constant that is one: a `static final
String`, joined with `+` from strings and other such constants. A `${placeholder}` is resolved
from the default configuration of the application's own module, and only there.

How far each thing is known is said with it:

- **not resolved**: the source names a setting the default configuration does not set, a constant
  that is not a string in the files read, a type that is not in the files read, or a destination
  or address worked out by code. It is listed under the key or name it would come from, never a
  value.
- **more than one fits**: an injected type has several declarations and neither `@Primary`, a
  `@Qualifier` nor the name of what is injected decides.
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
  Lombok), folders called `generated`, `build` or `target`, and classes marked `@Generated`.
- A Gradle script's logic: includes a loop works out, `projects.name` accessors, version
  catalogs, convention plugins, and anything in `buildSrc`. A POM is not resolved: no parent is
  followed and no property expanded.
- Method bodies, apart from the sends and client calls above, which are found by their shape.
  Entities, data classes, mappers, exceptions and utilities are not listed. Security annotations
  are not read.
- Kotlin, Groovy and Scala. Where such files sit beside an `application.*` file they are listed
  as not supported, up to 500 of them, so the gap is visible.
- Tests: nothing under `src/test` is read.
- Configuration values. A setting whose key says it holds a credential or a sign-in (`password`,
  `username`, `secret`, `token`, `key` and the like) is dropped as its line is read, before
  anything looks at the value. Other values are used in memory to resolve a placeholder or to
  read a host out of an address, and are stored only when they are a name, a topic, a host or a
  path. An address that carries a sign-in is not kept at all, host included.

A Java file is read by a small reader of declarations, not by a compiler. Where it meets
something it does not understand it steps over that one member, and where a file stops making
sense it stops, keeps what it read before, and marks the file as not read to the end with the
line.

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

## Compare two snapshots

```bash
draftcanvas discover --compare before.json after.json
```

```text
shop — before.json and after.json
Facts: 1 new, 1 no longer found, 0 changed, 4 the same, 0 not read this time.
Links: 1 new, 1 no longer found, 0 changed, 2 the same, 0 not read this time.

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
- **not read this time** is everything else: a file a run did not reach or was not handed, a
  run that was stopped, a file outside one of the scopes, a reader that ran only once, or two
  different sources. Each says why. Nothing is guessed.
- A narrower `--scope` or an added reader does not stop the rest from being compared.
- When a reader's version differs between the two snapshots, the comparison says so, and marks the
  differences in what that reader found: they may come from the reader, not from the source.
- A fact that only moved to another line is the same fact.

`--json` prints the comparison as `draftcanvas.discovery-compare/1`. A comparison exits `0`
whatever it found: a difference is something to read, not a failure.

## Limits

- Files over 2 MB and files that are not text are skipped, and listed as skipped.
- A Compose file longer than 512,000 characters is not parsed, and is listed as skipped. The same
  holds for a Java, build or configuration file the `spring` reader reads.
- The `spring` reader reads up to 4,000 files in one run: build files and configuration first,
  then Java. Files past that are listed as skipped, and every Java file it did read is marked as
  not read to the end, because which declaration an injected type is cannot be settled from part
  of a project. The same holds when a run stops at its budget or is cancelled.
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
  listed through the handle that was checked. That is the weaker of the two, and the Windows
  reader has not been run yet: its tests are written and compile, and have not been run on Windows.
  On macOS a file so deep that the system cannot say where it is (a path past 1,024 bytes) is not
  read.
- **Cloud folders.** A file that is in iCloud Drive or OneDrive but not on the disk is meant to
  be skipped, since reading it would download it. That has not been verified with a real one.
- **Opening a file in your editor.** The desktop app opens a file of a source only in an editor
  you chose from its list, and asks you in a dialog of its own before that choice takes effect.
  It opens one file a second at most, and never a workspace or project file (`*.code-workspace`,
  `*.sln`, `*.xcodeproj` and the like), which an editor may act on when it opens it.

## Source references in a diagram

A shape or connector brought in from a source cites it as [evidence](checking-a-diagram.md#evidence):
the file, the line and the name there, which source it was, the commit if known, whether the
working tree had uncommitted changes, and which reader read it. Each reference stands on its own;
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
agent and choose its folders, not diagram by diagram.
