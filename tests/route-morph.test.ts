import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { morphRoute, settleRoute } from '../src/canvas/routeMorph';

const SVG = 'http://www.w3.org/2000/svg';
const at = (y: number) => `M0 ${y} L100 ${y}`;
const flushed = () => Promise.resolve();

function lineIn(host: SVGSVGElement): SVGPathElement {
  const line = document.createElementNS(SVG, 'path') as SVGPathElement;
  host.append(line);
  return line;
}

describe('a line easing to its new route', () => {
  let host: SVGSVGElement;
  const standIns = () => [...host.querySelectorAll('.dc-edge-morph')];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    host = document.createElementNS(SVG, 'svg') as SVGSVGElement;
    document.body.append(host);
  });
  afterEach(() => {
    vi.runAllTimers();
    host.remove();
    vi.useRealTimers();
  });

  it('is drawn by one stand-in, taken away when it arrives, however often it was asked', async () => {
    // An undo is drawn in two steps before anything moves. Each left a stand-in of its own, and only
    // the second was ever taken away: the first stayed on the canvas as an arrow nobody could select.
    const line = lineIn(host);
    morphRoute(line, at(0), at(40));
    morphRoute(line, at(40), at(80));
    await flushed();
    expect(standIns()).toHaveLength(1);
    // From where the line was, not from the step in between.
    expect(standIns()[0]!.getAttribute('d')).toMatch(/^M0 0L/);
    expect(line.style.opacity).toBe('0');

    vi.advanceTimersByTime(400);
    expect(standIns()).toHaveLength(0);
    expect(line.style.opacity).toBe('');
  });

  it('carries on from where it has got to when asked again on the way', async () => {
    const line = lineIn(host);
    morphRoute(line, at(0), at(80));
    await flushed();
    vi.advanceTimersByTime(90);
    morphRoute(line, at(80), at(0));
    await flushed();
    expect(standIns()).toHaveLength(1);
    const y = Number(/^M0 ([\d.]+)L/.exec(standIns()[0]!.getAttribute('d')!)![1]);
    expect(y).toBeGreaterThan(0);
    expect(y).toBeLessThan(80);
    vi.advanceTimersByTime(400);
    expect(standIns()).toHaveLength(0);
    expect(line.style.opacity).toBe('');
  });

  it('is left as it is once a gesture takes the line, even before it had begun to move', async () => {
    const line = lineIn(host);
    morphRoute(line, at(0), at(40));
    settleRoute(line);
    await flushed();
    expect(standIns()).toHaveLength(0);
    expect(line.style.opacity).toBe('');
  });
});
