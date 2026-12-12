import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EvidenceMark } from '../src/canvas/presentation/EvidenceMark';
import { createEdge, createNode } from '../src/document/factory';
import type { DraftEdge, DraftNode, SourceEvidence } from '../src/document/types';
import { pointFromEnd } from '../src/edges/labelGroups';
import { citedOf, citedWords } from '../src/presentation/evidence';
import { chipsFor, parallelOf } from '../src/presentation/stepChips';

/**
 * A step that tells a connector tied to source says so: in its words, and as a small mark on the
 * line. It says what the reference says and no more: read there or worked out from it, never that
 * anything ran or was verified. What is only proposed is said to be proposed, first.
 */
const read: SourceEvidence = { path: 'src/orders/api.ts', basis: 'observed', line: 12 };
const inferred: SourceEvidence = { path: 'compose.yaml', basis: 'inferred' };
const edge = (extra: Partial<DraftEdge> = {}): DraftEdge => ({ ...createEdge({ id: 'e', source: 'a', target: 'b' }), ...extra });

describe('what a connector’s references say of it', () => {
  it('is nothing for a connector that cites none', () => {
    expect(citedOf(undefined)).toBeNull();
    expect(citedOf(edge())).toBeNull();
    expect(citedOf(edge({ evidence: [] }))).toBeNull();
  });

  it('is read where one reference was read in source, and inferred where all were worked out', () => {
    expect(citedOf(edge({ evidence: [read] }))).toBe('read');
    expect(citedOf(edge({ evidence: [inferred, read] }))).toBe('read');
    expect(citedOf(edge({ evidence: [inferred] }))).toBe('inferred');
  });

  it('is worded as the connector’s own list words it, and claims nothing about running', () => {
    expect(citedWords('read')).toBe('read in source');
    expect(citedWords('inferred')).toBe('inferred from source');
    for (const words of [citedWords('read'), citedWords('inferred')]) expect(words).not.toMatch(/verif|observ|live|runtime|trace|proven|confirm/i);
  });
});

describe('the step’s chips', () => {
  const texts = (...args: Parameters<typeof chipsFor>) => chipsFor(...args).map((chip) => chip.text);

  it('say proposed first, then the connector’s meaning, the technology and the source reading', () => {
    const told = edge({ kind: 'event', evidence: [read] });
    expect(texts(told, 1, [], { proposed: true, technologies: ['Kafka'] })).toEqual(['proposed', 'event', 'Kafka', 'read in source']);
    expect(texts(edge({ evidence: [inferred] }), 1, [])).toEqual(['inferred from source']);
  });

  it('add nothing to a plain connector', () => {
    expect(texts(edge(), 1, [], { proposed: false, technologies: [] })).toEqual([]);
    expect(texts(undefined, 3, [], { proposed: true, technologies: ['Kafka'] })).toEqual([]);
  });

  it('count as parallel only what is told together', () => {
    const shape = (id: string, type: DraftNode['type']): DraftNode => createNode({ id, type, x: 0, y: 0, text: id });
    const nodes = new Map([shape('api', 'service'), shape('topic', 'queue'), shape('worker', 'service'), shape('mailer', 'service')].map((each) => [each.id, each]));
    const line = (id: string, source: string, target: string) => createEdge({ id, source, target });
    // Published, then taken by two: one, then two together.
    expect(parallelOf([line('in', 'api', 'topic'), line('a', 'topic', 'worker'), line('b', 'topic', 'mailer')], nodes)).toBe(2);
    // Published, then taken: never two at once.
    expect(parallelOf([line('in', 'api', 'topic'), line('a', 'topic', 'worker')], nodes)).toBe(1);
    expect(texts(edge(), parallelOf([line('in', 'api', 'topic'), line('a', 'topic', 'worker')], nodes), [])).toEqual([]);
    // Nothing waits: all of them.
    expect(parallelOf([line('a', 'api', 'worker'), line('b', 'api', 'mailer')], nodes)).toBe(2);
  });
});

describe('the mark on the line', () => {
  const drawn = (cited: 'read' | 'inferred') =>
    render(
      <svg>
        <EvidenceMark x={40} y={12} cited={cited} color="#123456" canvas="#ffffff" />
      </svg>,
    ).container.querySelector('.dc-edge-evidence')!;

  it('is one glyph for both readings, told apart by the words and never by colour', () => {
    const [a, b] = [drawn('read'), drawn('inferred')];
    expect(a.getAttribute('data-cited')).toBe('read');
    expect(b.getAttribute('data-cited')).toBe('inferred');
    const stripped = (mark: Element) => mark.innerHTML;
    expect(stripped(a)).toBe(stripped(b));
  });

  it('sits where it is put, in the connector’s colour on the canvas’s, and takes no pointer or reader', () => {
    const mark = drawn('read');
    expect(mark.getAttribute('transform')).toBe('translate(40 12)');
    expect(mark.getAttribute('pointer-events')).toBe('none');
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(mark.querySelector('rect')!.getAttribute('fill')).toBe('#ffffff');
    expect(mark.querySelector('rect')!.getAttribute('stroke')).toBe('#123456');
    expect(mark.querySelector('path')!.getAttribute('stroke')).toBe('#123456');
  });

  it('comes in when its signal lands: a connector that waits its turn in the step waits with it', () => {
    expect(drawn('read').hasAttribute('data-wait')).toBe(false);
    const waiting = render(
      <svg>
        <EvidenceMark x={0} y={0} cited="read" color="#123456" canvas="#ffffff" wait={2} />
      </svg>,
    ).container.querySelector('.dc-edge-evidence') as SVGGElement;
    expect(waiting.getAttribute('data-wait')).toBe('2');
    expect(waiting.style.getPropertyValue('--dc-signal-wait')).toBe('2');
  });

  it('is placed short of the far end of the line, and never before its middle', () => {
    expect(pointFromEnd('M 0 0 L 200 0', 40)).toEqual({ x: 160, y: 0 });
    expect(pointFromEnd('M 0 0 L 100 0 L 100 100', 40)).toEqual({ x: 100, y: 60 });
    expect(pointFromEnd('M 0 0 L 50 0', 40)).toEqual({ x: 25, y: 0 });
    expect(pointFromEnd('M 0 0', 40)).toBeNull();
  });
});
