import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '../src/document/factory';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import type { Command } from '../src/commands/types';
import { seedGallery } from './fixtures/gallery';
import { useGalleryStore } from '../src/store/galleryStore';
import { stubContext, stubPlayback } from './commandStubs';

vi.mock('../src/lib/preferences', () => ({
  readPreference: () => null,
  writePreference: () => {},
  removePreference: () => {},
}));

const { commandsFor } = await import('../src/commands/registry');
const { rank, rankLoose } = await import('../src/commands/fuzzy');
const { RECENT_SUGGESTED, SUGGESTED, suggestionsFor } = await import('../src/commands/suggest');

function reset() {
  __resetInteraction();
  useEditorStore.setState({
    document: createDocument('Suggest'),
    path: [],
    outer: null,
    liveViewport: null,
    history: { past: [], future: [] },
    selection: { nodes: [], edges: [] },
    clipboard: null,
    revision: 0,
    mode: 'edit',
    flowPlayback: { active: false, flowId: null, step: 0 },
    focus: { active: false, nodeIds: [], edgeIds: [] },
    selectedFlowId: null,
  });
  useUiStore.setState({ commandPaletteOpen: false, readOnly: null, flowTrace: null });
  useGalleryStore.setState({ snapshot: null });
}

/** The opening list for the editor as it stands: each heading with the ids under it. */
function opening(recent: string[] = [], overrides: Parameters<typeof stubContext>[0] = {}) {
  const ctx = stubContext(overrides);
  const commands = commandsFor(ctx);
  const suggestions = suggestionsFor(ctx, commands, recent);
  return { ctx, commands, suggestions, shelves: suggestions?.sections.map((section) => [section.label, section.commands.map((command) => command.id)] as const) ?? null };
}

const add = (type: 'service' | 'database' | 'queue' | 'group', text: string, x = 0) => useEditorStore.getState().addNode({ type, x, y: 0, text });
const select = (nodes: string[], edges: string[] = []) => useEditorStore.getState().setSelection({ nodes, edges });

