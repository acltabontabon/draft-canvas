import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import type { DraftDocument, DraftNode } from '../../src/document/types';
import { elsewhereOf, membersOf, setIndex, standsWithOf } from '../../src/resilience/sets';
import { analyzeTraffic, outageOf } from '../../src/traffic';

/*
 * A set is an id on its members, in whichever views they are drawn. A walk reads one view, so what
 * matters here is that the file can say, for that view, exactly what lies outside it: no more
 * (a part with a drawing in the view is read there) and no less.
 */

const shape = (id: string, type: DraftNode['type'], extra: Partial<DraftNode> = {}): DraftNode => ({ ...createNode({ id, type, text: id, x: 0, y: 0 }), ...extra });
const inside = (nodes: DraftNode[]): DraftNode['inside'] => ({ nodes, edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } });

/** Orders DB holds the work at the top; its standby is drawn inside the DR site. */
function split(extra: DraftNode[] = []): DraftDocument {
  return {
    ...createDocument('Split'),
    nodes: [
      shape('app', 'service', { text: 'Checkout' }),
      shape('db', 'database', { text: 'Orders DB', standsWith: 'r1', succession: 'holds' }),
      shape('dr', 'service', { text: 'DR site', inside: inside([shape('db-dr', 'database', { text: 'Orders DB (DR)', standsWith: 'r1', succession: 'candidate' }), ...extra]) }),
    ],
    edges: [createEdge({ id: 'write', source: 'app', target: 'db', semantic: 'writes' })],
  };
}

describe('sets across the file', () => {
  it('finds every member, in whichever view it is drawn', () => {
    const file = split();
    expect(membersOf(file, 'r1').map((member) => [member.node.id, member.path])).toEqual([
      ['db', []],
      ['db-dr', ['dr']],
    ]);
    expect(standsWithOf(file, file.nodes[1]!, []).map((member) => member.node.id)).toEqual(['db-dr']);
    // One walk of the file for every question asked of it.
    expect(setIndex(file)).toBe(setIndex(file));
  });

  it('says what a view could not read: the parts its shapes stand with, drawn in another', () => {
    const file = split();
    const top = elsewhereOf(file, file.nodes, []);
    expect(top.map((item) => [item.of, item.kind, item.nodes.map((node) => node.id), item.path])).toEqual([['db', 'set', ['db-dr'], ['dr']]]);
    expect(top[0]!.owners.map((node) => node.id)).toEqual(['dr']);
    // And from the other side: inside the DR site, what holds the work is at the top.
    const room = file.nodes[2]!.inside!.nodes;
    expect(elsewhereOf(file, room, ['dr']).map((item) => [item.of, item.kind, item.nodes.map((node) => node.id), item.path])).toEqual([['db-dr', 'set', ['db'], []]]);
  });

  it('does not call a part elsewhere when it has a drawing in the view read', () => {
    // The standby is drawn at the top too, as the same part: the top view reads it there.
    const file = split();
    const drawnHere = { ...file, nodes: [...file.nodes, shape('db-dr-top', 'database', { text: 'Orders DB (DR)', same: 'db-dr', standsWith: 'r1', succession: 'candidate' })] };
    const top = elsewhereOf(drawnHere, drawnHere.nodes, []);
    expect(top.filter((item) => item.kind === 'set')).toEqual([]);
    // It is still drawn again elsewhere, which is said as that.
    expect(top.map((item) => [item.of, item.kind, item.nodes.map((node) => node.id)])).toEqual([['db-dr-top', 'drawing', ['db-dr']]]);
  });

  it('does not call a member elsewhere when the reading left it out of this view', () => {
    // A walk reads the room without what is proposed: a proposed standby beside the primary was
    // said to be "drawn in the top view" of the top view itself.
    const file = { ...createDocument('Proposed'), nodes: [shape('db', 'database', { text: 'Orders DB', standsWith: 'r1' }), shape('db-2', 'database', { text: 'Orders DB', standsWith: 'r1', proposed: true })] };
    const existing = file.nodes.filter((node) => !node.proposed);
    expect(elsewhereOf(file, existing, [])).toEqual([]);
  });

  it('costs nothing where nothing stands with anything and nothing is drawn twice', () => {
    const plain = { ...createDocument('Plain'), nodes: [shape('a', 'service'), shape('b', 'database')] };
    expect(elsewhereOf(plain, plain.nodes, [])).toEqual([]);
  });
});

