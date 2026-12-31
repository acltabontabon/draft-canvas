/**
 * Specs reach into the running app through the dev server's own module URLs — `page.evaluate(() =>
 * import('/src/store/editorStore.ts'))` runs in the browser, where Vite serves that path. Typed loosely
 * on purpose: a spec reads only what it asserts on, and the app's own types stay with `src/`.
 */
declare module '/src/*' {
  // oxlint-disable-next-line typescript/no-explicit-any
  export const useEditorStore: { getState(): any; setState(partial: unknown): void };
  // oxlint-disable-next-line typescript/no-explicit-any
  export const useUiStore: { getState(): any; setState(partial: unknown): void };
  /** The whole file, with the room being edited folded back into it. */
  // oxlint-disable-next-line typescript/no-explicit-any
  export const fileOf: (state: any) => any;
  /** The shapes on the canvas: all of the room's, less what is inside a collapsed boundary (`store/drawn.ts`). */
  export const drawnNodes: (state: unknown) => readonly unknown[];
  /** Whether a gesture is in hand, and whether and why the viewer is on screen (`viewer.spec.ts`). */
  export const isInteracting: () => boolean;
  export const viewingIn: (ui: unknown) => boolean;
  export const viewerReasonIn: (ui: unknown) => 'permission' | 'requested' | 'workspace' | null;
  /** The person's own choice to read their diagram without editing it (`commands/experience.ts`). */
  export const setViewOnly: (requested: boolean) => void;
  /** Takes the Arrow in hand (`commands/arrowTool.ts`), for a touch screen that has no key for it. */
  export const takeArrow: () => void;
  /** What assigning a technology puts on a shape: its kind among them (`document/technologyKind.ts`). */
  export const technologyStart: (type: string, technology: string) => Record<string, unknown>;
  /* Enough of the document factory and operations to build a diagram a spec needs to assert on,
     rather than drawing it by hand through the UI when the drawing is not what is under test. */
  /** Where a view lands by itself (`canvas/depthCamera.ts`), for a spec to hold the camera on screen against. */
  export const landingCamera: (
    nodes: unknown[],
    pane: { width: number; height: number },
    asked?: null,
    room?: boolean,
  ) => { x: number; y: number; zoom: number } | null;
  // oxlint-disable-next-line typescript/no-explicit-any
  export const createDocument: (title: string) => any;
  // oxlint-disable-next-line typescript/no-explicit-any
  export const createNode: (patch: Record<string, unknown>) => any;
  // oxlint-disable-next-line typescript/no-explicit-any
  export const createEdge: (patch: Record<string, unknown>) => any;
  // oxlint-disable-next-line typescript/no-explicit-any
  export const addNodes: (doc: any, nodes: any[]) => any;
  // oxlint-disable-next-line typescript/no-explicit-any
  export const addEdges: (doc: any, edges: any[]) => any;
  // oxlint-disable-next-line typescript/no-explicit-any
  export const renderDocumentSvg: (doc: any, options?: Record<string, unknown>) => { svg: string };
  // oxlint-disable-next-line typescript/no-explicit-any
  export const styledConnectorPath: (d: string, edge: unknown) => string;
  // oxlint-disable-next-line typescript/no-explicit-any
  export const connectorRoutes: (edge: any, doc: any, scope: string) => { request: { d: string } } | null;
  // oxlint-disable-next-line typescript/no-explicit-any
  export const deserializeDocument: (text: string) => { document: any };
  // oxlint-disable-next-line typescript/no-explicit-any
  export const serializeDocument: (doc: any) => string;
  // oxlint-disable-next-line typescript/no-explicit-any
  export const describeNode: (node: any, context: any) => { shapes: { t: string; role?: string; y: number; labelWidth?: number }[] };
  // oxlint-disable-next-line typescript/no-explicit-any
  export const describeContext: (theme: any) => any;
  export const LIGHT: unknown;
  export const noteLayout: (node: { noteKind?: string }) => { top: number; bottom: number; lineHeight: number };
  /** A shape's box with its anchor band, and how far a connector between two is from straight. */
  export const rectOf: (node: unknown) => unknown;
  export const straightOffset: (edge: unknown, source: unknown, target: unknown) => { axis: 'x' | 'y'; delta: number } | null;
  /**
   * The library this app runs (`host/library.ts`), for a spec to wait until it has read what it
   * lists, or until its worker answers at all (a search).
   */
  export const libraryHost: () => { snapshot(): { coverage: { listed: number; read: number }[] }; search(query: string): Promise<unknown> } | null;
  export function encodeShareLink(document: unknown, base?: string, start?: { path: string[]; flowId?: string }): Promise<{ url: string } | { tooLarge: true; bytes: number }>;
}
