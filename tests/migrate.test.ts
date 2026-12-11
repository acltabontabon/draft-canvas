import { describe, expect, it } from 'vitest';
import { parseDocument } from '../src/document/validate';
import { CURRENT_VERSION, DRAFT_FORMAT } from '../src/document/types';
import { anchorPoint, chooseSides, rectOf } from '../src/edges/routing';
import { migrateToCurrent } from '../src/document/migrate';
import { anchorBandOf } from '../src/document/queueGeometry';
// Counts the lines of the words under a glyph as they are drawn, as the app does (`setWordsMeasure`):
// without it every count is rounded up, and a store's box that holds its glyph at the scale it was
// sized under reads as too small for it (`dataStoreGeometry.ts`'s `standsFree`).
import '../src/nodes/describe';

/**
 * The v2→v3 migration: existing documents have no concept of a connector
 * anchor at all, since it didn't exist yet. Backfilling one from the
 * nearest-side heuristic that already ran live keeps a migrated document's
 * on-screen appearance byte-identical to before migration, and — per the
 * document's own single-source-of-truth version gate — computes it exactly
 * once rather than re-deriving it on every future load.
 */
describe('v2 to v3 migration: connector anchors', () => {
  function v2Fixture(edgeOverrides: Record<string, unknown> = {}) {
    return {
      format: DRAFT_FORMAT,
      version: 2,
      metadata: { id: 'd1', title: 'Legacy', createdAt: 0, updatedAt: 0 },
      nodes: [
        { id: 'a', type: 'service', x: 0, y: 0, width: 120, height: 60 },
        { id: 'b', type: 'database', x: 400, y: 0, width: 120, height: 60 },
      ],
      edges: [{ id: 'e1', source: 'a', target: 'b', directed: true, routing: 'smoothstep', ...edgeOverrides }],
      flows: [],
    };
  }

  it('migrates all the way to the current version, not just to v3', () => {
    const result = parseDocument(JSON.stringify(v2Fixture()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.version).toBe(CURRENT_VERSION);
  });

  it('backfills an anchor matching the live chooseSides heuristic for the same geometry', () => {
    const result = parseDocument(JSON.stringify(v2Fixture()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const edge = result.document.edges[0]!;
    const expected = chooseSides(
      { x: 0, y: 0, width: 120, height: 60 },
      { x: 400, y: 0, width: 120, height: 60 },
    );
    expect(edge.sourceAnchor).toEqual({ side: expected.source, offset: 0.5 });
    expect(edge.targetAnchor).toEqual({ side: expected.target, offset: 0.5 });
  });

  it('backfills correctly for a vertically-stacked pair too', () => {
    const raw = v2Fixture();
    raw.nodes = [
      { id: 'a', type: 'service', x: 0, y: 0, width: 120, height: 60 },
      { id: 'b', type: 'database', x: 0, y: 400, width: 120, height: 60 },
    ];
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.edges[0]!.sourceAnchor).toEqual({ side: 'bottom', offset: 0.5 });
    expect(result.document.edges[0]!.targetAnchor).toEqual({ side: 'top', offset: 0.5 });
  });

  it('leaves a dangling edge alone rather than crashing — validation drops it as it always has', () => {
    const raw = v2Fixture({ target: 'missing-node' });
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.edges).toHaveLength(0);
  });

  it('is idempotent: a v3 document with anchors already set is not touched', () => {
    const raw = {
      format: DRAFT_FORMAT,
      version: CURRENT_VERSION,
      metadata: { id: 'd1', title: 'Current', createdAt: 0, updatedAt: 0 },
      nodes: [
        { id: 'a', type: 'service', x: 0, y: 0, width: 120, height: 60 },
        { id: 'b', type: 'database', x: 400, y: 0, width: 120, height: 60 },
      ],
      edges: [
        {
          id: 'e1',
          source: 'a',
          target: 'b',
          directed: true,
          routing: 'smoothstep',
          // Deliberately the opposite of what chooseSides would pick, to
          // prove a real v3 file's explicit anchor is preserved verbatim,
          // not silently re-derived on every load.
          sourceAnchor: { side: 'top', offset: 0.3 },
          targetAnchor: { side: 'bottom', offset: 0.7 },
        },
      ],
      flows: [],
    };
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.edges[0]!.sourceAnchor).toEqual({ side: 'top', offset: 0.3 });
    expect(result.document.edges[0]!.targetAnchor).toEqual({ side: 'bottom', offset: 0.7 });
  });

  it('reports the migration as a repair, so the UI can tell the user what happened', () => {
    const result = parseDocument(JSON.stringify(v2Fixture()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.repairs.some((r) => r.toLowerCase().includes('upgraded'))).toBe(true);
  });

  it('a v1 document with legacy sequence numbers migrates through v2 and gets anchors too', () => {
    const raw = {
      format: DRAFT_FORMAT,
      version: 1,
      metadata: { id: 'd1', title: 'Very old', createdAt: 0, updatedAt: 0 },
      nodes: [
        { id: 'a', type: 'note', x: 0, y: 0, width: 100, height: 60 },
        { id: 'b', type: 'note', x: 300, y: 0, width: 100, height: 60 },
      ],
      edges: [{ id: 'e1', source: 'a', target: 'b', sequence: 1 }],
    };
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.version).toBe(CURRENT_VERSION);
    expect(result.document.edges[0]!.sourceAnchor).toBeDefined();
    expect(result.document.edges[0]!.targetAnchor).toBeDefined();
  });
});

/**
 * An *absent* `version` is read as the oldest format and migrated from the start (hand-written and
 * very early files carry none). A version that is present but unreadable is refused: guessing v1
 * would run the v1 chain over a possibly current-shaped file, escaping its Markdown text and
 * back-filling fields, with the "Upgraded" repair note hidden from the person.
 */
