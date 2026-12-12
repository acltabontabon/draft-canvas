/**
 * Where a diagram can be drawn, and what is on screen when it cannot.
 *
 * Draft Canvas is drawn in a workspace with room for its tools and read everywhere else. This module
 * answers two separate questions and nothing here touches the DOM, a store or a device name:
 *
 * - `evaluateWorkspace`: is this window a workspace the editor fits in? A fact about the window.
 * - `experienceFor`: given that, what the person asked for and what they are allowed, is the editor
 *   or the viewer shown, and why?
 *
 * The window is judged by the room it has, never by what kind of device it is: no user agent, no
 * list of models, no "has touch". A phone is a viewer because its window is small, and a small
 * window on a desktop is a viewer for the same reason.
 */

/** Whether the window has room for the editor. */
export type Workspace = 'adequate' | 'constrained';

/** What is on screen: the editor, or the read-only viewer around the same canvas. */
export type Experience = 'editor' | 'viewer';

/**
 * Why the viewer is shown. Only `permission` is authorization; the other two are local choices
 * about this window and never stand in for it (`docs/reference/architecture.md`).
 */
export type ViewerReason = 'permission' | 'requested' | 'workspace';

export interface WorkspaceMeasure {
  /** The window's layout width and height in CSS pixels, as measured: fractions are kept. */
  width: number;
  height: number;
  /**
   * Whether the primary pointer is coarse: the same `(pointer: coarse)` the chrome's own sizing
   * reads (`canvas/hitRings.ts`), so a window is never sized one way and judged another.
   */
  coarse: boolean;
}

interface Extent {
  width: number;
  height: number;
}

type Pointer = 'fine' | 'coarse';

/**
 * The editor's own chrome and parts, in CSS pixels, measured on the running app with each pointer
 * (`docs/guides/viewing.md` has the table and how it was taken; `e2e/viewer.spec.ts` holds the
 * editor to it at exactly these sizes). A coarse pointer makes the chrome larger, and that is the
 * only way the pointer enters this policy: the same tools take more of the window under a finger,
 * so the window must be a little larger to leave the same room for the diagram. The sizes do not
 * follow the browser's text size; zooming the page changes how many CSS pixels the window has, which
 * is measured.
 */
const MEASURED: Record<Pointer, { toolbar: number; statusBar: number; lead: number; trail: number; panel: Extent }> = {
  fine: { toolbar: 46, statusBar: 37, lead: 174, trail: 140, panel: { width: 302, height: 125 } },
  coarse: { toolbar: 56, statusBar: 49, lead: 186, trail: 148, panel: { width: 330, height: 149 } },
};

/** The toolbar's padding and the gaps between its three groups. */
const TOOLBAR_SPACING = 44;
/**
 * The tools every diagram starts from, shown without paging the rail: Select, the Pencil, Text,
 * Note and Boundary, then Service, Data Store and Queue, and the chevron that pages to the rest.
 */
const ESSENTIAL_TOOLS = 83 + 7 * 34 + 34;
/** A shape as it is first drawn. */
const SHAPE: Extent = { width: 176, height: 68 };
/** The shortest connector between two shapes that still has room for its arrow and a word. */
const CONNECTOR_RUN = 96;
/** Clear space kept between what is being worked on and the edge of the canvas, and between a shape and its panel. */
const CLEARANCE = 24;
const PANEL_GAP = 12;

/**
 * The least canvas worth editing on: the smallest that holds one whole editing task without
 * panning. A shape with the panel that edits it, and a second shape a connector's length away,
 * with clear space around them. Across, that is the shape and its panel side by side; down, the
 * panel above the shape and the second shape below it, as a diagram that reads top to bottom is drawn.
 */
function minimumCanvas(pointer: Pointer): Extent {
  const { panel } = MEASURED[pointer];
  return {
    width: Math.max(SHAPE.width + PANEL_GAP + panel.width, SHAPE.width + CONNECTOR_RUN + SHAPE.width) + 2 * CLEARANCE,
    height: panel.height + PANEL_GAP + SHAPE.height + CONNECTOR_RUN + SHAPE.height + 2 * CLEARANCE,
  };
}

/**
 * The smallest window the editor is shown in, for this pointer. Wide enough for the toolbar to
 * show its essential tools on one row beside the title and Present and Share, and for the least
 * canvas; tall enough for the toolbar, that canvas and the status bar, which stack.
 */
export function minimumWorkspace(coarse: boolean): Extent {
  const pointer: Pointer = coarse ? 'coarse' : 'fine';
  const chrome = MEASURED[pointer];
  const canvas = minimumCanvas(pointer);
  return {
    width: Math.max(chrome.lead + ESSENTIAL_TOOLS + chrome.trail + TOOLBAR_SPACING, canvas.width),
    height: chrome.toolbar + canvas.height + chrome.statusBar,
  };
}

/**
 * How far past the minimum a constrained window must grow before the editor returns. Wider than
 * what moves a window's edge without anyone resizing it (a scrollbar appearing, a browser's bars
 * sliding away), so a window resting on the threshold does not change experience by itself.
 */
export const RETURN_MARGIN = 24;

/**
 * Whether the window is a workspace the editor fits in.
 *
 * `previous` is what was decided last, and gives the answer its memory: a window that was adequate
 * stays so until it is smaller than the minimum, and one that was constrained stays so until it is
 * `RETURN_MARGIN` past it. Without a previous answer (the first look at a window) the minimum
 * itself decides. A measure that is not a size at all (a hidden tab reports 0 by 0) changes nothing.
 */
export function evaluateWorkspace(measure: WorkspaceMeasure, previous?: Workspace): Workspace {
  const { width, height } = measure;
  if (!(width > 0) || !(height > 0)) return previous ?? 'adequate';
  const minimum = minimumWorkspace(measure.coarse);
  const margin = previous === 'constrained' ? RETURN_MARGIN : 0;
  return width >= minimum.width + margin && height >= minimum.height + margin ? 'adequate' : 'constrained';
}

export interface ExperienceInputs {
  /** Access is read-only: a share link, a view-only place in a live session, a session that ended. */
  permission: boolean;
  /** The person asked to look without editing. */
  requested: boolean;
  workspace: Workspace;
}

/**
 * What should be on screen. Any one reason is enough for the viewer; when several hold, the one
 * named is the one that cannot be argued with first: permission, then the person's own request,
 * then the window. Lifting one leaves the next in charge.
 */
export function experienceFor(inputs: ExperienceInputs): { experience: Experience; reason: ViewerReason | null } {
  if (inputs.permission) return { experience: 'viewer', reason: 'permission' };
  if (inputs.requested) return { experience: 'viewer', reason: 'requested' };
  if (inputs.workspace === 'constrained') return { experience: 'viewer', reason: 'workspace' };
  return { experience: 'editor', reason: null };
}
