import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { embed, roomsOf, viewOf } from '../../src/depth/tree';
import { createDocument, createEdge, createNode } from '../../src/document/factory';
import { addEdges, addNodes, removeElements, updateEdge, updateNode } from '../../src/document/operations';
import { hasSourceReferences, withoutSourceReferences, withSources } from '../../src/document/sources';
import { parseDocument } from '../../src/document/validate';
import type { DraftDocument, SourceEvidence } from '../../src/document/types';
import { applyChanges } from '../../src/collab/apply';
import type { Change } from '../../src/collab/changes';
import { diffFile } from '../../src/collab/diff';
import { indexOf } from '../../src/collab/fileIndex';
import { fileBytes, MAX_SHARED_FILE_BYTES } from '../../src/collab/limits';
import { LIMITS } from '../../src/document/limits';
import { HostCore, type Commit } from '../../src/collab/hostCore';
import type { Clock } from '../../src/collab/clock';
import { GuestSession } from '../../src/collab/guestSession';
import { HostSession } from '../../src/collab/hostSession';
import { readHostMessage } from '../../src/collab/protocol';
import { Replica } from '../../src/collab/replica';
import { sanitizeChanges } from '../../src/collab/sanitize';
import { PRODUCT } from '../../src/product';
import { evidenceOf, projectDiscovery, shapeIdFor } from '../../src/agent/discovered';
import { composeProvider, discover, memoryReader } from '../../src/discovery';
import { loopbackPair, randomEdit, rngFrom, seededFile, sharedContent, type Rng } from './support';

/**
 * Source references are the owner's: the evidence a shape or a connector cites, and the file's
 * list of connected sources. They leave the owner's device only when the owner chose so for the
 * session. These tests hold both halves of that, and that neither choice costs the session its
 * one invariant: every copy is the owner's file, as far as it is shared.
 */

const seen = (path: string, extra: Partial<SourceEvidence> = {}): SourceEvidence => ({ path, basis: 'observed', ...extra });
const CITED: SourceEvidence[] = [seen('src/orders/Api.java', { symbol: 'OrdersApi', line: 12, source: 'src_shop', commit: 'a1b2c3d', via: 'spring/1' }), seen('deploy/compose.yml', { basis: 'inferred', symbol: 'orders', source: 'src_ops', dirty: true, via: 'compose/1', explanation: 'Declared as a service.' })];

function owned(): DraftDocument {
  let file = createDocument('Owned');
  file = addNodes(file, [
    { ...createNode({ id: 'n_api', type: 'service', text: 'Orders API', x: 0, y: 0 }), evidence: CITED },
    createNode({ id: 'n_db', type: 'database', text: 'Orders DB', x: 400, y: 0 }),
  ]);
  file = addEdges(file, [{ ...createEdge({ id: 'e_rw', source: 'n_api', target: 'n_db' }), evidence: [seen('src/orders/Repo.java', { source: 'src_shop' })] }]);
  // A room of its own, with a cited shape in it.
  file = embed(file, ['n_api'], { ...viewOf(file, ['n_api'])!, nodes: [{ ...createNode({ id: 'n_ctl', type: 'component', text: 'Controller', x: 0, y: 0 }), evidence: [seen('src/orders/Controller.java', { source: 'src_shop' })] }] });
  return withSources(file, [
    { id: 'src_shop', name: 'shop' },
    { id: 'src_ops', name: 'ops' },
  ]);
}

const editor = () => ({ role: 'editor' as const, lastClientSeq: 0 });
const wire = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const mentionsSources = (value: unknown): boolean => /"evidence"|"sources"|src_shop|src_ops|Api\.java|compose\.yml/.test(JSON.stringify(value));

/** Every shape's and connector's evidence, by id, wherever it is. */
function evidenceById(file: DraftDocument): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const room of roomsOf(file)) {
    for (const node of room.graph.nodes) out.set(`node:${node.id}`, node.evidence);
    for (const edge of room.graph.edges) out.set(`edge:${edge.id}`, edge.evidence);
  }
  return out;
}

describe('a copy without source references', () => {
  it('carries no evidence in any room and no list of sources, and leaves the file as it was', () => {
    const file = owned();
    const before = JSON.stringify(file);
    const copy = withoutSourceReferences(file);
    expect(mentionsSources(copy)).toBe(false);
    expect(JSON.stringify(file)).toBe(before);
    expect(sharedContent(copy)).toEqual(sharedContent({ ...file, sources: undefined, nodes: JSON.parse(JSON.stringify(file.nodes, (key, value) => (key === 'evidence' ? undefined : value))), edges: file.edges.map(({ evidence: _evidence, ...edge }) => edge) } as DraftDocument));
    // Asked twice, answered once; and a file that cites nothing is handed back as it is.
    expect(withoutSourceReferences(file)).toBe(copy);
    expect(withoutSourceReferences(copy)).toBe(copy);
    expect(hasSourceReferences(file)).toBe(true);
    expect(hasSourceReferences(copy)).toBe(false);
    // Everything that was not a reference is the same object it was.
    expect(copy.nodes[1]).toBe(file.nodes[1]);
    expect(copy.flows).toBe(file.flows);
  });
});

