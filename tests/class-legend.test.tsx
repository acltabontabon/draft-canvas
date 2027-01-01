import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/preferences', async (original) => ({ ...(await original<object>()), readPreference: () => null, writePreference: () => undefined }));

import { createDocument } from '../src/document/factory';
import { showClasses } from '../src/store/classView';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';
import { ClassLegend } from '../src/ui/Editor/ClassLegend';

/** The legend: what each value is on the drawing, how much of the view has it, and what lights when it is pressed. */
const ZONE = 'Security zone';
const store = () => useEditorStore.getState();
const service = (text: string, x: number) => store().addNode({ type: 'service', serviceKind: 'api', text, x, y: 0 })!.id;
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const press = (name: string | RegExp) => act(() => void fireEvent.click(button(name)));
const rows = () => screen.getAllByRole('button').map((entry) => entry.getAttribute('aria-label'));

function mount(onEdit?: (dimension: string) => void) {
  const [orders, cards, vault, mail] = ['Orders', 'Cards', 'Vault', 'Mail'].map((name, index) => service(name, index * 300)) as [string, string, string, string];
  store().classify([orders], ZONE, 'NCDE');
  store().classify([cards, vault], ZONE, 'CDE');
  const between = store().connect(orders, cards)!.id;
  store().connect(cards, vault);
  store().connect(orders, mail);
  showClasses(ZONE);
  const rendered = render(<ClassLegend {...(onEdit ? { onEdit } : {})} />);
  return { orders, cards, vault, mail, between, rendered };
}

beforeEach(() => {
  __resetInteraction();
  store().setDocument(createDocument());
  store().exitFocus();
  useUiStore.setState({ classView: null, readOnly: null });
});

describe('the legend of what is classified', () => {
  it('counts what each value is on, what has none, and what runs between them', () => {
    mount();
    expect(rows()).toEqual(['Hide classifications', 'CDE, 2 elements', 'NCDE, 1 element', 'Not classified, 1 element', 'Between CDE and NCDE, 1 connector']);
    expect(screen.getByText('1 connector with an unclassified end')).toBeTruthy();
    // One dimension: its name, and nothing to choose.
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByRole('heading', { name: ZONE })).toBeTruthy();
  });

  it('lights what a row counts, several together, and lets go of each on its own', () => {
    const { orders, cards, vault, between } = mount();
    press(/^CDE,/);
    expect(button(/^CDE,/).getAttribute('aria-pressed')).toBe('true');
    expect(store().focus).toMatchObject({ active: true, nodeIds: [cards, vault], edgeIds: [] });
    press(/^NCDE,/);
    expect([...store().focus.nodeIds].sort()).toEqual([orders, cards, vault].sort());
    press(/^CDE,/);
    press(/^Between NCDE and others,/);
    expect(store().focus).toMatchObject({ active: true, edgeIds: [between] });
    press(/^Between/);
    press(/^NCDE,/);
    expect(store().focus.active).toBe(false);
  });

  it('puts itself away with what it lit', () => {
    const { rendered } = mount();
    press(/^CDE,/);
    press('Hide classifications');
    expect(store().focus.active).toBe(false);
    expect(useUiStore.getState().classView).toBeNull();
    expect(rendered.container.textContent).toBe('');
  });

  it('chooses between dimensions once there is a second, and opens the names only for someone who can edit', () => {
    const edit = vi.fn();
    const { orders } = mount(edit);
    act(() => store().classify([orders], 'Compliance scope', 'In scope'));
    const choice = screen.getByRole('combobox', { name: 'Classification shown' }) as HTMLSelectElement;
    expect([...choice.options].map((option) => option.value)).toEqual(['Compliance scope', ZONE]);
    expect(choice.value).toBe(ZONE);
    act(() => void fireEvent.change(choice, { target: { value: 'Compliance scope' } }));
    expect(rows()).toContain('In scope, 1 element');
    press('Rename or remove…');
    expect(edit).toHaveBeenCalledWith('Compliance scope');
  });

  it('lights nothing of its own while a flow is being told, and is only the key to the tags', () => {
    mount();
    act(() => store().setFlowPlayback({ active: true, flowId: 'f', step: 0 }));
    expect(button(/^CDE,/).disabled).toBe(true);
    expect(rows()).toEqual(['Hide classifications', 'CDE, 2 elements', 'NCDE, 1 element', 'Not classified, 1 element']);
    expect(screen.queryByText(/unclassified end/)).toBeNull();
    // It can still be put away.
    expect(button('Hide classifications').disabled).toBe(false);
  });

  it('follows the drawing: a value nothing has any more is not asked for, and an undo brings its row back', () => {
    const { orders, cards } = mount();
    press(/^NCDE,/);
    act(() => store().classify([orders], ZONE, 'CDE'));
    expect(store().focus.active).toBe(false);
    expect(rows()).toEqual(['Hide classifications', 'CDE, 3 elements', 'Not classified, 1 element']);
    act(() => store().undo());
    expect(rows()).toContain('NCDE, 1 element');
    expect(cards).toBeTruthy();
  });
});
