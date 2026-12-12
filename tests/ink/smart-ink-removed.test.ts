import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Hoisted with the mock: stores read their preferences as their modules load.
const preferences = vi.hoisted(() => new Map<string, string>());
vi.mock('../../src/lib/preferences', () => ({
  readPreference: (key: string) => preferences.get(key) ?? null,
  writePreference: (key: string, value: string) => void preferences.set(key, value),
  removePreference: (key: string) => void preferences.delete(key),
}));

import { contextMenuCommandsFor, menuItemsOf, MORE_COMMANDS } from '../../src/commands/contextMenu';
import { commandsFor } from '../../src/commands/registry';
import { shortcutCatalog, shortcutFor } from '../../src/commands/shortcutLookup';
import { roomsOf } from '../../src/depth/tree';
import { inkOf } from '../../src/document/ink';
import type { DraftDocument, DraftInk } from '../../src/document/types';
import { deserializeDocument, serializeDocument } from '../../src/export/project';
import { buildStroke } from '../../src/ink/capture';
import { renderDocumentSvg } from '../../src/render/svg/document';
import { __resetInteraction, fileOf, useEditorStore } from '../../src/store/editorStore';
import { useUiStore } from '../../src/store/uiStore';
import { SECTIONS as SHORTCUT_SECTIONS } from '../../src/ui/Editor/shortcutSections';
import { stubContext } from '../commandStubs';

/**
 * Smart Ink (sketch-to-shape recognition) was removed in 2.0. What it left in people's files stays:
 * a shape or connector it made is an ordinary one, and a stroke it never read is still a stroke.
 * What is gone is every way to turn a stroke into anything else.
 *
 * `main-smart-ink.draftcanvas` was written by the 1.x editor with Smart Ink doing the converting
 * (see `fixtures/v1-files/README.md`): a Service, a Component, a Data Store and a Boundary that
 * were drawings, three connectors that were lines (one keeping its hand-drawn bends), and pen and
 * highlighter strokes left as ink, at the top and inside a room.
 */
const FIXTURE = readFileSync(join(__dirname, '..', 'fixtures', 'v1-files', 'main-smart-ink.draftcanvas'), 'utf8');

function open(): DraftDocument {
  const parsed = deserializeDocument(FIXTURE);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.document;
}

const store = useEditorStore;

function load(): DraftDocument {
  const document = open();
  __resetInteraction();
  store.getState().setDocument(document);
  store.setState({ history: { past: [], future: [] }, selection: { nodes: [], edges: [] }, clipboard: null });
  useUiStore.setState({ inkSelection: [], pencil: null, readOnly: null });
  return document;
}

const byText = (document: DraftDocument, text: string) => document.nodes.find((node) => node.text === text)!;
const strokeIds = () => inkOf(store.getState().document).map((stroke) => stroke.id);

/** A rough box in one stroke, as the pen would hand it over: the drawing Smart Ink converted first. */
function roughBox(x: number, y: number, width: number, height: number): DraftInk {
  const corners = [[x, y], [x + width, y + 3], [x + width - 2, y + height], [x + 2, y + height - 2], [x, y + 4]] as const;
  const samples = corners.flatMap(([cx, cy], index) => {
    const [nx, ny] = corners[(index + 1) % corners.length]!;
    return index === corners.length - 1 ? [{ x: cx, y: cy, pressure: 0.5 }] : Array.from({ length: 20 }, (_, k) => ({ x: cx + ((nx - cx) * k) / 20, y: cy + ((ny - cy) * k) / 20, pressure: 0.5 }));
  });
  return buildStroke(samples, { tool: 'pen', color: 'graphite', size: 3 }, { zoom: 1, pressure: false })!;
}

