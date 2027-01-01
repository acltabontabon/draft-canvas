import { useEffect, useRef, useState, type RefObject } from 'react';
import { useReactFlow, useViewportStore } from '@xyflow/react';
import { drawnNodes } from '../../../store/drawn';
import { flowFitViewNodes, hasSomethingToFit, useEditorStore } from '../../../store/editorStore';
import { useUiStore } from '../../../store/uiStore';
import { inkPaintBounds } from '../../../document/ink';
import { fitPadding } from '../../../lib/fitPadding';
import { motionMs } from '../../../lib/motion';
import { CAMERA_MS } from '../../../camera/moves';
import { CANVAS_ZOOM, inView } from '../../../camera/view';
import { plainShortcut } from '../../../lib/platform';
import { Icon } from '../../common/Icon';
import { Tooltip } from '../../common/Tooltip';
import { toolbarLabel, toolbarTooltip } from '../toolbar/toolbarTooltips';
import { AmbientPopover } from './AmbientPopover';

/** The zooms a person reaches for by name. 100% is "actual size": a shape as big as it is drawn. */
const PRESETS = [50, 100, 200] as const;

/**
 * The slider moves along the logarithm of the zoom, so every notch is the same proportion: from
 * 10% to 20% is as far along it as from 200% to 400%. A linear track spent most of its length above
 * 100%, where nobody draws.
 */
const LOG_MIN = Math.log(CANVAS_ZOOM.min);
const LOG_MAX = Math.log(CANVAS_ZOOM.max);
const LOG_STEP = 0.01;
// A range input stops on min + n × step, and the log range is no whole number of steps: its last
// stop is short of the top (about 396%), so the thumb at its end means the top itself.
const zoomOfSlider = (value: number) => (value > LOG_MAX - LOG_STEP ? CANVAS_ZOOM.max : Math.exp(value));

/**
 * The zoom, as one number in the canvas's corner, and everything about it behind that number: in,
 * out, a slider, 100%, fit. The − and + that used to sit either side of it were permanent chrome for
 * what the wheel, a pinch and ⌘+ / ⌘− already do.
 *
 * Its own component, subscribed to the rounded percentage only: the zoom changes on every frame of a
 * wheel zoom or camera move, and nothing else in the corner should render again with it. The number
 * is set in tabular figures in a box of its own width, so 92% and 100% leave everything beside it
 * where it was.
 *
 * With none of the drawing on screen the number says nothing worth knowing, and what someone needs
 * is the way back: it reads that instead, until something drawn is in the view again.
 */
export function ZoomControl() {
  const percent = useViewportStore((state) => Math.round(state.transform[2] * 100));
  const nodes = useEditorStore(drawnNodes);
  const ink = useEditorStore((state) => state.document.ink);
  const grown = useUiStore((state) => state.grownBox);
  // One look over the shapes for each move of the camera, ended by the first that is in the view, and
  // over the sketches only when no shape is.
  const away = useViewportStore(({ transform: [x, y, zoom], width, height }) =>
    nodes.length > 0 && width > 0 &&
    !nodes.some((node) => inView(grown?.id === node.id ? { ...node, height: grown.height } : node, { x, y, zoom }, { width, height })) &&
    !ink?.some((stroke) => inView(inkPaintBounds(stroke), { x, y, zoom }, { width, height })));
  const { fitView } = useReactFlow();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  // A surface without a camera (the toolbar's Arrange item) asks for a fit through the UI store;
  // this is the one always-mounted control that holds the React Flow instance, so it answers.
  const fitRequestId = useUiStore((state) => state.fitRequestId);
  useEffect(() => {
    if (fitRequestId === 0) return;
    const state = useEditorStore.getState();
    if (hasSomethingToFit(state)) void fitView({ padding: fitPadding(0.2), duration: motionMs(CAMERA_MS.nudge), nodes: flowFitViewNodes(state) });
    useUiStore.getState().clearFitRequest(fitRequestId);
  }, [fitRequestId, fitView]);

  if (away && !open) {
    return (
      <span className="dc-zoom">
        <Tooltip content={{ title: 'Back to the drawing', description: 'No shape is in this part of the canvas.', shortcut: toolbarTooltip('zoomFit').shortcut }}>
          {(tip) => (
            <button
              type="button"
              className="dc-zoom-value"
              data-away=""
              // No closer than the person was working: fitted without a limit, a single shape
              // came back filling the window at 400%.
              onClick={() => void fitView({ padding: fitPadding(0.2), maxZoom: Math.max(1, percent / 100), duration: motionMs(CAMERA_MS.nudge), nodes: flowFitViewNodes(useEditorStore.getState()) })}
              {...tip}
            >
              Back to the drawing
            </button>
          )}
        </Tooltip>
      </span>
    );
  }

  return (
    <span className="dc-zoom">
      <Tooltip content={{ title: 'Zoom', description: 'In, out, 100% and fit to view.' }}>
        {(tip) => (
          <button
            ref={trigger}
            type="button"
            className="dc-zoom-value"
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-label={`Zoom, ${percent}%`}
            onClick={() => setOpen((was) => !was)}
            {...tip}
          >
            <span className="dc-zoom-number">{percent}%</span>
            <Icon name="down" size={12} />
          </button>
        )}
      </Tooltip>
      {open && <ZoomPopover percent={percent} trigger={trigger} onClose={() => setOpen(false)} />}
    </span>
  );
}

