import { act, fireEvent, render } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../src/document/factory';
import { LIMITS } from '../src/document/limits';
import type { DraftFlow, DraftNode } from '../src/document/types';
import { resolveFlowSteps } from '../src/presentation/steps';
import { useEditorStore } from '../src/store/editorStore';
import { FlowBar } from '../src/ui/Editor/FlowBar';
import { useUiStore } from '../src/store/uiStore';
import { stubPlayback } from './commandStubs';

afterEach(() => {
  document.body.innerHTML = '';
  useUiStore.getState().resetPresentation();
});

describe('FlowBar presentation keys', () => {
  it('steps on ArrowRight, Space and ArrowLeft while presenting', () => {
    const playback = stubPlayback({ active: true });
    render(<FlowBar playback={playback} />);

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: ' ' });
    fireEvent.keyDown(window, { key: 'ArrowLeft' });

    expect(playback.next).toHaveBeenCalledTimes(2);
    expect(playback.previous).toHaveBeenCalledTimes(1);
  });

  it('stands down while a dialog is open, so the walkthrough does not step on behind it', () => {
    // ⌘E and ? stay live while presenting; the Export and shortcut sheets own the arrows and Space.
    const playback = stubPlayback({ active: true });
    render(<FlowBar playback={playback} />);
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: ' ' });
    fireEvent.keyDown(window, { key: 'ArrowLeft' });

    expect(playback.next).not.toHaveBeenCalled();
    expect(playback.previous).not.toHaveBeenCalled();
  });

  /**
   * Stepping and switching flow share one axis on purpose — same arrows, bigger move — so the
   * modifier has to be checked *before* the plain arrows. Until this existed `Shift+→` simply
   * stepped, so this is the guard on a deliberate change of meaning as much as on the new feature.
   */
  it('moves between flows on Shift+arrow, and never also steps', () => {
    const playback = stubPlayback({ active: true });
    render(<FlowBar playback={playback} />);

    fireEvent.keyDown(window, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(window, { key: 'ArrowLeft', shiftKey: true });

    expect(playback.nextFlow).toHaveBeenCalledTimes(1);
    expect(playback.previousFlow).toHaveBeenCalledTimes(1);
    expect(playback.next).not.toHaveBeenCalled();
    expect(playback.previous).not.toHaveBeenCalled();
  });

  it('jumps with Home, End and a digit, and steers the camera and pointer with O, R and P', () => {
    const steps = [1, 2, 3].map((step) => ({ edges: [], extraNodes: [], index: step - 1, step, scene: false }));
    const playback = stubPlayback({ active: true, steps });
    render(<FlowBar playback={playback} />);

    fireEvent.keyDown(window, { key: 'Home' });
    fireEvent.keyDown(window, { key: 'End' });
    fireEvent.keyDown(window, { key: '2' });
    // No fourth step: the digit means nothing, and nothing moves.
    fireEvent.keyDown(window, { key: '4' });
    expect(playback.first).toHaveBeenCalledTimes(1);
    expect(playback.last).toHaveBeenCalledTimes(1);
    expect(playback.goTo).toHaveBeenCalledTimes(1);
    expect(playback.goTo).toHaveBeenCalledWith(2);

    fireEvent.keyDown(window, { key: 'o' });
    expect(playback.overview).toHaveBeenCalledTimes(1);
    useUiStore.getState().setPresentation({ framing: 'overview' });
    fireEvent.keyDown(window, { key: 'O' });
    expect(playback.resumeFraming).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'r' });
    expect(playback.resumeFraming).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: 'p' });
    expect(useUiStore.getState().presentation.pointer).toBe(true);
    fireEvent.keyDown(window, { key: 'P' });
    expect(useUiStore.getState().presentation.pointer).toBe(false);

    // The same keys where the layout types another script: Щ is where O is, З where P is.
    fireEvent.keyDown(window, { key: 'щ', code: 'KeyO' });
    expect(playback.resumeFraming).toHaveBeenCalledTimes(3);
    fireEvent.keyDown(window, { key: 'з', code: 'KeyP' });
    expect(useUiStore.getState().presentation.pointer).toBe(true);
    fireEvent.keyDown(window, { key: 'З', code: 'KeyP' });
    expect(useUiStore.getState().presentation.pointer).toBe(false);

    // A chord is somebody else's: ⌘O, Ctrl+P and the like never reach the presentation.
    fireEvent.keyDown(window, { key: 'o', metaKey: true });
    fireEvent.keyDown(window, { key: 'p', ctrlKey: true });
    expect(playback.overview).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().presentation.pointer).toBe(false);
  });

  it('stands down entirely while a menu is open, which is what the flow picker is', () => {
    // The picker renders as `role="menu"` precisely so `overlayAboveCanvasIsOpen` already covers
    // it: neither stepping nor switching may happen underneath an open list of flows.
    const playback = stubPlayback({ active: true });
    render(<FlowBar playback={playback} />);
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    document.body.append(menu);

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowRight', shiftKey: true });
    expect(playback.next).not.toHaveBeenCalled();
    expect(playback.nextFlow).not.toHaveBeenCalled();
  });

  it('⇧F between rooms opens nothing, then or once the room has landed', () => {
    const flow: DraftFlow = { id: 'f', title: 'A visit', steps: [{ id: 's1', extraNodeIds: ['shop'] }] };
    const shop = createNode({ id: 'shop', type: 'service', x: 0, y: 0, text: 'Shop' });
    useEditorStore.setState({ document: { ...createDocument('Keys'), nodes: [shop], flows: [flow] }, path: [], outer: null, mode: 'present' });
    const steps = resolveFlowSteps(flow, [], [shop]);
    const playback = stubPlayback({ active: true, flow, flows: [flow], flowIndex: 0, steps, step: 1, current: steps[0]!, stage: 'step' });
    render(
      <ReactFlowProvider>
        <FlowBar playback={playback} />
      </ReactFlowProvider>,
    );
    act(() => useUiStore.getState().setPresentation({ crossing: true }));
    fireEvent.keyDown(window, { key: 'F', shiftKey: true });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    // The strip is held as it was while the room is on its way; a picker asked for then used to
    // open over the room arrived in, for a flow of the room left.
    act(() => useUiStore.getState().setPresentation({ crossing: false }));
    expect(document.querySelector('[role="menu"]')).toBeNull();
    fireEvent.keyDown(window, { key: 'F', shiftKey: true });
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
  });
});

