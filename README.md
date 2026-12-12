<h1 align="center"><img src="www/public/favicon.svg" width="40" height="40" alt="" align="absmiddle">&nbsp;Draft Canvas</h1>

<p align="center">
<strong>Beyond boxes and arrows.</strong><br>
A local-first canvas for drawing software architecture.<br>
Draw freely, hold the drawing to the code it describes, read it at every level and tell it as a story.<br>
Free and open source. No account, no server that sees a diagram, no telemetry.
</p>

<!-- release-badges:start -->
<p align="center">
<a href="https://github.com/acltabontabon/draft-canvas/releases/tag/v1.22.1"><img alt="Release v1.22.1" src="https://img.shields.io/badge/release-v1.22.1-0b6e65?style=flat-square"></a>
<a href="https://github.com/acltabontabon/draft-canvas/actions/workflows/ci.yml?query=branch%3Amain"><img alt="CI status on main" src="https://img.shields.io/github/actions/workflow/status/acltabontabon/draft-canvas/ci.yml?branch=main&label=CI&color=0b6e65&style=flat-square"></a>
<a href="https://github.com/acltabontabon/draft-canvas/blob/main/LICENSE"><img alt="Licence: Apache 2.0" src="https://img.shields.io/badge/license-Apache--2.0-0b6e65?style=flat-square"></a>
<a href="https://mcpobservatory.com/servers/github:acltabontabon/draft-canvas/security"><img alt="MCP Observatory risk grade" src="https://img.shields.io/badge/dynamic/xml?url=https%3A%2F%2Fmcpobservatory.com%2Fservers%2Fgithub%3Aacltabontabon%2Fdraft-canvas%2Fbadge.svg&query=substring-after%28%2F%2F*%5Blocal-name%28%29%3D%27title%27%5D%2C+%27%3A+%27%29&label=mcp+risk&color=0b6e65&style=flat-square"></a>
</p>
<!-- release-badges:end -->