function ZoomPopover({ percent, trigger, onClose }: { percent: number; trigger: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const { zoomIn, zoomOut, zoomTo, fitView } = useReactFlow();
  const zoom = useViewportStore((state) => state.transform[2]);
  const selected = useEditorStore((state) => state.selection.nodes.length);
  const something = useEditorStore(hasSomethingToFit);
  const fitKeys = toolbarTooltip('zoomFit').shortcut;
  const step = { duration: motionMs(CAMERA_MS.zoom) };
  const fit = (nodes?: { id: string }[]) => void fitView({ padding: fitPadding(0.2), duration: motionMs(CAMERA_MS.nudge), ...(nodes ? { nodes } : {}) });
  // A fit is a destination: once there, the popover has done its job. A step in or out, the slider
  // and a preset are adjustments, so it stays open for the next one.
  const fitAndClose = (nodes?: { id: string }[]) => {
    fit(nodes);
    onClose();
  };

  return (
    <AmbientPopover label="Zoom" trigger={trigger} onClose={onClose} align="end" className="dc-zoom-popover">
      <div className="dc-zoom-head">
        <span className="dc-ambient-heading">Zoom</span>
        <output className="dc-zoom-readout" aria-live="off">
          {percent}%
        </output>
      </div>
      <div className="dc-zoom-track">
        <Tooltip content={toolbarTooltip('zoomOut')}>
          {(tip) => (
            <button type="button" className="dc-zoom-step" aria-label={toolbarLabel('zoomOut')} onClick={() => void zoomOut(step)} disabled={zoom <= CANVAS_ZOOM.min + 1e-3} {...tip}>
              −
            </button>
          )}
        </Tooltip>
        <input
          type="range"
          className="dc-zoom-slider"
          data-autofocus=""
          aria-label="Zoom level"
          aria-valuetext={`${percent}%`}
          min={LOG_MIN}
          max={LOG_MAX}
          step={LOG_STEP}
          value={Math.log(zoom)}
          // Straight there, no easing: the camera follows the thumb, so a drag is never behind it.
          onChange={(event) => void zoomTo(zoomOfSlider(Number(event.currentTarget.value)))}
        />
        <Tooltip content={toolbarTooltip('zoomIn')}>
          {(tip) => (
            <button type="button" className="dc-zoom-step" aria-label={toolbarLabel('zoomIn')} onClick={() => void zoomIn(step)} disabled={zoom >= CANVAS_ZOOM.max - 1e-3} {...tip}>
              +
            </button>
          )}
        </Tooltip>
      </div>
      <div className="dc-zoom-presets" role="group" aria-label="Zoom presets">
        {PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            className="dc-zoom-preset"
            aria-pressed={percent === preset}
            title={preset === 100 ? `${toolbarLabel('zoomReset')}${toolbarTooltip('zoomReset').shortcut ? ` (${toolbarTooltip('zoomReset').shortcut})` : ''}` : undefined}
            onClick={() => void zoomTo(preset / 100, step)}
          >
            {preset}%
          </button>
        ))}
      </div>
      {something && (
        <div className="dc-ambient-actions">
          <button type="button" className="dc-ambient-action" onClick={() => fitAndClose()}>
            <span>{toolbarLabel('zoomFit')}</span>
            {fitKeys && <kbd>{plainShortcut(fitKeys)}</kbd>}
          </button>
          {/* Only with something selected to fit: an action that cannot be taken is not offered. */}
          {selected > 0 && (
            <button
              type="button"
              className="dc-ambient-action"
              onClick={() => fitAndClose(useEditorStore.getState().selection.nodes.map((id) => ({ id })))}
            >
              <span>{toolbarLabel('zoomFitSelection')}</span>
            </button>
          )}
        </div>
      )}
    </AmbientPopover>
  );
}
