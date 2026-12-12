import { buildUpOf } from '../presentation/buildUp';
import { useEditorStore } from '../store/editorStore';
import buildUpCss from '../styles/buildUp.css?inline';

/**
 * The stylesheet for a flow that is built up as it is told, in the page only while one is being
 * presented (or followed).
 *
 * Its rules hide what a step has not reached and keep it from being pointed at, which takes `:has`
 * over every shape and connector and a rule for everything inside them. A browser keeps such rules
 * answered on every change to the canvas for as long as they exist, so in the editor's own
 * stylesheet they made every drag, keystroke and click dearer with nothing being presented. Mounted
 * only when there is something to build up, they are a cost of presenting and of nothing else.
 *
 * After the editor's sheets in the page, as its rules were after the tiers they overrule.
 */
export function BuildUpStyles() {
  const buildingUp = useEditorStore((state) => buildUpOf(state) !== null);
  return buildingUp ? <style data-dc-build-up="">{buildUpCss}</style> : null;
}
