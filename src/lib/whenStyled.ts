/**
 * Runs `start` once the page's own stylesheets are in: straight away in every browser that holds a
 * module back for them. Safari doesn't. On a slow connection it ran the app on a page with no styles,
 * where the window measured 8 px tall, and a first visit was told that it was too small to draw in
 * until somebody resized it (`store/capabilityWatch.ts` looks once, before anything is rendered).
 *
 * A stylesheet that never arrives doesn't keep the app away: the page's own `load` comes either way.
 */
export function whenStyled(start: () => void): void {
  const waiting = () =>
    document.readyState !== 'complete' && [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].some((link) => !link.sheet);
  if (!waiting()) {
    start();
    return;
  }
  const look = () => {
    if (waiting()) return;
    document.removeEventListener('load', look, true);
    window.removeEventListener('load', look);
    start();
  };
  // A stylesheet's own `load` doesn't bubble: it is heard on the way down.
  document.addEventListener('load', look, true);
  window.addEventListener('load', look);
}
