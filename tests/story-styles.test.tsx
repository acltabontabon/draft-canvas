import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EdgeSignal } from '../src/canvas/presentation/EdgeSignal';
import { StoryStyles } from '../src/canvas/StoryStyles';
import { SvgSurface } from '../src/canvas/SvgSurface';
import { createDocument, createEdge, createNode } from '../src/document/factory';
import type { DraftFlow } from '../src/document/types';
import { SIGNALS } from '../src/presentation/interaction';
import { __resetInteraction, useEditorStore } from '../src/store/editorStore';
import { useUiStore } from '../src/store/uiStore';

/**
 * The story's own stylesheet (what kind of signal travels, how it lands, the grid stepping back)
 * is in the page only while a story is told: the editor presenting, or a flow read in the viewer.
 * Its rules reach every shape and connector from the canvas's root, and a browser keeps such rules
 * answered for as long as they exist, so the rest of the time they are out of the page, as
 * build-up's are.
 */
const flow: DraftFlow = { id: 'told', title: 'Told', steps: [{ id: 's1', edgeId: 'ab' }] };
const sheet = () => document.querySelector('style[data-dc-story]');
const css = readFileSync(resolve(process.cwd(), 'src/styles/story.css'), 'utf8');
const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');

beforeEach(() => {
  __resetInteraction();
  const nodes = [createNode({ id: 'a', type: 'service', x: 0, y: 0 }), createNode({ id: 'b', type: 'service', x: 300, y: 0 })];
  useEditorStore.setState({
    document: { ...createDocument('Sheet'), nodes, edges: [createEdge({ id: 'ab', source: 'a', target: 'b' })], flows: [flow] },
    path: [],
    outer: null,
    mode: 'edit',
    flowPlayback: { active: false, flowId: null, step: 0 },
  });
  useUiStore.setState({ readOnly: null, viewerFor: null });
});

afterEach(() => {
  useUiStore.setState({ readOnly: null, viewerFor: null });
  document.body.innerHTML = '';
});

describe('the story stylesheet', () => {
  it('is not in the page while editing, whatever the diagram holds', () => {
    render(<StoryStyles />);
    expect(sheet()).toBeNull();
    act(() => useEditorStore.getState().updateNodeText('a', 'Shop'));
    act(() => useEditorStore.getState().setSelectedFlowId('told'));
    expect(sheet()).toBeNull();
  });

  it('comes with a presentation and goes with it', () => {
    render(<StoryStyles />);
    act(() => useEditorStore.setState({ mode: 'present' }));
    // Present with nothing shown yet is still only the diagram.
    expect(sheet()).toBeNull();
    act(() => useEditorStore.getState().setFlowPlayback({ active: true, flowId: 'told', step: 0, stage: 'opening' }));
    expect(sheet()).not.toBeNull();
    act(() => useEditorStore.getState().setFlowPlayback({ active: false, flowId: null, step: 0, stage: undefined }));
    expect(sheet()).toBeNull();
  });

  it('comes for a flow read in the viewer, and only while it is told', () => {
    render(<StoryStyles />);
    act(() => useUiStore.setState({ viewerFor: 'requested' }));
    // Reading the diagram is not a story.
    expect(sheet()).toBeNull();
    act(() => useEditorStore.getState().setFlowPlayback({ active: true, flowId: 'told', step: 1, stage: undefined }));
    expect(sheet()).not.toBeNull();
    // The viewer never presents: the sheet is there for the reading.
    expect(useEditorStore.getState().mode).toBe('edit');
    act(() => useEditorStore.getState().setFlowPlayback({ active: false, flowId: null, step: 0, stage: undefined }));
    expect(sheet()).toBeNull();
  });

  it('goes when the viewer gives way to the editor mid-flow', () => {
    render(<StoryStyles />);
    act(() => useUiStore.setState({ viewerFor: 'workspace' }));
    act(() => useEditorStore.getState().setFlowPlayback({ active: true, flowId: 'told', step: 1, stage: undefined }));
    expect(sheet()).not.toBeNull();
    act(() => useUiStore.setState({ viewerFor: null }));
    expect(sheet()).toBeNull();
  });

  it('stays out for a collaborator following along while still editing', () => {
    render(<StoryStyles />);
    act(() => useEditorStore.getState().setFlowPlayback({ active: true, flowId: 'told', step: 1, stage: undefined }));
    expect(sheet()).toBeNull();
  });
});

