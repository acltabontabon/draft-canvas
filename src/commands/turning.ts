import { CONVERTIBLE_TYPE_NAMES, isConvertibleType, type ConvertibleType } from '../document/convert';
import { displayNameFor } from '../document/factory';
import { count } from '../lib/plural';
import { nodeIndex } from '../store/selectors';
import { useEditorStore } from '../store/editorStore';
import { latestStep, noticeWithUndo } from './undoNotice';

/**
 * Turns the selected shapes into another shape and says so, with a way back: for a key, where one
 * press nobody meant changes what a shape is. A menu's "Turn into Queue" has said it already.
 */
export function turnSelectedInto(type: ConvertibleType): void {
  const { document, selection, convertSelection } = useEditorStore.getState();
  const turning = selection.nodes.flatMap((id) => nodeIndex(document.nodes).get(id) ?? []).filter((node) => node.type !== type && isConvertibleType(node.type));
  const before = latestStep();
  convertSelection(type);
  const step = latestStep();
  if (!step || step === before) return;
  const kind = CONVERTIBLE_TYPE_NAMES[type];
  if (turning.length === 1) noticeWithUndo(`Turned “${displayNameFor(turning[0]!)}” into ${/^[AEIOU]/.test(kind) ? 'an' : 'a'} ${kind}.`, step);
  else noticeWithUndo(`Turned ${count(turning.length, 'shape')} into ${kind}s.`, step);
}
