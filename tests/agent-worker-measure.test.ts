import { afterEach, describe, expect, it, vi } from 'vitest';
import { StaticTextMeasurer, measureSample, sameMeasure, type TextMeasurer } from '../src/render/text/measure';

/*
 * A worker's canvas is not bound to resolve a font stack as its page does. In Firefox on macOS it
 * does not: `system-ui` is another face in a worker, every sans width came out up to 16% off the
 * page's, and a diagram arranged there was sized for a font nobody saw (found as a create refused
 * for two connectors on top of each other, in Firefox only). So a job travels with what the page
 * measures, and a worker that measures otherwise hands it back.
 */

vi.mock('../src/agent/jobs', () => ({ runJob: () => ({ kind: 'ran-on-the-worker' }) }));

/** A canvas whose sans faces come out `sans` times as wide as the page's, and everything else alike. */
function offscreenCanvas(sans: number) {
  return class {
    getContext() {
      return {
        font: '',
        measureText(this: { font: string }, text: string) {
          return { width: text.length * 7 * (this.font.includes('system-ui') ? sans : 1), fontBoundingBoxAscent: 11, fontBoundingBoxDescent: 3 };
        },
      };
    }
  };
}

/** What the page measures: the same canvas, with nothing off. */
const page: TextMeasurer = { width: (text) => text.length * 7, metrics: () => ({ ascent: 11, descent: 3 }), charWidth: () => 7 };

async function workerWith(sans: number) {
  vi.resetModules();
  vi.stubGlobal('OffscreenCanvas', offscreenCanvas(sans));
  const posted: Record<string, unknown>[] = [];
  vi.stubGlobal('postMessage', (message: Record<string, unknown>) => posted.push(message));
  await import('../src/agent/worker');
  const ask = (id: number) => (self as unknown as { onmessage: (event: { data: unknown }) => void }).onmessage({ data: { id, job: { kind: 'probe' }, budgetMs: 1000, sample: measureSample(page) } });
  return { ask, posted };
}

afterEach(() => {
  vi.unstubAllGlobals();
  (self as unknown as { onmessage: unknown }).onmessage = null;
});

describe('one way of measuring', () => {
  it('samples every stack the app draws with', () => {
    const sample = measureSample(new StaticTextMeasurer());
    expect(sample).toHaveLength(5);
    expect(sample.every((width) => width > 0)).toBe(true);
    expect(sameMeasure(sample, measureSample(new StaticTextMeasurer()))).toBe(true);
  });

  it('tells a face that is a few percent wider from the same face, and forgives a rounding', () => {
    const sample = measureSample(page);
    expect(sameMeasure(sample, sample.map((width) => width * 1.001))).toBe(true);
    expect(sameMeasure(sample, sample.map((width, index) => (index === 0 ? width * 1.03 : width)))).toBe(false);
    expect(sameMeasure(sample, sample.slice(1))).toBe(false);
  });
});

describe('the agent worker', () => {
  it('runs a job when it measures as the page does', async () => {
    const { ask, posted } = await workerWith(1);
    ask(1);
    expect(posted).toEqual([{ id: 1, ok: true, value: { kind: 'ran-on-the-worker' } }]);
  });

  it('hands every job back when its canvas resolves a stack to another face', async () => {
    // Firefox on macOS: about a tenth narrower in the sans stack, the same everywhere else.
    const { ask, posted } = await workerWith(0.9);
    ask(1);
    ask(2);
    expect(posted).toEqual([
      { id: 1, unsupported: true },
      { id: 2, unsupported: true },
    ]);
  });
});
