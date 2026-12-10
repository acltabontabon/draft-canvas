# Draft Canvas Desktop

Draft Canvas Desktop is the editor as an app for macOS (Apple Silicon and Intel) and Windows (x64).
It adds local files, project folders, Quick Drafts and a connection for your own coding agent. No
account is needed.

## Installing

Download an installer from the [latest release](https://github.com/acltabontabon/draft-canvas/releases/latest),
or on macOS 12 or later:

```bash
brew install --cask acltabontabon/tap/draft-canvas
```

If the first launch is blocked, use **System Settings → Privacy & Security → Open Anyway** on macOS,
or **More info → Run anyway** in Windows SmartScreen.

## Quick Draft

Choose **Quick Draft** on Home (`⌘N`) and start drawing, with no name or folder. Quick Drafts stay
under **Continue working** on Home, across restarts, until you save or delete them. Once you have
drawn something, **Save…** appears in the canvas's bottom-left corner. **Try an example** opens a
ready-made one.

![Desktop Home with Quick Draft, Open file and Connect an agent.](../media/guides/desktop-home.png)

The headline on Home is one of forty, a different one each day you open it and the same all that
day. Which ones you have seen is kept on this computer only.

## Files

| Action | How |
| --- | --- |
| Open | `⌘O`, drop a file on the window, or double-click it |
| Save | `⌘S`; a Quick Draft asks where the first time |
| Save a copy | **Save As…** (`⌘⇧S`) |
| New named file | **New File…** (`⌘⇧N`) |
| Rename, revert, find on disk | **File → Rename File…**, **Revert to Saved…**, **Reveal in Finder** (Windows: **Reveal in File Explorer**) |

- The file changes only when you save. Unsaved work has a recovery copy, and closing asks first.
  On a Mac that includes **Quit** in the Dock's menu and logging out: choosing **Cancel** there
  keeps Draft Canvas open, and stops the logout.
- If a recovery copy can't be written (a full disk, for one), the corner of the canvas says so
  until one is. Draft Canvas keeps trying; saving to a file keeps your work meanwhile.
- If the original file can't be opened, its recovery copy opens as a Quick Draft from Home.
- If another app changes the file, it reloads when you have no unsaved edits; otherwise Draft Canvas
  asks before overwriting.
- The first time Draft Canvas 2.0 saves over a diagram made with 1.x, it keeps an exact copy of the
  file as it was, in the app's data folder. Draft Canvas 1.x can open the copy. **Settings → History →
  Storage** shows how many are kept, with **Show folder** and **Remove…**; nothing removes them
  otherwise.

To bring a diagram over from the web app, export it with **Save an editable file → Editable** and
open the file. Encrypted `.dcenc` files open only in the web app.

## Folders as projects

1. Press `⌘⇧O`, or open **Library** on Home and choose **+** beside **Projects** in its sidebar.
2. Pick a folder, or make one with **New folder**.
3. Choose **Add project**.

![The folder explorer with navigation and a diagram preview.](../media/guides/desktop-explorer.png)

A project is an ordinary folder of `.draftcanvas` files. It sits in [the Library](library.md#projects)
with your recent files and Quick Drafts, and Draft Canvas follows the folder by itself, so there is
nothing to scan ([Folders keep themselves in step](library.md#folders-keep-themselves-in-step)).

- **Find a diagram:** `⌘F` on Home opens the Library, and `⌘K` searches inside diagrams too
  ([Search the library](keyboard-and-commands.md#search-the-library)).
- **Add a diagram:** in a project's view, **New diagram** adds one to the folder you are in.
- **Take a project off the list:** **Disconnect project…** in its **⋯** menu, after asking. Its files
  stay.

To move a diagram to another project, do any of these:

- On Home, point at its tile and choose the move button (**Move** *name* **to a project…**).
- In the Library, right-click its card and choose **Move to project…**, or drag the card onto a
  project in the sidebar.
- For the open diagram, choose **File → Move to Project…**.

The diagram lands in the project's top folder. If the project has a diagram with that name, Draft
Canvas asks first: **Keep both** numbers the moved one, and nothing is replaced.

![Move "checkout": the project it is in now, and Payments asking to keep both copies.](../media/guides/desktop-move.png)

![A diagram dragged onto the Fulfilment project in the Library's sidebar.](../media/guides/desktop-move-drag.png)

## Menu bar and system tray

The first time you close the window, Draft Canvas keeps running in the menu bar (macOS) or system
tray (Windows) and asks whether to keep doing that. Change it in **Settings → General**.

## Your coding agent

Draft Canvas has no assistant of its own. Your own coding agent (Claude Code, Codex, Cursor and
others) reads and changes diagrams through the app, in the folders you allow, and you review what it
proposes on the canvas. Set it up in **Settings → AI agents**;
[Connect an AI agent](connect-an-ai-agent.md) has the steps.

## Settings

**Settings…** (`⌘,`) has eight pages:

| Page | Holds |
| --- | --- |
| **General** | What closing the window does |
| **Appearance** | Your style, and using it in the open diagram |
| **Canvas** | Next-shape suggestions. **Canvas Settings…** in the menu bar and the palette button in the canvas's bottom-right corner open this page |
| **History** | Recording and publishing each diagram's history; see [Diagram history](history.md#settings) |
| **Collaboration** | Peer-to-peer or a custom relay, and your relays; see [Use your own relay](collaborating.md#use-your-own-relay) |
| **AI agents** | Agent access; see [Connect an AI agent](connect-an-ai-agent.md) |
| **Updates** | Update checks |
| **Support** | A [diagnostic report](saving-and-sharing.md#if-something-looks-wrong) for bug reports |

Third-party notices are under **About Draft Canvas**.

Relay access tokens are kept in the system keychain (macOS Keychain, Windows Credential Manager), one
per relay. On managed computers an [organization policy](relay.md#organization-policy) may limit which
relays can be used; Collaboration then says which settings are your organization's.

## Updates

The app checks for updates daily; turn this off in **Settings → Updates**. When one is found, choose
**Download**, then **Update and restart**, or **Later**. Updates are signature-checked.

A stable build is offered stable releases only. A Preview build (a beta or release candidate) is
offered newer Preview builds, then the release they lead to. If the update information can't be
reached, Settings says so, and the next daily check tries again.

With Homebrew, quit the app first, then:

```bash
brew upgrade --cask --greedy acltabontabon/tap/draft-canvas
```

Uninstalling keeps your diagrams and recovery data.

## Keyboard

| Mac | Action |
| --- | --- |
| `⌘N` / `⌘⇧N` | New Quick Draft / New File |
| `⌘O` / `⌘⇧O` | Open / Add project |
| `⌘S` / `⌘⇧S` | Save / Save As |
| `⌘F` on Home | Find a diagram in the Library |
| `⌘W` / `⌘Q` | Close window / quit |
| `⌘,` | Settings |

On Windows, use `Ctrl`. Editor keys: [keyboard shortcuts](keyboard-and-commands.md).

## Building it yourself

Install Node 22.22.2+, [Rust](https://www.rust-lang.org/tools/install) and
[Tauri's prerequisites](https://v2.tauri.app/start/prerequisites/), then:

```bash
npm ci
npm run desktop:dev      # development app
npm run desktop:build    # installer in src-tauri/target/release/bundle/
npm run desktop:check    # desktop build, Rust and version checks
```

Maintainers: [Releases](../reference/releases.md#desktop-updates) covers desktop updates, signing and
Homebrew.
