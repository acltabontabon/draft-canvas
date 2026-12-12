<h1 align="center"><img src="www/public/favicon.svg" width="40" height="40" alt="" align="absmiddle">&nbsp;Draft Canvas</h1>

<p align="center">
<img width="100%" alt="Draft Canvas 2.0. Beyond boxes and arrows. Draw architecture. Understand systems. Beside it, an ordering domain across two zones: the primary orders-db is down and the Orders API carries on by its standby. Below that, a Sources panel with one change to review, and the Orders API opened to its components." src="docs/media/banner.png">
</p>

<!-- release-badges:start -->
<p align="center">
<a href="https://github.com/acltabontabon/draft-canvas/releases/tag/v2.0.0"><img alt="Release v2.0.0" src="https://img.shields.io/badge/release-v2.0.0-0b6e65?style=flat-square"></a>
<a href="https://github.com/acltabontabon/draft-canvas/actions/workflows/ci.yml?query=branch%3Amain"><img alt="CI status on main" src="https://img.shields.io/github/actions/workflow/status/acltabontabon/draft-canvas/ci.yml?branch=main&label=CI&color=0b6e65&style=flat-square"></a>
<a href="https://github.com/acltabontabon/draft-canvas/blob/main/LICENSE"><img alt="Licence: Apache 2.0" src="https://img.shields.io/badge/license-Apache--2.0-0b6e65?style=flat-square"></a>
<a href="https://mcpobservatory.com/servers/github:acltabontabon/draft-canvas/security"><img alt="MCP Observatory risk grade" src="https://img.shields.io/badge/dynamic/xml?url=https%3A%2F%2Fmcpobservatory.com%2Fservers%2Fgithub%3Aacltabontabon%2Fdraft-canvas%2Fbadge.svg&query=substring-after%28%2F%2F*%5Blocal-name%28%29%3D%27title%27%5D%2C+%27%3A+%27%29&label=mcp+risk&color=0b6e65&style=flat-square"></a>
</p>
<!-- release-badges:end -->

<p align="center">
<a href="https://app.draftcanvas.dev/"><b>Open in your browser</b></a> &nbsp;·&nbsp;
<a href="https://github.com/acltabontabon/draft-canvas/releases/latest"><b>Download for macOS and Windows</b></a> &nbsp;·&nbsp;
<a href="https://draftcanvas.dev/#film"><b>Watch the film</b></a> &nbsp;·&nbsp;
<a href="https://draftcanvas.dev/docs/"><b>Read the guides</b></a>
</p>

<p align="center">
A local-first canvas for software architecture.<br>
<b>Freeform by nature. Grounded by choice. Aware by default.</b>
</p>

<img width="100%" alt="Draft Canvas in action: a few shapes drawn and connected, a folder of source connected and what it holds added to the diagram, a change in the source reviewed and applied, a shape opened to see inside it, what a shape reaches lit up, and a flow presented step by step." src="docs/media/demo.gif">

<table>
<tr>
<td width="33%" valign="top">
<code>01</code>&nbsp; <b><a href="docs/guides/shapes-and-connectors.md">Richer architectural vocabulary</a></b><br>
Services, queues, stores, schemas, policies, packages and linked junctions, each drawn as what it is.
</td>
<td width="33%" valign="top">
<code>02</code>&nbsp; <b><a href="docs/guides/connected-sources.md">Source-aware architecture</a></b><br>
Connect a folder of code, trace each shape to the file it came from, and review what drifted.
</td>
<td width="33%" valign="top">
<code>03</code>&nbsp; <b><a href="docs/guides/depth.md">One architecture, many views</a></b><br>
Go inside any part and present it step by step. A part drawn in several views stays in sync.
</td>
</tr>
<tr>
<td width="33%" valign="top">
<code>04</code>&nbsp; <b><a href="docs/guides/outage.md">Failure and impact analysis</a></b><br>
Take a part or a whole zone down and see what stands in, what breaks and what the drawing leaves open.
</td>
<td width="33%" valign="top">
<code>05</code>&nbsp; <b><a href="docs/guides/connect-an-ai-agent.md">Bring your own agent</a></b><br>
Claude Code, Codex, Cursor or any MCP client draws and refines diagrams in the folders you allow.
</td>
<td width="33%" valign="top">
<code>06</code>&nbsp; <b><a href="docs/guides/relay.md">Bring your own relay</a></b><br>
Live sessions, end-to-end encrypted, through a relay you or your team runs.
</td>
</tr>
</table>

## Get it

| | |
|---|---|
| **Web** | [app.draftcanvas.dev](https://app.draftcanvas.dev/). Nothing to install. |
| **macOS and Windows** | [Download the desktop app](https://github.com/acltabontabon/draft-canvas/releases/latest), for project folders and coding agents. |
| **Homebrew** | `brew install --cask acltabontabon/tap/draft-canvas` |
| **Self-host** | A static site with no backend: [Self-hosting](docs/guides/self-hosting.md) and [Run your own relay](docs/guides/relay.md). |

New here? **Try an example** on Home, then follow [Getting started](docs/guides/getting-started.md).
Coming from 1.x? Your diagrams open as they were; see
[What 2.0 no longer has](docs/guides/saving-and-sharing.md#what-20-no-longer-has).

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

<p align="center"><sub>Open source under <a href="LICENSE">Apache 2.0</a> · No accounts · No telemetry</sub></p>