describe('corrupted or nonsensical version fields', () => {
  /** Same v1-shaped fixture as the legacy-sequence test above, with the version under test. */
  function legacyFixture(version: unknown, present = true) {
    return {
      format: DRAFT_FORMAT,
      ...(present ? { version } : {}),
      metadata: { id: 'd1', title: 'Very old', createdAt: 0, updatedAt: 0 },
      nodes: [
        { id: 'a', type: 'note', x: 0, y: 0, width: 100, height: 60, text: '**bold** a_b' },
        { id: 'b', type: 'note', x: 300, y: 0, width: 100, height: 60 },
      ],
      edges: [{ id: 'e1', source: 'a', target: 'b', sequence: 1 }],
    };
  }

  // Passed as objects, not JSON strings: `JSON.stringify` would turn `NaN` into `null` first.
  it.each([
    ['string "23"', '23'],
    ['fractional 23.5', 23.5],
    ['null', null],
    ['NaN', Number.NaN],
    ['zero', 0],
    ['negative', -3],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['boolean', true],
  ])('refuses a %s version instead of running the migration chain', (_label, version) => {
    const result = parseDocument(legacyFixture(version));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/unreadable document format version/);
    expect(() => migrateToCurrent(legacyFixture(version))).toThrow(/unreadable document format version/);
  });

  it('does not escape the text of a current-shaped document whose version is unreadable', () => {
    const current = {
      ...legacyFixture('23'),
      edges: [],
    };
    expect(parseDocument(current).ok).toBe(false);
    // The same document with a readable current version keeps its Markdown untouched.
    const ok = parseDocument({ ...current, version: CURRENT_VERSION });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.document.nodes[0]).toMatchObject({ text: '**bold** a_b' });
  });

  it('still migrates a version-less legacy file from v1', () => {
    const result = parseDocument(legacyFixture(undefined, false));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.version).toBe(CURRENT_VERSION);
    // Only present once the v2→v3 anchor backfill has run: proves the chain executed.
    expect(result.document.edges[0]!.sourceAnchor).toBeDefined();
    expect(result.document.edges[0]!.targetAnchor).toBeDefined();
  });
});

/**
 * The v3→v4 migration: v3 has no concept of a flow accent at all, so there is
 * nothing to backfill — the migration is a structural no-op. Its only job is
 * to exist as an explicit `MIGRATIONS` entry so the version funnel does not
 * throw "missing migration" for a v3 document, and so a v3 flow keeps loading
 * with no accent, rendering exactly as it always did.
 */
describe('v3 to v4 migration: flow accent', () => {
  function v3Fixture(flowOverrides: Record<string, unknown> = {}) {
    return {
      format: DRAFT_FORMAT,
      version: 3,
      metadata: { id: 'd1', title: 'Legacy', createdAt: 0, updatedAt: 0 },
      nodes: [
        { id: 'a', type: 'service', x: 0, y: 0, width: 120, height: 60 },
        { id: 'b', type: 'database', x: 400, y: 0, width: 120, height: 60 },
      ],
      edges: [
        {
          id: 'e1',
          source: 'a',
          target: 'b',
          directed: true,
          routing: 'smoothstep',
          sourceAnchor: { side: 'right', offset: 0.5 },
          targetAnchor: { side: 'left', offset: 0.5 },
        },
      ],
      flows: [{ id: 'f1', title: 'Checkout', steps: [{ id: 's1', edgeId: 'e1' }], ...flowOverrides }],
    };
  }

  it('migrates a v3 flow to the current version, unchanged except for version and a missing accent', () => {
    const result = parseDocument(JSON.stringify(v3Fixture()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.version).toBe(CURRENT_VERSION);
    expect(result.document.flows).toHaveLength(1);
    expect(result.document.flows[0]!.title).toBe('Checkout');
    expect(result.document.flows[0]!.steps).toEqual([{ id: 's1', edgeId: 'e1' }]);
    expect(result.document.flows[0]!.accent).toBeUndefined();
  });

  it('accepts a valid accent on a hand-authored v3-shaped-but-v4-aware fixture', () => {
    const result = parseDocument(JSON.stringify(v3Fixture({ accent: 'violet' })));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.flows[0]!.accent).toBe('violet');
  });

  it('drops an invalid accent rather than coercing it, same discipline as node/edge accents', () => {
    const result = parseDocument(JSON.stringify(v3Fixture({ accent: 'not-a-real-colour' })));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.flows[0]!.accent).toBeUndefined();
  });
});

/**
 * The v4→v5 migration: v4 has no concept of a canvas background at all, so
 * there is nothing to backfill — a structural no-op, same shape as
 * `migrateFlowAccent`. Background images are gone since: a migrated document
 * has none.
 */