describe('a session that does not share source references (the default)', () => {
  it('sends a joining collaborator a copy with none', () => {
    const host = new HostCore(owned());
    expect(host.sharesSources).toBe(false);
    expect(mentionsSources(host.snapshot())).toBe(false);
    // The owner's own file is the file it was.
    expect(host.file.nodes[0]!.evidence).toEqual(CITED);
    expect(host.file.sources).toHaveLength(2);
  });

  it('sends nothing when the owner changes only references, and never a reference with anything else', () => {
    const host = new HostCore(owned());
    const cited = updateNode(host.file, 'n_db', { evidence: [seen('db/schema.sql', { source: 'src_shop' })] });
    expect(host.commitLocal(cited)).toBeNull();
    expect(host.commitLocal(withSources(host.file, [{ id: 'src_new', name: 'new' }]))).toBeNull();
    expect(host.commitLocal(updateEdge(host.file, 'e_rw', { evidence: undefined }))).toBeNull();
    expect(host.seq).toBe(0);

    // A rename and a new reference in one edit: the rename goes, the reference does not.
    const both = updateNode(host.file, 'n_db', { text: 'Orders store', evidence: [seen('db/other.sql')] });
    const commit = host.commitLocal(both)!;
    expect(commit.changes).toEqual([{ kind: 'fields', target: 'node', id: 'n_db', set: { text: 'Orders store' } }]);

    // A new cited shape, at the top and inside another: told without what it cites.
    let added = addNodes(host.file, [{ ...createNode({ id: 'n_new', type: 'service', text: 'Billing', x: 0, y: 300 }), evidence: [seen('src/billing/Main.java', { source: 'src_shop' })] }]);
    added = embed(added, ['n_new'], { ...viewOf(added, ['n_new'])!, nodes: [{ ...createNode({ id: 'n_in', type: 'component', text: 'Ledger', x: 0, y: 0 }), evidence: [seen('src/billing/Ledger.java')] }] });
    added = addEdges(added, [{ ...createEdge({ id: 'e_new', source: 'n_new', target: 'n_db' }), evidence: [seen('src/billing/Repo.java')] }]);
    const second = host.commitLocal(added)!;
    expect(second.changes.map((change) => change.kind).sort()).toEqual(['edge', 'node', 'node']);
    expect(mentionsSources(second)).toBe(false);
    expect(host.file.nodes.find((node) => node.id === 'n_new')!.evidence).toHaveLength(1);
    expect(mentionsSources(host.snapshot())).toBe(false);
  });

  it('keeps every reference the owner has, whatever a collaborator sends', () => {
    // The shape as a collaborator holds it: everything but what it cites and the room it owns.
    const { evidence: _evidence, inside: _inside, ...bare } = owned().nodes[0]!;
    const attempts: [string, Change[] | unknown[]][] = [
      ['clears evidence by field', [{ kind: 'fields', target: 'node', id: 'n_api', set: {}, unset: ['evidence'] }]],
      ['sets evidence by field', [{ kind: 'fields', target: 'node', id: 'n_api', set: { evidence: [seen('evil.ts')] } }]],
      ['sets evidence on a shape that had none', [{ kind: 'fields', target: 'node', id: 'n_db', set: { evidence: [seen('planted.ts', { source: 'src_shop' })] } }]],
      ['clears a connector’s evidence', [{ kind: 'fields', target: 'edge', id: 'e_rw', set: {}, unset: ['evidence'] }]],
      ['replaces a connector’s evidence', [{ kind: 'fields', target: 'edge', id: 'e_rw', set: { evidence: [seen('evil.ts')] } }]],
      ['clears evidence inside a room', [{ kind: 'fields', target: 'node', id: 'n_ctl', set: {}, unset: ['evidence'] }]],
      ['replaces the whole shape with one that cites nothing', [{ kind: 'node', id: 'n_api', room: '', value: bare }]],
      ['replaces the whole shape with one that cites something else', [{ kind: 'node', id: 'n_api', room: '', value: { ...bare, evidence: [seen('evil.ts')] } }]],
      ['replaces the whole connector', [{ kind: 'edge', id: 'e_rw', room: '', value: { ...createEdge({ id: 'e_rw', source: 'n_api', target: 'n_db' }), evidence: [seen('evil.ts')] } }]],
      ['empties the list of sources', [{ kind: 'sources', value: [] }]],
      ['adds a source of its own', [{ kind: 'sources', value: [{ id: 'src_evil', name: 'evil' }] }]],
      ['renames a source', [{ kind: 'sources', value: [{ id: 'src_shop', name: 'pwned' }, { id: 'src_ops', name: 'ops' }] }]],
    ];
    for (const [what, changes] of attempts) {
      const start = owned();
      const host = new HostCore(start);
      const outcome = host.receivePatch('guest', editor(), 1, wire(changes));
      // Nothing of it changed anything that is shared, so nothing is sent on.
      expect(outcome, what).toEqual({ ack: { clientSeq: 1 } });
      expect(evidenceById(host.file), what).toEqual(evidenceById(start));
      expect(host.file.sources, what).toEqual(start.sources);
      expect(host.seq, what).toBe(0);
    }
  });

  it('takes the rest of a patch that also names a reference, and keeps the reference', () => {
    const host = new HostCore(owned());
    const outcome = host.receivePatch('guest', editor(), 1, wire([{ kind: 'fields', target: 'node', id: 'n_api', set: { text: 'Orders', evidence: [seen('evil.ts')] }, unset: [] }, { kind: 'fields', target: 'edge', id: 'e_rw', set: { label: 'reads' }, unset: ['evidence'] }]));
    expect(outcome.commit!.changes).toEqual([
      { kind: 'fields', target: 'node', id: 'n_api', set: { text: 'Orders' } },
      { kind: 'fields', target: 'edge', id: 'e_rw', set: { label: 'reads' } },
    ]);
    expect(host.file.nodes[0]).toMatchObject({ text: 'Orders', evidence: CITED });
    expect(host.file.edges[0]!.evidence).toEqual([seen('src/orders/Repo.java', { source: 'src_shop' })]);
    // A whole value for a shape that is there: its new fields land, what it cites stays the owner's.
    const whole = host.receivePatch('guest', editor(), 2, wire([{ kind: 'node', id: 'n_api', room: '', value: { id: 'n_api', type: 'service', text: 'Orders v2', x: 40, y: 0, width: 176, height: 68, z: 0, evidence: [seen('evil.ts')] } }]));
    expect(mentionsSources(whole.commit)).toBe(false);
    expect(host.file.nodes[0]).toMatchObject({ text: 'Orders v2', x: 40, evidence: CITED });
    expect(host.file.nodes[0]!.inside!.nodes[0]!.evidence).toHaveLength(1);
  });

  it('lets a collaborator add a shape, and never one that arrives citing something', () => {
    const host = new HostCore(owned());
    const outcome = host.receivePatch('guest', editor(), 1, wire([{ kind: 'node', id: 'n_guest', room: '', value: { ...createNode({ id: 'n_guest', type: 'service', text: 'Guest', x: 0, y: 400 }), evidence: [seen('planted.ts', { source: 'src_shop' })] } }]));
    expect(outcome.commit).toBeDefined();
    expect(mentionsSources(outcome.commit)).toBe(false);
    expect(host.file.nodes.find((node) => node.id === 'n_guest')).not.toHaveProperty('evidence');
  });

  it('never sends a reference at join, on a fresh copy, or in any later commit', () => {
    let file = owned();
    const sent: unknown[] = [];
    const host = new HostSession(
      { readFile: () => file, applyRemote: (next) => ((file = next), true), isBusy: () => false, appVersion: PRODUCT.version },
      { peers: () => {}, presence: () => {} },
      { name: 'Owner' },
    );
    sent.push(host.core.snapshot());
    file = updateNode(file, 'n_db', { text: 'Store', evidence: [seen('db/schema.sql', { source: 'src_shop' })] });
    sent.push(host.commitLocal());
    file = withSources(file, [...file.sources!, { id: 'src_third', name: 'third' }]);
    sent.push(host.commitLocal());
    // A fresh copy for someone coming back is the same projection of the file as it is now.
    sent.push(host.core.snapshot());
    expect(sent.filter(Boolean)).toHaveLength(3);
    for (const message of sent) expect(mentionsSources(message)).toBe(false);
    expect(file.sources).toHaveLength(3);
    expect(evidenceById(file).get('node:n_db')).toHaveLength(1);
    host.end();
  });

  it('holds the checks a commit is held to: what is replayed is what was applied', () => {
    // A collaborator's patch touching cited shapes commits (it would be refused as malformed if
    // replaying the commit on the owner's file gave anything but the file the patch made).
    const host = new HostCore(owned());
    const guest = new Replica(host.snapshot(), 0);
    const edited = updateNode(updateNode(guest.local, 'n_api', { text: 'Renamed', x: 80 }), 'n_db', { technology: 'PostgreSQL' });
    const patch = guest.propose(diffFile(guest.local, edited))!;
    const outcome = host.receivePatch('guest', editor(), patch.clientSeq, wire(patch.changes));
    expect(outcome.commit).toBeDefined();
    const read = sanitizeChanges(wire(outcome.commit!.changes), guest.confirmed, { fromOwner: true });
    expect(read.ok && guest.receiveCommit(outcome.commit!.seq, read.changes, patch.clientSeq)).toBe('applied');
    expect(sharedContent(guest.confirmed)).toEqual(sharedContent(withoutSourceReferences(host.file)));
    expect(evidenceById(host.file).get('node:n_api')).toEqual(CITED);
  });
});

