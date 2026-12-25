import { describe, expect, it, vi } from 'vitest';
import { ignoreNextClick, withoutContextMenu } from '../src/canvas/strayEvents';

/** What a browser still sends when a gesture is over: kept from the page once, and only until the next press. */
describe('what comes after a gesture', () => {
  const button = () => {
    const made = document.body.appendChild(document.createElement('button'));
    const heard = vi.fn();
    made.addEventListener('click', heard);
    made.addEventListener('contextmenu', heard);
    return { made, heard };
  };
  const released = () => new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
  const press = (type: string) => document.body.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }));

  it('takes the click a drag’s release brings, and that one only', () => {
    const { made, heard } = button();
    ignoreNextClick();
    made.dispatchEvent(released());
    expect(heard).not.toHaveBeenCalled();
    made.dispatchEvent(released());
    expect(heard).toHaveBeenCalledOnce();
  });

  it('never takes a later one, when the release brought none', () => {
    const { made, heard } = button();
    // From the keyboard, or a screen reader, no pointer was let go.
    ignoreNextClick();
    made.click();
    expect(heard).toHaveBeenCalledTimes(1);
    // And a press starts a click of its own.
    press('pointerdown');
    made.dispatchEvent(released());
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('keeps a second button’s menu away until the next press', () => {
    const { made, heard } = button();
    const menu = () => made.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
    withoutContextMenu();
    expect(menu()).toBe(false);
    expect(menu()).toBe(false);
    expect(heard).not.toHaveBeenCalled();
    press('mousedown');
    menu();
    expect(heard).toHaveBeenCalledOnce();
  });
});
