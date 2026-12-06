# Draft Canvas 1.x files

Documents written by the 1.x line, read by `tests/migration-v1.test.ts` to show they open in 2.x
meaning what they meant. Each was copied byte for byte with `git show <ref>:<path>`; do not
regenerate or reformat them.

| File | Ref | Path | Format | Covers |
| --- | --- | --- | --- | --- |
| `v1.5.0-typical.draftcanvas` | `v1.5.0` | `benchmark/workloads/fixtures/typical.draftcanvas.json` | v10 | the oldest: shapes, boundaries, text, flows, attachments |
| `v1.9.0-payments-empty.draftcanvas` | `v1.9.0` | `vscode-extension/test/smoke/workspace/docs/architecture/payments.draftcanvas` | v11 | an empty diagram |
| `v1.12.0-typical.draftcanvas` | `v1.12.0` | `benchmark/workloads/fixtures/typical.draftcanvas.json` | v18 | many flows and attachments, an empty open-point list |
| `v1.15.0-online-shop-desktop.draftcanvas` | `v1.15.0` | `tests/fixtures/agent/online-shop.desktop.draftcanvas` | v15 | a desktop file with a C4 level |
| `main-online-store.draftcanvas` | `main` (1.22.1) | `docs/media/guides/docs-example/online-store.draftcanvas` | v23 | rooms two levels deep |
| `main-shopify-inventory.draftcanvas` | `main` (1.22.1) | `www/examples/shopify-inventory.draftcanvas` | v25 | bends, attachments |
| `main-saga-choreography.draftcanvas` | `main` (1.22.1) | `e2e/fixtures/starters/starters/patterns/saga-choreography/saga-choreography.draftcanvas` | v25 | flows with many steps |
| `main-bff.draftcanvas` | `main` (1.22.1) | `tests/fixtures/starters/starters/architectures/bff/bff.draftcanvas` | v34 | a room, linked Junctions, bends |
| `main-food-delivery.draftcanvas` | `main` (1.22.1) | `tests/fixtures/starters/starters/examples/food-delivery/food-delivery.draftcanvas` | v34 | rooms, linked Junctions, sketches, an open point, sequence |
| `main-ride-hailing.draftcanvas` | `main` (1.22.1) | `tests/fixtures/starters/starters/examples/ride-hailing/ride-hailing.draftcanvas` | v34 | two open points, sketches, rooms |
| `main-order-processing-styled.draftcanvas` | `main` (1.22.1) | composed, see below | v34 | a diagram with its own style |
| `main-smart-ink.draftcanvas` | `main` (1.22.1) | written by the 1.x editor, see below | v34 | shapes and connectors Smart Ink made from drawings, sketches and highlights it left, a room |

No 1.x file in the repository carries a `style`, so `main-order-processing-styled.draftcanvas` is
composed from two 1.x files on `main`: the document
`tests/fixtures/starters/starters/examples/order-processing/order-processing.draftcanvas` with its
root `style` set to the `style` of `tests/fixtures/starters/styles/professional/professional.draftstyle`,
written with two-space JSON. Both pieces are unchanged.

No 1.x file in the repository holds a Smart Ink conversion either, and 2.x has no Smart Ink to make
one with (it was removed in 2.0), so `main-smart-ink.draftcanvas` was written once by the 1.x
editor's own code at `main` (1.22.1): strokes kept through `editorStore.drawInk`, read by
`canvas/inkSession.ts` (`smartStrokeKept`, `flushSmartInk`, `chooseSuggestion`), and saved with
1.x's `serializeDocument`. Smart Ink made a Service (first read as a Component, then chosen as a
Service), a Component from four strokes, a Data Store from a cylinder, a Boundary round two
services, a directed connector from an arrow, a plain one from a line, and one that keeps a
hand-drawn path as its bends. It left a scribble and a circle round a shape as ink; a rough box,
an arrow, an underline and two highlights were drawn with plain Sketch; and the Service has a room
with a part, a stroke and a highlight. `tests/ink/smart-ink-removed.test.ts` and `e2e/sketch.spec.ts`
read it as well.