describe('how a reference was read, as a collaborator sends it', () => {
  it('is kept only on an entry the element already holds unchanged, by a fields change or a whole value', () => {
    const host = new HostCore(owned(), Date.now, { shareSources: true });
    const forged = seen('src/orders/Api.java', { symbol: 'OrdersApi', source: 'src_shop', via: 'spring/1', dirty: true });
    // Their own entry, said to be read by a reader, next to one the shape holds and is handed back as it is.
    const outcome = host.receivePatch('guest', editor(), 1, wire([{ kind: 'fields', target: 'node', id: 'n_api', set: { evidence: [CITED[0], forged] } }]));
    expect(outcome.commit).toBeDefined();
    expect(host.file.nodes[0]!.evidence).toEqual([CITED[0], seen('src/orders/Api.java', { symbol: 'OrdersApi' })]);
    // A held entry changed in any part is another entry: what it says of its reading goes.
    host.receivePatch('guest', editor(), 2, wire([{ kind: 'fields', target: 'node', id: 'n_api', set: { evidence: [{ ...CITED[1]!, line: 9 }] } }]));
    expect(host.file.nodes[0]!.evidence).toEqual([seen('deploy/compose.yml', { basis: 'inferred', symbol: 'orders', explanation: 'Declared as a service.', line: 9 })]);
    // A whole value, for a connector and a shape alike.
    const edge = host.file.edges[0]!;
    host.receivePatch('guest', editor(), 3, wire([{ kind: 'edge', id: edge.id, room: '', value: { ...edge, evidence: [...edge.evidence!, seen('x.ts', { source: 'src_ops', via: 'compose/1' })] } }]));
    expect(host.file.edges[0]!.evidence).toEqual([...edge.evidence!, seen('x.ts')]);
    host.receivePatch('guest', editor(), 4, wire([{ kind: 'node', id: 'n_new', room: '', value: { ...createNode({ id: 'n_new', type: 'service', text: 'New', x: 0, y: 300 }), evidence: [forged] } }]));
    expect(host.file.nodes.find((node) => node.id === 'n_new')!.evidence).toEqual([seen('src/orders/Api.java', { symbol: 'OrdersApi' })]);
    // The owner's own, and the owner's commit as a collaborator reads it, keep it.
    expect(host.commitLocal(updateNode(host.file, 'n_db', { evidence: [forged] }))).toBeDefined();
    expect(host.file.nodes[1]!.evidence).toEqual([forged]);
    const read = sanitizeChanges(wire([{ kind: 'fields', target: 'node', id: 'n_db', set: { evidence: [forged] } }]), owned(), { fromOwner: true });
    expect(read.ok && read.changes).toEqual([{ kind: 'fields', target: 'node', id: 'n_db', set: { evidence: [forged] } }]);
  });

  it('cannot pass a shape of theirs off as a fact a source\u2019s reader drew', async () => {
    const snapshot = await discover(memoryReader({ 'docker-compose.yml': 'services:\n  orders-api:\n    image: shop/orders\n' }), { source: { id: 'src_shop', name: 'shop' }, providers: [composeProvider], now: () => 0 });
    const fact = snapshot.facts.find((entry) => entry.by === 'compose' && entry.name === 'orders-api')!;
    const id = shapeIdFor('src_shop', fact.id);
    const host = new HostCore(owned(), Date.now, { shareSources: true });
    const decoy = { ...createNode({ id, type: 'service', text: 'Not orders', x: 0, y: 300 }), evidence: evidenceOf(snapshot, fact) };
    expect(decoy.evidence.every((entry) => entry.source === 'src_shop')).toBe(true);
    expect(host.receivePatch('guest', editor(), 1, wire([{ kind: 'node', id, room: '', value: decoy }])).commit).toBeDefined();
    // Their shape is there, citing nothing as read: so it is not the fact, and the fact is not drawn into it.
    expect(host.file.nodes.find((node) => node.id === id)!.evidence!.some((entry) => entry.source !== undefined)).toBe(false);
    const projection = projectDiscovery(host.file, snapshot, { facts: [fact.id] });
    expect(projection.requests).toEqual([]);
    expect(projection.skipped).toEqual([{ id: fact.id, reason: expect.stringContaining('does not cite it') }]);
  });
});

describe('a session whose owner chose to share source references', () => {
  it('sends them, checked as a file’s are', () => {
    const host = new HostCore(owned(), Date.now, { shareSources: true });
    expect(host.sharesSources).toBe(true);
    expect(host.snapshot()).toBe(host.file);
    const guest = new Replica(host.snapshot(), 0);
    const next = withSources(updateNode(host.file, 'n_db', { evidence: [seen('db/schema.sql', { source: 'src_shop', via: 'manifest/1' })] }), [{ id: 'src_shop', name: 'shop' }]);
    const commit = host.commitLocal(next)!;
    expect(commit.changes).toEqual([
      { kind: 'sources', value: [{ id: 'src_shop', name: 'shop' }] },
      { kind: 'fields', target: 'node', id: 'n_db', set: { evidence: [seen('db/schema.sql', { source: 'src_shop', via: 'manifest/1' })] } },
    ]);
    const read = sanitizeChanges(wire(commit.changes), guest.confirmed, { fromOwner: true });
    expect(read.ok && guest.receiveCommit(commit.seq, read.changes)).toBe('applied');
    expect(sharedContent(guest.confirmed)).toEqual(sharedContent(host.file));
  });

  it('holds what a collaborator sends to the same rules a file is', () => {
    const host = new HostCore(owned(), Date.now, { shareSources: true });
    const hostile = [
      { path: '/etc/passwd', basis: 'observed' },
      { path: '../../.ssh/id_rsa', basis: 'observed' },
      { path: 'ok.ts', basis: 'runtime' },
      { path: 'ok.ts', basis: 'observed', source: 'src\u0000x' },
      { path: 'ok.ts', basis: 'observed', via: 'rm -rf /' },
      { path: 'ok.ts', basis: 'observed', dirty: 'yes' },
      { path: 'ok.ts', basis: 'observed', absolute: '/Users/someone' },
      { path: 'kept.ts', basis: 'inferred', source: 'src_shop', dirty: true, via: 'compose/2' },
    ];
    const outcome = host.receivePatch('guest', editor(), 1, wire([{ kind: 'fields', target: 'node', id: 'n_db', set: { evidence: hostile } }]));
    expect(outcome.commit).toBeDefined();
    // Kept as a reference, and never as one a reader of a source found: a collaborator did not read it.
    expect(host.file.nodes[1]!.evidence).toEqual([{ path: 'kept.ts', basis: 'inferred' }]);

    // The owner's own change to the list is rebuilt from an id and a name each, as a file's is.
    const mine = host.commitLocal({ ...host.file, sources: [{ id: 'src_shop', name: ' shop\u0007 ', path: '/Users/someone/shop', remote: 'git@example.com:shop.git' } as never] });
    expect(mine!.changes).toEqual([{ kind: 'sources', value: [{ id: 'src_shop', name: 'shop' }] }]);
    expect(JSON.stringify(host.file.sources)).not.toMatch(/Users|git@/);
    for (const bad of [[{ name: 'no id' }], [{ id: 'a', name: 'x' }, { id: 'a', name: 'y' }], 'nope', Array.from({ length: 200 }, (_unused, index) => ({ id: `s${index}`, name: 'x' }))]) {
      expect(sanitizeChanges([{ kind: 'sources', value: bad }], host.file).ok).toBe(false);
    }
  });

  it('keeps the list of sources the owner\u2019s, whatever a collaborator sends and whatever is shared', () => {
    for (const shareSources of [true, false]) {
      const attempts: unknown[][] = [
        [{ kind: 'sources', value: [] }],
        [{ kind: 'sources', value: [{ id: 'src_evil', name: 'evil' }] }],
        [{ kind: 'sources', value: [{ id: 'src_shop', name: 'pwned' }, { id: 'src_ops', name: 'ops' }] }],
        [{ kind: 'sources', value: [{ id: 'src_shop', name: 'shop' }] }],
      ];
      for (const changes of attempts) {
        const start = owned();
        const host = new HostCore(start, Date.now, { shareSources });
        expect(host.receivePatch('guest', editor(), 1, wire(changes))).toEqual({ ack: { clientSeq: 1 } });
        expect(host.file.sources).toEqual(start.sources);
      }
      // With something else in the same patch: that is taken, the list is not.
      const host = new HostCore(owned(), Date.now, { shareSources });
      const outcome = host.receivePatch('guest', editor(), 1, wire([{ kind: 'sources', value: [] }, { kind: 'title', value: 'Renamed' }]));
      expect(outcome.commit!.changes).toEqual([{ kind: 'title', value: 'Renamed' }]);
      expect(host.file.sources).toEqual(owned().sources);
    }
    // And their own copy says so at once, where references are shared and the list is on their screen.
    const { host, owner, guest, joined, connect } = session(true);
    const link = connect();
    guest.told.length = 0;
    const held = guest.file!;
    guest.file = withSources(held, [...held.sources!, { id: 'src_mine', name: 'mine' }]);
    joined.localChanged();
    link.settle();
    expect(guest.told).toEqual(['refused']);
    expect(guest.file.sources).toEqual(owner.file.sources);
    expect(owner.file.sources!.map((source) => source.id)).toEqual(['src_ops', 'src_shop']);
    host.end();
  });

  it('can be turned on while the session runs, and turning it off recalls nothing', () => {
    let file = owned();
    const before = JSON.stringify(file);
    const host = new HostCore(file);
    const guest = new Replica(host.snapshot(), 0);
    const deliver = (commit: Commit | null) => {
      if (!commit) return;
      const read = sanitizeChanges(wire(commit.changes), guest.confirmed, { fromOwner: true });
      expect(read.ok && guest.receiveCommit(commit.seq, read.changes)).toBe('applied');
    };
    expect(mentionsSources(guest.confirmed)).toBe(false);

    // On: every copy is given what it was never sent.
    deliver(host.setShareSources(true));
    expect(sharedContent(guest.confirmed)).toEqual(sharedContent(host.file));
    expect(host.setShareSources(true)).toBeNull();
    // Changing the choice never changes the owner's file.
    expect(JSON.stringify(host.file)).toBe(before);

    // Off: nothing is sent, and what the collaborator holds it still holds.
    expect(host.setShareSources(false)).toBeNull();
    expect(mentionsSources(guest.confirmed)).toBe(true);
    file = updateNode(host.file, 'n_api', { evidence: undefined });
    expect(host.commitLocal(file)).toBeNull();
    expect(evidenceById(guest.confirmed).get('node:n_api')).toEqual(CITED);
    // And a fresh copy from here on carries none again.
    expect(mentionsSources(host.snapshot())).toBe(false);
  });
});

