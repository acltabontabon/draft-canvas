import { afterEach, describe, expect, it, vi } from 'vitest';
import { whenStyled } from '../src/lib/whenStyled';

/** A stylesheet the page asks for, as the browser keeps it: `sheet` is `null` until it has arrived. */
function stylesheet() {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = './assets/index.css';
  let sheet: unknown = null;
  Object.defineProperty(link, 'sheet', { get: () => sheet });
  document.head.append(link);
  return {
    arrives: () => {
      sheet = {};
      link.dispatchEvent(new Event('load'));
    },
    fails: () => link.dispatchEvent(new Event('error')),
  };
}

const readyState = (state: DocumentReadyState) => vi.spyOn(document, 'readyState', 'get').mockReturnValue(state);

afterEach(() => {
  vi.restoreAllMocks();
  document.head.replaceChildren();
});

describe('starting the app once the page has its styles', () => {
  it('starts straight away where there is nothing to wait for', () => {
    readyState('interactive');
    const start = vi.fn();
    whenStyled(start);
    expect(start).toHaveBeenCalledTimes(1);
    stylesheet().arrives();
    whenStyled(start);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('waits for every stylesheet, and starts once', () => {
    readyState('interactive');
    const [first, second] = [stylesheet(), stylesheet()];
    const start = vi.fn();
    whenStyled(start);
    first.arrives();
    expect(start).not.toHaveBeenCalled();
    second.arrives();
    expect(start).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('load'));
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('starts without one that never arrives', () => {
    readyState('interactive');
    const start = vi.fn();
    const missing = stylesheet();
    whenStyled(start);
    missing.fails();
    expect(start).not.toHaveBeenCalled();
    readyState('complete');
    window.dispatchEvent(new Event('load'));
    expect(start).toHaveBeenCalledTimes(1);
    // Failed before the app was here to see it.
    whenStyled(start);
    expect(start).toHaveBeenCalledTimes(2);
  });
});
