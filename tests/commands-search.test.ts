import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rank } from '../src/commands/fuzzy';
import { JUMP_FLASH_MS, jumpCommands } from '../src/commands/search';
import { createDocument } from '../src/document/factory';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { stubContext } from './commandStubs';

function reset() {
  __resetInteraction();
  useEditorStore.setState({
    document: createDocument('Search'),
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    clipboard: null,
    revision: 0,
    mode: 'edit',
    selectedFlowId: null,
  });
  useUiStore.setState({ jumpFlashId: null });
}

describe('jumpCommands', () => {
  beforeEach(reset);

  it('indexes nodes by display name, flows by title, and connectors by label', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'Payment API' });
    const ledger = state.addNode({ type: 'database', x: 300, y: 0, text: 'Ledger' });
    state.addNode({ type: 'queue', x: 600, y: 0 }); // no text — falls back to the kind name
    const edge = state.connect(api.id, ledger.id)!;
    state.updateEdgeLabel(edge.id, 'writes ledger entry');
    state.createFlow('Checkout');

    const rows = jumpCommands(useEditorStore.getState().document);
    expect(rows.map((row) => row.title)).toEqual(['Payment API', 'Ledger', 'Queue', 'Checkout', 'writes ledger entry']);
    expect(rows.every((row) => row.group === 'jump')).toBe(true);
    expect(rows.find((row) => row.title === 'Checkout')!.hint).toBe('Flow · 0 steps');
    expect(rows.find((row) => row.title === 'writes ledger entry')!.hint).toBe('Payment API → Ledger');
  });

  it('a connector with a semantic but no label is findable by the semantic default', () => {
    const state = useEditorStore.getState();
    const a = state.addNode({ type: 'service', x: 0, y: 0, text: 'A' });
    const b = state.addNode({ type: 'queue', x: 300, y: 0, text: 'B' });
    const edge = state.connect(a.id, b.id)!;
    state.setEdgeSemantic(edge.id, 'publishes');
    const rows = jumpCommands(useEditorStore.getState().document);
    expect(rows.some((row) => row.title === 'publishes to')).toBe(true);
  });

  it('jumping to a node selects it, pans to it, and flashes it once', () => {
    vi.useFakeTimers();
    try {
      const state = useEditorStore.getState();
      const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'Payment API' });
      const ctx = stubContext();
      const row = rank('pay', jumpCommands(useEditorStore.getState().document))[0]!.entry;
      row.run(ctx);

      expect(useEditorStore.getState().selection.nodes).toEqual([api.id]);
      // Pans to the node, never zooming in past the cap — a single node must not fill the screen.
      const [viewport] = (ctx.camera.setViewport as ReturnType<typeof vi.fn>).mock.calls[0]!;
      expect(viewport.zoom).toBeLessThanOrEqual(1.2);
      const centerX = (-viewport.x + 1200 / 2) / viewport.zoom;
      expect(Math.abs(centerX - (api.x + api.width / 2))).toBeLessThan(1);
      expect(useUiStore.getState().jumpFlashId).toBe(api.id);
      vi.advanceTimersByTime(JUMP_FLASH_MS + 1);
      expect(useUiStore.getState().jumpFlashId).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('jumping to a flow selects its lens and frames its members', () => {
    const state = useEditorStore.getState();
    const a = state.addNode({ type: 'service', x: 0, y: 0, text: 'A' });
    const b = state.addNode({ type: 'service', x: 300, y: 0, text: 'B' });
    state.addNode({ type: 'service', x: 900, y: 0, text: 'Far away' });
    const edge = state.connect(a.id, b.id)!;
    const flowId = state.createFlow('Checkout')!;
    state.addEdgeToFlow(flowId, edge.id);
    const ctx = stubContext();
    jumpCommands(useEditorStore.getState().document).find((row) => row.title === 'Checkout')!.run(ctx);
    expect(useEditorStore.getState().selectedFlowId).toBe(flowId);
    // Frames A and B only — the far-away node is not part of the flow.
    const [viewport] = (ctx.camera.setViewport as ReturnType<typeof vi.fn>).mock.calls[0]!;
    const centerX = (-viewport.x + 1200 / 2) / viewport.zoom;
    expect(Math.abs(centerX - (a.x + b.x + b.width) / 2)).toBeLessThan(1);
  });

  it('frames the endpoints of extra connectors when jumping to a flow', () => {
    const state = useEditorStore.getState();
    const a = state.addNode({ type: 'service', x: 0, y: 0, text: 'A' });
    const b = state.addNode({ type: 'service', x: 300, y: 0, text: 'B' });
    const c = state.addNode({ type: 'service', x: 1200, y: 0, text: 'C' });
    state.addNode({ type: 'service', x: 3000, y: 0, text: 'Unrelated' });
    const primary = state.connect(a.id, b.id)!;
    const extra = state.connect(b.id, c.id)!;
    const flowId = state.createFlow('Parallel checkout')!;
    state.addEdgeToFlow(flowId, primary.id);
    const stepId = useEditorStore.getState().document.flows[0]!.steps[0]!.id;
    state.addFlowStepExtraEdge(flowId, stepId, extra.id);
    const ctx = stubContext();

    jumpCommands(useEditorStore.getState().document).find((row) => row.id === `jump-flow:${flowId}`)!.run(ctx);

    const [viewport] = (ctx.camera.setViewport as ReturnType<typeof vi.fn>).mock.calls[0]!;
    const centerX = (-viewport.x + 1200 / 2) / viewport.zoom;
    expect(centerX).toBeCloseTo((a.x + c.x + c.width) / 2);
    expect(viewport.x + c.x * viewport.zoom).toBeGreaterThanOrEqual(0);
    expect(viewport.x + (c.x + c.width) * viewport.zoom).toBeLessThanOrEqual(1200);
  });

  it('says what each row is and where it leads, so the palette can file it and tell namesakes apart', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'Payments' });
    const db = state.addNode({ type: 'database', x: 300, y: 0, text: 'Payments' });
    const zone = state.addNode({ type: 'group', x: -40, y: -40, text: 'Zone' });
    useEditorStore.getState().setNodeC4Text(api.id, { technology: 'Spring Boot' });
    const edge = useEditorStore.getState().connect(api.id, db.id)!;
    useEditorStore.getState().updateEdgeLabel(edge.id, 'writes');
    const flowId = useEditorStore.getState().createFlow('Checkout')!;

    const rows = new Map(jumpCommands(useEditorStore.getState().document).map((row) => [row.id, row]));
    expect(rows.get(`jump-node:${api.id}`)).toMatchObject({ destination: 'view', glyph: 'service', hint: 'Service · Spring Boot' });
    expect(rows.get(`jump-node:${db.id}`)).toMatchObject({ destination: 'view', glyph: 'database', hint: 'Data Store' });
    // A Boundary's miniature is the toolbar's, which is keyed by preset, not by type.
    expect(rows.get(`jump-node:${zone.id}`)).toMatchObject({ glyph: 'boundary' });
    expect(rows.get(`jump-edge:${edge.id}`)).toMatchObject({ destination: 'view', hint: 'Payments → Payments' });
    expect(rows.get(`jump-flow:${flowId}`)).toMatchObject({ destination: 'flow' });
  });

  it('a row whose target has gone since it was listed goes nowhere and says so', () => {
    const state = useEditorStore.getState();
    const api = state.addNode({ type: 'service', x: 0, y: 0, text: 'Payments' });
    const other = state.addNode({ type: 'service', x: 300, y: 0, text: 'Orders' });
    state.setSelection({ nodes: [other.id], edges: [] });
    const row = jumpCommands(useEditorStore.getState().document).find((entry) => entry.id === `jump-node:${api.id}`)!;
    useEditorStore.getState().setSelection({ nodes: [api.id], edges: [] });
    useEditorStore.getState().deleteSelection();
    useEditorStore.getState().setSelection({ nodes: [other.id], edges: [] });

    const ctx = stubContext();
    row.run(ctx);
    // Nothing unrelated is selected or flown to in its place.
    expect(useEditorStore.getState().selection.nodes).toEqual([other.id]);
    expect(ctx.camera.setViewport).not.toHaveBeenCalled();
    expect(useUiStore.getState().jumpFlashId).toBeNull();
    expect(useUiStore.getState().toasts.at(-1)?.message).toBe('That is no longer in this diagram.');
  });
});
