# Saving, backing up and sharing

Where your diagrams are kept, and how to back them up, export, import and share them.

## Save your work

- **Web:** diagrams save automatically in this browser profile, words you are still typing
  included. While a change is on its way to storage, a small dot shows beside the history clock in
  the canvas's bottom-left corner; **Saved** shows for a moment once it is stored. Wait for the dot
  to clear before closing. `⌘S` says it is saved and offers a file. A blank canvas you never drew on
  isn't kept.
- **Desktop:** `⌘S` saves to a file; see [desktop files](desktop.md#files).

Browser diagrams don't sync between devices, browsers or sites, and clearing site data deletes them.
If the bottom-left corner says **In memory only**, nothing is stored: export before closing. If another tab
changed the same diagram, choose **Keep both** (your changes become a copy beside it), **Keep mine**
or **Load the other tab's**. If another tab deleted it, choose **Keep this diagram** or **Close it**.

If a save fails, the bottom-left corner says why and offers **Retry**, **Export** and **Leave without
saving**. **Export** downloads the diagram as it is on screen. To free space, export first, then
delete diagrams you no longer need from the Library and delete them for good from **Recently
deleted** ([The Library](library.md#delete-and-restore)).

## Back up the browser library

1. On Home, choose **View all** to open the Library.
2. Choose **⋯** beside **New diagram**, then **Back up all diagrams**, to download a ZIP of every
   diagram and project.
3. To bring it back, choose **Restore from backup…** in the same menu. In a browser with no
   diagrams yet, choose **Import a file** on Home instead, or drop the ZIP onto Home.

Restoring never overwrites a diagram. One you have not changed since stays as it is, and one you
have comes back as a copy beside it, so restoring the same backup again brings only what is missing.
A project comes back with its diagrams, where it starts, its cover and its pin. If something in the
archive can't be read, or there is no room for it, the message says which. The Library reminds you
when the last backup is missing or over a week old.

## Diagrams from before 2.0

Draft Canvas 2.0 opens diagrams saved by 1.x as they are, and changes nothing until you edit one.
The first change keeps a copy of the diagram exactly as 1.x saved it. To download or remove those
copies, open a diagram, press `⌘K`, choose **History settings…**, then go to **Storage → Copies from
before 2.0**:

- **Download…** offers **Protected** (one protected file per diagram, under one passphrase) or
  **Plain backup** (a ZIP Draft Canvas 1.x can restore). Protected comes first when any copy was
  stored encrypted by 1.11 or earlier.
- **Remove…** deletes the copies after asking. Your diagrams stay as they are.

![History settings, Storage: Copies from before 2.0, two diagrams, with Protected chosen and a passphrase asked for.](../media/guides/copies-before-2.png)

![The same row with Plain backup chosen, saying one of the two copies was stored encrypted and this backup is not.](../media/guides/copies-before-2-plain.png)

A Draft Canvas 1.x tab left open can't save once 2.0 has opened: export from it, then reload it. If
2.0 says a tab running an older version is open, switch to that tab, export or save your work, and
close it; 2.0 then continues on its own.

![Draft Canvas waiting on a tab running an older version, saying what to do there.](../media/guides/older-tab-waiting.png)

### What 2.0 no longer has

None of these changes a diagram: everything a 1.x diagram holds opens in 2.0 as it was drawn.

| Gone in 2.0 | Use instead |
| --- | --- |
| **Nodi**, the desktop app's built-in companion, and `⌘J` | Your own coding agent, [connected in **Settings → AI agents**](connect-an-ai-agent.md). Nodi's layout skills are [Arrange](layout.md#arrange)'s own choices. |
| Export to Mermaid, PlantUML, C4-PlantUML, Structurizr DSL and draw.io, with **Other formats** and **Copy source as…** | The `.draftcanvas` file for the architecture, and PNG or SVG for a picture ([Export a file](#export-a-file)). Mermaid is still [imported](#importing-a-mermaid-flowchart). |
| `read_diagram`'s `mermaid`, `plantuml` and `c4` formats, for agents | `draft` (the default), `edit` or `outline`, and `render_diagram` for a picture. An agent that asks for a removed format is refused with a hint naming these ([Agent integration](../reference/agent-integration.md)). |
| **Smart Ink** and **Convert to shape** | The shape tools and a shape's handles. [Sketches](sketching.md) stay as drawn. |
| Editing on a phone or in a very small window | The [viewer](viewing.md) there, and the editor in a larger window. |

## Export a file

Open **Share → Export…** (`⌘⇧E`).

| Choose | You get |
| --- | --- |
| **Share a link** | A read-only link; see [Share a diagram](#share-a-diagram) |
| **Save an editable file → Editable** | A `.draftcanvas` file to reopen, share or keep in version control |
| **Save an editable file → Encrypted** | A passphrase-protected `.dcenc` file |
| **Save an image** | PNG or SVG |
| **Use in a README** | An SVG for a Markdown page, linked to its `.draftcanvas`; see [Diagrams in your docs](diagrams-in-docs.md) |

![Export with Save an editable file selected.](../media/guides/export-document.png)

- A file includes every level.
- An encrypted file needs a passphrase of at least 8 characters. Send it separately; it can't be
  recovered. `.dcenc` files open in the web app only.
- **Copy** puts an image on the clipboard; `⌘K` has **Copy as image** and **Copy as SVG**. If the
  clipboard refuses, the file downloads instead.
- Draft Canvas does not write other tools' formats. Send the `.draftcanvas` file when someone needs
  the architecture, and a PNG or SVG when they need a picture.

**Source references** are the files and lines a diagram's shapes cite, and its
[connected sources](connected-sources.md). A `.draftcanvas` file keeps them: for a diagram that has
any, **Include source references** is ticked, and you untick it to leave them out of a file you are
sending to someone. Everything else that leaves your device (an editable image, a link, a live
session, a docs download) leaves them out unless you tick it. The diagram you exported from is
unchanged either way. See [Sharing them](connected-sources.md#sharing-them).

Image options:

- **Light** or **Dark**, **Transparent**, **Selection only**; PNG at 1×, 2× or 3×.
- Inside a level: that level or **The whole canvas**. **Every level** zips one image per level.
- Open-point markers are included unless you untick them. [Sketches](sketching.md) are drawn too,
  except in a **Selection only** image.
- What you see is what you get: a [collapsed boundary](shapes-and-connectors.md#collapse-a-boundary)
  is drawn collapsed, and [classifications](shapes-and-connectors.md#classifications) are drawn, with
  a key, while the canvas shows them.
- **Editable** embeds the whole diagram so the image can be imported and edited again. It is on by
  default for SVG, off for PNG. The diagram inside leaves out its source references unless you tick
  **Include source references** under it.

## Import a file

In the web app, choose **Import a file** on Home or **Import…** in the Library's **⋯** menu, or drop
the file onto Home, the Library or the canvas. In the desktop app, use **Open file…** on Home.

- `.draftcanvas` or `.json` opens as a diagram.
- `.dcenc` asks for the passphrase (web only).
- An editable PNG or SVG opens the diagram inside.
- Mermaid `.mmd`, `.mermaid` or Markdown: see below.

In the web app you can choose or drop several files at once: each goes into the Library and none
opens. Import an archive or an encrypted file on its own.

An import never replaces a diagram: one already stored comes in as a copy. A file saved by a newer
version opens once you update Draft Canvas.

Damaged files are repaired where possible, with a report of what was dropped. Files over 24 MB are
refused.

### Importing a Mermaid flowchart

Import a `flowchart` or `graph` file for a new diagram, or paste Mermaid text onto a canvas. Draft
Canvas lays it out itself and skips styling. A `sequenceDiagram` becomes an editable
[sequence](sequence-diagrams.md); other diagram types are refused. The
[Mermaid import reference](../reference/mermaid-import.md) lists what is supported.

## Share a diagram

Send a read-only link, an [exported file or image](#export-a-file), or invite people to
[edit live](collaborating.md). A link opens as a view-only snapshot in the
[viewer](viewing.md). It leaves out the diagram's source references unless you tick **Include source
references** for that link. The option is shown only for a diagram that has any, and is off every
time.

### Create a protected link

1. Choose **Share → Share read-only link…**. **Require a passphrase** is on by default.
2. Choose **Start at**: the diagram overview, the current level or a playable flow.
3. Enter and confirm a passphrase of at least 8 characters.
4. Choose **Copy protected link**, then send the passphrase separately.

![Share a link, with passphrase protection and a preview of the diagram.](../media/guides/export-share.png)

**Open Guided reader** previews what the recipient sees. Turn protection off for a link anyone can
open. Links made in the desktop app open in the browser at `app.draftcanvas.dev`.

Before you send a link:

- It carries the whole diagram, every level, whatever **Start at** says. Nothing is uploaded, and
  later edits don't update it.
- A protected link is encrypted on your device and unlocked on the recipient's. Draft Canvas never
  stores or recovers the passphrase.
- Links have no expiry and can't be revoked. Someone who unlocks a diagram can save or capture it,
  and browsers and messages may keep the link.
- A link holds up to 32 KB, compressed. If a diagram's own drawings (from its style) don't fit, the
  link carries the built-in drawings instead. Export a file if the diagram is still too large.

### Read a shared diagram

Recipients see the real shapes and connectors. They can pan, zoom and inspect details, and
**Contents** lists the levels and shapes. There are no editing, download or copy controls. **Lock**
discards an unlocked diagram from memory and asks for the passphrase again.

**Guided reader** walks through a flow by hand: **Start walkthrough**, then **Back** or **Next**. A
level without a playable flow opens in **Focus view**. Markers on the diagram show notes, decisions,
code and pending items; click one to open its card.

![Guided reader with a selected Flow step and its attachment.](../media/guides/share-guided-reader.png)

[Guided reader in dark mode](../media/guides/share-guided-reader-dark.png).

![Focus view with a pending item and attachment browsing controls.](../media/guides/share-focus-view.png)

[Focus view in dark mode](../media/guides/share-focus-view-dark.png).

## If something looks wrong

| Problem | Try |
| --- | --- |
| Empty Library | Use the same browser profile and site, outside a private window. |
| Storage full or unavailable | Export now, then free space or use another browser. |
| Saving stopped after an update | Export recent changes, then reload. |
| Couldn't keep the 1.x copy | Nothing was saved and your changes are still on screen. Free space, then **Retry**. |
| A diagram cannot be read | Restore from a backup. |

For a bug report, choose **Diagnostic report…** in the **?** help menu (desktop: **Settings →
Support**), then **Download report**. It has no diagram content or file paths and is never sent
automatically. See [Privacy and security](../reference/privacy.md#optional-local-diagnostic-report)
and [storage limits](../reference/privacy.md#storage-limits-and-backups).
