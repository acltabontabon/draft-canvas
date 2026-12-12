import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument, createNode } from '../src/document/factory';
import { Toolbar } from '../src/ui/Editor/Toolbar';
import { ALL_PRESETS, SELECT_TOOLTIP, tooltipContentFor } from '../src/lib/presets';
import { useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';

/**
 * Every toolbar primitive teaches its own architectural semantics on hover/focus instead of just
 * repeating its label — see `src/lib/presets.ts`'s `description`/`usageHint` fields and
 * `ui/common/Tooltip.tsx`. These tests read expected copy from that same canonical source (never
 * a hardcoded duplicate string) so the tooltip can never silently drift from it.
 */

function renderToolbar() {
  return render(
    <Toolbar
      title="Untitled canvas"
      onTitleChange={() => {}}
      onBack={() => {}}
      onPresent={() => {}}
      onExport={() => {}}
    />,
  );
}

beforeEach(() => {
  useEditorStore.setState({ history: { past: [], future: [] } });
   useUiStore.setState({ armed: null });
});

const ALL_TOOLTIPS = [SELECT_TOOLTIP, ...ALL_PRESETS.map(tooltipContentFor)];

describe('Toolbar primitive tooltips', () => {
  it('shows every primitive tooltip on hover (after the delay), sourced from the canonical copy', () => {
    vi.useFakeTimers();
    try {
      renderToolbar();
      for (const content of ALL_TOOLTIPS) {
        // A shape without a button of its own on the rail is taught where it shows while in hand:
        // the Shapes slot at the rail's end.
        let button = screen.queryByRole('button', { name: content.title });
        if (!button) {
          act(() => useUiStore.setState({ armed: ALL_PRESETS.find((preset) => preset.label === content.title) }));
          button = screen.getByRole('button', { name: `${content.title} — all shapes` });
        }

        fireEvent.mouseEnter(button);
        expect(screen.queryByRole('tooltip')).toBeNull();

        act(() => {
          vi.advanceTimersByTime(400);
        });

        const tooltip = screen.getByRole('tooltip');
        expect(tooltip.textContent).toContain(content.title);
        expect(tooltip.textContent).toContain(content.description);
        if (content.usageHint) expect(tooltip.textContent).toContain(content.usageHint);
        if (content.shortcut) expect(tooltip.textContent).toContain(content.shortcut);
        expect(document.getElementById(button.getAttribute('aria-describedby')!)?.textContent).toContain(content.description);

        fireEvent.mouseLeave(button);
        act(() => {
          vi.advanceTimersByTime(150);
        });
        expect(screen.queryByRole('tooltip')).toBeNull();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not show a tooltip before the hover delay elapses (no spam while the pointer travels)', () => {
    vi.useFakeTimers();
    try {
      renderToolbar();
      const button = screen.getByRole('button', { name: 'Service' });
      fireEvent.mouseEnter(button);
      act(() => {
        vi.advanceTimersByTime(399);
      });
      expect(screen.queryByRole('tooltip')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the tooltip immediately on keyboard focus, and Escape dismisses it', () => {
    renderToolbar();
    const button = screen.getByRole('button', { name: 'Queue' });

    fireEvent.focus(button);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();

    fireEvent.keyDown(button, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('a primitive with no usage guidance (Text) renders title and description only', () => {
    renderToolbar();
    const button = screen.getByRole('button', { name: 'Text' });
    fireEvent.focus(button);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.textContent).toContain('Plain canvas text');
    expect(tooltip.querySelector('.dc-tooltip-hint')).toBeNull();
  });

  it('clicking a preset button still arms it, unaffected by the tooltip', () => {
    renderToolbar();
    fireEvent.click(screen.getByRole('button', { name: 'Service' }));
    expect(useUiStore.getState().armed?.id).toBe('service');
  });

  it('clicking Select still clears the armed tool', () => {
    useUiStore.setState({ armed: ALL_PRESETS.find((preset) => preset.id === 'service') });
    renderToolbar();
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    expect(useUiStore.getState().armed).toBeNull();
  });
});

describe('Present', () => {
  it('names the flow it will play, as the button shows it', () => {
    // "Present · Place an order" on screen was "Present" to a screen reader (WCAG 2.5.3).
    const document = {
      ...createDocument('Present name'),
      nodes: [createNode({ type: 'service', x: 0, y: 0 })],
      flows: [{ id: 'f1', title: 'Place an order', steps: [] }],
    };
    useEditorStore.setState({ document, selection: { nodes: [], edges: [] }, selectedFlowId: null });
    renderToolbar();
    const flows = screen.getByRole('group', { name: 'Flows and presenting' });
    // A string name matches the whole name here.
    expect(within(flows).getByRole('button', { name: 'Present' })).toBeInTheDocument();
    act(() => useEditorStore.setState({ selectedFlowId: 'f1' }));
    expect(within(flows).getByRole('button', { name: 'Present Place an order' })).toHaveTextContent('Present·Place an order');
  });

  it('waits out of sight and out of reach while nothing is drawn, and arrives with the first shape', () => {
    // Share stays where it is either way: it is the bar's end, after Present.
    useEditorStore.setState({ document: createDocument('Empty'), selection: { nodes: [], edges: [] }, selectedFlowId: null });
    const { container } = renderToolbar();
    const story = container.querySelector('.dc-story')!;
    expect(story).toHaveAttribute('data-receded', 'true');
    expect(story).toHaveAttribute('inert');
    expect(screen.queryByRole('group', { name: 'Flows and presenting' })).toBeNull();
    act(() => useEditorStore.setState({ document: { ...createDocument('Empty'), nodes: [createNode({ type: 'service', x: 0, y: 0 })] } }));
    expect(story).not.toHaveAttribute('data-receded');
    expect(within(screen.getByRole('group', { name: 'Flows and presenting' })).getByRole('button', { name: 'Present' })).toBeInTheDocument();
  });
});
