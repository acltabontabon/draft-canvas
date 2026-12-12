<h1 align="center"><img src="www/public/favicon.svg" width="40" height="40" alt="" align="absmiddle">&nbsp;Draft Canvas</h1>

<p align="center">
<strong>Beyond boxes and arrows.</strong><br>
A local-first canvas for drawing software architecture.<br>
Draw freely, hold the drawing to the code it describes, read it at every level and tell it as a story.<br>
Free and open source. No account, no server that sees a diagram, no telemetry.
</p>

<!-- release-badges:start -->
<p align="center">
<a href="https://github.com/acltabontabon/draft-canvas/releases/tag/v2.0.0"><img alt="Release v2.0.0" src="https://img.shields.io/badge/release-v2.0.0-0b6e65?style=flat-square"></a>
<a href="https://github.com/acltabontabon/draft-canvas/actions/workflows/ci.yml?query=branch%3Amain"><img alt="CI status on main" src="https://img.shields.io/github/actions/workflow/status/acltabontabon/draft-canvas/ci.yml?branch=main&label=CI&color=0b6e65&style=flat-square"></a>
<a href="https://github.com/acltabontabon/draft-canvas/blob/main/LICENSE"><img alt="Licence: Apache 2.0" src="https://img.shields.io/badge/license-Apache--2.0-0b6e65?style=flat-square"></a>
<a href="https://mcpobservatory.com/servers/github:acltabontabon/draft-canvas/security"><img alt="MCP Observatory risk grade" src="https://img.shields.io/badge/dynamic/xml?url=https%3A%2F%2Fmcpobservatory.com%2Fservers%2Fgithub%3Aacltabontabon%2Fdraft-canvas%2Fbadge.svg&query=substring-after%28%2F%2F*%5Blocal-name%28%29%3D%27title%27%5D%2C+%27%3A+%27%29&label=mcp+risk&color=0b6e65&style=flat-square"></a>
</p>
<!-- release-badges:end -->

<img width="100%" alt="Draft Canvas in action: a few shapes drawn and connected, a folder of source connected and what it holds added to the diagram, a change in the source reviewed and applied, a shape opened to see inside it, what a shape reaches lit up, and a flow presented step by step." src="docs/media/demo.gif">

<p align="center">
<a href="https://app.draftcanvas.dev/"><b>Open in your browser</b></a> ·
<a href="https://github.com/acltabontabon/draft-canvas/releases/latest"><b>Download for macOS and Windows</b></a> ·
<a href="https://draftcanvas.dev/docs/"><b>Read the guides</b></a>
</p>

## Freeform by nature

Open a **Quick Draft** and draw the way you would on a whiteboard. Shapes are drawn as what they
are (a Service, a Queue, a Data Store), connectors say what they mean, and `Tab` accepts the shape
suggested next. [Shapes and connectors](docs/guides/shapes-and-connectors.md)

## Grounded by choice

**Connect a source…** reads a folder on your own computer and draws what you tick, each shape
citing the file and line it came from. When the source changes, the diagram says so, and you
decide what to apply. Nothing is run and nothing is sent.
[Connected sources](docs/guides/connected-sources.md)

## Aware by default

Go inside any shape, from system context to containers to components. **Checks** say what the
drawing leaves unfinished, **Outage** takes a shape or a whole zone down and shows what stands in,
and **Present** tells a flow one step at a time, inside and out.
[System levels](docs/guides/depth.md) · [Outage](docs/guides/outage.md) ·
[Flows and presenting](docs/guides/flows-and-presentation.md)

## Yours, all the way down

Diagrams and their history stay on your device. Live sessions run end-to-end encrypted, through a
relay you can run yourself. Your own coding agent works only in the folders you allow, and every
change it makes is yours to review. [Privacy and security](docs/reference/privacy.md)

## Get it

- **Web:** [app.draftcanvas.dev](https://app.draftcanvas.dev/). Nothing to install.
- **Desktop:** [download for macOS or Windows](https://github.com/acltabontabon/draft-canvas/releases/latest),
  for project folders and coding agents, or install it with Homebrew:

  ```bash
  brew install --cask acltabontabon/tap/draft-canvas
  ```

- **Self-host:** the editor is a static site with no backend. See
  [Self-hosting](docs/guides/self-hosting.md) and [Run your own relay](docs/guides/relay.md).

New here? **Try an example** on Home, then follow [Getting started](docs/guides/getting-started.md).
Coming from 1.x? Your diagrams open as they were; see [Desktop app](docs/guides/desktop.md) and
[Saving and sharing](docs/guides/saving-and-sharing.md#what-20-no-longer-has).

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

- [Guides and reference](docs/index.md), also at [draftcanvas.dev/docs](https://draftcanvas.dev/docs/).
- [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks and the
  [engineering reference](CONTRIBUTING.md#reference): architecture, the file format, the agent tools
  and the relay protocol.
- Report security issues privately, as described in [SECURITY.md](SECURITY.md). Ideas and feedback
  go to [issues](https://github.com/acltabontabon/draft-canvas/issues/new/choose).

Draft Canvas is licensed under [Apache 2.0](LICENSE).