describe('suggestionsFor — what ⌘K opens on', () => {
  beforeEach(reset);

  it('an empty view offers the shapes a diagram starts with, then one way to begin from something', () => {
    expect(opening().shelves).toEqual([
      ['Start drawing', ['add-service', 'add-database', 'add-queue', 'add-actor', 'add-boundary']],
      ['Or begin with', ['browse-starters']],
    ]);
  });

  it('a drawn view with nothing selected offers a shape to add and what the view can do', () => {
    const api = add('service', 'API');
    const db = add('database', 'Ledger', 300);
    useEditorStore.getState().connect(api.id, db.id);
    select([]);
    expect(opening().shelves).toEqual([
      ['Add', ['add-service', 'add-database', 'add-queue']],
      ['This view', ['tidy', 'arrange', 'present']],
    ]);
  });

  it('leads with the shapes the view’s own level reaches for', () => {
    useEditorStore.getState().setViewLevel('context');
    expect(opening().shelves![0]).toEqual(['Start drawing', ['add-actor', 'add-service', 'add-database', 'add-queue', 'add-boundary']]);
  });

  it('one shape: connect it, what its kind is for, then the everyday edits; never Delete', () => {
    const queue = add('queue', 'Orders');
    select([queue.id]);
    const { shelves, commands } = opening();
    expect(shelves).toEqual([
      ['Orders', ['connect-to', 'add-consumer', 'add-dead-letter-queue', 'edit-text']],
      ['This view', ['tidy', 'arrange']],
    ]);
    // The catalogue does offer it; the opening list just never puts it under the first Enter.
    expect(commands.map((command) => command.id)).toContain('delete');
  });

  it('several shapes: make them one, lay them out, line them up', () => {
    const api = add('service', 'API');
    const db = add('database', 'Ledger', 300);
    select([api.id, db.id]);
    expect(opening().shelves).toEqual([
      ['2 shapes', ['group', 'arrange-selection', 'align-left', 'align-top']],
      ['This view', ['tidy', 'arrange']],
    ]);
  });

  it('one connector: what it means, then which way it runs', () => {
    const api = add('service', 'API');
    const db = add('database', 'Ledger', 300);
    const edge = useEditorStore.getState().connect(api.id, db.id)!;
    select([], [edge.id]);
    expect(opening().shelves![0]).toEqual(['Connector', ['edit-text', 'edge-semantic', 'edge-reverse', 'edge-add-to-flow']]);
  });

  it('a view-only diagram is offered looking and copying out, and nothing that edits', () => {
    const api = add('service', 'API');
    const db = add('database', 'Ledger', 300);
    useEditorStore.getState().connect(api.id, db.id);
    select([]);
    const { shelves, suggestions } = opening([], { ui: { ...useUiStore.getState(), readOnly: { sharedTitle: 'Shared' } } });
    // The shapes to add are not in a view-only catalogue, so their places go to what is.
    expect(shelves).toEqual([['This view', ['present', 'fit', 'flow-manage', 'outline', 'checks', 'export']]]);
    expect(suggestions!.sections.flatMap((section) => section.commands).every((command) => !command.id.startsWith('add-'))).toBe(true);
  });

  it('a presentation lists its own few commands whole, and suggests nothing from outside it', () => {
    add('service', 'API');
    useEditorStore.setState({ mode: 'present' });
    const idle = opening(['add-service']);
    expect(idle.commands.length).toBeLessThanOrEqual(SUGGESTED + RECENT_SUGGESTED);
    expect(idle.suggestions).toBeNull();

    // Mid-flow there are more than a glance holds: the first of them, in the registry's own order.
    for (const title of ['Checkout', 'Refund']) useEditorStore.getState().createFlow(title);
    const flows = useEditorStore.getState().document.flows;
    const playing = opening(['add-service'], {
      playback: stubPlayback({ active: true, canStart: true, flow: flows[0]!, flows, flowIndex: 0, steps: [], step: 1 }),
    });
    expect(playing.commands.length).toBeGreaterThan(SUGGESTED + RECENT_SUGGESTED);
    expect(playing.shelves).toEqual([['Presenting', playing.commands.slice(0, SUGGESTED).map((command) => command.id)]]);
    expect(playing.shelves![0]![1].slice(0, 2)).toEqual(['step-next', 'step-previous']);
    expect(playing.commands.every((command) => !command.id.startsWith('add-'))).toBe(true);
  });

  it('only ever suggests what the catalogue offers right now, each command once', () => {
    const api = add('service', 'API');
    const situations: (() => void)[] = [
      () => select([]),
      () => select([api.id]),
      () => {
        const db = add('database', 'Ledger', 300);
        select([api.id, db.id]);
      },
      () => useEditorStore.setState({ mode: 'present' }),
    ];
    for (const arrange of situations) {
      arrange();
      const { commands, suggestions } = opening(['add-service', 'tidy', 'no-such-command', 'arrange']);
      if (!suggestions) continue;
      const offered = new Set(commands.map((command) => command.id));
      const listed = suggestions.sections.flatMap((section) => section.commands.map((command) => command.id));
      for (const id of listed) expect(offered.has(id), id).toBe(true);
      expect(new Set(listed).size).toBe(listed.length);
      expect(listed.length).toBeLessThanOrEqual(SUGGESTED + RECENT_SUGGESTED);
      expect(suggestions.omitted).toBe(new Set(commands.map((command) => command.id)).size - listed.length);
    }
  });

  it('lists recent commands under their own heading: applicable ones only, newest first, never one already suggested', () => {
    const { shelves } = opening(['add-service', 'shortcuts', 'delete', 'about', 'export']);
    // Add Service is already the first suggestion; Delete does not apply with nothing selected.
    expect(shelves!.at(-1)).toEqual(['Recent', ['shortcuts', 'about']]);
    expect(opening(['add-service', 'add-queue']).shelves!.some(([label]) => label === 'Recent')).toBe(false);
  });

  it('never offers what takes something out, however it is marked or however lately it was used', () => {
    const queue = add('queue', 'Orders');
    useEditorStore.getState().addDeadLetterQueue(queue.id);
    select([queue.id]);
    const { commands, suggestions } = opening(['delete', 'remove-dead-letter-queue', 'delete-keep-lines']);
    // Both apply here, and Remove DLQ is the Queue's `primary` action: still neither is offered first.
    expect(commands.map((command) => command.id)).toEqual(expect.arrayContaining(['delete', 'remove-dead-letter-queue']));
    const listed = suggestions!.sections.flatMap((section) => section.commands.map((command) => command.id));
    expect(listed).not.toContain('delete');
    expect(listed).not.toContain('delete-keep-lines');
    expect(listed).not.toContain('remove-dead-letter-queue');
  });

  it('gives the same list for the same situation, whatever was used lately', () => {
    add('service', 'API');
    select([]);
    const plain = opening().shelves!;
    const used = opening(['copy-image', 'zoom-in']).shelves!;
    // History adds its own heading underneath; it never reorders what the situation offers.
    expect(used.slice(0, plain.length)).toEqual(plain);
  });

  it('the opening list never repeats the Arrange variants, which stay in the catalogue', () => {
    const api = add('service', 'API');
    const db = add('database', 'Ledger', 300);
    useEditorStore.getState().connect(api.id, db.id);
    select([]);
    const { commands, suggestions } = opening();
    const listed = suggestions!.sections.flatMap((section) => section.commands.map((command) => command.id));
    expect(listed.filter((id) => id.startsWith('arrange'))).toEqual(['arrange']);
    expect(commands.map((command) => command.id)).toEqual(expect.arrayContaining(['arrange-across', 'arrange-down', 'arrange-roomy', 'arrange-snug']));
  });
});

