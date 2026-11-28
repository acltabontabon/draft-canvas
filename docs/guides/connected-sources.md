# Connected sources

A diagram can be connected to source you have on your own machine, such as a repository folder.
Draft Canvas reads it and lists what it found: the applications, stores and brokers a Compose file
declares, and the kinds of project there are. You look at the list and choose what to bring into
the diagram.

Nothing is run, built, downloaded or uploaded, and nothing in the diagram changes unless you add
it. What was found is kept beside your device, never inside the diagram.

Reading a source from the command line is here now. Connecting one in the editor, and choosing
from what was found, are on the way.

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

A broker (Kafka, RabbitMQ, NATS) is the service that carries topics and queues, not one of them.
A Compose file names no topic or queue, so none is found there. Redis is listed as a store: an
image does not say how it is used.

A module is named for its folder. The one at the top of the source has no folder to be named for,
and is called what you call the source.

A build file is read as text, to see that it is the kind of file its name says. No name,
dependency or setting is taken from it, and nothing in it is run or resolved.

## What is never read or stored

- Nothing outside the folder. A link is never followed, whether it leads out of the folder or to
  somewhere inside it, and a file is read only under the exact name its folder lists it by.
- Nothing of `.git` or any other version-control folder, and nothing of `node_modules` and other
  folders of downloaded code.
- Nothing whose name begins with a dot, such as `.env`, `.npmrc` or `.vscode`. Four folders that
  hold a project's own build files are read: `.github`, `.gitlab`, `.circleci` and `.devcontainer`.
- No file whose name says it holds credentials: `.env` and its variants, SSH keys (`id_rsa` and the
  like), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`, `credentials` and `secrets`
  files and folders, `.netrc`, `terraform.tfstate`, `*.tfvars`, kubeconfig files, service-account
  and OAuth client files, and a YAML or JSON file with `secret` standing alone in its name. And no
  file that holds a private key, whatever it is called. The list is of names; a password written
  in a file with an ordinary name is not noticed by it, which is why a snapshot keeps no file
  contents.
- Nothing a `.gitignore` hides, in any folder of the source. A line that brings a file back
  (`!keep.txt`) is not honoured, so a hidden file stays hidden. Build output (`target`, `dist`,
  `build`) is left out when a `.gitignore` says so, not by its name.

The app, a folder picked in a browser and `draftcanvas discover` all read a folder by these rules,
so one folder gives one snapshot whichever read it. `draftcanvas check --repo` is different: it
reads the files a diagram cites, wherever they are, except that it never opens one whose name says
it holds credentials.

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
- A Compose file longer than 512,000 characters is not parsed, and is listed as skipped.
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
  opened and then checked to be where it was asked for, before any of it is read. That is the
  weaker of the two, and the Windows reader has not been run yet.
- **Cloud folders.** A file that is in iCloud Drive or OneDrive but not on the disk is meant to
  be skipped, since reading it would download it. That has not been verified with a real one.

## Source references in a diagram

A shape or connector brought in from a source cites it as [evidence](checking-a-diagram.md#evidence):
the file, the line and the name there, which source it was, the commit if known, whether the
working tree had uncommitted changes, and which reader read it. Each reference stands on its own;
one read from two repositories is two references.

The diagram itself lists a connected source by an id and a name, and nothing else: no path, address
or revision. See [Document schema](../reference/schema.md#the-file).

Source references are yours. A [share link](saving-and-sharing.md#share-a-diagram), a
[live session](collaborating.md#privacy), an editable picture and the download for
[Use in docs](diagrams-in-docs.md) leave them out unless you choose to include them. The
`.draftcanvas` file, a backup and the diagram's history keep them. See
[Privacy and security](../reference/privacy.md#connected-sources).

Connecting your own coding agent is a different kind of choice. An agent you
[connect to a project](connect-an-ai-agent.md) reads its diagrams whole, references included, as it
always has, and may send what it reads to its AI provider. That is decided when you connect the
agent and choose its folders, not diagram by diagram.