describe('v4 to v5 migration: canvas background', () => {
  function v4Fixture() {
    return {
      format: DRAFT_FORMAT,
      version: 4,
      metadata: { id: 'd1', title: 'Legacy', createdAt: 0, updatedAt: 0 },
      nodes: [{ id: 'a', type: 'service', x: 0, y: 0, width: 120, height: 60 }],
      edges: [],
      settings: { showSequence: true, grid: 'dots' },
      flows: [],
    };
  }

  it('migrates a v4 document to the current version', () => {
    const result = parseDocument(JSON.stringify(v4Fixture()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.version).toBe(CURRENT_VERSION);
    expect(result.document.settings).toEqual({ showSequence: true, grid: 'dots' });
  });
});

/**
 * The v5→v6 migration: v5 has no concept of a request/response connector at
 * all, so there is nothing to backfill — a structural no-op, same shape as
 * `migrateFlowAccent`/`migrateBackground`.
 */
describe('v5 to v6 migration: request/response connectors', () => {
  function v5Fixture(edgeOverrides: Record<string, unknown> = {}) {
    return {
      format: DRAFT_FORMAT,
      version: 5,
      metadata: { id: 'd1', title: 'Legacy', createdAt: 0, updatedAt: 0 },
      nodes: [
        { id: 'a', type: 'service', x: 0, y: 0, width: 120, height: 60 },
        { id: 'b', type: 'service', x: 400, y: 0, width: 120, height: 60 },
      ],
      edges: [
        {
          id: 'e1',
          source: 'a',
          target: 'b',
          directed: true,
          routing: 'smoothstep',
          sourceAnchor: { side: 'right', offset: 0.5 },
          targetAnchor: { side: 'left', offset: 0.5 },
          ...edgeOverrides,
        },
      ],
      settings: { showSequence: true, grid: 'dots', background: { enabled: false, fit: 'cover', dim: 0.55, blur: 0 } },
      flows: [],
    };
  }

  it('migrates a v5 document to the current version unchanged apart from version', () => {
    const result = parseDocument(JSON.stringify(v5Fixture()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.version).toBe(CURRENT_VERSION);
    expect(result.document.edges[0]!.response).toBeUndefined();
  });

  it('accepts a valid response on a hand-authored v5-shaped-but-v6-aware fixture', () => {
    const result = parseDocument(JSON.stringify(v5Fixture({ response: '200 Customer' })));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.edges[0]!.response).toBe('200 Customer');
  });

  it('drops an invalid (non-string) response rather than coercing it', () => {
    const result = parseDocument(JSON.stringify(v5Fixture({ response: 42 })));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.edges[0]!.response).toBeUndefined();
  });

  it('drops a whitespace-only response, same discipline as condition', () => {
    const result = parseDocument(JSON.stringify(v5Fixture({ response: '   ' })));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.edges[0]!.response).toBeUndefined();
  });

  it('a v1 document with legacy sequence numbers still migrates all the way to the current version', () => {
    const raw = {
      format: DRAFT_FORMAT,
      version: 1,
      metadata: { id: 'd1', title: 'Very old', createdAt: 0, updatedAt: 0 },
      nodes: [
        { id: 'a', type: 'note', x: 0, y: 0, width: 100, height: 60 },
        { id: 'b', type: 'note', x: 300, y: 0, width: 100, height: 60 },
      ],
      edges: [{ id: 'e1', source: 'a', target: 'b', sequence: 1 }],
    };
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.version).toBe(CURRENT_VERSION);
  });
});

/**
 * The v6→v7 migration: v6 still has the `card`/`rounded` node types, which v7
 * removes — there is no blank, semantics-free box primitive anymore. Existing
 * `card`/`rounded` elements (nodes, and attachments folded into a node or
 * edge) retype to `note`, the closest surviving "just hold some text"
 * primitive, keeping every other field untouched so an old diagram keeps
 * showing the same content in the same place, just under a different type.
 */
describe('v6 to v7 migration: Card and rounded removal', () => {
  function v6Fixture(overrides: { nodes?: unknown[]; edges?: unknown[] } = {}) {
    return {
      format: DRAFT_FORMAT,
      version: 6,
      metadata: { id: 'd1', title: 'Legacy', createdAt: 0, updatedAt: 0 },
      nodes: overrides.nodes ?? [],
      edges: overrides.edges ?? [],
      settings: { showSequence: true, grid: 'dots', background: { enabled: false, fit: 'cover', dim: 0.55, blur: 0 } },
      flows: [],
    };
  }

  it('retypes card and rounded nodes to note, preserving text/position/size/accent', () => {
    const raw = v6Fixture({
      nodes: [
        { id: 'a', type: 'card', x: 10, y: 20, width: 140, height: 70, text: 'Keep me', accent: 'amber' },
        { id: 'b', type: 'rounded', x: 300, y: 0, width: 120, height: 60, text: 'And me' },
      ],
    });
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.version).toBe(CURRENT_VERSION);
    const [a, b] = result.document.nodes;
    expect(a).toMatchObject({ type: 'note', x: 10, y: 20, width: 140, height: 70, text: 'Keep me', accent: 'amber' });
    expect(b).toMatchObject({ type: 'note', x: 300, y: 0, width: 120, height: 60, text: 'And me' });
  });

  it('retypes card/rounded attachments folded into a node to note', () => {
    const raw = v6Fixture({
      nodes: [
        {
          id: 'a',
          type: 'service',
          x: 0,
          y: 0,
          attachments: [{ id: 'att1', type: 'card', text: 'Attached detail' }],
        },
      ],
    });
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.nodes[0]!.attachments).toEqual([
      { id: 'att1', type: 'note', text: 'Attached detail', noteKind: 'note' },
    ]);
  });

  it('retypes card/rounded attachments folded into an edge to note', () => {
    const raw = v6Fixture({
      nodes: [
        { id: 'a', type: 'service', x: 0, y: 0 },
        { id: 'b', type: 'service', x: 300, y: 0 },
      ],
      edges: [
        {
          id: 'e1',
          source: 'a',
          target: 'b',
          directed: true,
          routing: 'smoothstep',
          attachments: [{ id: 'att1', type: 'rounded', text: 'Edge detail' }],
        },
      ],
    });
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.edges[0]!.attachments).toEqual([
      { id: 'att1', type: 'note', text: 'Edge detail', noteKind: 'note' },
    ]);
  });

  it('leaves every other node type untouched', () => {
    const raw = v6Fixture({
      nodes: [
        { id: 'a', type: 'service', x: 0, y: 0, text: 'Untouched' },
        { id: 'b', type: 'group', x: 0, y: 0, boundaryPreset: 'system' },
      ],
    });
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.nodes[0]!.type).toBe('service');
    expect(result.document.nodes[1]!.type).toBe('group');
  });
});

/**
 * The v8→v9 migration: v8 has no concept of a Project at all — same
 * structural-no-op shape as `migrateFlowAccent`/`migrateBackground`. An
 * absent `metadata.projectId` already means Unorganized.
 */
describe('v8 to v9 migration: Projects', () => {
  function v8Fixture(metaOverrides: Record<string, unknown> = {}) {
    return {
      format: DRAFT_FORMAT,
      version: 8,
      metadata: { id: 'd1', title: 'Legacy', createdAt: 0, updatedAt: 0, ...metaOverrides },
      nodes: [{ id: 'a', type: 'service', x: 0, y: 0, width: 120, height: 60 }],
      edges: [],
      settings: { showSequence: true, grid: 'dots', background: { enabled: false, fit: 'cover', dim: 0.55, blur: 0 } },
      flows: [],
    };
  }

  it('migrates a v8 document to the current version with no project assigned', () => {
    const result = parseDocument(JSON.stringify(v8Fixture()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.version).toBe(CURRENT_VERSION);
    expect(result.document.metadata.projectId).toBeUndefined();
  });

  it('accepts a valid projectId on a hand-authored v8-shaped-but-v9-aware fixture', () => {
    const result = parseDocument(JSON.stringify(v8Fixture({ projectId: 'p_abc123' })));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.metadata.projectId).toBe('p_abc123');
  });
});

