import { useEffect, useMemo } from 'react';
import { dimensionsOf } from '../../classifications/names';
import { describeTag, TAG_HEIGHT } from '../../classifications/tag';
import { pickedCrossings, type ClassPick, type ClassRow, type ClassView } from '../../classifications/view';
import { SvgSurface } from '../../canvas/SvgSurface';
import { count } from '../../lib/plural';
import { emitDisplayList } from '../../render/svg/emit';
import { classesOnScreen, hideClasses, pickClasses, settlePick, showClasses } from '../../store/classView';
import { fileOf, useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import { useThemeValue } from '../../theme/useTheme';
import { listOf } from '../../traffic/outage';
import legendCss from '../../styles/class-legend.css?inline';

/**
 * The legend of the classification on show: each value as it is tagged, how much of this view has it, and
 * how much has none. Each row lights what it counts, and one more lights the connectors that run between
 * things declared differently. It counts what is written on the drawing and rates none of it.
 *
 * In the page only while a classification is shown, with its stylesheet.
 */
export function ClassLegend({ onEdit }: {
  /** Opens the names to rename or remove. Left out for someone who can only look. */
  onEdit?: (dimension: string) => void;
}) {
  const shown = useUiStore((state) => state.classView);
  const overLines = useUiStore((state) => state.legendShown);
  const view = useEditorStore((state) => classesOnScreen(state, shown));
  const dimensions = useEditorStore((state) => dimensionsOf(fileOf(state)));
  const pick = useEditorStore((state) => (state.focus.active ? state.focus.declared : undefined));
  // A step of a flow being told lights what it is about; two answers at once would be neither.
  const telling = useEditorStore((state) => state.flowPlayback.active);

  // What is lit follows the drawing: see `settlePick`.
  useEffect(() => {
    if (view) settlePick(view);
  }, [view, pick]);

  if (!view) return null;
  const values = pick?.values ?? [];
  const between = pick?.between ?? false;
  const ask = (next: Partial<ClassPick>) => pickClasses(view, { dimension: view.dimension, values, between, ...next });
  const toggle = (value: string | null) => ask({ values: values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value] });
  const crossings = pickedCrossings(view, values).length;

  return (
    <>
      <style data-dc-class-legend="">{legendCss}</style>
      <section className="dc-class-legend" aria-label="Classifications" data-over-lines={overLines ? 'true' : undefined}>
        <header>
          {dimensions.length > 1 ? (
            <select aria-label="Classification shown" value={view.dimension} onChange={(event) => showClasses(event.target.value)}>
              {dimensions.map(({ name }) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          ) : (
            <h2>{view.dimension}</h2>
          )}
          {onEdit && (
            <button type="button" className="dc-class-legend-tool" aria-label="Rename or remove…" title="Rename or remove…" onClick={() => onEdit(view.dimension)}>
              ⋯
            </button>
          )}
          <button type="button" className="dc-class-legend-tool" aria-label="Hide classifications" title="Hide classifications (Esc)" onClick={hideClasses}>
            ×
          </button>
        </header>
        <ul>
          {view.rows.map((row) => (
            <li key={row.value}>
              <button type="button" aria-label={`${row.value}, ${count(row.ids.length, 'element')}`} aria-pressed={values.includes(row.value)} disabled={telling} onClick={() => toggle(row.value)}>
                <Tag row={row} />
                <span>{row.ids.length}</span>
              </button>
            </li>
          ))}
          {view.undeclared.length > 0 && (
            <li>
              <button type="button" aria-label={`Not classified, ${count(view.undeclared.length, 'element')}`} aria-pressed={values.includes(null)} disabled={telling} onClick={() => toggle(null)}>
                <span className="dc-class-legend-none">Not classified</span>
                <span>{view.undeclared.length}</span>
              </button>
            </li>
          )}
        </ul>
        {/* While a flow is told it is only the key to the tags: the rest is there to be pressed. */}
        {view.crossings.length > 0 && !telling && (
          <button
            type="button"
            className="dc-class-legend-between"
            aria-label={`${betweenWords(view, values)}, ${count(crossings, 'connector')}`}
            aria-pressed={between}
            title="Show only the connectors that run between them"
            onClick={() => ask({ between: !between })}
          >
            <span>{betweenWords(view, values)}</span>
            <span>{count(crossings, 'connector')}</span>
          </button>
        )}
        {view.unknown > 0 && !telling && <p>{count(view.unknown, 'connector')} with an unclassified end</p>}
      </section>
    </>
  );
}

/** Which connectors the last row is about: it follows what is picked above it. */
function betweenWords(view: ClassView, values: ClassPick['values']): string {
  const picked = view.rows.filter((row) => values.includes(row.value)).map((row) => row.value);
  if (picked.length === 0) return view.rows.length === 2 ? `Between ${view.rows.map((row) => row.value).join(' and ')}` : 'Between different values';
  return picked.length === 1 ? `Between ${picked[0]} and others` : `Between ${listOf(picked)}`;
}

/** The value as it is written on the drawing, so the two are matched at a glance. */
function Tag({ row }: { row: ClassRow }) {
  const theme = useThemeValue();
  const tag = useMemo(() => describeTag({ text: row.value, tint: row.tint }, { theme }), [row.value, row.tint, theme]);
  return (
    <SvgSurface width={tag.width} height={TAG_HEIGHT}>
      {emitDisplayList({ width: tag.width, height: TAG_HEIGHT, shapes: tag.shapes })}
    </SvgSurface>
  );
}