describe('what the story stylesheet may say', () => {
  it('styles nothing outside a presentation: every rule starts at the canvas being presented', () => {
    const selectors = [...rules.matchAll(/(^|\})\s*([^{}@]+)\{/g)]
      .flatMap((match) => match[2]!.split(','))
      .map((selector) => selector.trim())
      // Keyframe stops are not selectors.
      .filter((selector) => selector && !/^(from|to|\d+%)$/.test(selector));
    expect(selectors.length).toBeGreaterThan(8);
    for (const selector of selectors) expect(selector, selector).toMatch(/^\.dc-canvas\[data-story\]/);
  });

  it('plays once and ends still: nothing loops', () => {
    expect(rules).not.toMatch(/infinite/);
    expect(rules).not.toMatch(/animation-iteration-count/);
  });

  it('moves nothing for someone who asked for less motion', () => {
    // Every animation it names is inside the no-preference query; outside it there are none.
    const outside = rules.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}\n/g, '');
    expect(outside).not.toMatch(/animation\s*:/);
    expect(outside).not.toMatch(/@keyframes/);
    expect(rules).toMatch(/@media \(prefers-reduced-motion: no-preference\)/);
  });

  it('has a say about every kind of signal but the plain call, which is the canvas own stroke', () => {
    for (const signal of SIGNALS) {
      if (signal === 'request') expect(rules).not.toContain(`data-signal='request'`);
      else expect(rules, signal).toContain(`data-signal='${signal}'`);
    }
  });
});

describe('the signal on a connector', () => {
  const drawn = (props: Partial<Parameters<typeof EdgeSignal>[0]> = {}) =>
    render(
      <svg>
        <EdgeSignal path="M 0 0 L 100 0" color="#123456" signal="event" via={null} through={null} wait={0} asynchronous={false} {...props} />
      </svg>,
    ).container.querySelector('.dc-signal')!;

  it('travels the path it is given, as two strokes of the connector own colour, and says what it is', () => {
    const signal = drawn();
    expect(signal.getAttribute('data-signal')).toBe('event');
    expect(signal.getAttribute('aria-hidden')).toBe('true');
    const paths = [...signal.querySelectorAll('path')];
    expect(paths.map((path) => path.getAttribute('class'))).toEqual(['dc-signal-glow', 'dc-signal-stroke']);
    for (const path of paths) {
      expect(path.getAttribute('d')).toBe('M 0 0 L 100 0');
      expect(path.getAttribute('stroke')).toBe('#123456');
      // One set of keyframes for a short bend and a long sweep.
      expect(path.getAttribute('pathLength')).toBe('1');
      expect(path.getAttribute('pointer-events')).toBe('none');
    }
  });

  it('says which end is a Junction only where one is, and keeps the plain sheet own mark', () => {
    expect(drawn().hasAttribute('data-via')).toBe(false);
    expect(drawn().hasAttribute('data-async')).toBe(false);
    const handoff = drawn({ signal: 'handoff', via: 'target', asynchronous: true });
    expect(handoff.getAttribute('data-via')).toBe('target');
    expect(handoff.getAttribute('data-async')).toBe('true');
    expect(drawn({ signal: null }).hasAttribute('data-signal')).toBe(false);
  });

  it('says what an event goes through, and that it waits, only where that is so', () => {
    const plain = drawn();
    for (const name of ['data-channel', 'data-leg', 'data-wait', 'style']) expect(plain.hasAttribute(name)).toBe(false);
    const read = drawn({ through: 'stream:deliver', wait: 2 }) as SVGGElement;
    expect(read.getAttribute('data-channel')).toBe('stream');
    expect(read.getAttribute('data-leg')).toBe('deliver');
    expect(read.getAttribute('data-wait')).toBe('2');
    expect(read.style.getPropertyValue('--dc-signal-wait')).toBe('2');
  });
});

describe('how a signal lands on a shape', () => {
  it('reaches the lit silhouette as an attribute: the layer the stylesheet answers on', () => {
    // A hyphenated prop is not type-checked on a component, so one that is not passed through is
    // silently dropped, and the landing would never be styled.
    const lit = (arrival?: string) =>
      render(
        <SvgSurface className="dc-emphasis" data-role="target" data-arrival={arrival} width={10} height={10}>
          {[]}
        </SvgSurface>,
      ).container.querySelector('.dc-emphasis')!;
    expect(lit('pulse').getAttribute('data-arrival')).toBe('pulse');
    expect(lit().hasAttribute('data-arrival')).toBe(false);
  });
});
