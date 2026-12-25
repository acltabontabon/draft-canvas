import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '../src/document/factory';
import { useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { useSaveKey } from '../src/ui/Editor/useSaveKey';

const press = async (init: KeyboardEventInit = {}, target: HTMLElement = document.body) => {
  const event = new KeyboardEvent('keydown', { key: 's', code: 'KeyS', metaKey: true, cancelable: true, bubbles: true, ...init });
  await act(async () => void target.dispatchEvent(event));
  return event.defaultPrevented;
};

describe('⌘S in a browser', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(createDocument('Shop'));
    useUiStore.setState({ toasts: [], readOnly: null, exportOpen: false });
  });

  it('writes what is waiting, says where it went, and offers a file', async () => {
    const save = vi.fn(async () => true);
    renderHook(() => useSaveKey(save, true));
    expect(await press()).toBe(true);
    expect(save).toHaveBeenCalledOnce();
    const [notice] = useUiStore.getState().toasts;
    expect(notice!.message).toBe('Saved in this browser, as every change is.');
    act(() => notice!.action!.run());
    expect(useUiStore.getState().exportOpen).toBe(true);
  });

  it('is heard while a name is being typed, by a field that keeps its keys to itself', async () => {
    const save = vi.fn(async () => true);
    renderHook(() => useSaveKey(save, true));
    const field = document.body.appendChild(document.createElement('textarea'));
    field.addEventListener('keydown', (event) => event.stopPropagation());
    expect(await press({}, field)).toBe(true);
    expect(save).toHaveBeenCalledOnce();
    field.remove();
  });

  it('is a dialog’s first, which may be waiting for the keys somebody wants for a command', async () => {
    const save = vi.fn(async () => true);
    renderHook(() => useSaveKey(save, true));
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('aria-modal', 'true');
    expect(await press({}, dialog)).toBe(true);
    expect(save).toHaveBeenCalledOnce();
    // As the recorder behind ⌘K's rows and the shortcuts sheet does.
    const record = (event: KeyboardEvent) => event.stopPropagation();
    window.addEventListener('keydown', record, true);
    await press({}, dialog);
    expect(save).toHaveBeenCalledOnce();
    window.removeEventListener('keydown', record, true);
    dialog.remove();
  });

  it('never says saved when it was not, and is the browser’s own where nothing is kept', async () => {
    const { unmount } = renderHook(() => useSaveKey(async () => false, true));
    expect(await press()).toBe(true);
    expect(useUiStore.getState().toasts).toEqual([]);
    unmount();
    renderHook(() => useSaveKey(async () => true, false));
    expect(await press()).toBe(false);
  });

  it('leaves ⌘⇧S and a bare S alone', async () => {
    renderHook(() => useSaveKey(async () => true, true));
    expect(await press({ shiftKey: true })).toBe(false);
    expect(await press({ metaKey: false })).toBe(false);
  });
});
