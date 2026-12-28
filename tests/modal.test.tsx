import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { modalIsOpen, overlayAboveCanvasIsOpen } from '../src/lib/isEditableTarget';
import { Modal } from '../src/ui/common/Modal';

/**
 * Regression coverage for a focus-steal bug: `Modal`'s keydown-listener effect used to also call
 * `panel.current?.focus()`, and every real caller passes an inline `onClose={() => ...}` that gets
 * a fresh identity on each of the caller's own re-renders — so any unrelated state change in the
 * modal-owning component (e.g. a slider's `onChange`) re-ran the effect and yanked keyboard focus
 * back to the panel, away from whatever the user was actually interacting with inside the modal.
 */
function HostWithChurningOnClose() {
  const [renders, setRenders] = useState(0);
  return (
    <Modal title="Settings" onClose={() => void 0}>
      <input aria-label="Example field" onChange={() => setRenders((n) => n + 1)} />
      <span data-testid="render-count">{renders}</span>
    </Modal>
  );
}

describe('what the editor asks of the page', () => {
  // The library under `Modal` drops `aria-modal`, which was what the editor's keys looked for.
  it('finds a dialog that is open', () => {
    expect(modalIsOpen()).toBe(false);
    const { unmount } = render(<Modal title="Settings" onClose={() => void 0}>Words</Modal>);
    expect(modalIsOpen()).toBe(true);
    expect(overlayAboveCanvasIsOpen()).toBe(true);
    unmount();
    expect(modalIsOpen()).toBe(false);
  });
});

describe('Modal focus handling', () => {
  it('focuses the panel once on mount, not on every re-render', () => {
    render(
      <Modal title="Settings" onClose={() => void 0}>
        <input aria-label="Example field" />
      </Modal>,
    );
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
  });

  it('keeps focus on an inner field across a re-render that changes onClose identity', () => {
    render(<HostWithChurningOnClose />);
    const field = screen.getByLabelText('Example field');
    field.focus();
    expect(document.activeElement).toBe(field);

    // Typing fires onChange, which re-renders the host with a brand-new inline `onClose` —
    // exactly the case that used to steal focus back to the outer panel.
    fireEvent.change(field, { target: { value: 'x' } });
    expect(screen.getByTestId('render-count').textContent).toBe('1');
    expect(document.activeElement).toBe(field);
  });

  it('Tab brings focus back into the dialog after the focused control unmounted', () => {
    render(
      <Modal title="Export" onClose={() => void 0}>
        <button type="button">First</button>
        <button type="button">Last</button>
      </Modal>,
    );
    document.body.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  it('the Tab trap skips an unchecked radio in a group that has a checked one', () => {
    render(
      <Modal title="Format" onClose={() => void 0}>
        <button type="button">First</button>
        <input type="radio" name="fmt" aria-label="PNG" defaultChecked />
        <input type="radio" name="fmt" aria-label="SVG" />
      </Modal>,
    );
    // PNG is the last stop — Tab from it wraps instead of landing on SVG (or leaving the dialog).
    screen.getByLabelText('PNG').focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('dialog').querySelector('button'));
  });

  it('leaves an autoFocus field focused instead of pulling focus back to the panel', () => {
    render(
      <Modal title="Rename" onClose={() => void 0}>
        <input aria-label="Title" autoFocus />
      </Modal>,
    );
    expect(document.activeElement).toBe(screen.getByLabelText('Title'));
  });

  it('Escape in a modal opened from inside another closes only the inner one', () => {
    const outerClose = vi.fn();
    const innerClose = vi.fn();
    render(
      <Modal title="Export" onClose={outerClose}>
        <Modal title="Passphrase" onClose={innerClose}>
          <input aria-label="Passphrase" />
        </Modal>
      </Modal>,
    );
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(innerClose).toHaveBeenCalledOnce();
    expect(outerClose).not.toHaveBeenCalled();
  });
});