describe('a 1.x diagram Smart Ink worked on', () => {
  beforeEach(() => {
    preferences.clear();
    load();
  });

  it('keeps what Smart Ink made as ordinary shapes and connectors', () => {
    const document = open();
    expect(document.nodes.map((node) => [node.type, node.text]).sort()).toEqual(
      [['service', 'API'], ['service', 'Worker'], ['service', 'Ledger'], ['component', 'Mailer'], ['database', 'Orders'], ['group', 'Boundary']].sort(),
    );
    const boundary = byText(document, 'Boundary');
    expect(document.nodes.filter((node) => node.parentId === boundary.id).map((node) => node.text).sort()).toEqual(['API', 'Worker']);
    expect(document.edges).toHaveLength(3);
    const arrow = document.edges.find((edge) => edge.source === 'n_api')!;
    expect(arrow).toMatchObject({ target: 'n_worker', directed: true });
    const traced = document.edges.find((edge) => edge.waypoints)!;
    expect(traced).toMatchObject({ source: 'n_worker', target: byText(document, 'Orders').id, waypoints: [{ x: 563, y: 200 }, { x: 693, y: 201 }] });
  });

  it('keeps every stroke and highlight, in the view it was drawn in, and nothing reads them', () => {
    const document = open();
    const raw = JSON.parse(FIXTURE) as { ink: DraftInk[] };
    expect(inkOf(document)).toEqual(raw.ink);
    expect(inkOf(document).map((stroke) => stroke.tool).sort()).toEqual(['highlighter', 'highlighter', 'pen', 'pen', 'pen', 'pen', 'pen']);
    const room = roomsOf(document).find((entry) => entry.path.length === 1)!;
    expect(inkOf(room.graph).map((stroke) => stroke.tool).sort()).toEqual(['highlighter', 'pen']);
    // Among them a rough box and an arrow nobody converted: they are still ink, and still no shape.
    expect(document.nodes).toHaveLength(6);
  });

  it('saves and reopens the same, and draws its sketches into an export', () => {
    const saved = serializeDocument(open());
    const again = deserializeDocument(saved);
    if (!again.ok) throw new Error(again.error);
    expect(again.repairs).toEqual([]);
    expect(serializeDocument(again.document)).toBe(saved);
    expect(inkOf(again.document)).toEqual(inkOf(open()));
    const { svg } = renderDocumentSvg(open());
    expect(svg).toContain('opacity="0.32"');
    expect(renderDocumentSvg(open(), { ink: false }).svg).not.toContain('opacity="0.32"');
  });

  it('drawing a box, however long the pen then rests, adds a stroke and never a shape', async () => {
    vi.useFakeTimers();
    try {
      const before = store.getState().document;
      const stroke = roughBox(0, 700, 220, 110);
      expect(store.getState().drawInk(stroke)).toBe(true);
      // Smart Ink read a drawing 650 ms after the pen lifted. Nothing is waiting any more.
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(5_000);
      const after = store.getState().document;
      expect(after.nodes).toBe(before.nodes);
      expect(after.edges).toBe(before.edges);
      expect(strokeIds()).toEqual([...inkOf(before).map((existing) => existing.id), stroke.id]);
      expect(store.getState().history.past.map((entry) => entry.label)).toEqual(['Sketch']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('edits, undoes and redoes a converted shape like any other, leaving the sketches alone', () => {
    const ledger = byText(store.getState().document, 'Ledger');
    const ink = inkOf(store.getState().document);
    store.getState().setSelection({ nodes: [ledger.id], edges: [] });
    store.getState().nudgeSelection(40, 0);
    expect(byText(store.getState().document, 'Ledger').x).toBe(ledger.x + 40);
    expect(inkOf(store.getState().document)).toBe(ink);
    store.getState().undo();
    expect(byText(store.getState().document, 'Ledger').x).toBe(ledger.x);
    store.getState().redo();
    expect(byText(store.getState().document, 'Ledger').x).toBe(ledger.x + 40);
    // Undo never reaches back to "the drawing it was": that step belonged to 1.x's session.
    store.getState().undo();
    store.getState().undo();
    expect(store.getState().document.nodes).toHaveLength(6);
    expect(inkOf(store.getState().document)).toEqual(ink);
  });

  it('copies and pastes a converted shape with a stroke, and erases a stroke, as single steps', () => {
    const mailer = byText(store.getState().document, 'Mailer');
    const [first] = strokeIds();
    store.getState().setSelection({ nodes: [mailer.id], edges: [] });
    useUiStore.getState().setInkSelection([first!]);
    store.getState().copySelection();
    store.getState().paste();
    expect(store.getState().document.nodes).toHaveLength(7);
    expect(strokeIds()).toHaveLength(8);
    store.getState().undo();
    expect(store.getState().document.nodes).toHaveLength(6);
    expect(strokeIds()).toHaveLength(7);
    store.getState().eraseInk([first!]);
    expect(strokeIds()).toHaveLength(6);
    store.getState().undo();
    expect(strokeIds()).toHaveLength(7);
  });

  it('shows a room’s own sketches inside it, and writes a new one back to that room only', () => {
    const ledger = byText(store.getState().document, 'Ledger');
    expect(store.getState().enterInside(ledger.id)).toBe(true);
    expect(strokeIds()).toHaveLength(2);
    expect(store.getState().drawInk(roughBox(0, 120, 160, 80))).toBe(true);
    store.getState().exitTo(0);
    const file = fileOf(store.getState());
    expect(inkOf(file)).toHaveLength(7);
    expect(inkOf(byText(file, 'Ledger').inside!)).toHaveLength(3);
    expect(byText(file, 'Ledger').inside!.nodes).toHaveLength(1);
  });
});

describe('no way left to turn a sketch into a shape', () => {
  beforeEach(() => {
    preferences.clear();
    load();
  });

  const SMART = /smart ink|convert to shape|recogni[sz]e|make it|keep (as )?sketch/i;

  it('the palette offers Sketch, Highlighter and Eraser, and nothing that reads a drawing', () => {
    useUiStore.getState().setInkSelection(strokeIds());
    const commands = commandsFor(stubContext());
    expect(commands.filter((command) => command.id.startsWith('pencil-')).map((command) => command.id)).toEqual(['pencil-sketch', 'pencil-highlighter', 'pencil-eraser']);
    expect(commands.filter((command) => command.id.startsWith('ink-')).map((command) => command.id).sort()).toEqual(['ink-delete', 'ink-select-all']);
    const said = commands.flatMap((command) => [command.id, command.title, command.hint ?? '', ...(command.keywords ?? [])]);
    expect(said.filter((text) => SMART.test(text))).toEqual([]);
  });

  it('a stroke’s right-click menu erases it and offers no conversion', () => {
    useUiStore.getState().setInkSelection(strokeIds().slice(0, 1));
    const menu = menuItemsOf(contextMenuCommandsFor(stubContext(), { kind: 'ink' }, { x: 0, y: 0 }));
    // More… ends every menu; it opens the palette on the same strokes, where there is no conversion either.
    expect(menu.map((item) => item.command.id)).toEqual(['ink-delete', MORE_COMMANDS]);
    menu.find((item) => item.command.id === MORE_COMMANDS)!.command.run(stubContext());
    const offered = useUiStore.getState().commandPaletteStage?.options.map((option) => option.id) ?? [];
    expect(offered.filter((id) => /smart|convert|recogni/.test(id))).toEqual([]);
  });

  it('P is the Pencil and only the Pencil: pressed again, the same pen is still in hand', () => {
    expect(shortcutFor('pencil-sketch')).toBe('P');
    expect(shortcutFor('pencil-highlighter')).toBe('H');
    expect(shortcutFor('pencil-eraser')).toBe('E');
    expect([...shortcutCatalog().keys()].filter((id) => /smart|convert/.test(id) && id.includes('ink'))).toEqual([]);
    const sketch = commandsFor(stubContext()).find((command) => command.id === 'pencil-sketch')!;
    const before = { ...useUiStore.getState().inkPrefs };
    sketch.run(stubContext());
    sketch.run(stubContext());
    expect(useUiStore.getState().pencil).toBe('pen');
    expect(useUiStore.getState().inkPrefs).toEqual(before);
    expect(preferences.size).toBe(0);
  });

  it('the shortcut sheet lists the Pencil’s keys without a Smart Ink row', () => {
    const pencil = SHORTCUT_SECTIONS.find((section) => section.title === 'Pencil')!;
    expect(pencil.rows.filter((row) => SMART.test(row.label ?? ''))).toEqual([]);
    expect(pencil.rows.map((row) => ('commandId' in row ? row.commandId : undefined)).filter(Boolean)).toEqual(['pencil-sketch', 'pencil-highlighter', 'pencil-eraser']);
  });
});