describe('v10 to v11 migration: BFF Service kind removal', () => {
  function v10Fixture(overrides: { nodes?: unknown[]; edges?: unknown[] } = {}) {
    return {
      format: DRAFT_FORMAT,
      version: 10,
      metadata: { id: 'd1', title: 'Legacy', createdAt: 0, updatedAt: 0 },
      nodes: overrides.nodes ?? [],
      edges: overrides.edges ?? [],
      settings: { showSequence: true, grid: 'dots', background: { enabled: false, fit: 'cover', dim: 0.55, blur: 0 } },
      flows: [],
    };
  }

  it('retypes a bff Service to api, preserving label and other properties', () => {
    const raw = v10Fixture({
      nodes: [
        {
          id: 'a',
          type: 'service',
          serviceKind: 'bff',
          x: 10,
          y: 20,
          width: 140,
          height: 70,
          text: 'Web BFF',
          accent: 'teal',
        },
      ],
    });
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.version).toBe(CURRENT_VERSION);
    expect(result.document.nodes[0]).toMatchObject({
      type: 'service',
      serviceKind: 'api',
      text: 'Web BFF',
      accent: 'teal',
    });
    // An API has since become a glyph (v34): the card grew to hold one, around the same middle.
    const api = result.document.nodes[0]!;
    expect(api).toMatchObject({ width: 120, height: 114 });
    expect(api.x + api.width / 2).toBe(80);
    const band = anchorBandOf(api)!;
    expect(Math.abs((band.top + band.bottom) / 2 - 55)).toBeLessThanOrEqual(1);
  });

  it('leaves non-bff services and other node types untouched', () => {
    const raw = v10Fixture({
      nodes: [
        { id: 'a', type: 'service', serviceKind: 'gateway', x: 0, y: 0, text: 'Gateway' },
        { id: 'b', type: 'note', x: 0, y: 0, text: 'A note' },
      ],
    });
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.nodes[0]).toMatchObject({ type: 'service', serviceKind: 'gateway' });
    expect(result.document.nodes[1]).toMatchObject({ type: 'note' });
  });
});

/**
 * Every fixture-based test above already exercises the full v1→current chain incidentally (a gap
 * anywhere in `MIGRATIONS` would make any of them throw "Missing migration..."), but that
 * protection is implicit — tied to those fixtures continuing to exist and continuing to start from
 * v1. This test makes the actual invariant explicit and independent of fixture upkeep: every
 * version from 1 up to `CURRENT_VERSION - 1` has an entry, so bumping `CURRENT_VERSION` without
 * adding the matching migration function fails here directly, with a message that says exactly
 * which version is missing, rather than only surfacing as a fixture test failing for a less
 * obvious reason.
 */
/**
 * v11 → v12 adds `DraftNode.inside`. Nothing on disk had to change for it — a v11 node simply has
 * no inside — but the version did, so that a v11 build refuses the file by name instead of
 * quietly stripping the rooms out of it on the next save.
 */