describe('the Next control on a step that goes inside a shape', () => {
  const inner = createNode({ id: 'ledger', type: 'service', x: 0, y: 0, text: 'Ledger' });
  const billing: DraftNode = {
    ...createNode({ id: 'billing', type: 'service', x: 0, y: 0, text: 'Billing' }),
    inside: { nodes: [inner], edges: [], flows: [], viewport: { x: 0, y: 0, zoom: 1 } },
  };
  const flow: DraftFlow = { id: 'f', title: 'A visit', steps: [{ id: 's1', extraNodeIds: ['billing'], enter: { nodeId: 'billing' } }] };

  function mount(path: string[]) {
    useEditorStore.setState({ document: { ...createDocument('Deep'), nodes: [billing], flows: [flow] }, path, outer: null, mode: 'present' });
    const steps = resolveFlowSteps(flow, [], [billing]);
    const playback = stubPlayback({ active: true, flow, flows: [flow], flowIndex: 0, steps, step: 1, current: steps[0]!, stage: 'step' });
    return render(
      <ReactFlowProvider>
        <FlowBar playback={playback} />
      </ReactFlowProvider>,
    );
  }

  it('says so where stepping on will go inside', () => {
    const { getByRole } = mount([]);
    expect(getByRole('button', { name: 'Next step: inside Billing' })).toBeTruthy();
    expect(getByRole('status').textContent).toContain('The next step goes inside Billing');
  });

  it('and promises nothing as deep as a file goes, where the step is told as any other', () => {
    // `crossingFor` does not go inside from here; the control used to wear the mark all the same.
    const { getByRole, queryByRole } = mount(Array.from({ length: LIMITS.maxInsideDepth }, (_, level) => `level-${level}`));
    expect(queryByRole('button', { name: 'Next step: inside Billing' })).toBeNull();
    expect(getByRole('button', { name: 'Next step' })).toBeTruthy();
    expect(getByRole('status').textContent).not.toContain('goes inside');
  });
});
