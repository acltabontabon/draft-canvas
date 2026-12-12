import { afterEach, describe, expect, it } from 'vitest';
import { installWebviewMenu } from '../../src/desktop/webviewMenu';

/**
 * The desktop window never shows the webview's own right-click menu (Back, Refresh, Save as, Print),
 * except in a text field, which keeps the system's.
 */
installWebviewMenu();
// Twice, as a second boot would: still one listener, and nothing below changes.
installWebviewMenu();

function rightClick(target: Element, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('the webview’s right-click menu in the desktop window', () => {
  it('is declined where Draft Canvas has no menu of its own', () => {
    const home = document.body.appendChild(document.createElement('main'));
    expect(rightClick(home).defaultPrevented).toBe(true);
    expect(rightClick(document.body).defaultPrevented).toBe(true);
  });

  it('is left to a text field, which keeps cut, copy, paste and spelling', () => {
    const input = document.body.appendChild(document.createElement('input'));
    const area = document.body.appendChild(document.createElement('textarea'));
    expect(rightClick(input).defaultPrevented).toBe(false);
    expect(rightClick(area).defaultPrevented).toBe(false);
    // A checkbox is nothing anyone types into.
    const box = document.body.appendChild(document.createElement('input'));
    box.type = 'checkbox';
    expect(rightClick(box).defaultPrevented).toBe(true);
  });

  it('still reaches a place that has a menu of its own', () => {
    const card = document.body.appendChild(document.createElement('button'));
    let seen = 0;
    card.addEventListener('contextmenu', () => {
      seen += 1;
    });
    expect(rightClick(card).defaultPrevented).toBe(true);
    expect(seen).toBe(1);
  });
});
