import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StandingFields } from '../../src/canvas/StandingFields';
import { createDocument, createNode } from '../../src/document/factory';
import type { DraftNode } from '../../src/document/types';
import { useEditorStore } from '../../src/store/editorStore';

/*
 * The role field shows an offered word capitalised and keeps it lowercase. A person's own word was
 * capitalised too, so tabbing through the field wrote "Canary" over "canary" as an undo step.
 */

const original = useEditorStore.getState().updateNodeById;
let update: ReturnType<typeof vi.fn>;

function mount(standsAs: string) {
  const node: DraftNode = { ...createNode({ id: 'db', type: 'database', text: 'Orders DB', x: 0, y: 0 }), standsAs };
  useEditorStore.setState({ document: { ...createDocument('Roles'), nodes: [node] } });
  render(<StandingFields node={node} readOnly={false} />);
  return screen.getByPlaceholderText(/Primary, replica, standby/) as HTMLInputElement;
}

beforeEach(() => {
  update = vi.fn();
  useEditorStore.setState({ updateNodeById: update as unknown as typeof original });
});

afterEach(() => {
  useEditorStore.setState({ updateNodeById: original });
});

describe('the role field', () => {
  it('shows a person’s own word as written, and a blur that changed nothing writes nothing', () => {
    const input = mount('canary');
    expect(input.value).toBe('canary');
    fireEvent.blur(input);
    expect(update).not.toHaveBeenCalled();
  });

  it('shows an offered word capitalised, and a blur that changed nothing writes nothing', () => {
    const input = mount('primary');
    expect(input.value).toBe('Primary');
    fireEvent.blur(input);
    expect(update).not.toHaveBeenCalled();
  });

  it('still writes a word that changed', () => {
    const input = mount('canary');
    fireEvent.change(input, { target: { value: 'standby' } });
    fireEvent.blur(input);
    expect(update).toHaveBeenCalledWith('db', { standsAs: 'standby' }, 'Set role');
  });
});