describe('v11 to v12 migration: a shape can have an inside', () => {
  it('opens a v11 file unchanged, with no rooms invented', () => {
    const result = parseDocument(
      JSON.stringify({
        format: DRAFT_FORMAT,
        version: 11,
        metadata: { id: 'd1', title: 'Lending', createdAt: 1, updatedAt: 2 },
        nodes: [{ id: 'a', type: 'service', x: 0, y: 0, width: 160, height: 60, z: 0, text: 'Platform' }],
        edges: [],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.version).toBe(CURRENT_VERSION);
    expect(result.document.nodes[0]!.inside).toBeUndefined();
  });

  it('brings a room through the whole chain from v1', () => {
    const result = parseDocument(
      JSON.stringify({
        format: DRAFT_FORMAT,
        version: 1,
        metadata: { id: 'd1', title: 'Lending', createdAt: 1, updatedAt: 2 },
        nodes: [
          {
            id: 'a',
            type: 'service',
            x: 0,
            y: 0,
            width: 160,
            height: 60,
            z: 0,
            inside: {
              nodes: [{ id: 'b', type: 'component', x: 0, y: 0, width: 160, height: 60, z: 0, text: 'Controller' }],
              edges: [],
              flows: [],
              viewport: { x: 0, y: 0, zoom: 1 },
            },
          },
        ],
        edges: [],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.nodes[0]!.inside?.nodes[0]?.text).toBe('Controller');
  });
});

describe('v13 to v14 migration: the projects relationship removal', () => {
  function v13Fixture(edges: unknown[]) {
    return {
      format: DRAFT_FORMAT,
      version: 13,
      metadata: { id: 'd1', title: 'Legacy', createdAt: 0, updatedAt: 0 },
      nodes: [
        { id: 'w', type: 'service', serviceKind: 'worker', x: 0, y: 0, width: 160, height: 60, z: 0, text: 'Projection' },
        { id: 's', type: 'database', x: 300, y: 0, width: 148, height: 88, z: 0, text: 'Read Store' },
      ],
      edges,
      settings: { showSequence: true, grid: 'dots', background: { enabled: false, fit: 'cover', dim: 0.55, blur: 0 } },
      flows: [],
    };
  }

  it('turns a projects connector into writes, keeping how it was chosen and its label', () => {
    const raw = v13Fixture([
      { id: 'e1', source: 'w', target: 's', semantic: 'projects', semanticsOrigin: 'explicit', label: 'my own words' },
    ]);
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.version).toBe(CURRENT_VERSION);
    expect(result.document.edges[0]).toMatchObject({ semantic: 'writes', semanticsOrigin: 'explicit', label: 'my own words' });
  });

  it('leaves every other relationship as it was', () => {
    const raw = v13Fixture([
      { id: 'e1', source: 'w', target: 's', semantic: 'reads' },
      { id: 'e2', source: 's', target: 'w', semantic: 'transforms' },
    ]);
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.edges.map((edge) => edge.semantic)).toEqual(['reads', 'transforms']);
  });
});

describe('v16 to v17 migration: actions become notes', () => {
  function v16Fixture(actions: unknown[], extra: Partial<Record<string, unknown>> = {}) {
    return {
      format: DRAFT_FORMAT,
      version: 16,
      metadata: { id: 'd1', title: 'Legacy', createdAt: 0, updatedAt: 0 },
      nodes: [
        { id: 'svc', type: 'service', x: 0, y: 0, width: 160, height: 60, z: 0, text: 'Orders' },
        { id: 'db', type: 'database', x: 300, y: 100, width: 148, height: 88, z: 0, text: 'Orders DB' },
        {
          id: 'room',
          type: 'service',
          x: 600,
          y: 0,
          width: 160,
          height: 60,
          z: 0,
          text: 'Billing',
          inside: {
            nodes: [{ id: 'inner', type: 'service', x: 0, y: 0, width: 160, height: 60, z: 0, text: 'Ledger' }],
            edges: [],
            flows: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
        },
      ],
      edges: [{ id: 'e1', source: 'svc', target: 'db', semantic: 'writes' }],
      settings: { showSequence: true, grid: 'dots', background: { enabled: false, fit: 'cover', dim: 0.55, blur: 0 } },
      flows: [],
      actions,
      openPoints: [],
      ...extra,
    };
  }

  function parse(raw: unknown) {
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    return result.document;
  }

  it('turns an anchored action into a note attachment on its shape or connector, keeping done-ness', () => {
    const doc = parse(
      v16Fixture([
        { id: 'a_1', text: 'Confirm the retry budget', anchor: { kind: 'node', id: 'svc' } },
        { id: 'a_2', text: 'Index the orders table', done: true, anchor: { kind: 'edge', id: 'e1' } },
      ]),
    );
    expect(doc.version).toBe(CURRENT_VERSION);
    expect('actions' in doc).toBe(false);
    const svc = doc.nodes.find((node) => node.id === 'svc')!;
    expect(svc.attachments).toEqual([expect.objectContaining({ type: 'note', noteKind: 'note', text: 'Action: Confirm the retry budget' })]);
    expect(svc.attachments![0]!.id).not.toBe('a_1');
    const e1 = doc.edges.find((edge) => edge.id === 'e1')!;
    expect(e1.attachments).toEqual([expect.objectContaining({ type: 'note', text: 'Done: Index the orders table' })]);
    // Nothing had to fall through, so no Actions note was made.
    expect(doc.nodes.filter((node) => node.type === 'note')).toHaveLength(0);
  });

  it('resolves an anchor inside a room, the way the old panel did', () => {
    const doc = parse(v16Fixture([{ id: 'a_1', text: 'Reconcile nightly', anchor: { kind: 'node', id: 'inner' } }]));
    const room = doc.nodes.find((node) => node.id === 'room')!;
    const inner = room.inside!.nodes.find((node) => node.id === 'inner')!;
    expect(inner.attachments).toEqual([expect.objectContaining({ text: 'Action: Reconcile nightly' })]);
    expect(doc.nodes.filter((node) => node.type === 'note')).toHaveLength(0);
  });

  it('gathers unanchored, dangling and overflowing actions into one Actions note below the diagram', () => {
    const full = Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, type: 'note', text: `n${i}` }));
    const raw = v16Fixture(
      [
        { id: 'a_1', text: 'Book the review' },
        { id: 'a_2', text: 'Ask SRE about quotas', done: true, anchor: { kind: 'node', id: 'gone' } },
        { id: 'a_3', text: 'One too many', anchor: { kind: 'node', id: 'db' } },
        { id: 'a_4', text: '   ' },
      ],
    );
    (raw.nodes[1] as Record<string, unknown>).attachments = full;
    const doc = parse(raw);
    const notes = doc.nodes.filter((node) => node.type === 'note');
    expect(notes).toHaveLength(1);
    expect(notes[0]!.text).toBe('Actions\n☐ Book the review\n☑ Ask SRE about quotas\n☐ One too many');
    // Left-aligned with the diagram and just below its lowest shape (db: y 100 + h 88).
    expect(notes[0]!.x).toBe(0);
    expect(notes[0]!.y).toBe(188 + 40);
    expect(doc.nodes.find((node) => node.id === 'db')!.attachments).toHaveLength(12);
  });

  it('splits into a second note only when the text would pass the note limit', () => {
    const many = Array.from({ length: 150 }, (_, i) => ({ id: `a_${i}`, text: `${i} `.padEnd(200, 'x') }));
    const doc = parse(v16Fixture(many));
    const notes = doc.nodes.filter((node) => node.type === 'note');
    expect(notes).toHaveLength(2);
    expect(notes[0]!.text!.startsWith('Actions\n')).toBe(true);
    expect(notes[1]!.text!.startsWith('Actions\n')).toBe(true);
    expect(notes[0]!.text!.length).toBeLessThanOrEqual(20_000);
    expect(notes[1]!.y).toBeGreaterThan(notes[0]!.y);
    const lines = notes.flatMap((note) => note.text!.split('\n').slice(1));
    expect(lines).toHaveLength(150);
  });

  it('is a plain version bump for a document with no actions, and repeatable', () => {
    const doc = parse(v16Fixture([]));
    expect(doc.version).toBe(CURRENT_VERSION);
    expect(doc.nodes.filter((node) => node.type === 'note')).toHaveLength(0);
    const again = parse({ ...doc });
    expect(again.nodes).toHaveLength(doc.nodes.length);
  });
});

describe('migration chain completeness', () => {
  it('has no gap between v1 and the current version', () => {
    const { applied } = migrateToCurrent({ version: 1 });
    const expected = Array.from({ length: CURRENT_VERSION - 1 }, (_, i) => i + 1);
    expect(applied).toEqual(expected);
  });
});