describe('searching the catalogue in a developer’s words', () => {
  beforeEach(async () => {
    reset();
    await seedGallery();
    const api = add('service', 'API');
    const db = add('database', 'Ledger', 300);
    useEditorStore.getState().connect(api.id, db.id);
    select([]);
  });

  const found = (query: string): Command[] => {
    const commands = commandsFor(stubContext());
    const strict = rank(query, commands);
    return (strict.length > 0 ? strict : rankLoose(query, commands)).map((row) => row.entry);
  };
  const top = (query: string, n = 3) => found(query).slice(0, n).map((command) => command.id);

  it.each([
    ['db', 'add-database'],
    ['database', 'add-database'],
    ['kafka', 'add-queue'],
    ['topic', 'add-queue'],
    ['event stream', 'add-concept:stream'],
    ['api', 'add-service'],
    ['cleanup', 'tidy'],
    ['clean', 'tidy'],
    ['messy', 'tidy'],
    ['overlap', 'tidy'],
    ['layout', 'arrange'],
    ['arrange', 'arrange'],
    ['top down', 'arrange-down'],
    ['left to right', 'arrange-across'],
    ['snug', 'arrange-snug'],
    ['load-balancer', 'add-concept:load-balancer'],
    ['loadbalancer', 'add-concept:load-balancer'],
  ])('"%s" leads with %s', (query, id) => {
    expect(top(query, 1)).toEqual([id]);
  });

  it('"sql" is a Data Store among its first answers, and "microservice" a Service', () => {
    expect(top('sql')).toContain('add-database');
    expect(top('microservice')).toContain('add-service');
  });

  it('"arrange" and "layout" lead with the one command, with every variant still there to pick', () => {
    for (const query of ['arrange', 'layout']) {
      const ids = found(query).map((command) => command.id);
      expect(ids[0]).toBe('arrange');
      expect(ids).toEqual(expect.arrayContaining(['arrange-across', 'arrange-down', 'arrange-roomy', 'arrange-snug']));
    }
  });

  it('forgives one slip when nothing else matches: "arrnage" is Arrange', () => {
    expect(rank('arrnage', commandsFor(stubContext()))).toEqual([]);
    expect(top('arrnage', 1)).toEqual(['arrange']);
    // A title that is what was typed comes before a command that only has the word as a keyword.
    expect(top('straigthen', 1)).toEqual(['straighten']);
    // Too short to guess from: two letters swapped in a two-letter word could be anything.
    expect(found('tidy pu')).toEqual([]);
  });

  it('locking a shape\'s position answers to "freeze", "pin" and "lock", only with a shape selected', () => {
    for (const query of ['freeze', 'pin', 'lock']) expect(found(query).map((command) => command.id)).not.toContain('lock-position');
    select([useEditorStore.getState().document.nodes[0]!.id]);
    for (const query of ['freeze', 'pin', 'lock']) expect(top(query), query).toContain('lock-position');
  });
});
