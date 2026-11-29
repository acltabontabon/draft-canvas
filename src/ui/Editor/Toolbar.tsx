import { useLayoutEffect, useRef } from 'react';
import type { Preset } from '../../lib/presets';
import { Button } from '../common/Button';
import { Tooltip, TooltipGroup } from '../common/Tooltip';
import { CreateRail } from './toolbar/CreateRail';
import { TitleCluster } from './toolbar/TitleCluster';
import { ToolbarActions } from './toolbar/ToolbarActions';
import { toolbarLabel, toolbarTooltip } from './toolbar/toolbarTooltips';

interface ToolbarProps {
  title: string;
  onTitleChange: (title: string) => void;
  /** Absent when there's nothing to go back to (an embedded host's single file). */
  onBack?: () => void;
  onPresent: (flowId?: string) => void;
  onExport: () => void;
  /** Puts a shape picked from the keyboard down at once — see `CreateRail`'s `onPlace`. */
  onPlaceShape?: (preset: Preset) => void;
  /** A shared diagram on screen (`uiStore.readOnly`): no renaming, no create tools. The editor
   *  store's own guard is what protects the document; this just stops offering what it refuses. */
  readOnly?: boolean;
  /** Whether this browser can store the diagram. The title's mark reads it; default is yes. */
  durable?: boolean;
}

/**
 * One slim bar. Everything else is contextual.
 *
 * A permanent property inspector would cost thirty percent of the canvas to
 * show controls that are wrong for whatever is selected most of the time.
 */
export function Toolbar({
  title,
  onTitleChange,
  onBack,
  onPresent,
  onExport,
  onPlaceShape,
  readOnly = false,
  durable = true,
}: ToolbarProps) {
  const headerRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const header = headerRef.current;
    const editor = header?.closest<HTMLElement>('.dc-editor');
    if (!header || !editor) return;
    // Wrapped names grow the header. Extend the dotted sheet beneath its actual height too;
    // a fixed bar-height left a blank strip behind the title's second line.
    // Also on the page root: toasts live outside the editor, and below 720px the toolbar is two rows
    // (title, then the create rail) — a toast placed under one bar-height covered the rail.
    const root = window.document.documentElement;
    const update = (height: number) => {
      editor.style.setProperty('--dc-toolbar-height', `${height}px`);
      root.style.setProperty('--dc-toolbar-height', `${height}px`);
    };
    const clear = () => {
      editor.style.removeProperty('--dc-toolbar-height');
      root.style.removeProperty('--dc-toolbar-height');
    };
    update(header.getBoundingClientRect().height);
    if (typeof ResizeObserver === 'undefined') return clear;
    let frame: number | undefined;
    const observer = new ResizeObserver(([entry]) => {
      const height = entry?.borderBoxSize?.[0]?.blockSize ?? header.getBoundingClientRect().height;
      // This also resizes the canvas background. Defer that write so its own observers cannot
      // start another layout cycle while the header's resize notification is still delivering.
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => update(height));
    });
    observer.observe(header);
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      clear();
    };
  }, []);

  return (
    <TooltipGroup>
      {/* Three grid tracks, not `space-between`: the outer two are equal fractions, so the rail
          holds a stable optical centre instead of sliding left and right as the canvas title or
          the active flow's name changes length. */}
      <header ref={headerRef} className="dc-toolbar">
        <div className="dc-toolbar-lead">
          {onBack && (
            <Tooltip content={toolbarTooltip('back')}>
              {(tip) => (
                <Button variant="quiet" className="dc-toolbar-back" icon="arrowLeft" onClick={onBack} aria-label={toolbarLabel('back')} {...tip} />
              )}
            </Tooltip>
          )}
          <TitleCluster title={title} onTitleChange={onTitleChange} readOnly={readOnly} durable={durable} />
        </div>

        {readOnly ? <div aria-hidden="true" /> : <CreateRail onPlace={onPlaceShape} />}

        <ToolbarActions onPresent={onPresent} onExport={onExport} />
      </header>
    </TooltipGroup>
  );
}