describe('v17 to v18 migration: "reads / writes" becomes the relationship it was standing in for', () => {
  const edge = (id: string, semantic: string | undefined, label: string | undefined) => ({
    id,
    source: 'a',
    target: 'b',
    ...(semantic === undefined ? {} : { semantic }),
    ...(label === undefined ? {} : { label }),
  });
  const migrated = parseDocument({
    format: DRAFT_FORMAT,
    version: 17,
    metadata: { id: 'd1', title: 'Stores', createdAt: 1, updatedAt: 2 },
    nodes: [
      { id: 'a', type: 'service', x: 0, y: 0, width: 160, height: 60, z: 0 },
      { id: 'b', type: 'database', x: 300, y: 0, width: 160, height: 60, z: 0 },
    ],
    edges: [
      edge('typed', 'writes', 'reads / writes'),
      edge('spaced', 'writes', 'Reads/Writes '),
      edge('other-words', 'writes', 'writes state + outbox record'),
      edge('other-relation', 'reads', 'reads / writes'),
      edge('plain', 'writes', undefined),
    ],
    flows: [],
  });
  const edges = migrated.ok ? migrated.document.edges : [];
  const byId = (id: string) => edges.find((e) => e.id === id)!;

  it('retypes a writes connector labelled "reads / writes" and drops the label', () => {
    expect(byId('typed')).toMatchObject({ semantic: 'readsWrites' });
    expect(byId('typed').label).toBeUndefined();
  });

  it('reads the label loosely — case and spacing were never part of the meaning', () => {
    expect(byId('spaced')).toMatchObject({ semantic: 'readsWrites' });
    expect(byId('spaced').label).toBeUndefined();
  });

  it("leaves someone's own words, and any other relationship, exactly as they were", () => {
    expect(byId('other-words')).toMatchObject({ semantic: 'writes', label: 'writes state + outbox record' });
    expect(byId('other-relation')).toMatchObject({ semantic: 'reads', label: 'reads / writes' });
    expect(byId('plain')).toMatchObject({ semantic: 'writes' });
    expect(migrated.ok && migrated.document.version).toBe(CURRENT_VERSION);
  });
});

/**
 * The permanent tax `DraftNode.inside` introduced: since v12 a document is a tree of graphs, so a
 * migration that rewrites nodes, edges or flows has to reach every room, not just the top one.
 *
 * This is the thing that makes that rule enforceable rather than advisory. Rather than trusting
 * each migration to remember, it builds one old file whose rooms carry, at every depth, the exact
 * data each graph-touching migration exists to rewrite — and insists that all of it came through.
 */
describe('a migration reaches every room, not just the top one', () => {
  /** One graph carrying a v1 walkthrough, a v6 Card, a v7 reply and a v10 BFF, nested `depth` deep. */
  function graph(depth: number): Record<string, unknown> {
    const inner: Record<string, unknown> = {
      nodes: [
        { id: `bff-${depth}`, type: 'service', serviceKind: 'bff', x: 0, y: 0, width: 160, height: 60, z: 0 },
        { id: `card-${depth}`, type: 'card', x: 300, y: 0, width: 160, height: 60, z: 0, text: 'Note' },
      ],
      edges: [
        {
          id: `e-${depth}`,
          source: `bff-${depth}`,
          target: `card-${depth}`,
          sequence: 1,
          response: 'ok',
          semantic: 'projects',
        },
        // The v17 shape of "this service's database": `writes` with the words typed on top.
        { id: `rw-${depth}`, source: `card-${depth}`, target: `bff-${depth}`, semantic: 'writes', label: 'reads / writes' },
      ],
      flows: [],
      ...(depth === 0 ? {} : { viewport: { x: 0, y: 0, zoom: 1 } }),
    };
    if (depth < 3) {
      const owner: Record<string, unknown> = {
        id: `owner-${depth}`,
        type: 'service',
        x: 600,
        y: 0,
        width: 160,
        height: 60,
        z: 0,
        inside: graph(depth + 1),
      };
      (inner.nodes as unknown[]).push(owner);
    }
    return inner;
  }

  const migrated = (() => {
    const result = parseDocument(
      JSON.stringify({
        format: DRAFT_FORMAT,
        version: 1,
        metadata: { id: 'd1', title: 'Deep', createdAt: 1, updatedAt: 2 },
        ...graph(0),
      }),
    );
    if (!result.ok) throw new Error('fixture did not open');
    return result.document;
  })();

  /** The graph at each of the four levels, outermost first. */
  const levels = (() => {
    const out: { nodes: readonly { serviceKind?: string; type: string }[]; edges: readonly { hasResponse?: boolean; semantic?: string; label?: string }[]; flows: readonly unknown[] }[] = [];
    let graphAt: { nodes: readonly typeof migrated.nodes[number][]; edges: readonly typeof migrated.edges[number][]; flows: readonly unknown[] } = migrated;
    for (let depth = 0; depth < 4; depth += 1) {
      out.push(graphAt);
      const owner = graphAt.nodes.find((n) => n.id.startsWith('owner-'));
      if (!owner?.inside) break;
      graphAt = owner.inside;
    }
    return out;
  })();

  it('built a fixture four levels deep', () => {
    expect(levels).toHaveLength(4);
  });

  it.each([0, 1, 2, 3])('turns the BFF at depth %i into an API', (depth) => {
    const bff = levels[depth]!.nodes.find((n) => n.type === 'service' && 'serviceKind' in n && n.serviceKind !== undefined);
    expect(bff?.serviceKind).toBe('api');
  });

  it.each([0, 1, 2, 3])('turns the Card at depth %i into a Note', (depth) => {
    expect(levels[depth]!.nodes.some((n) => n.type === 'card')).toBe(false);
    expect(levels[depth]!.nodes.some((n) => n.type === 'note')).toBe(true);
  });

  it.each([0, 1, 2, 3])('gives the reply at depth %i its line', (depth) => {
    expect(levels[depth]!.edges[0]!.hasResponse).toBe(true);
  });

  it.each([0, 1, 2, 3])('turns the projects connector at depth %i into writes', (depth) => {
    expect(levels[depth]!.edges[0]!.semantic).toBe('writes');
  });

  it.each([0, 1, 2, 3])('turns the "reads / writes"-labelled writes connector at depth %i into readsWrites, label gone', (depth) => {
    expect(levels[depth]!.edges[1]).toMatchObject({ semantic: 'readsWrites' });
    expect(levels[depth]!.edges[1]!.label).toBeUndefined();
  });

  it.each([0, 1, 2, 3])('turns the numbered walkthrough at depth %i into a flow', (depth) => {
    expect(levels[depth]!.flows).toHaveLength(1);
  });

  /**
   * `mapGraphs` runs before validation, so it is the one place a hostile file could exhaust the
   * stack before the depth cap ever got a say.
   */
  it('does not recurse into the ground on a file nested past any sane depth', () => {
    let nested: Record<string, unknown> = { nodes: [], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } };
    for (let i = 0; i < 20_000; i += 1) {
      nested = {
        nodes: [{ id: `n${i}`, type: 'service', x: 0, y: 0, width: 160, height: 60, z: 0, inside: nested }],
        edges: [],
        flows: [],
        viewport: { x: 0, y: 0, zoom: 1 },
      };
    }
    expect(() =>
      migrateToCurrent({
        version: 1,
        metadata: { id: 'd', title: 'Deep', createdAt: 1, updatedAt: 1 },
        ...nested,
      }),
    ).not.toThrow();
  });
});

