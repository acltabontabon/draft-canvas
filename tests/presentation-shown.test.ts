import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftFlow } from '../src/document/types';
import { roomShown, SHOWN_TIERS } from '../src/presentation/shown';

/**
 * The room as the audience is seeing it, for the picture a room change flies
 * (`presentation/shown.ts`): what a built-up telling has not reached is left out, and everything
 * else is drawn at the strength its step gives it, so a room neither leaves nor arrives at full
 * strength and then dims.
 */
const node = (id: string, x: number) => createNode({ id, type: 'service', x, y: 0, text: id });
const nodes = [node('shopper', 0), node('shop', 300), node('pay', 600), node('audit', 900)];
const edges = [createEdge({ id: 'shopper>shop', source: 'shopper', target: 'shop' }), createEdge({ id: 'shop>pay', source: 'shop', target: 'pay' }), createEdge({ id: 'pay>audit', source: 'pay', target: 'audit' })];
const flow = (buildUp = false): DraftFlow => ({ id: 'f', title: 'Paying', ...(buildUp ? { buildUp: true as const } : {}), steps: [{ id: 's1', edgeId: 'shopper>shop' }, { id: 's2', edgeId: 'shop>pay' }, { id: 's3', frame: { x: 0, y: 0, width: 900, height: 300 } }] });
const state = (told: DraftFlow, playback: { step: number; stage?: 'opening' | 'closing'; active?: boolean }) => ({
  document: { ...createDocument('Shop'), nodes, edges, flows: [told] },
  flowPlayback: { active: playback.active ?? true, flowId: told.id, step: playback.step, ...(playback.stage ? { stage: playback.stage } : {}) },
});
const byId = <T extends { id: string }>(items: T[], id: string) => items.find((item) => item.id === id)!;

describe('roomShown', () => {
  it('draws each part at the strength of the step being told', () => {
    const shown = roomShown(state(flow(), { step: 2 }));
    expect(shown.node(byId(nodes, 'shop'))).toBeUndefined();
    expect(shown.node(byId(nodes, 'pay'))).toBeUndefined();
    expect(shown.node(byId(nodes, 'shopper'))).toEqual(SHOWN_TIERS.node.shown);
    expect(shown.node(byId(nodes, 'audit'))).toEqual(SHOWN_TIERS.node.hidden);
    expect(shown.edge(byId(edges, 'shop>pay'))).toBeUndefined();
    expect(shown.edge(byId(edges, 'shopper>shop'))).toEqual(SHOWN_TIERS.edge.shown);
    expect(shown.edge(byId(edges, 'pay>audit'))).toEqual(SHOWN_TIERS.edge.hidden);
    expect(shown.room.nodes).toHaveLength(4);
  });

  it('lifts what has been told to full strength in an overview, and draws a scene plainly', () => {
    const closing = roomShown(state(flow(), { step: 3, stage: 'closing' }));
    expect(closing.node(byId(nodes, 'shopper'))).toBeUndefined();
    expect(closing.node(byId(nodes, 'audit'))).toEqual(SHOWN_TIERS.node.hidden);
    const scene = roomShown(state(flow(), { step: 3 }));
    expect(nodes.map((entry) => scene.node(entry))).toEqual([undefined, undefined, undefined, undefined]);
    expect(edges.map((entry) => scene.edge(entry))).toEqual([undefined, undefined, undefined]);
    const off = roomShown(state(flow(), { step: 0, active: false }));
    expect(off.node(byId(nodes, 'audit'))).toBeUndefined();
  });

  it('leaves out what a built-up telling has not reached, connectors to it included', () => {
    const shown = roomShown(state(flow(true), { step: 1 }));
    expect(shown.room.nodes.map((entry) => entry.id)).toEqual(['shopper', 'shop', 'audit']);
    expect(shown.room.edges.map((entry) => entry.id)).toEqual(['shopper>shop']);
  });

  it('has a key for every state it draws differently', () => {
    const keys = [
      roomShown(state(flow(), { step: 1 })).key,
      roomShown(state(flow(), { step: 2 })).key,
      roomShown(state(flow(), { step: 2, stage: 'closing' })).key,
      roomShown(state(flow(true), { step: 1 })).key,
      roomShown(state(flow(), { step: 0, active: false })).key,
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('restates the canvas’s own tiers, number for number', () => {
    const css = readFileSync(resolve(__dirname, '../src/styles/canvas.css'), 'utf8');
    const rule = (selector: string) => css.slice(css.indexOf(selector), css.indexOf('}', css.indexOf(selector)));
    const hidden = rule(".dc-canvas[data-explain='on'] .react-flow__node {");
    expect(hidden).toContain(`opacity: ${SHOWN_TIERS.node.hidden.opacity};`);
    expect(hidden).toContain(`filter: ${SHOWN_TIERS.node.hidden.filter};`);
    const told = rule(".dc-canvas[data-explain='on'] .react-flow__node:has(.dc-node[data-explain-shown='true']) {");
    expect(told).toContain(`opacity: ${SHOWN_TIERS.node.shown.opacity};`);
    expect(told).toContain(`filter: ${SHOWN_TIERS.node.shown.filter};`);
    expect(rule(".dc-canvas[data-explain='on'] .react-flow__node:has(.dc-node[data-explain-crossed='true']) {")).toContain(`opacity: ${SHOWN_TIERS.node.crossed.opacity};`);
    expect(rule(".dc-canvas[data-explain='on'] .dc-edge[data-dimmed='true'] {")).toContain(`opacity: ${SHOWN_TIERS.edge.hidden.opacity};`);
    expect(rule(".dc-canvas[data-explain='on'] .dc-edge[data-shown='true'] {")).toContain(`opacity: ${SHOWN_TIERS.edge.shown.opacity};`);
  });
});
