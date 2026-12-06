import type { PrimitiveTooltipContent } from '../../../lib/presets';
import { shortcutFor } from '../../../commands/shortcutLookup';
import { MOD_SYMBOL } from '../../../lib/platform';

/**
 * Tooltip copy for the toolbar's *actions* — what you do to the workspace, as opposed to the
 * primitives you put on the canvas. Those live in `lib/presets.ts`, which is the canvas's
 * shape vocabulary and has no business growing a "Canvas settings" entry.
 *
 * Shortcuts are read from the command registry rather than typed out here, so a rebinding can't
 * leave the bar advertising a key that no longer works — and so the modifier is spelled for the
 * platform you're actually on. The native `title` strings this replaces hardcoded "Cmd+Z" and
 * told every Windows and Linux user the wrong key.
 */
interface ToolbarTooltipSpec {
  title: string;
  /** Read the shortcut from this registered command. */
  commandId?: string;
  /** Only for keys with no command of their own to read — see the two below. */
  literalShortcut?: string;
  /** Present ⇒ the rich density. Reserved for the capabilities that genuinely need explaining;
   *  nobody needs a paragraph about Undo. */
  description?: string;
  usageHint?: string;
}

const SPECS = {
  back: { title: 'Back to your diagrams' },
  undo: { title: 'Undo', commandId: 'undo' },
  redo: { title: 'Redo', commandId: 'redo' },
  commands: {
    title: 'Commands',
    // The palette cannot offer a command that opens the palette, so there is nothing in the
    // registry to read this from.
    literalShortcut: `${MOD_SYMBOL} K`,
    description: 'Every action, searchable.',
    usageHint: 'Reach any command, flow, or starter without leaving the keyboard.',
  },
  presentMenu: {
    title: 'What to present',
    description: 'The selection, the whole diagram, or a flow you have made.',
    usageHint: 'Flows are made and edited from here too (F).',
  },
  present: {
    title: 'Present',
    commandId: 'present',
    description: 'Walks through the diagram one connector at a time, full screen.',
    usageHint: 'Presents the selection, else the active flow, else the whole diagram in arrow order.',
  },
  zoomOut: { title: 'Zoom out', commandId: 'zoom-out' },
  zoomIn: { title: 'Zoom in', commandId: 'zoom-in' },
  zoomFit: { title: 'Fit to view', commandId: 'fit' },
  zoomReset: { title: 'Zoom to 100%', commandId: 'zoom-reset' },
  zoomFitSelection: { title: 'Fit selection', commandId: 'fit-selection' },
  export: { title: 'Export', commandId: 'export' },
  arrange: { title: 'Arrange diagram', commandId: 'arrange' },
  findReplace: { title: 'Find and replace…', commandId: 'find-replace' },
  settings: { title: 'Appearance', commandId: 'appearance', description: 'Your style, the canvas and its settings, beside the diagram.' },
  help: { title: 'Documentation', commandId: 'open-docs', description: 'The guides and reference, in a new tab.' },
  shortcuts: { title: 'Keyboard shortcuts', commandId: 'shortcuts' },
  about: { title: 'About Draft Canvas', commandId: 'about' },
  more: { title: 'More' },
  share: {
    title: 'Share',
    description: 'Draw together live, export a copy, or send a read-only link.',
  },
  collaborate: {
    title: 'Collaborate',
    commandId: 'collaborate',
    description: 'Edit this canvas together, live.',
    usageHint: 'Invite people with a link; they connect straight to you, with no server in between.',
  },
} satisfies Record<string, ToolbarTooltipSpec>;

export type ToolbarTooltipId = keyof typeof SPECS;

/**
 * Tooltips stay stateless — "About Draft Canvas", never "About Draft Canvas — what's new". State
 * belongs in the accessible name (and in the menu row's check), so a screen reader hears it
 * without a sighted user having to hover to find out.
 */
export function toolbarTooltip(id: ToolbarTooltipId): PrimitiveTooltipContent {
  const spec: ToolbarTooltipSpec = SPECS[id];
  return {
    title: spec.title,
    description: spec.description,
    usageHint: spec.usageHint,
    shortcut: spec.commandId ? shortcutFor(spec.commandId) : spec.literalShortcut,
  };
}

/** The label is the single source for a control's accessible name and its tooltip title. */
export function toolbarLabel(id: ToolbarTooltipId): string {
  return SPECS[id].title;
}
