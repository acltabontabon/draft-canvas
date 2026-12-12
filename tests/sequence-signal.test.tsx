import { render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SequenceStepLayer } from '../src/canvas/sequence/SequenceStepLayer';
import { createDocument, createNode } from '../src/document/factory';
import { addNodes } from '../src/document/operations';
import { sequenceFlow } from '../src/document/sequenceFlow';
import { createMessage } from '../src/document/sequenceOps';
import { SEQ_MESSAGE_KINDS, type DraftNode, type DraftSequence, type SeqMessageKind, type SeqParticipant } from '../src/document/types';
import { describeContext, naturalSequenceSizeFor } from '../src/nodes/describe';
import { styleFrom } from '../src/render/style/resolve';
import { LIGHT } from '../src/render/theme/tokens';
import { useEditorStore } from '../src/store/editorStore';

/**
 * A sequence told a message at a time: the point of light that crosses with each message says
 * what kind of message it is, from the message's own kind, and crosses once.
 */
const who = (id: string, name: string): SeqParticipant => ({ id, name, type: 'service', serviceKind: 'generic' });
const css = readFileSync(resolve(__dirname, '../src/canvas/sequence/sequence.css'), 'utf8');

function told(kinds: readonly SeqMessageKind[], self = false): DraftNode {
  const sequence: DraftSequence = {
    participants: [who('a', 'Client'), who('b', 'API')],
    items: kinds.map((kind, index) => createMessage({ id: `m${index}`, from: index % 2 ? 'b' : 'a', to: self ? (index % 2 ? 'b' : 'a') : index % 2 ? 'a' : 'b', kind, label: kind })),
  };
  const bare = { ...createNode({ id: 'seq', type: 'sequence', x: 0, y: 0, text: 'Told' }), sequence };
  const node = { ...bare, ...naturalSequenceSizeFor(bare, describeContext(LIGHT)) };
  useEditorStore.setState({ document: addNodes(createDocument(), [node]) });
  return node;
}

const signalAt = (node: DraftNode, step: number) =>
  render(<SequenceStepLayer node={node} step={step} theme={LIGHT} diagramStyle={styleFrom()} />).container.querySelector('.dc-seq-signal');

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the point that crosses with a message', () => {
  it('says the message’s own kind, for every kind there is', () => {
    const node = told(SEQ_MESSAGE_KINDS);
    expect(sequenceFlow(node).steps).toHaveLength(SEQ_MESSAGE_KINDS.length);
    SEQ_MESSAGE_KINDS.forEach((kind, index) => {
      const signal = signalAt(node, index + 1);
      expect(signal?.getAttribute('data-kind')).toBe(kind);
      expect(signal?.getAttribute('aria-hidden')).toBe('true');
    });
  });

  it('is not drawn for a message to itself, which crosses nothing', () => {
    expect(signalAt(told(['sync'], true), 1)).toBeNull();
  });

  it('is drawn its own way for every kind but the plain call', () => {
    for (const kind of SEQ_MESSAGE_KINDS) {
      if (kind === 'sync') expect(css).not.toContain(".dc-seq-signal[data-kind='sync']");
      else expect(css).toContain(`.dc-seq-signal[data-kind='${kind}']`);
    }
  });

  it('crosses once whatever its kind, and not at all with motion reduced', () => {
    expect(css).not.toMatch(/dc-seq-travel[\w-]*[^;{]*infinite/);
    for (const name of ['dc-seq-travel-create', 'dc-seq-travel-destroy']) expect(css).toContain(`@keyframes ${name} {`);
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toMatch(/\.dc-seq-signal,\s*\.dc-seq-arrived \{\s*display: none;/);
  });
});