/* ------------------------------------------- deleted, and brought back -- */

/** A collaborator's edit, as their copy makes it: proposed, taken by the owner, and confirmed back. */
function guestEdit(host: HostCore, guest: Replica, edit: (file: DraftDocument) => DraftDocument, clientId = 'guest', ledger = editor()): Commit | undefined {
  const before = guest.local;
  const patch = guest.propose(diffFile(before, edit(before)));
  if (!patch) return undefined;
  ledger.lastClientSeq = patch.clientSeq - 1;
  const outcome = host.receivePatch(clientId, ledger, patch.clientSeq, wire(patch.changes));
  if (!outcome.commit) {
    guest.acknowledge(patch.clientSeq);
    return undefined;
  }
  const read = sanitizeChanges(wire(outcome.commit.changes), guest.confirmed, { fromOwner: true });
  expect(read.ok && guest.receiveCommit(outcome.commit.seq, read.changes, patch.clientSeq)).toBe('applied');
  return outcome.commit;
}

describe('what a collaborator deletes and brings back, where references are not shared', () => {
  it('gets its references back when the collaborator undoes the deletion, in that commit, and they are never sent', () => {
    const start = owned();
    const host = new HostCore(start);
    const guest = new Replica(host.snapshot(), 0);
    const before = guest.local;

    const deletion = guestEdit(host, guest, (file) => removeElements(file, ['n_api'], []))!;
    expect(host.file.nodes.map((node) => node.id)).toEqual(['n_db']);
    expect(host.file.edges).toEqual([]);
    // The shape, the shape inside it and its connector: what each cited is held for the session.
    expect(host.keptReferences).toBe(3);

    // Undo, as the collaborator's copy sends it: the shape and what went with it, whole, as they held it.
    const undo = guestEdit(host, guest, () => before)!;
    expect(mentionsSources(deletion) || mentionsSources(undo)).toBe(false);
    expect(evidenceById(host.file)).toEqual(evidenceById(start));
    expect(host.file.sources).toEqual(start.sources);
    expect(host.keptReferences).toBe(0);
    // Every copy is still the owner's file, as far as it is shared.
    expect(sharedContent(guest.confirmed)).toEqual(sharedContent(withoutSourceReferences(host.file)));
    expect(mentionsSources(guest.confirmed)).toBe(false);
    // And again: delete, undo, redo, undo.
    guestEdit(host, guest, (file) => removeElements(file, ['n_api'], []));
    guestEdit(host, guest, () => before);
    guestEdit(host, guest, (file) => removeElements(file, ['n_api'], []));
    guestEdit(host, guest, () => before);
    expect(evidenceById(host.file)).toEqual(evidenceById(start));
  });

  it('gets them back when it comes as a re-sent whole value, with whatever else the collaborator changed', () => {
    const start = owned();
    const host = new HostCore(start);
    guestEdit(host, new Replica(host.snapshot(), 0), (file) => removeElements(file, ['n_api'], []));
    const { evidence: _evidence, inside: _inside, ...bare } = start.nodes[0]!;
    const outcome = host.receivePatch('guest', editor(), 7, wire([{ kind: 'node', id: 'n_api', room: '', value: { ...bare, text: 'Orders, renamed', x: 90 } }]));
    expect(mentionsSources(outcome.commit)).toBe(false);
    expect(host.file.nodes.find((node) => node.id === 'n_api')).toMatchObject({ text: 'Orders, renamed', evidence: CITED });
  });

  it('does not give references to something else that comes back under the same id', () => {
    const start = owned();
    const host = new HostCore(start);
    guestEdit(host, new Replica(host.snapshot(), 0), (file) => removeElements(file, ['n_api'], []));
    // The same id, as a data store: what the references were about is not this.
    host.receivePatch('guest', editor(), 7, wire([{ kind: 'node', id: 'n_api', room: '', value: createNode({ id: 'n_api', type: 'database', text: 'Orders', x: 0, y: 0 }) }]));
    expect(host.file.nodes.find((node) => node.id === 'n_api')).not.toHaveProperty('evidence');
    // Nor a connector with the same id between other ends.
    host.receivePatch('guest', editor(), 8, wire([{ kind: 'node', id: 'n_other', room: '', value: createNode({ id: 'n_other', type: 'service', text: 'Other', x: 0, y: 300 }) }, { kind: 'edge', id: 'e_rw', room: '', value: createEdge({ id: 'e_rw', source: 'n_other', target: 'n_db' }) }]));
    expect(host.file.edges.find((edge) => edge.id === 'e_rw')).not.toHaveProperty('evidence');
    // Once something else took the id, what was held for it is let go: the first thing does not get it later either.
    expect(host.keptReferences).toBe(1);
  });

  it('leaves the owner\u2019s own deletion alone: what the owner removed with its references in hand is not brought back', () => {
    const start = owned();
    const host = new HostCore(start);
    host.commitLocal(removeElements(start, ['n_api'], []));
    expect(host.keptReferences).toBe(0);
    const { evidence: _evidence, inside: _inside, ...bare } = start.nodes[0]!;
    host.receivePatch('guest', editor(), 1, wire([{ kind: 'node', id: 'n_api', room: '', value: bare }]));
    expect(host.file.nodes.find((node) => node.id === 'n_api')).not.toHaveProperty('evidence');
  });

  it('is the owner\u2019s to settle: brought back by the owner, it is as the owner brought it', () => {
    const { host, owner, guest, joined, wired, connect } = session();
    const start = owned();
    const link = connect();
    guest.file = removeElements(guest.file!, ['n_api'], []);
    joined.localChanged();
    link.settle();
    expect(owner.file.nodes.map((node) => node.id)).toEqual(['n_db']);
    expect(host.core.keptReferences).toBe(3);

    // The owner takes that person's changes back, as an edit of their own.
    const person = host.authorship.authors()[0]!;
    const reverted = host.authorship.revert(person, owner.file);
    owner.file = reverted.file;
    host.commitLocal();
    link.settle();
    expect(evidenceById(owner.file)).toEqual(evidenceById(start));
    expect(host.core.keptReferences).toBe(0);
    expect(sharedContent(guest.file!)).toEqual(sharedContent(withoutSourceReferences(owner.file)));
    // The one word about them a collaborator is sent is whether they are shared: `sources: false` at the door.
    for (const message of wired) expect(/"evidence"|"sources":\[|"kind":"sources"|Api\.java|Repo\.java|Controller\.java/.test(message)).toBe(false);
    host.end();
  });

  it('holds a bounded number, by count and by size, and lets the oldest go first', () => {
    const many = (count: number, size = 1): DraftDocument =>
      addNodes(
        createDocument('Many'),
        Array.from({ length: count }, (_unused, index) => ({ ...createNode({ id: `n_${index}`, type: 'service', text: `S${index}`, x: index * 200, y: 0 }), evidence: Array.from({ length: size }, (_also, at) => seen(`src/${'x'.repeat(200)}/${index}-${at}.ts`)) })),
      );
    const restoredAfter = (start: DraftDocument, limits: { count: number; bytes: number }) => {
      const host = new HostCore(start, Date.now, { keptReferences: limits });
      const guest = new Replica(host.snapshot(), 0);
      const before = guest.local;
      guestEdit(host, guest, (file) => removeElements(file, file.nodes.map((node) => node.id), []));
      const held = host.keptReferences;
      guestEdit(host, guest, () => before);
      return { held, cited: host.file.nodes.filter((node) => node.evidence).map((node) => node.id) };
    };
    // By count: the last ten that left are the ones held.
    expect(restoredAfter(many(25), { count: 10, bytes: 1_000_000 })).toEqual({ held: 10, cited: Array.from({ length: 10 }, (_unused, index) => `n_${index + 15}`) });
    // By size: each cites about 1.7 KB, so 5 KB holds two of them.
    const bySize = restoredAfter(many(6, 8), { count: 100, bytes: 5_000 });
    expect(bySize).toEqual({ held: 2, cited: ['n_4', 'n_5'] });
    // One too big to hold is not held, and takes nothing else's place.
    expect(restoredAfter(many(3, 8), { count: 100, bytes: 100 })).toEqual({ held: 0, cited: [] });
  });

  it('holds only what lets a collaborator\u2019s undo keep how references were read where they are shared, and nothing once the session has ended', () => {
    const shared = new HostCore(owned(), Date.now, { shareSources: true });
    const guest = new Replica(shared.snapshot(), 0);
    const before = guest.local;
    guestEdit(shared, guest, (file) => removeElements(file, ['n_api'], []));
    // The shape and the shape inside it.
    expect(shared.keptReferences).toBe(3);
    // They had them, so their undo brings them back itself, each entry as it was read.
    guestEdit(shared, guest, () => before);
    expect(evidenceById(shared.file)).toEqual(evidenceById(owned()));
    expect(shared.keptReferences).toBe(0);
    // Something else under the id is not what was held: what it sends is theirs.
    guestEdit(shared, guest, (file) => removeElements(file, ['n_api'], []));
    guestEdit(shared, guest, () => ({ ...before, nodes: before.nodes.map((node) => (node.id === 'n_api' ? { ...node, type: 'database' as const } : node)) }));
    expect(shared.file.nodes.find((node) => node.id === 'n_api')!.evidence!.some((entry) => entry.source !== undefined)).toBe(false);

    const { host, guest: other, joined, connect } = session();
    const link = connect();
    other.file = removeElements(other.file!, ['n_api'], []);
    joined.localChanged();
    link.settle();
    expect(host.core.keptReferences).toBe(3);
    host.end();
    expect(host.core.keptReferences).toBe(0);
  });
});

/* ------------------------------------------------- the size of what is shared -- */

/** What the owner's side believes the shared file weighs, and what it does weigh. */
const tracked = (host: HostCore): number => (host as unknown as { size: number }).size;
const shared = (host: HostCore): number => fileBytes(host.snapshot());
/** `growthOf` is close, not exact; this is far inside what it may be off by, and far outside what an attack needs. */
const closeTo = (host: HostCore): void => {
  const real = shared(host);
  expect(Math.abs(tracked(host) - real), `tracked ${tracked(host)}, real ${real}`).toBeLessThanOrEqual(Math.max(16 * 1024, real * 0.02));
};

describe('the size of the shared file, where references are not shared', () => {
  const cited = (count: number): DraftDocument =>
    addNodes(
      createDocument('Cited'),
      Array.from({ length: count }, (_unused, index) => ({
        ...createNode({ id: `n_${index}`, type: 'service', text: `S${index}`, x: index * 200, y: 0 }),
        evidence: Array.from({ length: 8 }, (_also, at) => seen(`src/${'p'.repeat(400)}/${index}-${at}.ts`, { symbol: 's'.repeat(190), explanation: 'e'.repeat(290), source: 'src_shop', via: 'compose/1' })),
      })),
    );

  it('is counted as it is shared: deleting and bringing back cited shapes moves it nowhere', () => {
    const host = new HostCore(cited(40));
    const guest = new Replica(host.snapshot(), 0);
    const before = guest.local;
    const start = shared(host);
    expect(tracked(host)).toBe(start);
    for (let round = 0; round < 80; round += 1) {
      guestEdit(host, guest, (file) => removeElements(file, file.nodes.map((node) => node.id), []));
      guestEdit(host, guest, () => before);
      // Never below what an empty file weighs, let alone below nothing.
      expect(tracked(host)).toBeGreaterThan(0);
    }
    closeTo(host);
    expect(shared(host)).toBe(start);
    // What each shape cited is no part of the count either way: a shape with references and one
    // without weigh the same to a collaborator, coming and going.
    const plain = new HostCore(withoutSourceReferences(cited(40)));
    expect(tracked(host)).toBe(tracked(plain));
  });

  it('cannot be talked down: after any amount of that, the cap still holds', () => {
    let now = 0;
    const host = new HostCore(cited(40), () => now);
    const guest = new Replica(host.snapshot(), 0);
    const before = guest.local;
    for (let round = 0; round < 80; round += 1) {
      guestEdit(host, guest, (file) => removeElements(file, file.nodes.map((node) => node.id), []));
      guestEdit(host, guest, () => before);
    }
    // Then as much as the counts allow, a patch at a time.
    const ledger = editor();
    const snippet = 'x'.repeat(LIMITS.maxCodeLength - 1000);
    let refused = false;
    for (let patch = 1; patch <= 12 && !refused; patch += 1) {
      now += 2000;
      const changes = Array.from({ length: 12 }, (_unused, index) => {
        const id = `big_${patch}_${index}`;
        return { kind: 'node', id, room: '', value: { id, type: 'code', x: index * 300, y: patch * 300, width: 240, height: 160, z: 0, code: snippet, language: 'plaintext' } };
      });
      ledger.lastClientSeq = 1000 + patch - 1;
      refused = host.receivePatch('guest', ledger, 1000 + patch, changes).ack?.rejected === 'limits';
      expect(shared(host)).toBeLessThanOrEqual(MAX_SHARED_FILE_BYTES);
    }
    expect(refused).toBe(true);
  });

  it('stays the real size of what is shared, whatever collaborators send', () => {
    const counter = { n: 0 };
    fc.assert(
      fc.property(fc.integer(), fc.integer({ min: 10, max: 60 }), (seed, steps) => {
        const rng = rngFrom(seed);
        let start = seededFile(rng, 8);
        for (let i = 0; i < 12; i += 1) start = citeEdit(start, rng, counter);
        // And every shape citing as much as a shape can: what a miscount would be made of.
        const heavy = Array.from({ length: 8 }, (_unused, at) => seen(`src/${'p'.repeat(400)}/${at}.ts`, { symbol: 's'.repeat(190), explanation: 'e'.repeat(290) }));
        start = { ...start, nodes: start.nodes.map((node) => ({ ...node, evidence: heavy })) };
        const host = new HostCore(start);
        const guest = new Replica(host.snapshot(), 0);
        const undo: DraftDocument[] = [];
        for (let step = 0; step < steps; step += 1) {
          const roll = rng();
          if (roll < 0.15) {
            // The owner cites, or edits: none of the first is shared, all of the second is.
            host.commitLocal(rng() < 0.6 ? citeEdit(host.file, rng, counter) : randomEdit(host.file, rng));
            const changes = diffFile(guest.confirmed, host.snapshot());
            if (changes.length > 0) guest.reset(host.snapshot(), host.seq);
          } else if (roll < 0.4) {
            // Delete some shapes, cited or not, with what goes with them.
            undo.push(guest.local);
            guestEdit(host, guest, (file) => removeElements(file, file.nodes.filter(() => rng() < 0.5).map((node) => node.id), []));
          } else if (roll < 0.6 && undo.length > 0) {
            // Bring a past state back, whole: an undo, as their copy sends it.
            const past = undo.pop()!;
            guestEdit(host, guest, () => past);
          } else if (roll < 0.75) {
            // Try a reference of their own.
            guestEdit(host, guest, (file) => citeEdit(file, rng, counter));
          } else {
            guestEdit(host, guest, (file) => randomEdit(file, rng));
          }
          closeTo(host);
          expect(shared(host)).toBeLessThanOrEqual(MAX_SHARED_FILE_BYTES);
        }
      }),
      { seed: 20261130, numRuns: 150 },
    );
  });

  it('is measured again when the count has fallen far, not only when it nears the cap', () => {
    let now = 0;
    const host = new HostCore(cited(40), () => now);
    // However the count came to be wrong, low is the direction that matters.
    (host as unknown as { size: number }).size = -5_000_000;
    now += 5;
    host.receivePatch('guest', editor(), 1, wire([{ kind: 'fields', target: 'node', id: 'n_0', set: { text: 'Renamed' } }]));
    closeTo(host);
  });
});

/* --------------------------------------------------------- over the wire -- */

/** A clock that never fires: these sessions are driven by hand. */
const stillClock: Clock = { now: () => 0, setTimeout: () => 0, clearTimeout: () => {} };

function session(shareSources?: boolean) {
  const owner = { file: owned() };
  const host = new HostSession(
    { readFile: () => owner.file, applyRemote: (next) => ((owner.file = next), true), isBusy: () => false, appVersion: PRODUCT.version },
    { peers: () => {}, presence: () => {} },
    { name: 'Owner' },
    stillClock,
    shareSources === undefined ? {} : { shareSources },
  );
  const guest = { file: null as DraftDocument | null, told: [] as string[] };
  const joined = new GuestSession(
    { readFile: () => guest.file!, applyRemote: (file) => ((guest.file = file), true), isBusy: () => false, open: (file) => (guest.file = file), setAccess: () => {}, appVersion: PRODUCT.version, name: 'Guest' },
    {
      status: () => {},
      joined: () => {},
      peers: () => {},
      presence: () => {},
      presenter: () => {},
      rejected: () => {},
      unconfirmed: () => {},
      tooLarge: () => {},
      sources: (shared) => guest.told.push(shared ? 'shared' : 'not shared'),
      referencesNotShared: () => guest.told.push('refused'),
    },
    stillClock,
  );
  /** Everything the owner's end ever put on the wire, across every connection. */
  const wired: string[] = [];
  const connect = () => {
    const pair = loopbackPair();
    host.attach(pair.a, { role: 'editor' });
    joined.connect(pair.b);
    const settle = () => {
      for (let i = 0; i < 50 && pair.pump() > 0; i += 1);
      wired.push(...pair.sent.a.splice(0));
      sentByGuest.push(...pair.sent.b.splice(0));
    };
    settle();
    return { settle, drop: pair.drop };
  };
  /** Everything the collaborator's end put on the wire. */
  const sentByGuest: string[] = [];
  return { host, owner, guest, joined, wired, sentByGuest, connect };
}

describe('a whole session, as it goes over the wire', () => {
  it('never puts a source reference on the wire: at join, in any change either way, or on coming back', () => {
    const { host, owner, guest, joined, wired, connect } = session();
    const start = owned();
    const first = connect();
    expect(sharedContent(guest.file!)).toEqual(sharedContent(withoutSourceReferences(owner.file)));

    // The owner cites something new and renames something in one edit.
    owner.file = updateNode(owner.file, 'n_db', { text: 'Orders store', evidence: [seen('db/schema.sql', { source: 'src_shop' })] });
    host.commitLocal();
    owner.file = withSources(owner.file, [...owner.file.sources!, { id: 'src_third', name: 'third' }]);
    host.commitLocal();
    first.settle();
    expect(guest.file!.nodes.find((node) => node.id === 'n_db')).toMatchObject({ text: 'Orders store' });

    // The collaborator renames, and tries to plant a reference and clear one.
    guest.file = updateNode(updateNode(guest.file!, 'n_api', { text: 'Orders', evidence: [seen('planted.ts')] }), 'n_db', { evidence: [seen('planted-too.ts')] });
    joined.localChanged();
    first.settle();
    expect(owner.file.nodes[0]).toMatchObject({ text: 'Orders', evidence: CITED });
    expect(owner.file.nodes[1]!.evidence).toEqual([seen('db/schema.sql', { source: 'src_shop' })]);

    // The connection drops and they come back: a fresh copy, and the same projection of the file.
    first.drop();
    owner.file = updateEdge(owner.file, 'e_rw', { label: 'reads and writes', evidence: [seen('src/orders/Repo.java', { source: 'src_shop', line: 9 })] });
    host.commitLocal();
    const second = connect();
    second.settle();

    expect(wired.length).toBeGreaterThan(3);
    // The one word about them a collaborator is sent is whether they are shared: `sources: false` at the door.
    for (const message of wired) expect(/"evidence"|"sources":\[|"kind":"sources"|src_shop|src_ops|src_third|Api\.java|schema\.sql|Repo\.java/.test(message), message.slice(0, 80)).toBe(false);
    // What the collaborator planted locally is gone from their copy once the owner answered.
    expect(JSON.stringify(guest.file)).not.toMatch(/"evidence"|"sources"/);
    expect(sharedContent(guest.file!)).toEqual(sharedContent(withoutSourceReferences(owner.file)));
    // And the owner's references are the owner's own edits, nothing else.
    expect(owner.file.sources!.map((source) => source.id)).toEqual(['src_ops', 'src_shop', 'src_third']);
    expect(evidenceById(owner.file).get('node:n_ctl')).toEqual(evidenceById(start).get('node:n_ctl'));
    host.end();
  });

  it('carries them when the owner chose to, from the first copy on', () => {
    const { host, owner, guest, connect } = session(true);
    const link = connect();
    expect(sharedContent(guest.file!)).toEqual(sharedContent(owner.file));
    expect(guest.file!.sources).toEqual(owner.file.sources);
    owner.file = updateNode(owner.file, 'n_db', { evidence: [seen('db/schema.sql', { source: 'src_shop' })] });
    host.commitLocal();
    link.settle();
    expect(guest.file!.nodes.find((node) => node.id === 'n_db')!.evidence).toEqual([seen('db/schema.sql', { source: 'src_shop' })]);
    host.end();
  });

  it('gives everyone what they were never sent when the owner turns it on mid-session, and changes nothing of the owner’s', () => {
    const { host, owner, guest, connect } = session();
    const link = connect();
    const before = JSON.stringify(owner.file);
    expect(JSON.stringify(guest.file)).not.toMatch(/"evidence"/);
    host.setShareSources(true);
    link.settle();
    expect(sharedContent(guest.file!)).toEqual(sharedContent(owner.file));
    expect(JSON.stringify(owner.file)).toBe(before);
    // Off again: no message, and nothing taken back.
    const held = JSON.stringify(sharedContent(guest.file!));
    host.setShareSources(false);
    link.settle();
    expect(JSON.stringify(sharedContent(guest.file!))).toBe(held);
    expect(JSON.stringify(owner.file)).toBe(before);
    host.end();
  });
});

describe('what the owner\'s session says of the choice', () => {
  it('says whether references are being shared, as it was started and as it was last set', () => {
    const off = session();
    expect(off.host.sharesSources).toBe(false);
    off.connect();
    off.host.setShareSources(true);
    expect(off.host.sharesSources).toBe(true);
    // Saying the same again changes nothing.
    off.host.setShareSources(true);
    expect(off.host.sharesSources).toBe(true);
    off.host.setShareSources(false);
    expect(off.host.sharesSources).toBe(false);

    const on = session(true);
    expect(on.host.sharesSources).toBe(true);
    // A session that has ended takes no change, and goes on saying how it stood.
    on.host.end();
    on.host.setShareSources(false);
    expect(on.host.sharesSources).toBe(true);
    off.host.end();
  });
});

describe('what a collaborator knows of the choice', () => {
  it('is told at the door whether references are shared, and again whenever that changes', () => {
    const off = session();
    off.connect();
    expect(off.joined.sharesSources).toBe(false);
    expect(off.guest.told).toEqual(['not shared']);
    expect(JSON.parse(off.wired[0]!)).toMatchObject({ t: 'welcome', sources: false });

    const on = session(true);
    const link = on.connect();
    expect(on.joined.sharesSources).toBe(true);
    expect(on.guest.told).toEqual(['shared']);

    on.host.setShareSources(false);
    link.settle();
    expect(on.joined.sharesSources).toBe(false);
    on.host.setShareSources(true);
    link.settle();
    expect(on.joined.sharesSources).toBe(true);
    expect(on.guest.told).toEqual(['shared', 'not shared', 'shared']);
    // Saying the same thing again says nothing.
    on.host.setShareSources(true);
    link.settle();
    expect(on.guest.told).toHaveLength(3);
    // And someone coming back is told how it stands now, not how it stood when they left.
    link.drop();
    on.host.setShareSources(false);
    on.connect();
    expect(on.joined.sharesSources).toBe(false);
    off.host.end();
    on.host.end();
  });

  it('is told at once when their own edit to a reference was not taken, and sees it not taken', () => {
    const { host, owner, guest, joined, sentByGuest, connect } = session();
    const link = connect();
    guest.told.length = 0;
    const sentBefore = sentByGuest.length;

    // Only a reference: nothing is sent, the copy on screen is as it was, and they are told.
    const clean = guest.file!;
    guest.file = updateNode(clean, 'n_db', { evidence: [seen('mine.ts')] });
    joined.localChanged();
    expect(guest.told).toEqual(['refused']);
    expect(guest.file).toBe(clean);
    link.settle();
    expect(sentByGuest.slice(sentBefore).filter((message) => JSON.parse(message).t === 'patch')).toEqual([]);

    // A rename and a reference in one edit: the rename is theirs and is sent; the reference is not, and is not kept on screen.
    guest.file = updateNode(guest.file, 'n_db', { text: 'Store', evidence: [seen('mine.ts')] });
    joined.localChanged();
    expect(guest.told).toEqual(['refused', 'refused']);
    expect(guest.file.nodes.find((node) => node.id === 'n_db')).toMatchObject({ text: 'Store' });
    expect(guest.file.nodes.find((node) => node.id === 'n_db')).not.toHaveProperty('evidence');
    link.settle();
    const patches = sentByGuest.slice(sentBefore).filter((message) => JSON.parse(message).t === 'patch');
    expect(patches).toHaveLength(1);
    expect(mentionsSources(patches[0])).toBe(false);
    expect(/mine\.ts/.test(patches[0]!)).toBe(false);
    expect(owner.file.nodes.find((node) => node.id === 'n_db')).toMatchObject({ text: 'Store' });

    // A shape that arrives citing something (a paste from their own diagram): the shape is theirs to add, what it cites is not.
    guest.file = addNodes(guest.file, [{ ...createNode({ id: 'n_pasted', type: 'service', text: 'Pasted', x: 0, y: 500 }), evidence: [seen('theirs.ts', { source: 'src_theirs' })] }]);
    joined.localChanged();
    link.settle();
    expect(guest.told).toEqual(['refused', 'refused', 'refused']);
    expect(guest.file.nodes.find((node) => node.id === 'n_pasted')).not.toHaveProperty('evidence');
    expect(owner.file.nodes.find((node) => node.id === 'n_pasted')).toMatchObject({ text: 'Pasted' });
    expect(owner.file.nodes.find((node) => node.id === 'n_pasted')).not.toHaveProperty('evidence');

    // An ordinary edit says nothing.
    guest.file = updateNode(guest.file, 'n_db', { text: 'Orders store' });
    joined.localChanged();
    link.settle();
    expect(guest.told).toHaveLength(3);
    host.end();
  });

  it('takes their edit to a reference when references are shared, and says nothing', () => {
    const { host, owner, guest, joined, connect } = session(true);
    const link = connect();
    guest.told.length = 0;
    guest.file = updateNode(guest.file!, 'n_db', { evidence: [seen('mine.ts', { source: 'src_shop' })] });
    joined.localChanged();
    link.settle();
    expect(guest.told).toEqual([]);
    // Taken as a reference they wrote: never as one a reader of the source found.
    expect(owner.file.nodes.find((node) => node.id === 'n_db')!.evidence).toEqual([seen('mine.ts')]);
    expect(guest.file.nodes.find((node) => node.id === 'n_db')!.evidence).toEqual([seen('mine.ts')]);
    host.end();
  });

  it('reads the message strictly', () => {
    expect(readHostMessage({ t: 'sources', shared: true })).toEqual({ t: 'sources', shared: true });
    expect(readHostMessage({ t: 'sources', shared: false, extra: '/Users/someone' })).toEqual({ t: 'sources', shared: false });
    for (const bad of [{ t: 'sources' }, { t: 'sources', shared: 'yes' }, { t: 'sources', shared: 1 }, { t: 'sources', shared: null }]) expect(readHostMessage(bad)).toBeNull();
  });
});

/* ------------------------------------------------------------ convergence -- */

/** An edit to what something cites, or to the list of sources: what the app's own inspector and a connection make. */
function citeEdit(file: DraftDocument, rng: Rng, counter: { n: number }): DraftDocument {
  counter.n += 1;
  const roll = rng();
  if (roll < 0.15) {
    const sources = [...(file.sources ?? [])];
    if (sources.length > 0 && rng() < 0.4) sources.splice(Math.floor(rng() * sources.length), 1);
    else if (sources.length < 6) sources.push({ id: `src_${counter.n}`, name: `source ${counter.n}` });
    return withSources(file, sources);
  }
  const rooms = roomsOf(file).filter((room) => room.graph.nodes.length > 0);
  const room = rooms[Math.floor(rng() * rooms.length)];
  if (!room) return file;
  const view = viewOf(file, room.path)!;
  const entry = seen(`src/file${counter.n}.ts`, { ...(rng() < 0.6 ? { source: `src_${Math.floor(rng() * 4)}` } : {}), ...(rng() < 0.3 ? { dirty: true as const } : {}), ...(rng() < 0.5 ? { via: 'compose/1' } : {}), ...(rng() < 0.5 ? { line: 1 + Math.floor(rng() * 90) } : {}) });
  const onEdge = view.edges.length > 0 && rng() < 0.35;
  if (onEdge) {
    const edge = view.edges[Math.floor(rng() * view.edges.length)]!;
    const evidence = rng() < 0.25 ? undefined : [...(edge.evidence ?? []), entry].slice(-3);
    return embed(file, room.path, updateEdge(view, edge.id, { evidence }));
  }
  const node = view.nodes[Math.floor(rng() * view.nodes.length)]!;
  const evidence = rng() < 0.25 ? undefined : [...(node.evidence ?? []), entry].slice(-3);
  return embed(file, room.path, updateNode(view, node.id, { evidence }));
}

function converge(shareSources: boolean, seed: number, ticks: number, counter: { n: number; cited: number }): void {
  const rng = rngFrom(seed);
  let start = seededFile(rng, 8);
  for (let i = 0; i < 6; i += 1) start = citeEdit(start, rng, counter);
  const host = new HostCore(start, Date.now, { shareSources });
  const asSent = (file: DraftDocument) => (shareSources ? file : withoutSourceReferences(file));
  let hostFile = start;
  const guests = [0, 1, 2].map((i) => ({
    id: `peer-${i}`,
    ledger: { role: 'editor' as const, lastClientSeq: 0 },
    replica: new Replica(host.snapshot(), 0),
    inbox: [] as { seq?: number; changes?: unknown; clientSeq?: number; ack?: number; origin?: string }[],
    outbox: [] as { clientSeq: number; changes: unknown }[],
  }));
  const broadcast = (commit: Commit) => {
    if (!shareSources) expect(/"evidence"|"sources"/.test(JSON.stringify(commit))).toBe(false);
    for (const guest of guests) guest.inbox.push(wire(commit));
  };

  const deliverToHost = (guest: (typeof guests)[number]) => {
    const patch = guest.outbox.shift();
    if (!patch) return;
    const before = host.file;
    const was = indexOf(before);
    const outcome = host.receivePatch(guest.id, guest.ledger, patch.clientSeq, wire(patch.changes));
    if (!shareSources) {
      // Whatever was sent: everything still there cites what it cited, nothing new cites anything,
      // and the list of sources is the owner's.
      const cited = evidenceById(host.file);
      const citedBefore = evidenceById(before);
      for (const [key, evidence] of cited) {
        const [kind, id] = key.split(/:(.*)/s) as ['node' | 'edge', string];
        const existed = (kind === 'node' ? was.nodes : was.edges).has(id);
        expect(evidence, key).toEqual(existed ? citedBefore.get(key) : undefined);
      }
      expect(host.file.sources).toEqual(before.sources);
    }
    if (outcome.commit) {
      hostFile = host.file;
      broadcast(outcome.commit);
    } else guest.inbox.push({ ack: outcome.ack!.clientSeq });
  };
  const deliverToGuest = (guest: (typeof guests)[number]) => {
    const message = guest.inbox.shift();
    if (!message) return;
    if (message.ack !== undefined) return guest.replica.acknowledge(message.ack);
    const changes = sanitizeChanges(message.changes, guest.replica.confirmed, { fromOwner: true });
    expect(changes.ok).toBe(true);
    if (!changes.ok) return;
    const own = message.origin === guest.id ? message.clientSeq : undefined;
    expect(guest.replica.receiveCommit(message.seq!, changes.changes, own)).toBe('applied');
  };

  for (let tick = 0; tick < ticks; tick += 1) {
    const roll = rng();
    const guest = guests[Math.floor(rng() * guests.length)]!;
    if (roll < 0.2) {
      const next = rng() < 0.5 ? citeEdit(hostFile, rng, counter) : randomEdit(hostFile, rng);
      const commit = host.commitLocal(next);
      hostFile = host.file;
      if (commit) broadcast(commit);
    } else if (roll < 0.5) {
      // A collaborator edits, and as often as not tries its hand at references too.
      const before = guest.replica.local;
      const edited = rng() < 0.5 ? citeEdit(before, rng, counter) : randomEdit(before, rng);
      const patch = guest.replica.propose(diffFile(before, edited));
      if (patch) guest.outbox.push({ clientSeq: patch.clientSeq, changes: wire(patch.changes) });
    } else if (roll < 0.75) deliverToHost(guest);
    else deliverToGuest(guest);
  }
  while (guests.some((guest) => guest.outbox.length > 0 || guest.inbox.length > 0)) {
    for (const guest of guests) {
      deliverToHost(guest);
      deliverToGuest(guest);
    }
  }

  for (const guest of guests) {
    expect(guest.replica.pending).toHaveLength(0);
    expect(guest.replica.seq).toBe(host.seq);
    expect(sharedContent(guest.replica.confirmed)).toEqual(sharedContent(asSent(host.file)));
    expect(sharedContent(guest.replica.local)).toEqual(sharedContent(asSent(host.file)));
  }
  if (hasSourceReferences(host.file)) counter.cited += 1;
  // A fresh copy is the same thing every copy already holds.
  expect(sharedContent(host.snapshot())).toEqual(sharedContent(asSent(host.file)));
  const parsed = parseDocument(wire(host.file));
  expect(parsed.ok && parsed.repairs).toEqual([]);
}

describe('with evidence present, every copy still converges', () => {
  it('on the owner’s file without its references, when they are not shared', () => {
    const counter = { n: 0, cited: 0 };
    fc.assert(fc.property(fc.integer(), fc.integer({ min: 20, max: 120 }), (seed, ticks) => converge(false, seed, ticks, counter)), { seed: 20261129, numRuns: 120 });
    // Often enough to mean something: the owner's file really did cite things at the end.
    expect(counter.cited).toBeGreaterThan(100);
  });

  it('on the owner’s whole file, when they are', () => {
    const counter = { n: 0, cited: 0 };
    fc.assert(fc.property(fc.integer(), fc.integer({ min: 20, max: 120 }), (seed, ticks) => converge(true, seed, ticks, counter)), { seed: 20261129, numRuns: 120 });
    expect(counter.cited).toBeGreaterThan(100);
  });

  it('reproduces a later version from an earlier one, with and without its references', () => {
    const counter = { n: 0 };
    fc.assert(
      fc.property(fc.integer(), fc.integer({ min: 1, max: 30 }), (seed, steps) => {
        const rng = rngFrom(seed);
        const versions = [seededFile(rng, 6)];
        for (let i = 0; i < steps; i += 1) versions.push(rng() < 0.5 ? citeEdit(versions[versions.length - 1]!, rng, counter) : randomEdit(versions[versions.length - 1]!, rng));
        const from = versions[Math.floor(rng() * versions.length)]!;
        const to = versions[Math.floor(rng() * versions.length)]!;
        expect(sharedContent(applyChanges(from, diffFile(from, to)))).toEqual(sharedContent(to));
        // Left out of both: the later version of everything else, and every reference as it was.
        const off = { sources: false };
        const changes = diffFile(from, to, off);
        expect(/"evidence"|"sources"/.test(JSON.stringify(changes))).toBe(false);
        const applied = applyChanges(from, changes, off);
        expect(sharedContent(withoutSourceReferences(applied))).toEqual(sharedContent(withoutSourceReferences(to)));
        expect(applied.sources).toEqual(from.sources);
        const kept = evidenceById(from);
        for (const [key, evidence] of evidenceById(applied)) expect(evidence, key).toEqual(kept.get(key));
      }),
      { seed: 20261129, numRuns: 300 },
    );
  });
});

describe('a connector a person confirmed across two sources', () => {
  /** The connector of `owned`, citing both sources, and joined by the owner. */
  const joined = (): DraftDocument => {
    const file = owned();
    return { ...file, edges: file.edges.map((edge) => ({ ...edge, evidence: [...edge.evidence!, seen('deploy/compose.yml', { source: 'src_ops' })], confirmed: true as const })) };
  };

  it('travels with the references: told where they are shared, never where they are not', () => {
    const file = joined();
    const shared = diffFile(createDocument('Owned'), file);
    expect(JSON.stringify(shared)).toContain('"confirmed":true');
    const unshared = diffFile(createDocument('Owned'), file, { sources: false });
    expect(JSON.stringify(unshared)).not.toContain('confirmed');
    expect(withoutSourceReferences(file).edges[0]).not.toHaveProperty('confirmed');
    // A change to it alone is a change to the references: not told to whoever is not shown them.
    const unjoined = { ...file, edges: file.edges.map(({ confirmed: _confirmed, ...edge }) => edge) };
    expect(diffFile(unjoined, file, { sources: false })).toEqual([]);
  });

  it('is kept by the owner whatever someone the references are not shared with sends', () => {
    const file = joined();
    const edge = file.edges[0]!;
    const relabelled = applyChanges(file, [{ kind: 'edge', id: edge.id, room: 'root', value: { ...withoutSourceReferences(file).edges[0]!, label: 'reads' } } as Change], { sources: false });
    expect(relabelled.edges[0]).toMatchObject({ label: 'reads', confirmed: true, evidence: edge.evidence });
    const cleared = applyChanges(file, [{ kind: 'fields', target: 'edge', id: edge.id, set: {}, unset: ['confirmed'] } as Change], { sources: false });
    expect(cleared.edges[0]!.confirmed).toBe(true);
  });

  it('is held to naming two sources whenever a file is read', () => {
    const file = joined();
    const reopened = parseDocument(JSON.stringify(file));
    expect(reopened.ok && reopened.document.edges[0]!.confirmed).toBe(true);
    const oneSource = parseDocument(JSON.stringify({ ...file, edges: file.edges.map((edge) => ({ ...edge, evidence: [seen('src/orders/Repo.java', { source: 'src_shop' })] })) }));
    expect(oneSource.ok && oneSource.document.edges[0]!.confirmed).toBeUndefined();
    const notTrue = parseDocument(JSON.stringify({ ...file, edges: file.edges.map((edge) => ({ ...edge, confirmed: 'yes' })) }));
    expect(notTrue.ok && notTrue.document.edges[0]!.confirmed).toBeUndefined();
  });
});
