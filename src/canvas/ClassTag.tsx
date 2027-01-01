import { memo, useMemo } from 'react';
import { describeTag, TAG_HEIGHT, tagOrigin } from '../classifications/tag';
import type { ClassTag as Tag } from '../classifications/view';
import type { DraftNode } from '../document/types';
import { cornerWordsWidth, describeContext } from '../nodes/describe';
import { emitDisplayList } from '../render/svg/emit';
import { useThemeValue } from '../theme/useTheme';
import { SvgSurface } from './SvgSurface';
import { useDiagramStyle } from './useDiagramStyle';

/**
 * What an element is declared to be, above its corner while a classification is shown: the same drawing an
 * export makes (`classifications/tag.ts`). It takes no pointer, so a press there is a press on whatever it
 * lies over, and it is inside its shape, so it dims and leaves with it. The shape's own name says it aloud.
 */
export const ClassTag = memo(function ClassTag({ tag, node, width, technology, attachments, openPoints }: {
  tag: Tag;
  node: DraftNode;
  /** As drawn: a shape grown for the words in it is wider than it is kept. */
  width: number;
  technology: boolean;
  attachments: number;
  openPoints: boolean;
}) {
  const theme = useThemeValue();
  const style = useDiagramStyle();
  const drawn = useMemo(() => describeTag(tag, { theme }), [tag, theme]);
  const shapes = useMemo(() => emitDisplayList({ width: drawn.width, height: TAG_HEIGHT, shapes: drawn.shapes }), [drawn]);
  const after = useMemo(() => cornerWordsWidth(node, describeContext(theme, style)), [node, theme, style]);
  const { x, y } = tagOrigin({ ...node, width }, drawn.width, { technology, attachments, openPoints }, after);
  return <SvgSurface className="dc-class-tag" width={drawn.width} height={TAG_HEIGHT} style={{ left: x, top: y }}>{shapes}</SvgSurface>;
});
