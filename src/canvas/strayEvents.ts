/**
 * What the browser still sends once a gesture is over and dealt with. Each is kept from the page until
 * the next press, which starts something of its own.
 */

/**
 * The release that ends a drag brings a click with it, which would place a second shape, clear what
 * was just made or press the button the drag began on. On the window: whatever the drag belonged to
 * has usually gone by then.
 */
export function ignoreNextClick(): void {
  const stop = () => {
    window.removeEventListener('click', take, true);
    window.removeEventListener('pointerdown', stop, true);
  };
  const take = (event: MouseEvent) => {
    // A button pressed from the keyboard, or by a screen reader: no pointer let go of anything.
    if (event.detail === 0 && !(event as Partial<PointerEvent>).pointerType) return;
    stop();
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener('click', take, true);
  // It never came (the button was let go outside the window, or what it began on is gone): the next
  // press starts a click of its own.
  window.addEventListener('pointerdown', stop, true);
}

/**
 * The context menu a second button's press asks for. It comes with the press on a Mac and with the
 * release elsewhere, after the gesture that press interrupted has ended.
 */
export function withoutContextMenu(): void {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const stop = () => {
    window.removeEventListener('contextmenu', swallow, true);
    window.removeEventListener('mousedown', stop, true);
  };
  window.addEventListener('contextmenu', swallow, true);
  window.addEventListener('mousedown', stop, true);
}
