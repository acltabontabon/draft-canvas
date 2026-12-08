import { useRef } from 'react';
import { BOUNDARY_PRESETS, CODE_LANGUAGES, ACCENTS, NOTE_KINDS } from '../../document/types';
import type {
  Accent,
  ActorKind,
  ActorFrame,
  BoundaryPreset,
  CodeLanguage,
  ArtifactKind,
  ComponentKind,
  DatabaseKind,
  NoteKind,
  QueueKind,
  ServiceKind,
} from '../../document/types';
import { sizeMatchTargets, type AlignEdge } from '../../document/operations';
import { ACTOR_FRAME_OPTIONS, ACTOR_ICON_OPTIONS } from '../../canvas/actorOptions';
import { ARTIFACT_ICON_OPTIONS } from '../../canvas/artifactOptions';
import { COMPONENT_ICON_OPTIONS } from '../../canvas/componentOptions';
import { DATABASE_ICON_OPTIONS } from '../../canvas/dataStoreOptions';
import { InspectorSelect } from '../../canvas/InspectorSelect';
import { usePopoverKeyboard } from '../../canvas/usePopoverKeyboard';
import { QUEUE_ICON_OPTIONS } from '../../canvas/queueOptions';
import { SERVICE_ICON_OPTIONS } from '../../canvas/serviceOptions';
import { LANGUAGE_LABELS } from '../../render/code/highlight';
import { outermostSelected, useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import { nodeIndex, edgeIndex } from '../../store/selectors';
import { useThemeValue } from '../../theme/useTheme';
import { Button } from '../common/Button';
import { Tooltip } from '../common/Tooltip';
import { shortcutFor } from '../../commands/shortcutLookup';
import { NOTE_LABELS, BOUNDARY_PRESET_OPTION_LABELS } from '../../lib/nodeKindLabels';

/**
 * A contextual strip that appears only when something is selected, and shows
 * only the controls that apply to it. It sits over the canvas rather than
 * taking a permanent column, because the canvas is the product.
 */
export function Inspector() {
  const selection = useEditorStore((state) => state.selection);
  // This strip is only for multi- or mixed selections (see the early returns below); for anything
  // else it needn't follow the document, which changes on every drag frame.
  // A layout preview (Arrange, Tidy up, or the work toward one) holds the canvas's foot and the one
  // decision there: the strip steps back until it is applied or cancelled. An edit from it would
  // drop the preview anyway, and drawn under the preview's card it peeked out either side.
  const previewing = useUiStore((state) => Boolean(state.arrangePreview || state.tidyPreview || state.layoutBusy));
  const shown = !previewing && selection.nodes.length + selection.edges.length > 1;
  const document = useEditorStore((state) => (shown ? state.document : null));
  const theme = useThemeValue();
  // A toolbar in name and in keys: ←/→ between its controls, Home/End to either end.
  const rootRef = useRef<HTMLDivElement>(null);
  usePopoverKeyboard(rootRef);

  if (!document) return null;

  const nodes = selection.nodes
    .map((id) => nodeIndex(document.nodes).get(id))
    .filter((node) => node !== undefined);
  const edges = selection.edges
    .map((id) => edgeIndex(document.edges).get(id))
    .filter((edge) => edge !== undefined);

  const onlyNode = nodes.length === 1 ? nodes[0] : null;
  // Align, distribute and group act on the outermost shapes: a boundary's selected contents move with it.
  const outermost = outermostSelected(document.nodes, selection.nodes);
  const outer = outermost.length;
  const multiple = outer > 1;
  // Same width / height only where it would resize something: as ⌘K offers them (`sizeMatchTargets`).
  const sizable = sizeMatchTargets(outermost).length >= 2;

  if (nodes.length === 0 && edges.length === 0) return null;
  // A single connector, selected alone, gets its own anchored control
  // (`EdgeInspectorPopover`) instead — this bottom-docked strip is
  // node-selection territory now. Any other combination (a node, multiple
  // edges, or a mix) still lands here exactly as before.
  if (nodes.length === 0 && edges.length === 1) return null;
  // A single element, selected alone, gets its own anchored control
  // (`ElementInspectorPopover`) instead of this bottom-docked strip — mirrors
  // the single-edge case above. Multi-selection and mixed selections still
  // land here exactly as before.
  if (nodes.length === 1 && edges.length === 0) return null;

  // One undo step for the whole selection, not one per element.
  const recolour = (label: string, accent: Accent | undefined, includeNodes: boolean) => {
    const state = useEditorStore.getState();
    state.beginInteraction(label);
    try {
      if (includeNodes) for (const node of nodes) state.updateNodeById(node.id, { accent }, label);
      for (const edge of edges) state.updateEdgeById(edge.id, { accent }, label);
    } finally {
      state.endInteraction();
    }
  };
  const setAccent = (accent: Accent) => recolour('Recolour', accent, true);

  const accents = new Set([...nodes, ...edges].map((element) => element.accent));
  const sharedAccent = accents.size === 1 ? [...accents][0] : undefined;

  return (
    <div ref={rootRef} className="dc-inspector" role="toolbar" aria-label="Selection options">
      <span className="dc-inspector-label">
        {nodes.length > 0 && `${nodes.length} ${nodes.length === 1 ? 'shape' : 'shapes'}`}
        {nodes.length > 0 && edges.length > 0 && ' · '}
        {edges.length > 0 &&
          `${edges.length} ${edges.length === 1 ? 'connector' : 'connectors'}`}
      </span>

      <span className="dc-inspector-divider" />

      <div className="dc-swatches">
        {ACCENTS.map((accent) => (
          <button
            key={accent}
            type="button"
            className="dc-swatch"
            title={accent}
            aria-label={`Colour ${accent}`}
            aria-pressed={accent === sharedAccent}
            style={{ background: theme.accents[accent].chip }}
            onClick={() => setAccent(accent)}
          />
        ))}
        {nodes.length === 0 && edges.some((edge) => edge.accent !== undefined) && (
          <Button
            variant="ghost"
            title="Derive this connector’s colour from its source shape instead of a fixed one"
            onClick={() => recolour('Reset colour', undefined, false)}
          >
            Auto
          </Button>
        )}
      </div>

      {onlyNode?.type === 'note' && (
        <>
          <span className="dc-inspector-divider" />
          <select
            className="dc-select"
            aria-label="Note kind"
            value={onlyNode.noteKind ?? 'note'}
            onChange={(event) =>
              useEditorStore
                .getState()
                .updateNodeById(
                  onlyNode.id,
                  { noteKind: event.target.value as NoteKind },
                  'Change note kind',
                )
            }
          >
            {NOTE_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {NOTE_LABELS[kind]}
              </option>
            ))}
          </select>
        </>
      )}

      {onlyNode?.type === 'code' && (
        <>
          <span className="dc-inspector-divider" />
          <select
            className="dc-select"
            aria-label="Code language"
            value={onlyNode.language ?? 'plaintext'}
            onChange={(event) =>
              useEditorStore
                .getState()
                .updateNodeById(
                  onlyNode.id,
                  { language: event.target.value as CodeLanguage },
                  'Change language',
                )
            }
          >
            {CODE_LANGUAGES.map((language) => (
              <option key={language} value={language}>
                {LANGUAGE_LABELS[language]}
              </option>
            ))}
          </select>
        </>
      )}

      {onlyNode?.type === 'service' && (
        <>
          <span className="dc-inspector-divider" />
          <InspectorSelect
            className="dc-inspector-toolbar-select"
            ariaLabel="Service type"
            value={onlyNode.serviceKind ?? 'generic'}
            options={SERVICE_ICON_OPTIONS}
            onChange={(value) =>
              useEditorStore
                .getState()
                .updateNodeById(onlyNode.id, { serviceKind: value as ServiceKind }, 'Change service type')
            }
            preferredDirection="up"
            layout="grid"
          />
        </>
      )}

      {onlyNode?.type === 'database' && (
        <>
          <span className="dc-inspector-divider" />
          <InspectorSelect
            className="dc-inspector-toolbar-select"
            ariaLabel="Data Store type"
            value={onlyNode.databaseKind ?? 'generic'}
            options={DATABASE_ICON_OPTIONS}
            onChange={(value) =>
              useEditorStore
                .getState()
                .updateNodeById(onlyNode.id, { databaseKind: value as DatabaseKind }, 'Change data store type')
            }
            preferredDirection="up"
            layout="grid"
          />
        </>
      )}

      {onlyNode?.type === 'queue' && (
        <>
          <span className="dc-inspector-divider" />
          <InspectorSelect
            className="dc-inspector-toolbar-select"
            ariaLabel="Queue type"
            value={onlyNode.queueKind ?? 'queue'}
            options={QUEUE_ICON_OPTIONS}
            onChange={(value) =>
              useEditorStore.getState().updateNodeById(onlyNode.id, { queueKind: value as QueueKind }, 'Change queue type')
            }
            preferredDirection="up"
          />
        </>
      )}

      {onlyNode?.type === 'actor' && (
        <>
          <span className="dc-inspector-divider" />
          <InspectorSelect
            className="dc-inspector-toolbar-select"
            ariaLabel="Actor type"
            value={onlyNode.actorKind ?? 'human'}
            options={ACTOR_ICON_OPTIONS}
            onChange={(value) =>
              useEditorStore.getState().updateNodeById(onlyNode.id, { actorKind: value as ActorKind }, 'Change actor type')
            }
            preferredDirection="up"
          />
          <InspectorSelect
            className="dc-inspector-toolbar-select"
            ariaLabel="Actor frame"
            value={onlyNode.actorFrame ?? 'framed'}
            options={ACTOR_FRAME_OPTIONS}
            onChange={(value) =>
              useEditorStore.getState().updateNodeById(onlyNode.id, { actorFrame: value as ActorFrame }, 'Change actor frame')
            }
            preferredDirection="up"
          />
        </>
      )}

      {onlyNode?.type === 'artifact' && (
        <>
          <span className="dc-inspector-divider" />
          <InspectorSelect
            className="dc-inspector-toolbar-select"
            ariaLabel="Artifact type"
            value={onlyNode.artifactKind ?? 'file'}
            options={ARTIFACT_ICON_OPTIONS}
            onChange={(value) =>
              useEditorStore
                .getState()
                .updateNodeById(onlyNode.id, { artifactKind: value as ArtifactKind }, 'Change artifact type')
            }
            preferredDirection="up"
            layout="grid"
          />
        </>
      )}

      {onlyNode?.type === 'component' && (
        <>
          <span className="dc-inspector-divider" />
          <InspectorSelect
            className="dc-inspector-toolbar-select"
            ariaLabel="Component type"
            value={onlyNode.componentKind ?? 'generic'}
            options={COMPONENT_ICON_OPTIONS}
            onChange={(value) =>
              useEditorStore
                .getState()
                .updateNodeById(onlyNode.id, { componentKind: value as ComponentKind }, 'Change component type')
            }
            preferredDirection="up"
          />
        </>
      )}

      {multiple && (
        <>
          <span className="dc-inspector-divider" />
          <select
            className="dc-select"
            aria-label="Align"
            defaultValue=""
            onChange={(event) => {
              if (!event.target.value) return;
              useEditorStore.getState().align(event.target.value as AlignEdge);
              event.target.value = '';
            }}
          >
            <option value="" disabled>
              Align…
            </option>
            {/* The right-click menu's own words (`registry.ts`'s align commands), in the order the
                shapes sit on the page, so the same action reads the same on both surfaces. */}
            <option value="left">Align left</option>
            <option value="centerX">Align centres horizontally</option>
            <option value="right">Align right</option>
            <option value="top">Align top</option>
            <option value="centerY">Align centres vertically</option>
            <option value="bottom">Align bottom</option>
          </select>
          {outer >= 3 && (
            <>
              <Button
                variant="quiet"
                aria-label="Distribute horizontally"
                title="Distribute horizontally — space them evenly, left to right"
                onClick={() => useEditorStore.getState().distribute('x')}
              >
                Distribute ↔
              </Button>
              <Button
                variant="quiet"
                aria-label="Distribute vertically"
                title="Distribute vertically — space them evenly, top to bottom"
                onClick={() => useEditorStore.getState().distribute('y')}
              >
                Distribute ↕
              </Button>
            </>
          )}
          {sizable && (
            <>
              <Button
                variant="quiet"
                title="Give them all the widest one’s width"
                onClick={() => useEditorStore.getState().matchSize('width')}
              >
                Same width
              </Button>
              <Button
                variant="quiet"
                title="Give them all the tallest one’s height"
                onClick={() => useEditorStore.getState().matchSize('height')}
              >
                Same height
              </Button>
            </>
          )}
          <Button
            variant="quiet"
            title="Enclose in a boundary"
            onClick={() => useEditorStore.getState().groupSelection()}
          >
            Group
          </Button>
        </>
      )}

      {onlyNode?.type === 'group' && (
        <>
          <span className="dc-inspector-divider" />
          <select
            className="dc-select"
            aria-label="Boundary preset"
            value={onlyNode.boundaryPreset ?? 'boundary'}
            onChange={(event) =>
              useEditorStore
                .getState()
                .updateNodeById(
                  onlyNode.id,
                  { boundaryPreset: event.target.value as BoundaryPreset },
                  'Change boundary kind',
                )
            }
          >
            {BOUNDARY_PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {BOUNDARY_PRESET_OPTION_LABELS[preset]}
              </option>
            ))}
          </select>
          <Button variant="quiet" onClick={() => useEditorStore.getState().ungroupSelection()}>
            Ungroup
          </Button>
        </>
      )}

      <span className="dc-inspector-divider" />
      <Tooltip content={{ title: 'Spotlight', description: 'Fade everything else, to focus on this while explaining. Esc exits.' }}>
        {(tip) => (
          <Button
            variant="quiet"
            {...tip}
            onClick={() =>
              useEditorStore.getState().enterFocus(
                nodes.map((node) => node.id),
                edges.map((edge) => edge.id),
              )
            }
          >
            Spotlight
          </Button>
        )}
      </Tooltip>
      {/* The key is read from the command, not typed here: Delete is bound to Backspace on a Mac's
          keyboard and to whichever the platform's command table says elsewhere. */}
      <Tooltip content={{ title: 'Delete selection', shortcut: shortcutFor('delete') }}>
        {(tip) => <Button icon="trash" variant="quiet" aria-label="Delete selection" {...tip} onClick={() => useEditorStore.getState().deleteSelection()} />}
      </Tooltip>
    </div>
  );
}
