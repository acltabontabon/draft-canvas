import { describe, expect, it } from 'vitest';
import { isActivatableTarget, isEditableTarget, runsOver, takesWords } from '../src/lib/isEditableTarget';

function input(type: string): HTMLInputElement {
  const element = document.createElement('input');
  element.type = type;
  return element;
}

describe('isEditableTarget', () => {
  it('counts fields you type into — and inputs whose arrow keys are their own', () => {
    for (const type of ['text', 'search', 'number', 'email', 'range', 'radio']) {
      expect(isEditableTarget(input(type))).toBe(true);
    }
    expect(isEditableTarget(document.createElement('textarea'))).toBe(true);
    expect(isEditableTarget(document.createElement('select'))).toBe(true);
  });

  it("doesn't count a focused checkbox, so editor shortcuts keep working after toggling one", () => {
    expect(isEditableTarget(input('checkbox'))).toBe(false);
    expect(isEditableTarget(document.createElement('button'))).toBe(false);
    // …while Space/Enter on it still belong to the checkbox, not to a global shortcut.
    expect(isActivatableTarget(input('checkbox'))).toBe(true);
  });
});

describe('takesWords', () => {
  it('is only where words are typed: Backspace anywhere else is not left for a browser to read as Back', () => {
    for (const element of [input('text'), input('search'), document.createElement('textarea')]) expect(takesWords(element)).toBe(true);
    for (const element of [input('range'), input('radio'), input('checkbox'), document.createElement('select'), document.createElement('button'), document.body]) expect(takesWords(element)).toBe(false);
  });
});

describe('runsOver', () => {
  it('knows when a paste is longer than what the field still takes', () => {
    const field = input('text');
    field.maxLength = 10;
    field.value = 'Orders';
    field.setSelectionRange(6, 6);
    expect(runsOver(field, ' API')).toBe(false);
    expect(runsOver(field, ' API v2')).toBe(true);
    // Pasted over what is selected, that much is given back.
    field.setSelectionRange(0, 6);
    expect(runsOver(field, 'Orders API')).toBe(false);
    expect(runsOver(input('text'), 'as long as you like')).toBe(false);
  });
});
