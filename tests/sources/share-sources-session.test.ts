import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuestSession } from '../../src/collab/guestSession';
import type { DraftDocument } from '../../src/document/types';
import { PRODUCT } from '../../src/product';
import { __resetCollabBridge, attachCollaborator, joinSession, setSessionSharesSources, startHosting } from '../../src/store/collabBridge';
import { useCollabStore } from '../../src/store/collabStore';
import { __resetClipboardSync, __resetInteraction, useEditorStore } from '../../src/store/editorStore';
import { useUiStore } from '../../src/store/uiStore';
import { loopbackPair } from '../collab/support';
import { shopDocument } from './panel-support';

/**
 * A live session and the diagram's source references: the owner's choice for that session, off
 * unless they said so, changed from then on and never backwards.
 */

const preferences = vi.hoisted(() => new Map<string, string>());
vi.mock('../../src/lib/preferences', () => ({
  readPreference: (key: string) => preferences.get(key) ?? null,
  writePreference: (key: string, value: string) => void preferences.set(key, value),
  removePreference: (key: string) => void preferences.delete(key),
}));

const SOURCE = { id: 'src_shop', name: 'shop' };

function cited(): DraftDocument {
  const file = shopDocument();
  return { ...file, sources: [SOURCE], nodes: file.nodes.map((node) => (node.id === 'orders' ? { ...node, evidence: [{ path: 'docker-compose.yml', symbol: 'orders', basis: 'observed' as const, source: SOURCE.id }] } : node)) };
}

function open(document: DraftDocument) {
  __resetInteraction();
  __resetClipboardSync();
  useEditorStore.setState({ document, path: [], outer: null, liveViewport: null, history: { past: [], future: [] }, selection: { nodes: [], edges: [] }, revision: 0 });
  useUiStore.setState({ readOnly: null, flowTrace: null, interactionActive: false, toasts: [] } as never);
}

/** The far end of a session: a collaborator whose editor is a variable, and what it was told about references. */
function collaborator(transport: ReturnType<typeof loopbackPair>['b']) {
  const state = { file: null as DraftDocument | null, shared: [] as boolean[] };
  const session = new GuestSession(
    {
      readFile: () => state.file!,
      applyRemote: (file) => ((state.file = file), true),
      isBusy: () => false,
      open: (file) => void (state.file = file),
      setAccess: () => {},
      appVersion: PRODUCT.version,
      name: 'Ada',
    },
    { status: () => {}, joined: () => {}, peers: () => {}, presence: () => {}, presenter: () => {}, rejected: () => {}, unconfirmed: () => {}, tooLarge: () => {}, sources: (shared) => state.shared.push(shared) },
  );
  session.connect(transport);
  return { session, state };
}

const settle = (pump: () => number) => {
  for (let i = 0; i < 50 && pump() > 0; i += 1);
};
const evidenceOf = (file: DraftDocument | null) => file?.nodes.find((node) => node.id === 'orders')?.evidence;

beforeEach(() => {
  vi.useFakeTimers();
  preferences.clear();
  __resetCollabBridge();
  open(cited());
});

afterEach(() => {
  __resetCollabBridge();
  vi.useRealTimers();
});

describe('hosting', () => {
  it('keeps references on the owner’s device unless the owner said to send them', () => {
    startHosting({ name: 'Owner' });
    expect(useCollabStore.getState().sharesSources).toBe(false);
    const pair = loopbackPair();
    attachCollaborator(pair.a, 'editor');
    const guest = collaborator(pair.b);
    settle(pair.pump);
    expect(guest.session.sharesSources).toBe(false);
    expect(guest.state.file!.nodes.map((node) => node.id)).toContain('orders');
    expect(evidenceOf(guest.state.file)).toBeUndefined();
    expect(guest.state.file!.sources).toBeUndefined();
    // The owner's own file is as it was.
    expect(evidenceOf(useEditorStore.getState().document)).toHaveLength(1);
  });

  it('sends them from the start when the owner chose that for this session', () => {
    startHosting({ name: 'Owner', shareSources: true });
    expect(useCollabStore.getState().sharesSources).toBe(true);
    const pair = loopbackPair();
    attachCollaborator(pair.a, 'editor');
    const guest = collaborator(pair.b);
    settle(pair.pump);
    expect(guest.session.sharesSources).toBe(true);
    expect(evidenceOf(guest.state.file)).toHaveLength(1);
    expect(guest.state.file!.sources).toEqual([SOURCE]);
  });

  it('turns them on later, from then on, and says so to everyone in the session', () => {
    startHosting({ name: 'Owner' });
    const pair = loopbackPair();
    attachCollaborator(pair.a, 'editor');
    const guest = collaborator(pair.b);
    settle(pair.pump);
    setSessionSharesSources(true);
    settle(pair.pump);
    expect(useCollabStore.getState().sharesSources).toBe(true);
    expect(guest.state.shared.at(-1)).toBe(true);
    expect(evidenceOf(guest.state.file)).toHaveLength(1);
    // Off again: nothing already sent is recalled from the collaborator's copy by this alone.
    setSessionSharesSources(false);
    settle(pair.pump);
    expect(useCollabStore.getState().sharesSources).toBe(false);
    expect(guest.state.shared.at(-1)).toBe(false);
  });

  it('starts the next session off again, whatever the last one chose', () => {
    startHosting({ name: 'Owner', shareSources: true });
    __resetCollabBridge();
    useCollabStore.setState({ sharesSources: false });
    startHosting({ name: 'Owner' });
    expect(useCollabStore.getState().sharesSources).toBe(false);
  });
});

describe('joining', () => {
  it('is told whether the owner shares references, and says so when an edit to one is not kept', async () => {
    startHosting({ name: 'Owner' });
    // The editor on this page is the owner's; a second page joins through the same bridge in a real
    // session. Here the collaborator's side of the bridge is exercised on its own events.
    __resetCollabBridge();
    open(shopDocument('d_guest00001'));
    const pair = loopbackPair();
    const session = joinSession(pair.b, { name: 'Ada', open: async () => true });
    const events = (session as unknown as { events: { sources?: (shared: boolean) => void; referencesNotShared?: () => void } }).events;
    events.sources?.(false);
    expect(useCollabStore.getState().sharesSources).toBe(false);
    events.referencesNotShared?.();
    expect(useUiStore.getState().toasts.at(-1)?.message).toBe('The owner is not sharing source references. That change was not kept.');
    events.sources?.(true);
    expect(useCollabStore.getState().sharesSources).toBe(true);
  });
});
