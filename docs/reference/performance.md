# Performance

How to measure Draft Canvas's speed and memory, and the budgets a release must meet. Every benchmark
runs in Chromium against the production build.

| Command | Measures |
| --- | --- |
| `npm run perf` / `perf:stress` | Load time, JS heap and a 40-step drag on real starter-based diagrams; `perf:stress` adds a larger workload |
| `npm run perf:interaction` | Frame times and input latency while panning, zooming, dragging, connecting and presenting |
| `npm run perf:lifecycle` | Opening, exporting, a 100-diagram Library, and memory over long sessions |
| `npm run perf:library` | The Library's index and search on a large library; see [The library](#the-library) |
| `npm run perf:living` | Reading a large connected source cold, warm and shared between diagrams (Node, no browser) |
| `npm run perf:check` | The release gate; see [Performance acceptance](#performance-acceptance) |

## Latest results

Written by `npm run perf:publish` ([Publishing results](#publishing-results)). Edit only the prose
outside the markers.

These were measured on `develop/2.x` on 10 December 2026, before 2.0 was released: the version the
tables name is the last one released. **Opening** is timed in a browser profile that has never run
Draft Canvas, so it includes a first visit's start-up: Home took about 0.2 s to appear on a first
visit of this build and about 0.1 s on every visit after it. With the app already open, the small
diagram opened in about 0.25 s.

<!-- performance-results:start -->
### At rest

On a typical architecture diagram (~90 nodes — services, databases, queues, boundaries), Draft Canvas loads in about 313 ms and settles at about 25 MiB of memory. A larger, more detailed diagram (~225 nodes) loads in about 429 ms and uses about 42 MiB.

| Diagram | Size | Load time | Memory (JS heap) | 40-step drag |
|---|---|---|---|---|
| Typical | 90 nodes / 73 connections | 313 ms | 25 MiB | 698 ms |
| Large | 225 nodes / 182 connections | 429 ms | 42 MiB | 678 ms |

Measured against the production build in Chromium, on real architecture diagrams (not synthetic shapes) built from Draft Canvas's own starter catalog. These are reference-machine numbers, not a guarantee for every device. The drag column is how long a scripted 40-step drag takes end to end — one step per frame at 60 Hz, so it is the length of the gesture rather than any lag in it; how each frame fares is in the next table.

Measured on: Apple M2 Pro, macOS 27.2.0, Chromium 159.0.8154.6, Draft Canvas 1.22.1.

![JS heap vs. diagram size](../../benchmark/memory-chart.svg)

### While you work

How long a frame takes while panning, zooming, selecting and dragging in a big diagram (95th percentile; 16.7 ms is one frame at 60 Hz), and the longest freeze after dropping a shape, drawing a connector or renaming one:

| Diagram | Pan | Zoom | Select a shape | Drag | Longest freeze after an edit |
|---|---|---|---|---|---|
| Medium — 200 shapes / 300 connectors | 16.7 ms | 16.7 ms | 16.7 ms | 16.8 ms | 71 ms |
| Large — 500 shapes / 800 connectors | 16.8 ms | 16.8 ms | 66.8 ms | 16.8 ms | 171 ms |
| Stress — 1,000 shapes / 1,500 connectors | 50.1 ms | 16.8 ms | 133.4 ms | 66.6 ms | 344 ms |

These diagrams are generated, deliberately dense ones: boundaries nested three deep, connectors that cross boundaries and each other, notes and code on shapes and connectors, and shapes with a room inside. Measured with real mouse input against the production build (new headless Chromium 159.0.8154.6, 1600×1000 @1x, 3 runs each).

### While you present

How long a frame takes going into a presentation, from one step to the next, and coming back out to the editor (95th percentile), and the longest freeze in any of the three:

| Diagram | Start presenting | Step to step | Leave | Longest freeze |
|---|---|---|---|---|
| Medium — 200 shapes / 300 connectors | 116.6 ms | 50.0 ms | 83.3 ms | 190 ms |
| Large — 500 shapes / 800 connectors | 366.7 ms | 66.7 ms | 216.7 ms | 459 ms |
| Stress — 1,000 shapes / 1,500 connectors | 716.6 ms | 150.1 ms | 1083.3 ms | 938 ms |

Measured on the same generated diagrams, presenting each one's first flow with the camera moving as it does for a presenter and every step left to come to rest.

### Opening one, and working for a long time

How long a diagram takes to appear after you choose it, the longest stretch the page cannot respond in that time, and what exporting it costs (SVG / PNG):

| Diagram | Opens in | Longest freeze while opening | Export |
|---|---|---|---|
| Small — 50 shapes / 75 connectors | 409 ms | 121 ms | – |
| Medium — 200 shapes / 300 connectors | 664 ms | 352 ms | 99 ms / 819 ms |
| Large — 500 shapes / 800 connectors | 1.3 s | 864 ms | 201 ms / 1.8 s |
| Stress — 1,000 shapes / 1,500 connectors | 2.4 s | 1.5 s | 413 ms / 2.0 s |

100 saved diagrams show up in the library in 329 ms. Switching between diagrams 25 times grew the JS heap by 1.7 MiB in total, and left no DOM nodes or listeners behind. Dragging a shape out and back 150 times on the large diagram — enough to fill the undo history — took the heap from 124 MiB to 124 MiB, where it stopped growing.

<!-- performance-results:end -->

## Performance acceptance

The supported workload is 200 shapes and 300 connectors, with nested boundaries, rooms, notes and
attachments. It is a regression target, not an import limit or a 60 Hz promise; larger diagrams work
but may lag.

`npm run perf:check` takes medians of three iterations after warmup. It fails on any limit in
[`benchmark/budgets.ts`](../../benchmark/budgets.ts), on an idle frame floor over 25 ms, and on any
missing, invalid or broken measurement. Tighten limits only from repeatable evidence.

The [Performance](../../.github/workflows/performance.yml) workflow runs the gate on tag pushes only,
on `ubuntu-24.04-arm` (the x64 pool varied between CPU generations), and keeps the interaction and
lifecycle reports for 14 days. Manual runs can add larger workloads and long sessions.

## Load and memory

```bash
npm run perf                 # Typical and Large, about 1–3 minutes
npm run perf:stress          # adds the Stress workload
npm run perf:save-baseline   # later runs print differences against benchmark/baseline.json
```

- Workloads (`benchmark/workloads/fixtures/`) are tiled from five starters in the frozen old catalog
  (`tests/fixtures/starters-v1/`). Regenerate them with `npm run perf:regen-fixtures` when those
  change.
- JS heap is `JSHeapUsedSize` after a forced GC: the JS heap only, not process memory.
- The drag's ~670 ms is the gesture's length at 60 Hz, not lag.
- `benchmark/baseline.json` and `benchmark/memory-chart.svg` (redrawn when a run measures two or more
  workloads) are committed on purpose. The baseline is informational: a laptop baseline does not
  compare with CI.

## Interaction

```bash
npm run perf:interaction                                          # all sizes and scenarios, ~30 min
npm run perf:interaction -- --sizes medium --scenarios drag-single,zoom-wheel
```

Fixtures come from a seeded generator (`benchmark/workloads/scale.ts`), so each size is identical
every run. The sizes are for investigation, not capacity claims. Scenarios are listed in
`benchmark/interaction/scenarios.ts`.

- 16.7 ms is the 60 Hz vsync floor, not headroom. Read it with the busy share.
- Compare runs of this harness only with each other. For a before/after comparison, use `--against`
  to measure both builds interleaved.
- Each result records the idle frame floor and flags anything over 20 ms. A laptop on low battery
  caps Chromium at 30 fps; use `--uncap-frames` when that cannot be avoided.
- `drag-commit` reports the worst frame and longest long task after the drop, when every connector is
  planned again; the drag's own percentiles never include it.
- `review-pan` and `review-drag` pan and drag while a change from a connected source is reviewed,
  with its ghosts over the diagram. Read each beside its `-off` twin (`review-pan-off`,
  `review-drag-off`): the same fixture at the same camera with the review showing **Existing**, so
  the difference is the ghosts alone. `pan-drag` is no baseline for them: the review moves the
  camera, and what a pan costs follows how many shapes are on screen. They draw the shop's overview
  beside the fixture (`benchmark/workloads/living.ts`) and bring in two readings of it through
  **Import a snapshot…**, so the records and the ghosts are the app's own.
- For `depth-enter` and `depth-exit`, look at maximum frame time and key-to-next-frame latency as well
  as p95: a room swap can stall once before an otherwise smooth animation.

| Flag | Use |
| --- | --- |
| `--dist <dir>` | Measure a build made elsewhere |
| `--against <dist> --against-label <name>` | Measure another build interleaved, scenario by scenario |
| `--compare a.json b.json` | Print two saved results side by side |
| `--profile <dir>` | CPU-profile the first measured iteration; build with `vite build --minify false` for readable names |

## Lifecycle

```bash
npm run perf:lifecycle                                    # load, export, library, both soaks
npm run perf:lifecycle -- --only load,library --sizes medium
```

Memory is judged by slope, not a snapshot: after each soak cycle the harness forces GC, samples JS
heap, DOM nodes and listeners, and fits a line. A filled cache flattens; a leak keeps climbing. The
soaks exist to catch leaks such as memoized plans that keep scratch data through closures
([AGENTS.md](../../AGENTS.md), "Canvas and performance").

When waiting, use Playwright locators, not `page.waitForSelector`: its handle pins canvases and looks
like a DOM leak.

## The relay

`relay/bench.sh` runs the [relay](../guides/relay.md) as its own process under representative
workloads and samples its memory and CPU every half second; `relay/examples/load.rs` drives it and
reports throughput and the latency each frame spends crossing the relay.

Measured on an Apple M2 Pro (10 cores) with the release build, the relay used 3.3 MiB at rest and at
most 31 MiB across every workload: 100 rooms of three people (6,034 frames a second, 5.9 MiB/s), 10
rooms of four sending 60 updates a second (4,807 frames a second), 64 KiB frames, slow consumers,
reconnect storms and a two-minute sustained run. A frame crossed it in 0.24–0.69 ms at the median
and under 2 ms at the 99th percentile in every workload. Collaborators whose connection stopped
reading held up nobody else. Running 100 rooms for 45 seconds four times in a row left it at
24.9, 25.1, 25.5 and 25.5 MiB, with no room, channel or socket held: memory the allocator keeps for
reuse, not growth. `bench.sh` raises the per-client limits, since every simulated person connects
from one address. These are one machine's numbers; run the script on yours.

## The library

`npm run perf:library` measures the library index against `LIBRARY_BUDGET` (`benchmark/budgets.ts`) on
a library seeded from the starters gallery: real diagrams with rooms, styles, connected sources,
exact copies and a few broken files. It reads every diagram as the library worker does, builds the
search index cold and from kept records, searches on an idle index and again while the worker is busy
reading, and changes one diagram. The desktop shell's half, listing and handing file text over in
batches, is `cargo test --release --lib -- --ignored library_bench --nocapture` in `src-tauri/`.

Measured on an Apple M2 Pro with 10,000 diagrams (237 MiB of files): reading every diagram took 7.2 s
in the background (2.4 ms at the 95th percentile each); a search took 17 ms at the 95th percentile on
an idle index and 25 ms from keystroke to results while the worker was reading; one changed diagram was
searchable in 2 ms. The index held 113 MiB in the worker, the page's list 1.6 MiB, and what is kept of
every diagram 44 MiB. The shell listed the 10,000 files in 97 ms cold and 73 ms warm, and handed over
their 325 MB of text in 4.1 s in 2 MB batches, at 64 MB peak memory. Handing text to the one
TypeScript extractor stays far inside the 90-second budget, so there is no second extractor in Rust.
These are one machine's numbers; run the scripts on yours.

## Publishing results

Run `npm run perf`, plus `perf:interaction` and `perf:lifecycle` for their sections, then
`npm run perf:publish`. It rewrites only the region between the `performance-results` markers and
fails if they are missing.
