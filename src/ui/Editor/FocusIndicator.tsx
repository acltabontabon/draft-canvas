import { useEffect } from 'react';
import { elsewhereStage, nameIn, sentenceOf, settleAnswer } from '../../commands/explore';
import { useEditorStore } from '../../store/editorStore';
import { answerOf } from '../../store/explore';
import { nodeIndex } from '../../store/selectors';
import { useUiStore } from '../../store/uiStore';
import { Button } from '../common/Button';

/**
 * A small, temporary state indicator shown only while Focus Mode is active —
 * not permanent chrome. Unlike `FlowBar`, this has no step controls: Focus
 * has no ordering, and must work in edit mode too, so it stays its own
 * lightweight element rather than a mode of the walkthrough bar.
 *
 * A focus that answers a question about one part says which, in the words the question was asked
 * in: "What Orders reaches · 5 parts". What it counts is read from the drawing as it is now
 * (`store/explore.ts`), and one view cannot show a part drawn only in another, so those are
 * counted beside it and are a way there.
 */
export function FocusIndicator() {
  const focus = useEditorStore((state) => state.focus);
  const exitFocus = useEditorStore((state) => state.exitFocus);
  const question = focus.active ? focus.question : undefined;
  // Read only while a question is being answered: a spotlight put together by hand asks nothing.
  const answer = useEditorStore((state) => (state.focus.active ? answerOf(state, state.focus.question) : null));
  const name = useEditorStore((state) => {
    const asked = state.focus.active && state.focus.question ? nodeIndex(state.document.nodes).get(state.focus.question.nodeId) : undefined;
    return asked ? nameIn(asked) : null;
  });

  // What is lit follows the drawing: see `settleAnswer`.
  useEffect(() => {
    if (question) settleAnswer();
  }, [question, answer, focus.nodeIds, focus.edgeIds]);

  // Picked from a classification's legend, which says what is lit and is the way to let it go.
  if (!focus.active || focus.declared) return null;

  const close = <Button icon="close" variant="quiet" aria-label="Exit spotlight" title="Exit spotlight (Esc)" onClick={exitFocus} />;

  if (question && answer && name !== null) {
    const sentence = sentenceOf(question.ask, name, answer, answer.away.length);
    const openElsewhere = () => {
      const editor = useEditorStore.getState();
      const stage = editor.focus.question ? elsewhereStage(editor, editor.focus.question) : null;
      if (stage) useUiStore.getState().openCommandPaletteOn(stage);
    };
    return (
      <div className="dc-focus-indicator dc-focus-answer" role="status" data-ask={question.ask}>
        <span className="dc-focus-says" title={sentence.says}>
          {sentence.says}
        </span>
        {sentence.elsewhere && (
          <>
            <span aria-hidden="true">·</span>
            <button type="button" className="dc-focus-elsewhere" title="Show them, by view" onClick={openElsewhere}>
              {sentence.elsewhere}
            </button>
          </>
        )}
        {close}
      </div>
    );
  }

  const parts: string[] = [];
  if (focus.nodeIds.length > 0) {
    parts.push(`${focus.nodeIds.length} ${focus.nodeIds.length === 1 ? 'shape' : 'shapes'}`);
  }
  if (focus.edgeIds.length > 0) {
    parts.push(`${focus.edgeIds.length} ${focus.edgeIds.length === 1 ? 'connector' : 'connectors'}`);
  }

  return (
    <div className="dc-focus-indicator" role="status">
      <span>Spotlight{parts.length > 0 ? ` · ${parts.join(', ')}` : ''}</span>
      {close}
    </div>
  );
}