<!-- in-development:start -->
> **Draft Canvas 2.0 is in development on this branch and is not released.** This page describes
> 2.0. The web app and the downloads below are the latest release, the one on the badge above; its
> README is on [`main`](https://github.com/acltabontabon/draft-canvas/tree/main). 2.0 reaches people
> first as [Draft Canvas Preview](docs/guides/preview.md).
<!-- in-development:end -->

<img width="100%" alt="Draft Canvas in action: a few shapes drawn and connected, a folder of source connected and what it holds added to the diagram, a change in the source reviewed and applied, a shape opened to see inside it, what a shape reaches lit up, and a flow presented step by step." src="docs/media/demo.gif">

## What it does

- **Start with a thought.** Open a **Quick Draft** and draw. Shapes are drawn as what they are (a
  Service, a Queue, a Data Store), connectors say what they mean, and `Tab` accepts the shape
  suggested next. [Shapes and connectors](docs/guides/shapes-and-connectors.md)
- **Ground it in your code.** **Connect a source…** reads a folder on your own computer and draws
  what you tick, each shape citing the file and line it was read from. It reads declarations on any
  stack (Compose files, OpenAPI and AsyncAPI documents, build files) and a Spring Boot project's
  source. When the source changes, the diagram says so and you decide what to apply. Nothing is run
  and nothing is sent. In CI, the `draftcanvas` command line and a GitHub Action
  ([action.yml](action.yml)) check a diagram and say what a pull request means for it.
  [Connected sources](docs/guides/connected-sources.md) ·
  [Checking a diagram](docs/guides/checking-a-diagram.md)
- **See the whole system.** Go inside any shape, from system context to containers to components.
  **Checks** say what the drawing leaves unfinished; **Outage** takes a shape down and shows what
  fails. [System levels](docs/guides/depth.md)
- **Tell its story.** **Present** tells a flow one step at a time, goes inside a shape and comes back
  out. Share links open in a read-only viewer.
  [Flows and presenting](docs/guides/flows-and-presentation.md)
- **Yours, all the way down.** Diagrams and their history stay on your device. Live sessions can
  run, encrypted end to end, through a relay you run. Your own coding agent works only in the
  folders you allow. [Privacy and security](docs/reference/privacy.md)

## Try it

- **Web:** open [app.draftcanvas.dev](https://app.draftcanvas.dev/). There is nothing to install.
- **Desktop:** [download the app](https://github.com/acltabontabon/draft-canvas/releases/latest) for
  macOS or Windows, for project folders and coding agents, or install it with Homebrew:

  ```bash
  brew install --cask acltabontabon/tap/draft-canvas
  ```

- **Self-host:** the editor is a static site with no backend. `npm ci && npm run build`, then serve
  `dist/`. See [Self-hosting](docs/guides/self-hosting.md) and
  [Run your own relay](docs/guides/relay.md).
- **From this branch:** `npm install && npm run dev` runs 2.0 on `http://localhost:5180`, and
  `npm run cli -- --help` its command line.

**Try an example** on Home opens the Online store diagram. Then follow
[Getting started](docs/guides/getting-started.md).

## Examples

Whole systems from the [starters gallery](https://github.com/acltabontabon/draft-canvas-starters). Run
**Browse starters…** from `⌘K` to open one, present its flows and go inside its services.

<table>
<tr>
<td colspan="2">
<a href="https://github.com/acltabontabon/draft-canvas-starters/tree/main/starters/examples/food-delivery">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/starter-food-delivery-dark.png">
  <img width="100%" alt="Forkful, a food delivery marketplace, open in Draft Canvas: customer, kitchen and courier apps meet at a junction before the API gateway; ordering, payments, kitchen, logistics, data and notification domains sit inside the system boundary." src="docs/media/starter-food-delivery-light.png">
</picture>
</a>
<p align="center"><b>Food delivery</b><br><sub>An order saga with refunds, an outbox, a dead-letter queue and eight flows to present.</sub></p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<a href="https://github.com/acltabontabon/draft-canvas-starters/tree/main/starters/examples/video-streaming">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/starter-video-streaming-dark.png">
  <img width="100%" alt="Reelwave, a video streaming platform, open in Draft Canvas." src="docs/media/starter-video-streaming-light.png">
</picture>
</a>
<p align="center"><b>Video streaming</b><br><sub>An edge inside ISPs, DRM, and a sequence diagram for pressing play.</sub></p>
</td>
<td width="50%" valign="top">
<a href="https://github.com/acltabontabon/draft-canvas-starters/tree/main/starters/examples/ride-hailing">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/starter-ride-hailing-dark.png">
  <img width="100%" alt="Swiftride, a ride-hailing platform, open in Draft Canvas." src="docs/media/starter-ride-hailing-light.png">
</picture>
</a>
<p align="center"><b>Ride-hailing</b><br><sub>Live driver locations, dispatch, surge pricing and payouts.</sub></p>
</td>
</tr>
</table>

## Map a repository with your agent

In the desktop app, open your project folder, then in **Settings → AI agents** turn on **Allow agent
access**, tick the folder, and click **Add to…** and **Install skill** for your agent (Claude Code,
Codex, Cursor, Gemini CLI, Junie, OpenCode or any MCP client). Start a new agent session and ask:

> Use the Draft Canvas skill to map this repository’s runtime architecture. Verify boundaries and
> connections in source, cite evidence, and mark inferences. Add component views where they explain
> real logic, and presentation flows for verified requests and handled failures. Don’t turn
> dependencies or concurrent effects into an invented execution order. Inspect every view and fix
> readability before finishing; tell me the scope and any unresolved questions.

Ask again when the code changes, and the agent updates the same diagram. Each change is one undo
step, and you can ask for a proposal to review before anything is applied. See
[Connect an AI agent](docs/guides/connect-an-ai-agent.md).

## Documentation and contributing

- [Guides](docs/index.md) for this branch. The released version's are at
  [draftcanvas.dev/docs](https://draftcanvas.dev/docs/).
- [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks and the
  [engineering reference](CONTRIBUTING.md#reference): architecture, the file format, the agent tools
  and the relay protocol.
- Report security issues privately, as described in [SECURITY.md](SECURITY.md). Ideas and feedback
  go to [issues](https://github.com/acltabontabon/draft-canvas/issues/new/choose).

Draft Canvas is licensed under [Apache 2.0](LICENSE).
