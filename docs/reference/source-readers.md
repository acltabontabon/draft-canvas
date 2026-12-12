# Source readers

What Draft Canvas reads in a [connected source](../guides/connected-sources.md), what it never
reads or keeps, what the Sources panel's words mean, what a snapshot holds, how two sources are
matched, and the limits. The guide covers how to use connected sources; this page is for looking
things up.

## What is read

Four of the five readers read declarations a team on any stack can keep: a Compose file, an OpenAPI
document, an AsyncAPI document, a build file. None of them reads a programming language. The fifth
reads one framework, Spring Boot, from its Java source, and is the only reader that goes that deep.

| Reader | Reads | Finds |
| --- | --- | --- |
| `compose` | Docker Compose files (`compose.yml`, `docker-compose.*.yaml`), the 12 nearest the top | Each service as an application; a service whose image is a well-known database or cache as a store, and one whose image is a well-known message broker as a broker, both marked as inferred; each `depends_on` as a link |
| `openapi` | `openapi*.{yaml,yml,json}` anywhere, and `openapi.*` and `swagger.*` at the top or under `api/`, `docs/`, `spec/`, `specs/` or `contracts/`, up to 32 | An application for each document, the hosts its servers list, and its operations: see [Specifications](#specifications) |
| `asyncapi` | `asyncapi.{yaml,yml,json}` at the top or under `api/`, `docs/`, `spec/`, `specs/` or `contracts/`, up to 32 | An application for each document, its channels, and what it sends and receives on each: see [Specifications](#specifications) |
| `manifest` | `pom.xml`, `build.gradle(.kts)`, `settings.gradle(.kts)`, `package.json`, `go.mod`, `Cargo.toml`, `openapi.{yaml,yml,json}`, up to 400 | A module for each folder that holds one, and which kind of project it is |
| `spring` | Maven and Gradle build files, `src/main/resources/application*.{properties,yml,yaml}` and `src/main/java/**/*.java`, up to 4,000 | What a Spring Boot project declares: see [Spring Boot](#spring-boot) |

What a repository gets depends on what it keeps, not on the language it is written in:

| The repository keeps | Read as |
| --- | --- |
| A Compose file | Its services, the stores and brokers among them, and which depends on which |
| An OpenAPI document | The API it describes, where it is served and its operations |
| An AsyncAPI document | The application it describes, its channels, and what it sends to and receives from each |
| Only build files | Which projects there are and of what kind. No part of a system is found in a build file alone |
| A Spring Boot project | All of the above that it keeps, and what its source declares |

No other language or framework is read from its source, and Kubernetes manifests, Helm charts and
Terraform files are not read. In a repository that keeps none of the above, nothing is found.

- A broker (Kafka, RabbitMQ, NATS) is the service that carries topics and queues, not one of them.
  A Compose file names no topic or queue, so none is found there. Redis is listed as a store: an
  image does not say how it is used.
- A module is named for its folder. The one at the top of the source has no folder to be named
  for, and is called what you call the source.
- No reader takes a file under `node_modules`, a build's output folder or a test folder for a
  specification: those are fixtures and dependencies, not the source's own.
- The `manifest` reader reads a build file as text, to see that it is the kind of file its name
  says. It takes no name, dependency or setting from it, and nothing in it is run or resolved.

### Specifications

The `openapi` and `asyncapi` readers read a specification as data, with nothing printed and
nothing run. A specification says what an API or an application is meant to offer, send and
receive; it never says that anything answers or was sent.

No `$ref` is followed, whether it points into the same file or another one, and nothing is fetched.
What a reference points at is listed under the name of where it points (`orders.yaml`), not
resolved, and the file is marked as not read to the end.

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
  defines: a channel's `subscribe` is what the application sends, and `publish` what it receives.
  Each operation says which version it was read as. A channel with no address, or with a parameter
  in it (`orders.{id}`), is listed under its key, not resolved. The protocol and the host of the
  servers are listed with the application.
- **What the application sends and receives.** What an operation sends or receives, its
  application does: the application is linked to each channel once, however many operations say
  it. An operation is a detail of its application and is never drawn, so this is the relationship
  a diagram shows and a pull request is told about.

A specification longer than 512 K characters (524,288) is not parsed, and is listed as skipped.

### Spring Boot

The `spring` reader reads a Spring Boot project from its source, as text. It never runs a build:
no Gradle, no Maven, no annotation processing, no class is loaded and nothing is downloaded. So
everything it lists is what the source declares, never what happens when the application runs.

#### What it reads

- **Build modules.** The projects a `settings.gradle(.kts)` includes and the modules a `pom.xml`
  lists, each inside the build that names it. They are listed beside the folders the `manifest`
  reader found, since two readers read them.
- **Applications.** A class with `@SpringBootApplication`, or with `@SpringBootConfiguration` and
  `@EnableAutoConfiguration`. A `@Configuration` class with `@EnableAutoConfiguration` is one too
  when it has the `main` that starts it, as applications were written before
  `@SpringBootApplication`; a shared configuration written the same way, with no `main`, is not.
  It is named by `spring.application.name` where its configuration settles one, else for its
  build module, else for the class, and says which. A name set to a setting that is not settled is
  listed under that setting's key, not resolved. Up to 64 applications are read in one run.
  - The name its own configuration writes stands even when more configuration is imported
    (`spring.config.import`, a config server): it is the name it asks for that configuration by.
    The reference says imported configuration could set another.
  - Where its own configuration sets no name, the one in a `bootstrap.properties` or
    `bootstrap.yml` beside it is read. Nothing else in a bootstrap file is.
- **An application's reach.** The packages it scans (`scanBasePackages`, `@ComponentScan`, or its
  own package), in its own build module and the modules that one is built with:
  `project(":name")` under `implementation`, `api`, `compileOnly` or `runtimeOnly` in Gradle, a
  sibling `artifactId` in Maven that is not in the `test` or `provided` scope and not optional. A
  module only a test depends on is not part of the application. A class a reached `@Configuration`
  imports or scans for is within reach.
- **How it is organised.** A package whose `package-info.java` carries Spring Modulith's
  `@ApplicationModule` is a module, found in source. Otherwise each package directly under the
  base package that holds a declared part is listed as a module and marked as inferred: a naming
  convention, not a declared boundary. One level, never deeper.
- **Where requests come in.** `@RestController` and `@Controller` classes, each with its
  endpoints: a method and a path template for every `@RequestMapping`, `@GetMapping` and the
  like, with the class's path and the method's joined. Mappings declared on an interface the
  controller implements are read, and so is an annotation of the project's own that stands for
  others (`@ApiController` for `@RestController` and `@RequestMapping("/api")`).
- **Consumers and schedules.** Methods with `@KafkaListener`, `@RabbitListener`, `@JmsListener`,
  `@SqsListener`, `@EventListener` or `@Scheduled`. A schedule says when where the source writes
  it out: the cron expression, or how often.
- **Clients.** `@FeignClient` (under the name it has in Spring Cloud OpenFeign, or the one it had
  before it) and `@HttpExchange` interfaces, and classes that build a
  `RestClient`, a `WebClient` or a `RestTemplate` with a base address. Of an address only the
  host and the port are kept. A Feign client given a name and no address (none in the annotation,
  none in `spring.cloud.openfeign.client.config.<name>.url`) says that name as the service it asks
  for. Nothing is matched between two sources here: see [Across sources](#across-sources).
- **Producers and channels.** Sends through `KafkaTemplate`, `StreamBridge`, `RabbitTemplate`,
  `JmsTemplate` and `ApplicationEventPublisher`, with the topic or queue each names. Inside one
  application, a producer and a consumer of one name share one channel. Across two applications
  they share one only when both are set against the same brokers
  (`spring.kafka.bootstrap-servers`, `spring.rabbitmq.host`) in a way the files settle; otherwise
  each application has its own channel of that name, listed under it. A RabbitMQ exchange that is
  published to is not the queue of the same name, and a binding between the two is not read.
- **Brokers.** The brokers an application is set against, once the files settle them: one broker
  for one set of hosts, named for the first of them, whichever order they are written in.
- **Stores.** One store for an application whose configuration sets an address
  (`spring.datasource.url`, `spring.data.mongodb.uri` and the like) or whose build names a
  `spring-boot-starter-data-*` dependency the application runs with (a test's dependency and an
  `exclude` do not count), marked as inferred. The product is read from the scheme of the address
  (`jdbc:postgresql:`). Flyway or Liquibase is noted when files sit under `db/migration` or
  `db/changelog`; those files are never opened.
- **Repositories.** An interface that extends one of Spring Data's repository interfaces, directly
  or through an interface of your own, unless it is marked `@NoRepositoryBean`. It names what it
  holds only where it extends Spring Data's interface directly.
- **Declared parts.** `@Service`, `@Component`, `@Repository` and `@Configuration` classes and
  `@Bean` methods, under their module. These are detail: the list starts from applications,
  modules, entry points, clients, channels and stores. `@Transactional` is noted on the part that
  carries it.
- **Declared dependencies.** What a part is injected with: its constructor, an `@Autowired` field
  or method, Lombok's `@RequiredArgsConstructor`, a `@Bean` method's parameters. Which declaration
  it is, is said only when every file that could declare a candidate was read: with a Java file in
  the application's reach left unread or read in part, or Kotlin, Groovy or Scala sources in one
  of its modules, every such dependency is listed as not resolved. An abstract class is never a
  candidate, and a candidate declared with other type arguments than are asked for
  (`Handler<Customer>` for a `Handler<Order>`) is not one.

#### How names and settings are read

A name is read where it is a string in the source, or a constant that is one: a `static final
String`, joined with `+` from strings and other such constants. Inside a method a name is what it
is there: a parameter or a local variable is never read through a field or a constant that shares
its name. A field is read through `@Value` only when it carries it, or when a constructor sets it
to a parameter that carries it and to nothing else.

A `${placeholder}` is resolved from the configuration of the application's own module:
`application.properties`, `application.yml` and `application.yaml` under `src/main/resources`
and its `config` folder, in the order Spring reads them where that order is plain.

- The last of a key in a file stands; a later YAML document overrides an earlier one; `config/`
  overrides the folder it is in; `.properties` overrides YAML beside it.
- A key is the same key however it is spelled (`orders.topic-name`, `orders.topicName`,
  `orders.topic_name`).
- A value is used only when nothing in the files could make it another: no `application-<profile>`
  file and no document for a profile or a platform sets the same key, and nothing is imported with
  `spring.config.import`. A value that depends on how the application is started (profiles,
  imported configuration, the environment) is shown as not resolved.
- A default written after a key (`${orders.topic:orders}`) is never taken for the value: it is
  noted beside the key when it is a name that may be kept.
- A key the files do not set is said to be not set in the files read, since the environment may
  set it.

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

#### What it does not read

Most of this cannot be told from source alone:

- **Run-time wiring.** Which beans are created and in what order, what a proxy, an aspect or a
  `BeanPostProcessor` does, what is registered by code. A bean is a declaration; an injection is
  a declared dependency, not a call.
- **Profiles and conditions.** Which profile is active and which condition holds. A profile's
  `application-<name>` file is read for what it declares and never used to resolve a value.
- **Auto-configuration**, and anything a starter or a library adds without a line of your source.
- **Reflection, SpEL (`#{…}`)**, and names put together when the application runs: a destination
  or an address built in a method, read from a local variable, or returned by a call.
- **Generated code.** What an annotation processor writes at build time (a MapStruct mapper, most
  of Lombok), classes marked `@Generated`, and a module folder called `generated`, `build`,
  `target`, `out`, `dist`, `node_modules` and the like. Only folders above `src/main` are left out
  by name: under it these are the names of packages (`adapter.out`, `com.shop.build`), and every
  `.java` file there is read.
- **A Gradle script's logic.** Includes a loop works out, `projects.name` accessors, version
  catalogs, convention plugins, and anything in `buildSrc`. A POM is not resolved: no parent is
  followed and no property expanded.
- **Method bodies**, apart from the sends and client calls above, which are found by their shape.
  Entities, data classes, mappers, exceptions and utilities are not listed. Security annotations
  are not read.
- **Kotlin, Groovy and Scala.** Where such files sit beside an `application.*` file they are
  listed as not supported, up to 500 of them, so the gap is visible.
- **Tests**, and anything kept with them. A module's own sources are under its `src/main`; a path
  whose first `src` folder is followed by anything else (`src/test`, `src/integrationTest`) is not
  read, whatever comes after it, so a sample project under a test's resources is not taken for
  part of this one.
- **Configuration values.** A setting whose key says it holds a credential or a sign-in
  (`password`, `username`, `secret`, `token`, `key`, `jwt`, `hmac`, `salt`, `cookie`, `session`,
  `dsn`, `connection-string`, `sas`, `otp`, `seed`, `encryption`, `cipher`, `webhook`, `license`,
  words for a password in other languages such as `Kennwort` or `contraseña`, and the like) is
  dropped as its line is read, before anything looks at the value. Other values are used in memory
  to resolve a placeholder or to read a host out of an address, and are stored only when they are
  a name, a topic, a host or a path. An address that carries a sign-in is not kept at all, host
  included.

A Java file is read by a small reader of declarations, not by a compiler:

- Unicode escapes (`/`) are translated first, as the language does, so what an escape spells
  is what is read.
- Where the reader meets something it does not understand it steps over that one member. Where a
  file stops making sense it stops, keeps what it read before, and marks the file as not read to
  the end, with the line.
- A file that reaches one of the reader's own limits (10,000 of the calls it looks for, 64 values
  in one annotation) is marked the same way.
- A block under `if (false)` is stepped over.

## What is never read or stored

The app, a folder picked in a browser and `draftcanvas discover` all read a folder by these rules,
so one folder gives one snapshot whichever read it.

Never read:

- **Anything outside the folder.** A link is never followed, whether it leads out of the folder or
  to somewhere inside it. A file is read only under the exact name its folder lists it by, written
  the one way a path is: `a//b`, `./a`, a backslash or a space after a name is not a path of the
  source.
- **A file that has a second name** (a hard link). The other name can be anywhere on the disk, so
  the file is not this folder's alone. The app and the command line refuse these. A browser is
  told nothing about links, and reads only the folder you picked in it.
- **Version control and downloaded code.** Nothing of `.git` or any other version-control folder,
  and nothing of `node_modules` and other folders of downloaded code.
- **Dot files.** Nothing whose name begins with a dot, such as `.env`, `.npmrc` or `.vscode`. Four
  folders that hold a project's own build files are read: `.github`, `.gitlab`, `.circleci` and
  `.devcontainer`. A file with one of those names is not.
- **Files named for credentials.** `.env` and its variants (`prod.env` too), SSH keys (`id_rsa`,
  `ssh_host_…` and the like), `*.key`, `*.p8`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`,
  `credentials` and `secrets` files and folders and names that end in them
  (`db-credentials.yml`, `app_secrets.json`), `.netrc`, `.htpasswd`, `terraform.tfstate`,
  `*.tfvars`, Terraform and Vault sign-in files, kubeconfig files and `admin.conf`,
  service-account and OAuth client files, `token.json`, `auth.json`, `key.properties`,
  `local.settings.json`, `wp-config.php`, and anything in a folder called `.ssh`. Source code and
  prose are not refused for a word in their name: `CredentialsProvider.java` and `secrets.md` are
  read.
- **A file that holds a private key**, whatever it is called: a PEM, OpenSSH, PGP, PuTTY or age
  key, written out or base64-encoded. This is how a `.pem` file is decided, since as many hold a
  certificate as a key: it is listed, and read unless a private key is in it.
- **What a `.gitignore` hides**, in any folder of the source, whatever case its name is written
  in. A line that brings a file back (`!keep.txt`) is not honoured, so a hidden file stays hidden.
  Build output (`target`, `dist`, `build`) is left out when a `.gitignore` says so, not by its
  name. Of one `.gitignore` the first 1,000 patterns are used, and a pattern longer than 256
  characters is skipped. Matching is given a fixed amount of work: a file whose answer runs out
  is treated as hidden, and a listing that runs out says it is not complete.

These lists are of names and of the forms keys take. A password written in a file with an ordinary
name is not noticed by them, which is why a snapshot keeps no file contents.

Never stored:

- **File contents.** A snapshot holds names and where each was read: a path, a line, the name
  there.
- **Absolute paths, or anything about the machine**: not the folder's location, the user or the
  environment.
- **Compose settings.** No environment value, port, image, volume or command from a Compose file.
  An image is looked at once, against a short built-in list, to say that a service is PostgreSQL
  or Kafka.
- **Unresolved values.** A setting that is not resolved in the file, such as `${ORDERS_TOPIC}`, is
  kept as its key (`ORDERS_TOPIC`), never as a value.
- **Anything in the shape of a secret.** A name is kept only if it is short and made of name
  characters: letters and digits of any language, joined by `-`, `_`, `.`, `:` or camel case, with
  no space and nothing a reader does not see. Words like `token` or `password` are fine in a name:
  `auth-token-service`, `auth:events` and `OAuth2AuthorizationCodeGrant` are kept. What is refused
  is the shapes secrets take: a credential assigned a value (`password=…`, `token: …`), an address
  that carries a sign-in, an authorization header value, a private key or a token that says what it
  is by its form, a digest or an id, and a run of 20 or more letters and digits that reads as an
  encoded value and not as words, whole or cut up by `-`, `_`, `.` or `:`. A name that fails is
  left out, and its file is marked as not fully read.
- **Sentences from a file.** Where a snapshot explains itself (why a service is taken for
  PostgreSQL, why a file was not read), the sentence is one of a short list each reader declares,
  around names that passed the rule above. A snapshot file with any other sentence in it is
  refused, so nothing written into one reaches a diagram, or an agent reading the diagram, as an
  explanation.

The secret-shape rule is a judgement, not a proof. An encoded value is told from words by its mix
of cases, its digits and its vowels. A long value in one case with few digits can read as words run
together and be kept; a name of initials and digits can read as encoded and be left out.

`draftcanvas check --repo` is different: it reads the files a diagram cites, wherever they are,
except that it never opens one whose name says it holds credentials, or that holds a private key.
See [Evidence](command-line.md#evidence).

## What is known and what is not

- **The commit.** A reference carries a commit only when the folder is the top of a Git
  repository whose checked-out commit could be read from its own files. Nothing runs Git. A linked
  worktree, a submodule and a folder inside a repository report no commit.
- **Uncommitted changes.** Whether the working tree is clean is never worked out, because that
  would take running Git. So a reference from the app never says the tree was clean: it carries a
  commit, or it does not.
- **Stopping.** **Cancel** ends a read between files, at once, and keeps what was read up to then.
  A file that is being parsed at that moment is finished first; one file's parse cannot be
  interrupted.
- **Windows.** On macOS and Linux each folder and file is opened by name from the folder above
  it, so nothing can be swapped for a link in between. Windows has no such call: there a file is
  opened and then checked to be where it was asked for, before any of it is read, and a folder is
  listed through the handle that was checked. A folder being read is held, so it cannot be swapped
  meanwhile. That is the weaker of the two. Its tests run on Windows on NTFS; network shares,
  ReFS and FAT are not tested. A `git checkout` that removes a folder at the moment it is being
  read can ask whether to try again.
- **Very deep files on macOS.** A file so deep that the system cannot say where it is (a path past
  1,024 bytes) is not read.
- **Cloud folders.** A file that is in iCloud Drive or OneDrive but not on the disk is meant to
  be skipped, since reading it would download it. That has not been verified with a real one.
- **Opening a file in your editor.** The desktop app opens a file of a source only in an editor
  you chose from its list, and asks you in a dialog of its own before that choice takes effect.
  It opens one file a second at most, and never a workspace or project file (`*.code-workspace`,
  `*.sln`, `*.xcodeproj` and the like), which an editor may act on when it opens it. In IntelliJ
  IDEA that includes the build scripts it offers to import as a project (`pom.xml`,
  `build.gradle`, `settings.gradle` and their `.kts` forms), since an import runs the build.

## In the Sources panel

Every label and rule of the panel, in the order the
[guide](../guides/connected-sources.md#connect-a-source) uses it.

### Connecting a folder

Besides **Connect a folder…** in the Sources panel:

- **Drop a folder on the canvas**, in a browser that can read folders. It is connected as if you
  had picked it in the dialog, and the panel opens on it. A dropped snapshot file comes in the same
  way. In the desktop app a file dropped on the window opens only if it is a diagram, so use the
  panel's buttons there.
- **Import a snapshot…**, where a browser cannot read folders or the source is on another machine.
  See [Bring in a snapshot](../guides/connected-sources.md#bring-in-a-snapshot).

Some folders cannot be a source, because they are more than one project or no project's: a whole
disk or drive, a volume mounted on a folder, your home folder or a folder it is in, iCloud Drive's
top folder, the Library folder in your home, and a folder whose name begins with a dot (`.ssh`,
`.aws`, `.gnupg`) or is never read (`node_modules`, `secrets`). A project inside iCloud Drive can be
a source. When a folder is refused, the panel says why.

### What was found

What was found is a tree under headings. Nothing is ticked for you.

| Heading | Holds |
| --- | --- |
| **Applications**, **Stores**, **Brokers and channels**, **Outside systems** | What the source declares: the services of a Compose file, a Spring Boot application, the stores and channels it names |
| **Projects in the folder** | A folder that holds a build file and is part of nothing |
| **Other** | Anything else |

The list opens on the overview: each application and how it is organised, where requests come in,
what it talks to, the channels and the stores. An application shows its modules; a module shows its
controllers and clients. The rest is detail, shown when you ask for it:

- The triangle before a row opens it. A module that holds only component candidates, producers,
  consumers and schedules stays closed until you open it, and so does a controller with its
  endpoints.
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
| **schedule · every 15 minutes**, **schedule · cron 0 0 3 \* \* \*** | What runs on a timer, and how often where the annotation itself says so |
| **inferred** | Worked out from what is written, such as a store from the image a service runs. Open the row to see from what |
| **not resolved**, **more than one fits**, **only under a condition** | A name the reader could not settle to one thing |
| **Drawn** | A shape already cites it from this source. **Go to it** selects that shape. It cannot be added again |

A row that says nothing about how it is known is written in a file that was read. The **i** at the
end of a row opens it: **Found in source.**, why it is taken for what it is, and the file and line
it was read at. The desktop app can [open that line in your editor](../guides/connected-sources.md#source-references-in-a-diagram).

- An endpoint, a producer, a consumer and a schedule are details of what they belong to. They have
  no box to tick, and the opened row says so: **Drawn as part of OrdersController.**
- One thing read twice is one row, listing each reader's place. An application and a project are
  one row when both were read from the same folder and nothing else of their kind was. Two things
  are never taken for one because they share a name.
- Under the list, one line says what was not read: **12 files were not read: 9 skipped, 3 not
  supported.** Open it for the files. A file two readers chose is one file, and was read if either
  read it. **The listing stopped early, so this is not everything** means the folder holds more
  files than one read lists.

With the keyboard, the list is one stop for `Tab`: `↑` and `↓` move between rows, `→` opens a row
or steps into it, `←` closes it or steps out, `Space` ticks, and `Enter` shows where a row was
read.

### Add to the diagram

Tick what you want, then choose **Add to the diagram** at the foot of the panel. Nothing is written
yet. The canvas shows what would be added and where, and a bar says what it is: **2 shapes and 1
connector from Shop**.

- **Add** adds them as one undo step. Shapes that were already there do not move. The panel comes
  back with the view moved, so what was added is beside it and not under it. Nothing is selected.
- **Cancel**, or `Esc`, adds nothing and returns to the view you had.

When nothing can be added, no bar is shown and one sentence says why.

**What is part of something goes inside it.** Tick an application with its modules and their
controllers and one shape is added to the view: the modules are inside it, and each module's
controllers, clients and components are inside the module. The bar counts them too: **1 shape,
with 9 more in 3 views inside it, and 4 connectors from Shop**.

- A part ticked later goes inside the shape that already stands for what it is part of, including
  one you named with **This is…**.
- Where that shape cannot hold a view of its own, or the view would be more than three deep, the
  part is put beside it, and a line over the bar says so: **Some of it is placed differently: …**
- The canvas shows the view you are in. A view inside a shape that is already drawn can be looked
  into while the preview is up (**Look inside to see them**); one inside a shape that is itself new
  has nowhere to look yet (**Look inside after adding**).

**Connectors.** A connector is added for a link between two things you ticked, or between one of
them and a shape already drawn from this source. It joins two shapes of one view, never across
views. A link between things in different views is drawn where the views meet, between the shapes
that hold each: dependencies between components of two modules are one connector between the two
modules, however many there are. A link between a shape and something inside it is not drawn:
where the shape is already says it.

Two more choices appear when the canvas selection makes them plain:

- **This is Orders**, with one row ticked and one shape selected that it could be. The shape gains
  the row's references. Nothing is drawn and nothing else about the shape changes.
- **Add inside Orders**, with one Service or Component selected and rows ticked that are parts of
  one thing. The preview opens inside that shape.

### Read again

After a read, the source's line says when and at what: **Read 3 minutes ago at a1b2c3d** names the
commit the folder was at, and **from the folder as it was** means no commit could be told. Neither
says the working tree was clean.

**Read again** compares with the read before, in one line:

**Since the last read: 2 new · 1 no longer found · 3 not compared**

Each part is a filter on the list, and the rows carry the same words, with the meaning they have
when you [compare two snapshots](command-line.md#compare-two-snapshots): **no longer found** only when the file
was read to its end without it, or is gone. When the reader itself changed between the two reads,
the panel says so, since a difference may then come from the reader.

A read you cancel is shown until the next one and is not stored: **Stopped. What was reached is
shown below; it is not kept.** A read that could not start says why in one sentence, with **Try
again**.

### A source in the panel

Each source has a name you can change in place, and one line that says how it stands:

| It says | It means |
| --- | --- |
| **Connected on this device** | A folder is picked for it here, and it can be read |
| **Not connected on this device** | The diagram lists it, and no folder is picked for it on this computer. **Connect…** lets you pick one |
| **This folder does not hold the revision it was last read at** | The folder you picked again is at another commit than the last read. **Continue** keeps it, **Pick another…** opens the dialog again. Nothing is said when it cannot be told |
| **Not connected on this device. The folder is not where it was.** | A folder was picked here, and it has moved or gone. **Connect…** lets you pick it again |
| **This browser needs you to allow reading the folder again.** | The browser asks again before a folder picked earlier is read. **Allow** lets it |
| **This browser cannot read a folder. Bring in a snapshot made with the command line.** | The browser has no folder dialog. **Import a snapshot…** takes one, and **How to make one** opens [the guide](../guides/connected-sources.md#bring-in-a-snapshot) |

The **⋯** beside a source's name:

| Choose | Does |
| --- | --- |
| **Change what is read…** (when connected) | Keeps the next read to one folder inside the source. Type its path; folders the last read saw are offered as you type |
| **Export the last snapshot…** (once read) | Saves what the last read found as a file |
| **Import a snapshot…** | Takes a snapshot file of this same source as its last read |
| **Disconnect from this device…** (when connected) | After saying so: this device forgets the folder and what it read from it. The diagram keeps the source in its list, and every reference |
| **Remove from this diagram…** | Takes the source off the diagram's list, after saying how many references name it. They stay, and can still be read. What this device kept for the source goes too |

### What a reference shows

A shape or connector brought in from a source cites it: the file, the line and the name there,
which source it was, the commit if known, and which reader read it. Each reference stands on its
own; one thing read from two repositories has two.

Select the shape and choose **1 reference** in its toolbar, or open **Details**. Each reference
shows:

- the file and line, and the name there;
- the source's name, which opens the Sources panel on it. A reference written by hand or by an
  agent reads **no source named**;
- **read in source** or **inferred**, with why when it was inferred;
- what it was read at: a commit, or **the folder as it was**;
- what read it, such as `compose/1`.

All of that is in the diagram, so it reads the same on a computer with no connection at all. With
the source connected on this device there is more:

- **Check now** holds this shape's references against the folder, by the same check as
  [`draftcanvas check --repo`](command-line.md#evidence), and says of each one: **still
  there**, **moved to line 48**, **no longer found** or **could not be read**, with when it was
  checked. A name still in a file means the reference still points at something. It does not mean
  the relationship holds. Nothing it says is stored, and the answer goes when the shape's
  references, the connection or the diagram changes.
- **Open in editor**, in the desktop app, opens the file at that line in the editor chosen under
  **Settings → General → Open source files in**. Until one is chosen it reads **Choose an
  editor…**, which opens that setting.

When the source is not connected here, it says **Not connected on this device**, with **Connect…**.

## What a snapshot says

A snapshot (`draftcanvas.discovery/1`) is JSON:

- `facts`: what was found. Each has a `kind` (an application, a module, a store, a broker, a
  channel and so on), a `name`, where it was read (`refs`), whether it was `found` in the text or
  `inferred` from it and why, and which reader read it.
- `links`: how facts relate, such as one depending on another. A link to something the run did not
  find names what it asked for and says it is `unresolved`.
- `units`: every file a reader chose, and how far it got: `scanned`, `skipped` (too large, not
  text, past the reader's limit), `unsupported`, `unresolved`, `budget`, `cancelled`, `failed`,
  `not-scanned`, or `absent`. Every chosen file has one: a file is never missing from the list.
- `listing`: whether every file of the scope was listed, and how many paths were refused.
- `revision.content`: a hash of the files that were read.

A snapshot never says a thing is not there. It says what was read and what was not. A file is
`absent` only when an earlier snapshot read it and this run listed every file and did not find it.

The same repository gives the same snapshot on any machine, apart from `taken`: when it ran and
how long it took.

A snapshot file is read back only by a version that has the readers it names, at the versions it
names: the sentences in it are held to what those readers write. One written by a reader this
version does not have is refused, and says so.

### What `revision.content` covers

`revision.content` is a hash over the path and the text of exactly the files the readers read, and
nothing else. Two snapshots with the same value read the same files. That does not mean the
repository is unchanged: any other file may have changed, appeared or gone. It is worked out from
each file as text, so it is not a checksum of the bytes on disk, and the same file with other line
endings gives another value. A snapshot written from the command line carries no commit: nothing
runs Git.

From the command line the value is a plain hash of file text. Anyone who holds the snapshot can
test a guess at the exact text of a file that was read against it, so a snapshot is as confidential
as those files, not only as their names. A source connected in the app is read under a key kept
with that connection (`revision.keyed`): its value compares only with other reads of the same
connection, and confirms no guess to anyone else.

### File and folder names

A snapshot keeps each path as it is, so file and folder names are part of what it holds. Treat a
snapshot as you would the layout of the repository it was read from.

A path is held to being a location and nothing more: relative, inside the scope, at most 500
characters, with no control character and nothing that changes the direction text reads in. A file
whose path is not is not read, and is counted in `listing.refused`.

## Across sources

How candidates [across sources](../guides/connected-sources.md#across-sources) are decided, what
confirming one means, and when one is offered.

### Deciding

- **Confirm** shows what it would add before anything is written: the two shapes where they are
  not drawn yet, and one connector between them. **Add** puts it in as one undo step; confirming
  what is already drawn adds no step.
- **Not the same** sets the candidate aside. Nothing in the diagram changes.
- **Pick another…** lists the other source's applications of code (and its documents, where the
  end offered is one), up to 40, for when the other end is something else than the one offered.
  What you pick is shown first, like a confirmation. A **describes** candidate does not offer it.

Decided rows move under **Decided**, each saying what was decided and when: **Confirmed**, **Not
the same** or **Joined to** another end. **Reconsider** takes a decision back and offers the
candidate again; a decision whose candidate is no longer offered has **Clear** instead. Neither
removes what confirming drew: delete the connector yourself if you want it gone.

Confirming reuses what is drawn:

- A shape already drawn for an end is used, never drawn a second time.
- A connector that already joins the two shapes the same way round is used instead of a second
  one, when it says nothing of what it is or says the same kind of thing (a call for a call; an
  event, a publish or a consume for a message), whoever gave it that meaning.
- A connector saying something else (`reads`, `replicates`) is never relabelled or cited. A
  diagram takes one ordinary connector each way between two shapes, so nothing is drawn and the
  row says so.
- A connector that already holds 8 references has no room for both sides: nothing is joined, and
  the row says so.

### What confirming means, and what it does not

A confirmed connector carries the references of both sides, each exactly as its reader wrote it,
and is marked as one you confirmed (`confirmed` in the [file](schema.md)). The mark
records your reading of two references. It does not make either of them stronger: each still says
only what its source declares, and a client is still a declaration, not an observed call. A later
read of either source never changes the connector.

- **It holds only while it is true.** The mark goes when the connector is re-pointed, turned
  round or copied, when its references change (by you or an agent), and when one of the two
  sources is taken off the diagram's list. A file whose connector no longer cites two listed
  sources does not keep it on load.
- **Only you make it.** An agent cannot, and in a live session neither can a collaborator.
- **It travels only with the references.** Wherever they are left out (a share link, a picture, a
  session that does not share them) it is left out too.

### Where decisions live

On this device, with everything else kept for the diagram's sources. Never in the diagram, so a
copy of it, a collaborator or an agent sees none of them.

- Reading a source again keeps every decision.
- A decision whose candidate is no longer offered (the topic was renamed, the host moved, an end
  was renamed) stays under **Decided**, marked **no longer offered**, until you clear it. It is
  never applied by itself.
- A source keeps up to 400 decisions and a diagram 1,600. Past that the oldest are dropped, and
  the section says how many were.
- A decision is kept before anything is drawn: one this device cannot keep draws nothing.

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
punycode, and with its port. A web address without a port is on the one its scheme implies
(`https` 443, `http` 80). A host written with no scheme and no port is not compared.

A host is never a key when it is a different machine wherever it is read:

- this machine in any spelling (`localhost`, `127.1`, `0177.0.0.1`, `localhost.localdomain`, a
  name with an address inside it such as `127.0.0.1.nip.io`);
- a private or link-local address (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`,
  `169.254.0.0/16`, `100.64.0.0/10`);
- a name a container network, a cluster or the local network resolves for itself (one label such
  as `kafka`, `host.docker.internal`, `payments.default.svc`, `*.cluster.local`, `*.local`,
  `*.lan`, `home.arpa`);
- a name kept for examples and tests (`example.com`, `*.test`, `*.invalid` and the like).

The section says once which host was not used, and why.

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

## Limits

- Files over 2 MB and files that are not text are skipped, and listed as skipped.
- A Compose file longer than 512 K characters (524,288) is not parsed, and is listed as skipped.
  The same holds for a Java, build or configuration file the `spring` reader reads.
- A Compose file is read as far as its first 200 services. One with more is marked as not fully
  read, so nothing is concluded from a service not being among them.
- The `spring` reader reads up to 4,000 files in one run: build files and configuration first,
  then Java. Files past that are listed as skipped, and every Java file it did read is marked as
  not read to the end, because which declaration an injected type is cannot be settled from part
  of a project. The same holds when a run stops at its budget or is cancelled, while files are
  read or while what they hold is worked out: that work is counted in the same budget.
- A listing stops at 50,000 files, and the snapshot says it was not complete.
- A snapshot holds at most 20,000 units. Files a reader chose past that are not read; they are
  counted in `listing.overflow`, and the listing is then not complete.
- A snapshot holds at most 5,000 facts and 10,000 links.
- A run stops after a fixed amount of work, counted in files and their size and never in time, so a
  slow machine reads exactly what a fast one does. Files it did not reach are marked `budget`.

## Replaying a repository

The readers are tested against fixtures written for them. `npm run replay:sources` is how they are
held to code nobody here wrote: it replays a repository's merged pull requests through the readers
and through [`changes`](command-line.md#changes), and prints what each one would have been told.

```bash
git clone --no-checkout --depth 400 https://github.com/<owner>/<repository>.git clone
npm run replay:sources -- --repo clone --count 60 --verbose --output replay.json
```

- A pull request is a commit on the first-parent line whose subject names one, as a squash or a
  merge writes it. `--every` takes every commit on that line.
- Each is read at the commit before it and at the commit it left, straight from the object store:
  nothing is checked out, no `git` program runs, and nothing in the repository is run.
- The two readings are set against the diagram a team would have had at the earlier commit: the
  overview the Sources panel offers, drawn and connected, with every relationship found between
  what is drawn.
- They are also read with no diagram at all, as a repository nobody has drawn is: the lines
  [`changes` writes there](command-line.md#with-no-diagram), marked `no diagram`.
- It prints, for each pull request, how many facts and links read differently and the records
  `changes` would have listed, then how many were silent and how long both reads and the
  comparison took. `--verbose` lists every fact and link that reads differently, drawn or not.

It judges nothing. Whether a record is one a reviewer wants, true and not worth saying, or wrong
is for a person to say, reading the output beside the pull request. A record that is wrong is a
bug in a reader, and gets a case in `tests/discovery/spring-review.test.ts` with its fix.