describe('v16 to v17 migration does not mutate its input', () => {
  it('leaves the raw document untouched when an action becomes an attachment', () => {
    const raw = {
      format: DRAFT_FORMAT,
      version: 16,
      metadata: { id: 'd1', title: 'T', createdAt: 0, updatedAt: 0 },
      nodes: [{ id: 'a', type: 'note', x: 0, y: 0, width: 100, height: 60 }],
      edges: [],
      actions: [{ id: 'x1', text: 'Do it', done: false, anchor: { id: 'a' } }],
    };
    const before = JSON.stringify(raw);
    const { doc } = migrateToCurrent(raw);
    expect(JSON.stringify(raw)).toBe(before);
    const nodes = doc.nodes as { attachments?: { text: string }[] }[];
    expect(nodes[0]!.attachments?.[0]?.text).toBe('Action: Do it');
  });
});

describe('v30 to v31 migration: Module, Adapter and Port become glyphs', () => {
  const v30 = (nodes: unknown[]) => ({
    format: DRAFT_FORMAT,
    version: 30,
    metadata: { id: 'd1', title: 'Legacy', createdAt: 0, updatedAt: 0 },
    nodes,
    edges: [],
    settings: { showSequence: true, grid: 'dots', background: { enabled: false, fit: 'cover', dim: 0.55, blur: 0 } },
    flows: [],
  });
  const open = (nodes: unknown[]) => {
    const result = parseDocument(JSON.stringify(v30(nodes)));
    if (!result.ok) throw new Error('did not open');
    return result.document;
  };

  it('grows each to the height its glyph and name need, with the glyph where the box was', () => {
    const doc = open([
      { id: 'p', type: 'component', componentKind: 'port', x: 100, y: 100, width: 152, height: 56, z: 0, text: 'Inbound' },
      { id: 'a', type: 'component', componentKind: 'adapter', x: 400, y: 100, width: 152, height: 56, z: 0, text: 'HTTP Adapter' },
      { id: 'm', type: 'component', componentKind: 'module', x: 700, y: 100, width: 200, height: 56, z: 0, text: 'Billing', description: 'Invoices' },
    ]);
    expect(doc.version).toBe(CURRENT_VERSION);
    const [port, adapter, module] = doc.nodes;
    expect(port).toMatchObject({ width: 120, height: 114 });
    expect(adapter!.height).toBe(114);
    // A description keeps the width its words were fitted to.
    expect(module).toMatchObject({ x: 700, width: 200, height: 143 });
    // The same centre line across, and the glyph's middle where the card's middle was (y 128).
    expect(port!.x + port!.width / 2).toBe(176);
    for (const node of [port!, adapter!]) {
      const band = anchorBandOf(node)!;
      expect(Math.abs((band.top + band.bottom) / 2 - 128)).toBeLessThanOrEqual(1);
    }
  });

  it('leaves a Generic Component, and every other shape, exactly as it was', () => {
    const before = [
      { id: 'c', type: 'component', componentKind: 'generic', x: 0, y: 0, width: 152, height: 56, z: 0, text: 'Use Cases' },
      { id: 's', type: 'service', serviceKind: 'generic', x: 300, y: 0, width: 176, height: 68, z: 0, text: 'Orders' },
    ];
    const doc = open(before);
    expect(doc.nodes.map(({ x, y, width, height }) => ({ x, y, width, height }))).toEqual(before.map(({ x, y, width, height }) => ({ x, y, width, height })));
  });

  it('reaches a Port inside a room', () => {
    const doc = open([
      {
        id: 'host', type: 'service', x: 0, y: 0, width: 176, height: 68, z: 0, text: 'Orders',
        inside: { nodes: [{ id: 'p', type: 'component', componentKind: 'port', x: 0, y: 0, width: 152, height: 56, z: 0, text: 'Port' }], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } },
      },
    ]);
    expect(doc.nodes[0]!.inside?.nodes[0]?.height).toBe(114);
  });
});

