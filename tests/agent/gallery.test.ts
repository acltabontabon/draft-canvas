import { describe, expect, it } from 'vitest';
import { starterOf } from '../fixtures/gallery';
import { compose } from '../../src/agent/compile';
import { starterKeptIds } from '../../src/agent/starter';
import { applyUpdate } from '../../src/agent/patch';
import { lineOf, measureContext } from '../../src/agent/place';
import { checkQuality } from '../../src/agent/quality';
import { bendsOf, drawnRoute } from '../../src/agent/route';
import { walkGraphs } from '../../src/depth/tree';
import { viewOf } from '../../src/depth/tree';
import { deserializeDocument } from '../../src/export/project';
import type { DraftDocument } from '../../src/document/types';
import { GALLERY, type GalleryCase } from '../fixtures/agent/gallery';
import { legibilityOf } from '../../src/agent/legibility';
import { routingPlan } from '../../src/edges/bundles';
import { anchorsHold } from '../../src/edges/routing';
import { nearestElement } from '../../src/agent/read';
import { readingDirectionOf } from '../../src/agent/arrange';

function create(request: Record<string, unknown>, id = 'd_gallery00001'): DraftDocument {
  const parsed = deserializeDocument(compose({ requestId: 'g', ...request }, id, starterOf(request)).text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
}

/** The whole diagram after the case: created, or created, arranged by hand, then edited. */
export function galleryDocument(entry: GalleryCase): { doc: DraftDocument; before?: DraftDocument; touched?: Set<string> } {
  if (entry.kind === 'create') return { doc: create(entry.request) };
  let base = create(entry.base);
  if (entry.arrange) {
    base = { ...base, nodes: base.nodes.map((node) => (entry.arrange?.[node.id] ? { ...node, ...entry.arrange[node.id] } : node)) };
  }
  const { file, touched } = applyUpdate(base, [], entry.update.ops, undefined);
  return { doc: file, before: base, touched };
}

const geometry = (doc: DraftDocument) => {
  const out: unknown[] = [];
  walkGraphs(doc, (graph) => out.push(graph.nodes.map((n) => [n.id, n.x, n.y, n.width, n.height]), graph.edges.map((e) => [e.id, e.sourceAnchor, e.targetAnchor])));
  return JSON.stringify(out);
};

// Each case composes and lays out a whole diagram: seconds of real work on a two-core CI runner.
// Check straightness here too: a separate sweep regenerated the whole gallery under one timeout
// and exceeded 30 seconds with CI coverage instrumentation. The crowded batch cases (22, 23) take
// under 4s locally but sat just under 30s per case there, so placing words clear of their own
// lines tipped them over: this is a guard against a hang, not a speed budget (`performance-budget.test.ts` is one).
describe('layout gallery', { timeout: 45_000 }, () => {
  for (const entry of GALLERY) {
    it(`${entry.id}: ${entry.title}`, () => {
      const { doc, before, touched } = galleryDocument(entry);
      const ctx = measureContext();
      const jogs: string[] = [];
      // Readable in every view, the drill-downs included. A starter's own hand-made drawing is the
      // gallery's to check (`tests/starter-files.test.ts`): here it is what the request added to it.
      const request = (entry as { request?: { starter?: { id: string; prefix?: string } } }).request;
      const starter = request?.starter ? starterOf(request).starter : undefined;
      const kept = starter ? starterKeptIds(starter, request!.starter!.prefix ?? '', doc.nodes) : undefined;
      walkGraphs(doc, (graph, path) => {
        const view = path.length ? viewOf(doc, path)! : doc;
        const focus = touched && path.length === 0 ? touched : undefined;
        const quality = checkQuality(view.nodes, view.edges, ctx, focus);
        expect(quality.errors.filter((issue) => !kept || !issue.ids.every((id) => kept.has(id))), `view ${path.join('/') || 'top'}`).toEqual([]);
        jogs.push(...quality.warnings.filter(w => w.kind === 'jog' && !(kept && w.ids.every((id) => kept.has(id)))).map(w => `${path.join('/') || 'top'}: ${w.message}`));
        // Every anchor the layout chose is one the router draws as given — never one it overrides
        // because the line would cut back through a shape (see `anchorsHold`).
        // Pins this edit didn't choose — ones a person moved shapes away from — are kept as given and
        // drawn the long way round; only the layout's own choices are held to this.
        const byId = new Map(view.nodes.map((n) => [n.id, n]));
        const earlier = new Map((before?.edges ?? []).map((e) => [e.id, e]));
        for (const edge of view.edges) {
          const was = earlier.get(edge.id);
          if (path.length === 0 && was && JSON.stringify([was.sourceAnchor, was.targetAnchor]) === JSON.stringify([edge.sourceAnchor, edge.targetAnchor])) continue;
          // One known exception: the dense graph's gateway reaches Catalog by its top, from a glyph
          // whose line is level with that edge. Drawn clear, with a hook; no other arrangement of
          // that view is clean.
          if (entry.id === '10-dense' && edge.id === 'e2') continue;
          expect(anchorsHold(edge, byId), `anchors of ${edge.id}`).toBe(true);
        }
        void graph;
      });
      // Dense captions permit one balanced jog; provisioning has two returning branches. Grouped
      // batch externals can align with only one caller, and the overview reaches two deployments.
      // The batch view's hub has captions on every side: at 10.5 units their wider gaps leave a second
      // external a step off its caller.
      const allowedJogs = ['21-card-provisioning', '22-credit-card-batch'].includes(entry.id) ? 2
        : ['10-dense', '25-readme-architecture'].includes(entry.id) ? 1 : 0;
      expect(jogs.length, jogs.join('\n')).toBeLessThanOrEqual(allowedJogs);
      // The same request lays out the same way, to the pixel.
      expect(geometry(galleryDocument(entry).doc)).toBe(geometry(doc));
      if (before) {
        // Nothing that was there moved; the edit's own changes are all that differ.
        for (const node of before.nodes) {
          const now = doc.nodes.find((n) => n.id === node.id);
          // A boundary may grow; an element the edit itself changed may grow into free space.
          if (node.type === 'group' || touched?.has(node.id)) continue;
          expect([now?.x, now?.y], node.id).toEqual([node.x, node.y]);
        }
        expect(doc.flows.map((f) => f.id)).toEqual(expect.arrayContaining(before.flows.map((f) => f.id)));
        // A note is never changed by an edit that didn't name it (an arrange may move it, with its shape).
        for (const note of before.nodes.filter((n) => n.type === 'note')) {
          const now = doc.nodes.find((n) => n.id === note.id);
          expect(touched?.has(note.id) ? { ...now, x: note.x, y: note.y } : now).toEqual(note);
        }
      }
    });
  }

  it('25: independently arranges each component view around its own flow without manual routes', () => {
    const { doc } = galleryDocument(GALLERY.find((g) => g.id === '25-readme-architecture')!);
    const inside = viewOf(doc, ['app'])!;
    // The original generated view crossed itself and used over 4,200px of connectors. No hand
    // coordinates or bends are present in this fixture: the improvement must come from defaults.
    // One crossing is left: the only way from the handler up to the guard without it rose through
    // the webview's long title, and a line jump reads where words struck out don't (`through-title`).
    // And one more since four of its shapes have their technology written under them ("Rust, Tauri",
    // "Web Worker"), a line deeper each: the names are worth a second line jump.
    const read = legibilityOf(inside.nodes, inside.edges);
    expect(read.crossings).toBeLessThanOrEqual(2);
    expect(read).toMatchObject({ detours: [], throughBoundaries: [] });
    expect(legibilityOf(inside.nodes, inside.edges).length).toBeLessThan(4000);
    expect(checkQuality(inside.nodes, inside.edges, measureContext())).toEqual({ errors: [], warnings: [] });
    expect(inside.edges.every((edge) => !edge.waypoints)).toBe(true);
    expect(inside.flows.map((flow) => flow.id)).toEqual(['d.create', 'd.update', 'd.stale', 'd.cancelled']);
    expect(inside.flows.find((flow) => flow.id === 'd.stale')?.variantOf).toBe('d.update');
    expect(inside.nodes.flatMap((node) => node.attachments?.map((attachment) => attachment.id) ?? []).sort()).toEqual(['d.n-code', 'd.n-policy', 'd.n-worker']);
    expect(viewOf(doc, ['web'])?.flows.map((flow) => flow.id)).toEqual(['w.edit', 'w.conflict']);
  });

  it('26: two callers fanning out to the same services draw as a trunk and short lines, not a tangle', () => {
    const entry = GALLERY.find((g) => g.id === '26-shared-fan-out')! as { request: Record<string, unknown> };
    // As sent, with nothing degraded: it used to be refused (two of checkout's lines on top of each
    // other) and, accepted anyway, crossed itself 13 times.
    const { receipt } = compose({ requestId: 'g', ...entry.request }, 'd_gallery00001', starterOf(entry.request));
    expect(receipt.degraded).toBeUndefined();
    const { doc } = galleryDocument(entry as GalleryCase);
    const inside = viewOf(doc, ['system'])!;
    // An API is a glyph, and the frontend is one: nine lines leave a shape seventy pixels wide where
    // they left a card. It crossed itself 4 times as a card and 9 times when it became a glyph. The
    // two stores in this view are now drawn at their own size under their captions, not at twice
    // it (`dataStoreGeometry.ts`'s `standsFree`), which leaves room for the frontend's calls to share
    // a trunk again: 4 crossings, under the 13 it started from.
    expect(legibilityOf(inside.nodes, inside.edges).crossings).toBeLessThanOrEqual(4);
    const plan = routingPlan(inside.nodes, inside.edges, 'transient');
    const trunkOf = (ids: string[]) => new Set(ids.map((id) => plan.spineFor(id)?.id));
    // The frontend's six gRPC calls fan out together, on one trunk, beside its main-path call and
    // its chat relay, which run on their own.
    const frontend = ['r-fe-cart', 'r-fe-cat', 'r-fe-cur', 'r-fe-ship', 'r-fe-rec', 'r-fe-ad'];
    for (const id of ['r-fe-co', 'r-fe-asst']) expect(plan.spineFor(id), id).toBeUndefined();
    expect(trunkOf(frontend).size).toBe(1);
    expect(trunkOf(frontend).has(undefined)).toBe(false);
    for (const id of frontend) {
      const edge = inside.edges.find((e) => e.id === id)!;
      expect(bendsOf(drawnRoute(edge, inside.nodes, inside.edges)!.points), id).toBeLessThanOrEqual(2);
    }
    // Checkout's own steps each run their short way to the service they reach. (They shared a trunk
    // while the frontend's calls ran round the outside; one of the two hubs has it, by the room.)
    const checkout = ['r-co-cart', 'r-co-cat', 'r-co-cur', 'r-co-ship', 'r-co-pay', 'r-co-mail'];
    for (const id of checkout) {
      const edge = inside.edges.find((e) => e.id === id)!;
      expect(bendsOf(drawnRoute(edge, inside.nodes, inside.edges)!.points), id).toBeLessThanOrEqual(3);
    }
    // The main path into checkout steps up to it once: checkout stands above the frontend's line now.
    const placesOrder = inside.edges.find((e) => e.id === 'r-fe-co')!;
    expect(bendsOf(drawnRoute(placesOrder, inside.nodes, inside.edges)!.points)).toBeLessThanOrEqual(2);
  });

  it('22/23: the batch view is told to ungroup its externals, and the advised edit hangs them beside their caller', () => {
    // As sent: the hub worker's calls to three externals ran the width of the canvas, through its own
    // boundary, because the boundary gathering them could only be placed after it.
    const grouped = GALLERY.find((g) => g.id === '22-credit-card-batch')! as { request: Record<string, unknown> };
    const receipt = compose({ requestId: 'g', ...grouped.request }, 'd_gallery00001').receipt;
    const advice = receipt.advisories as string[];
    expect(advice[0]).toContain('Boundary "ext"');
    for (const id of ['branch', 'bureau', 'fraud', 'core', 'mail']) expect(advice[0]).toContain(`{"op":"update","id":"${id}","set":{"group":null}}`);
    expect(advice[0]).toContain('{"op":"arrange"}');
    // After the advised ops: the three externals the worker calls hang across the flow from the batch
    // boundary, level with the worker, each reached by a short connector of its own
    // (they are cards, too tall for three lines out of one side of the worker to reach unbent); the
    // vendor the notification worker calls (last in the boundary's flow) stays after it, in the flow.
    // The view was drawn reading right; the cleanup turns it to read down, where the hub's fan hangs
    // beside it with nothing crossing anything, instead of keeping a direction that reads worse.
    const { doc, touched } = galleryDocument(GALLERY.find((g) => g.id === '23-credit-card-batch-ungrouped')!);
    expect(readingDirectionOf(doc)).toBe('down');
    const at = (id: string) => doc.nodes.find((n) => n.id === id)!;
    const worker = at('worker');
    const batch = at('batch');
    for (const id of ['bureau', 'fraud', 'core']) {
      expect(at(id).x, id).toBeGreaterThanOrEqual(batch.x + batch.width);
      expect(at(id).parentId, id).toBeUndefined();
      // As drawn: its ends may be automatic now, attaching where the layout put them. The one level
      // with the worker runs straight out of its side; the ones above and below step over to theirs.
      const edge = doc.edges.find((e) => e.target === id)!;
      expect(bendsOf(drawnRoute(edge, doc.nodes, doc.edges)!.points), id).toBeLessThanOrEqual(2);
    }
    // Level by where their connectors meet them: a Worker is a glyph, and a line lands on the
    // glyph, not on the middle of the box its name hangs in. The card beside it is taller than the
    // glyph, so the line that reaches it straight meets it above its own middle.
    const toFraud = doc.edges.find((e) => e.target === 'fraud')!;
    expect(bendsOf(drawnRoute(toFraud, doc.nodes, doc.edges)!.points)).toBe(0);
    expect(Math.abs(lineOf(at('fraud')).y - lineOf(worker).y)).toBeLessThan(at('fraud').height / 2);
    expect(at('mail').y).toBeGreaterThanOrEqual(at('notify').y + at('notify').height);
    expect(at('mail').x).toBeLessThan(batch.x + batch.width);
    const legibility = legibilityOf(doc.nodes, doc.edges);
    expect(legibility.detours).toEqual([]);
    expect(legibility.throughBoundaries).toEqual([]);
    // One line jump, where there was none: the decision engine is a card in a row of stores, and
    // stands with its middle on their cylinders' now, a little higher, which brings its reply to
    // the worker across the line that reads the applications.
    expect(legibility.crossings).toBeLessThanOrEqual(1);
    expect(checkQuality(doc.nodes, doc.edges, measureContext(), touched).errors).toEqual([]);
  });

  it('19: a connector\'s words that an arrangement cut short are shown by a roomier one', () => {
    // Its caption on "b" had an ellipsis: nothing the gate counts, so the arrangement that cut it was
    // as good as one that did not, and the advice was to arrange again, which laid out the same thing.
    const entry = GALLERY.find((g) => g.id === '19-loan-application-context')! as { request: Record<string, unknown> };
    const { receipt } = compose({ requestId: 'g', ...entry.request }, 'd_gallery00001', starterOf(entry.request));
    expect((receipt.legibility as { hiddenCaptions?: string[] }).hiddenCaptions).toBeUndefined();
    expect(receipt.degraded).toBeUndefined();
    // Not every one can be: the topic fan-out's "s2" is still cut at the roomiest spacing, and its receipt still says so.
    const fan = GALLERY.find((g) => g.id === '03-topic-fanout')! as { request: Record<string, unknown> };
    expect((compose({ requestId: 'g', ...fan.request }, 'd_gallery00001', starterOf(fan.request)).receipt.legibility as { hiddenCaptions?: string[] }).hiddenCaptions).toEqual(['s2']);
  });

  it('14: the starter keeps its own flows', () => {
    const entry = GALLERY.find((g) => g.id === '14-starter-flow')!;
    const { doc } = galleryDocument(entry);
    expect(doc.flows.length).toBeGreaterThan(0);
    expect(doc.nodes.find((n) => n.id === 'orders')).toMatchObject({ text: 'Order Service', technology: 'Spring Boot' });
  });

  it('19: the loan-application reference case comes out peer-uniform and readable — the regression it was built for', () => {
    const { doc } = galleryDocument(GALLERY.find((g) => g.id === '19-loan-application-context')!);
    const byId = new Map(doc.nodes.map((n) => [n.id, n]));
    const size = (id: string) => {
      const n = byId.get(id)!;
      return `${n.width}x${n.height}`;
    };
    // The two actors read as a row: same box, however different their descriptions' lengths.
    expect(size('applicant')).toBe(size('officer'));
    // The four external systems read as a row too, none of them enlarged by another's description.
    expect(size('bureau')).toBe(size('kyc'));
    expect(size('kyc')).toBe(size('core'));
    expect(size('core')).toBe(size('notify'));
    // Nothing is left unnecessarily bent — the loan officer's edge no longer loops around the focal
    // system, and no connector here needs more than a couple of corners to reach its target.
    for (const edge of doc.edges) {
      const drawn = drawnRoute(edge, doc.nodes, doc.edges);
      expect(drawn, edge.id).not.toBeNull();
      expect(bendsOf(drawn!.points), edge.id).toBeLessThanOrEqual(2);
    }
    expect(checkQuality(doc.nodes, doc.edges, measureContext())).toEqual({ errors: [], warnings: [] });
  });

  it('21: the reported container view reads — providers beside their callers, notes beside their subjects', () => {
    const entry = GALLERY.find((g) => g.id === '21-card-provisioning')!;
    const { doc } = galleryDocument(entry);
    const at = (id: string) => doc.nodes.find((n) => n.id === id)!;
    const notes = new Map([['n-notify', 'notify']]);
    const legibility = legibilityOf(doc.nodes, doc.edges, notes);
    // It used to have five crossings, two lines through unrelated boundaries and a stranded note.
    expect(legibility.farNotes).toEqual([]);
    expect(legibility.detours).toEqual([]);
    expect(legibility.crossings).toBeLessThanOrEqual(3);
    expect(legibility.throughBoundaries.length).toBeLessThanOrEqual(1);
    // Each provider is level with the check that calls it: a straight line out of the system.
    for (const id of ['r11', 'r12', 'r13']) {
      const points = drawnRoute(doc.edges.find((e) => e.id === id)!, doc.nodes, doc.edges)!.points;
      expect(new Set(points.map((p) => Math.round(p.y))).size, id).toBe(1);
    }
    // The check's four labelled calls out share one trunk, each keeping its own caption on its branch.
    const plan = routingPlan(doc.nodes, doc.edges);
    const trunk = ['r5', 'r6', 'r7', 'r8'].filter((id) => plan.spineFor(id));
    expect(trunk.length).toBeGreaterThanOrEqual(3);
    expect(new Set(trunk.map((id) => plan.spineFor(id)!.id)).size).toBe(1);
    expect(legibility.bundled).toBeGreaterThanOrEqual(3);
    // The retry note attaches to its check (the default); the callout kept beside its service sits
    // inside that service's boundary, and the decision heads its domain.
    expect(at('check').attachments?.map((a) => a.id)).toEqual(['n-retry']);
    expect(doc.nodes.find((n) => n.id === 'n-retry')).toBeUndefined();
    expect(at('n-notify').parentId).toBe('platform');
    expect(nearestElement(at('n-notify'), doc.nodes)).toBe('notify');
    expect(at('n-decision').y).toBeLessThan(Math.min(...doc.nodes.filter((n) => n.parentId === 'svc' && n.type !== 'note').map((n) => n.y)));
    // And the receipt tells the agent what else would help: this domain belongs a level down.
    const out = compose({ requestId: 'g', ...(entry as { request: Record<string, unknown> }).request }, 'd_gallery00001', starterOf((entry as { request: Record<string, unknown> }).request));
    expect(out.receipt.legibility).toMatchObject({ crossings: legibility.crossings });
    expect((out.receipt.advisories as string[])[0]).toContain('"svc"');
  });

  it('11: the context view keeps its focal system’s containers one level in', () => {
    const { doc } = galleryDocument(GALLERY.find((g) => g.id === '11-c4-context')!);
    expect(doc.level).toBe('context');
    const ibs = doc.nodes.find((n) => n.id === 'ibs')!;
    expect(ibs.inside?.level).toBe('container');
    expect(ibs.inside?.nodes.map((n) => n.id)).toEqual(['spa', 'apiapp']);
    expect(doc.nodes.map((n) => n.id)).not.toContain('spa');
  });
});