describe('a walk told what lies in other views', () => {
  const walk = (file: DraftDocument, id: string, told = true) =>
    outageOf(analyzeTraffic({ nodes: file.nodes, edges: file.edges }), file.nodes, file.edges, { id }, [], told ? elsewhereOf(file, file.nodes, []) : [])!;

  it('says so in the headline and beside what is down, and changes no state', () => {
    const file = split();
    const alone = walk(file, 'db', false);
    const told = walk(file, 'db');
    expect(told.nodes).toEqual(alone.nodes);
    expect(told.edges).toEqual(alone.edges);
    expect(told.headline).toBe(`${alone.headline} Orders DB (DR), drawn in the view inside DR site, stands with Orders DB and is not read here.`);
    expect(told.elsewhere!.map((item) => item.of)).toEqual(['db']);
    const note = told.notes.find((item) => item.id === 'elsewhere:db')!;
    expect(note).toMatchObject({ tone: 'effect', focus: ['db'] });
    expect(note.text).toBe('Orders DB also stands with Orders DB (DR), drawn in the view inside DR site. This reading is of one view, so nothing here says what it does while Orders DB is down.');
    // A statement of what was not read is not a question the drawing can answer here.
    expect(note.ask).toBeUndefined();
    expect(told.notes.filter((item) => item.tone === 'question')).toEqual(alone.notes.filter((item) => item.tone === 'question'));
  });

  it('names a member elsewhere apart from the one down when they share a name', () => {
    // "Add standby" copies the name: "Orders DB also stands with Orders DB" named neither.
    const base = split();
    const file = {
      ...base,
      nodes: base.nodes.map((node) =>
        node.id === 'db'
          ? { ...node, standsAs: 'primary' }
          : node.id === 'dr'
            ? { ...node, inside: inside([shape('db-dr', 'database', { text: 'Orders DB', standsAs: 'standby', standsWith: 'r1', succession: 'candidate' })]) }
            : node,
      ),
    };
    const told = walk(file, 'db');
    expect(told.notes.find((item) => item.id === 'elsewhere:db')!.text).toBe('Orders DB (primary) also stands with Orders DB (standby), drawn in the view inside DR site. This reading is of one view, so nothing here says what it does while Orders DB (primary) is down.');
    expect(told.headline).toMatch(/ Orders DB \(standby\), drawn in the view inside DR site, stands with Orders DB \(primary\) and is not read here\.$/);
  });

  it('names a member elsewhere once when two members down stand with it', () => {
    // Both members in one Boundary list the same standby: counted twice, it was told apart from
    // itself and read "Orders replica (standby)".
    const base = split();
    const file = {
      ...base,
      nodes: [
        shape('zone', 'group', { text: 'Zone A' }),
        ...base.nodes.map((node) =>
          node.id === 'db'
            ? { ...node, parentId: 'zone' }
            : node.id === 'dr'
              ? { ...node, inside: inside([shape('db-dr', 'database', { text: 'Orders replica', standsAs: 'standby', standsWith: 'r1', succession: 'candidate' })]) }
              : node,
        ),
        shape('db2', 'database', { text: 'Orders DB 2', standsWith: 'r1', succession: 'candidate', parentId: 'zone' }),
      ],
    };
    const told = walk(file, 'zone');
    expect(told.elsewhere!.map((item) => item.of).sort()).toEqual(['db', 'db2']);
    const texts = told.notes.filter((item) => item.id.startsWith('elsewhere:')).map((item) => item.text);
    expect(texts.length).toBe(2);
    for (const text of texts) expect(text).toContain('stands with Orders replica, drawn in');
  });

  it('never concludes nothing takes over from members here while one elsewhere was not read', () => {
    // At the top, a copy said never to take over; in the DR site, a candidate.
    const base = split();
    const file = { ...base, nodes: [...base.nodes, shape('reports', 'database', { text: 'Reports', standsWith: 'r1', succession: 'never' })] };
    const alone = walk(file, 'db', false).notes.find((item) => item.id === 'never:db')!;
    expect(alone.text).toMatch(/so nothing does\.$/);
    const told = walk(file, 'db').notes.find((item) => item.id === 'never:db')!;
    expect(told.text).toBe(alone.text.replace(', so nothing does.', '.'));
    expect(told.note).toBe('never takes over');
  });

  it('is the same reading where nothing down is tied to another view', () => {
    const file = split();
    expect(walk(file, 'app')).toEqual(walk(file, 'app', false));
    expect(walk(file, 'app').elsewhere).toBeUndefined();
  });

  it('says a part down is drawn again in another view, where what reaches it is not read', () => {
    const base = split([shape('app-dr', 'service', { text: 'Checkout', same: 'app' })]);
    const file = { ...base, edges: [...base.edges] };
    const told = walk(file, 'app');
    expect(told.elsewhere!.map((item) => [item.of, item.kind])).toEqual([['app', 'drawing']]);
    expect(told.headline).toMatch(/Checkout is drawn in the view inside DR site too, and what reaches it there is not read here\.$/);
  });
});