describe('v33 to v34 migration: an External system is a card again, and glyph pins stay put', () => {
  const v32 = (nodes: unknown[], edges: unknown[] = []) => ({
    format: DRAFT_FORMAT,
    version: 32,
    metadata: { id: 'd1', title: 'Legacy', createdAt: 0, updatedAt: 0 },
    nodes,
    edges,
    settings: { showSequence: true, grid: 'dots' },
    flows: [],
  });
  const open = (nodes: unknown[], edges: unknown[] = []) => {
    const result = parseDocument(JSON.stringify(v32(nodes, edges)));
    if (!result.ok) throw new Error('did not open');
    return result.document;
  };
  const edge = (id: string, source: string, target: string, anchors: Record<string, unknown>) => ({ id, source, target, kind: 'sync', directed: true, routing: 'smoothstep', ...anchors });

  it('gives back the height the glyph took, with the card where the glyph was', () => {
    const doc = open([
      { id: 'plain', type: 'service', serviceKind: 'external', x: 100, y: 100, width: 120, height: 114, z: 0, text: 'Stripe' },
      { id: 'told', type: 'service', serviceKind: 'external', x: 400, y: 100, width: 200, height: 143, z: 0, text: 'Stripe', description: 'Takes card payments.' },
    ]);
    expect(doc.version).toBe(CURRENT_VERSION);
    const [plain, told] = doc.nodes;
    expect(plain).toMatchObject({ x: 100, width: 120, height: 68 });
    expect(told).toMatchObject({ x: 400, width: 200, height: 103 });
    // The glyph's middle was 39 below the box's top (9 down to a glyph 42 high, both at 114 / 88).
    for (const node of [plain!, told!]) expect(Math.abs(node.y + node.height / 2 - 139)).toBeLessThanOrEqual(1);
    // A card takes its connectors on its own edges.
    expect(anchorBandOf(plain!)).toBeUndefined();
  });

  it('keeps a pin on its side at the height it was drawn', () => {
    const doc = open(
      [
        { id: 'a', type: 'service', x: 0, y: 105, width: 176, height: 68, z: 0, text: 'Orders' },
        { id: 'x', type: 'service', serviceKind: 'external', x: 400, y: 100, width: 120, height: 114, z: 0, text: 'Stripe' },
      ],
      [edge('ax', 'a', 'x', { sourceAnchor: { side: 'right', offset: 0.5 }, targetAnchor: { side: 'left', offset: 0.25 } })],
    );
    const card = doc.nodes.find((n) => n.id === 'x')!;
    const pin = doc.edges[0]!.targetAnchor!;
    // A quarter down the glyph: 11.66 to its top, then a quarter of its 54.4.
    expect(card.y + pin.offset * card.height).toBeCloseTo(100 + 11.66 + 54.41 / 4, 0);
    expect(pin.side).toBe('left');
  });

  it('keeps a pin on a wide glyph\'s top where it was drawn, or at the glyph\'s corner', () => {
    const doc = open(
      [
        { id: 'db', type: 'database', x: 0, y: 200, width: 200, height: 143, z: 0, text: 'Orders DB', description: 'Every order ever placed.' },
        { id: 'a', type: 'service', x: 0, y: 0, width: 176, height: 68, z: 0, text: 'Orders' },
        { id: 'small', type: 'database', x: 400, y: 200, width: 120, height: 114, z: 0, text: 'Cache' },
      ],
      [
        edge('near', 'a', 'db', { targetAnchor: { side: 'top', offset: 0.4 } }),
        edge('far', 'a', 'db', { targetAnchor: { side: 'top', offset: 0.1 } }),
        edge('same', 'a', 'small', { targetAnchor: { side: 'top', offset: 0.25 } }),
      ],
    );
    const db = doc.nodes.find((n) => n.id === 'db')!;
    const rect = rectOf(db);
    const at = (id: string) => anchorPoint(rect, 'top', doc.edges.find((e) => e.id === id)!.targetAnchor!.offset).x;
    // 0.4 of the box was 80 across, over the glyph: it is still there.
    expect(at('near')).toBeCloseTo(80, 0);
    // 0.1 of the box was 20 across, in the air beside the glyph: it is at the glyph's corner now.
    expect(at('far')).toBeCloseTo(rect.anchorBand!.left!, 0);
    // A box no wider than its glyph's reach spreads its anchors as it always did.
    expect(doc.edges.find((e) => e.id === 'same')!.targetAnchor).toEqual({ side: 'top', offset: 0.25 });
  });

  it('grows an API card into a glyph around the same middle, and keeps its side pins level', () => {
    const doc = open(
      [
        { id: 'a', type: 'service', x: 0, y: 100, width: 176, height: 68, z: 0, text: 'Orders' },
        { id: 'api', type: 'service', serviceKind: 'api', x: 400, y: 100, width: 176, height: 68, z: 0, text: 'Orders API' },
      ],
      [edge('call', 'a', 'api', { sourceAnchor: { side: 'right', offset: 0.25 }, targetAnchor: { side: 'left', offset: 0.25 } })],
    );
    const api = doc.nodes.find((n) => n.id === 'api')!;
    expect(api).toMatchObject({ width: 120, height: 114 });
    expect(api.x + api.width / 2).toBe(488);
    const rect = rectOf(api);
    // The card's middle was at 134, and its quarter at 117: the glyph's middle and the pin are there.
    expect(Math.abs((rect.anchorBand!.top + rect.anchorBand!.bottom) / 2 - 134)).toBeLessThanOrEqual(1);
    expect(anchorPoint(rect, 'left', doc.edges[0]!.targetAnchor!.offset).y).toBeCloseTo(117, 0);
  });

  it('reaches an External system inside a room', () => {
    const doc = open([
      {
        id: 'host', type: 'service', x: 0, y: 0, width: 176, height: 68, z: 0, text: 'Orders',
        inside: { nodes: [{ id: 'x', type: 'service', serviceKind: 'external', x: 0, y: 0, width: 120, height: 114, z: 0, text: 'Stripe' }], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } },
      },
    ]);
    expect(doc.nodes[0]!.inside?.nodes[0]?.height).toBe(68);
  });
});

describe('a migration reads text nobody has cut yet', () => {
  it('opens a file whose shape name runs to hundreds of thousands of lines', () => {
    // v29: a Worker is still a card, so the v29 to v30 move measures its name to size the new box.
    const result = parseDocument(
      JSON.stringify({
        format: DRAFT_FORMAT,
        version: 29,
        metadata: { id: 'd1', title: 'Legacy', createdAt: 0, updatedAt: 0 },
        nodes: [{ id: 'w', type: 'service', serviceKind: 'worker', x: 0, y: 0, width: 160, height: 60, z: 0, text: `Projection${'\n'.repeat(400_000)}` }],
        edges: [],
        flows: [],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.nodes[0]!.width).toBe(120);
  });
});
