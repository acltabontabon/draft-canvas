import { useMemo, type ReactNode } from 'react';
import { viewOf } from '../../depth/tree';
import type { DraftDocument, DraftNode } from '../../document/types';
import { exampleFileDocument } from '../../gallery/example';
import type { EditionPictureId } from '../../releases/editions';
import { resolveStyle } from '../../render/style/resolve';
import { renderDocumentSvg, type ExportOptions, type RenderedSvg } from '../../render/svg/document';
import type { ThemeName } from '../../render/theme/tokens';
import { useTheme } from '../../theme/useTheme';
import { Caption, Stroke } from './illustrations';

/*
 * A chapter's picture: the bundled Online store example, drawn by `renderDocumentSvg`, the renderer
 * every export uses and the canvas shares its shapes with. Never a mock-up: each picture is a true
 * view of that diagram (a view, a level, a flow, a hand), sometimes cropped to the shapes the
 * chapter is about, in the app's own light or dark. What opens when a chapter's action is pressed
 * is the same diagram.
 *
 * Over it, a pencil mark or two in About's own drawing hand (`illustrations.tsx`) points at the
 * thing the chapter is about. The marks are placed from the diagram's own shapes, by id, so they
 * stay on what they point at; anything they say is read from the diagram, not written here.
 *
 * A chunk of its own, loaded when a chapter is first shown: the renderer and the example are not
 * part of About until an edition is on screen. Each picture is a handful of shapes, drawn once per
 * theme and kept.
 */

/** Every picture is composed in one frame, so the diagram is the same size from chapter to chapter. */
const PICTURE_FRAME = { width: 880, height: 336 } as const;

const PADDING = 12;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One rendering of a view, placed in the frame. */
interface Pane {
  markup: string;
  /** Where a shape of that view is in the frame. */
  box: (node: Pick<DraftNode, 'x' | 'y' | 'width' | 'height'>) => Box;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A rendering set at `x`,`y` in the frame at `scale`: the same SVG, nested, never redrawn. */
function place(rendered: RenderedSvg, x: number, y: number, scale = 1): Pane {
  const width = rendered.width * scale;
  const height = rendered.height * scale;
  const n = (value: number) => Math.round(value * 100) / 100;
  return {
    markup: rendered.svg.replace(`width="${rendered.width}" height="${rendered.height}"`, `x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}"`),
    box: (node) => ({
      x: x + (node.x - rendered.origin.x) * scale,
      y: y + (node.y - rendered.origin.y) * scale,
      width: node.width * scale,
      height: node.height * scale,
    }),
    x,
    y,
    width,
    height,
  };
}

/** A rendering centred across the frame, as large as fits `maxHeight`, never enlarged. */
function centred(rendered: RenderedSvg, y: number, maxHeight: number = PICTURE_FRAME.height): Pane {
  const scale = Math.min(1, PICTURE_FRAME.width / rendered.width, maxHeight / rendered.height);
  return place(rendered, (PICTURE_FRAME.width - rendered.width * scale) / 2, y, scale);
}

const shape = (view: DraftDocument, id: string): DraftNode => {
  const found = view.nodes.find((node) => node.id === id);
  if (!found) throw new Error(`The example has no shape "${id}" in this view.`);
  return found;
};

interface Picture {
  panes: Pane[];
  marks: ReactNode;
}

type Draw = (file: DraftDocument, render: (view: DraftDocument, key: string, options?: ExportOptions) => RenderedSvg) => Picture;

const mid = (box: Box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

/** A small page with a corner folded, its top-left at `x`,`y`: a file, in About's hand. */
function FileMark({ x, y, i }: { x: number; y: number; i: number }) {
  return (
    <>
      <Stroke i={i} tone="line" d={`M${x} ${y}h13l7 7v19h-20z`} />
      <Stroke i={i} tone="line" d={`M${x + 13} ${y}v7h7`} />
      <Stroke i={i + 1} tone="accent" d={`M${x + 5} ${y + 17}l3 3 6-7`} />
    </>
  );
}

const PICTURES: Record<EditionPictureId, Draw> = {
  /** The top view's left half: who asks, what answers, and the queue it announces on. */
  thought: (file, render) => {
    const pane = centred(render(file, 'thought', { only: new Set(['shopper', 'storefront', 'orders', 'events']) }), 0);
    const from = pane.box(shape(file, 'shopper'));
    const to = pane.box(shape(file, 'storefront'));
    // Under the caption the connector wrote for itself, between the two shapes.
    const x = (from.x + from.width + to.x) / 2;
    const y = mid(to).y + 23;
    return {
      panes: [pane],
      marks: (
        <>
          <Stroke i={0} tone="accent" d={`M${x - 46} ${y}c22-4 60 3 92-1`} />
          <Stroke i={1} tone="faint" d={`M${x - 4} ${y + 8}c-3 12-8 20-16 28`} />
          <Caption i={2} x={x - 24} y={y + 52} anchor="middle">
            the connector says what it is
          </Caption>
        </>
      ),
    };
  },

  /** The two shapes that cite a file, each tied to the file it cites. */
  grounded: (file, render) => {
    const pane = centred(render(file, 'grounded', { only: new Set(['storefront', 'orders']) }), 44);
    const cited = ['storefront', 'orders'].map((id) => shape(file, id));
    return {
      panes: [pane],
      marks: cited.map((node, at) => {
        const box = pane.box(node);
        const x = mid(box).x;
        const top = box.y + box.height + 10;
        const path = node.evidence?.[0]?.path;
        if (!path) return null;
        return (
          <g key={node.id}>
            <Stroke i={at * 3} tone="guide" dashed d={`M${x} ${top}v46`} />
            <FileMark i={at * 3 + 1} x={x - 10} y={top + 54} />
            <Caption i={at * 3 + 2} x={x} y={top + 104} anchor="middle">
              {path}
            </Caption>
          </g>
        );
      }),
    };
  },

  /** Three levels, one under the next: the top view, inside Orders, inside Checkout. */
  levels: (file, render) => {
    const inside = viewOf(file, ['orders']);
    const deeper = viewOf(file, ['orders', 'checkout']);
    if (!inside || !deeper) throw new Error('The example has lost a level.');
    const top = centred(render(file, 'levels-top', { only: new Set(['storefront', 'orders', 'payments']) }), 0);
    const second = centred(render(inside, 'levels-orders', { only: new Set(['checkout', 'payments-client', 'payments-again']) }), 126);
    const third = centred(render(deeper, 'levels-checkout'), 248);
    const orders = top.box(shape(file, 'orders'));
    const checkout = second.box(shape(inside, 'checkout'));
    const basket = third.box(shape(deeper, 'basket-check'));
    const provider = top.box(shape(file, 'payments'));
    const again = second.box(shape(inside, 'payments-again'));
    const a = { x: mid(orders).x - 30, y: orders.y + orders.height + 6 };
    const b = { x: mid(checkout).x + 20, y: checkout.y - 8 };
    const c = { x: mid(checkout).x, y: checkout.y + checkout.height + 6 };
    const d = { x: mid(basket).x, y: basket.y - 8 };
    const tie = mid(provider).x + 44;
    return {
      panes: [top, second, third],
      marks: (
        <>
          {/* Down from Orders into what it holds. */}
          <Stroke i={0} tone="accent" d={`M${a.x} ${a.y}C${a.x - 20} ${a.y + 40} ${b.x + 80} ${b.y - 44} ${b.x} ${b.y}`} />
          <Stroke i={1} tone="accent" d={`M${b.x + 11} ${b.y - 5}l-11 5 3-12`} />
          <Caption i={1} x={a.x + 24} y={a.y + 28}>
            inside Orders
          </Caption>
          <Stroke i={2} tone="accent" d={`M${c.x} ${c.y}c-4 12 3 24 ${d.x - c.x} ${d.y - c.y}`} />
          <Stroke i={3} tone="accent" d={`M${d.x - 6} ${d.y - 9}l6 9 6-10`} />
          <Caption i={3} x={c.x + 16} y={c.y + 26}>
            inside Checkout
          </Caption>
          {/* The one part drawn in both views. */}
          <Stroke i={4} tone="guide" dashed d={`M${tie} ${provider.y + provider.height + 8}v${again.y - provider.y - provider.height - 16}`} />
          <Caption i={5} x={tie - 10} y={(provider.y + provider.height + again.y) / 2 + 4} anchor="end">
            one part, two views
          </Caption>
        </>
      ),
    };
  },

  /** The walkthrough's own flow, selected: its steps numbered along the connectors it follows. */
  story: (file, render) => {
    const flow = file.flows[0];
    const pane = centred(
      render(file, 'story', { only: new Set(['storefront', 'orders', 'payments', 'events', 'shipping']), ...(flow ? { selectedFlowId: flow.id } : {}) }),
      40,
      PICTURE_FRAME.height - 40,
    );
    const storefront = pane.box(shape(file, 'storefront'));
    const orders = pane.box(shape(file, 'orders'));
    // The step that follows the Storefront's connector, and the words the walkthrough tells it with.
    const step = flow?.steps.find((one) => one.edgeId === 'places');
    const words = step?.caption?.split(/(?<=\.)\s/)[0];
    // Where the renderer sets a step's number: on the connector, just clear of the shape it leaves.
    const badge = storefront.x + storefront.width + 22 * (storefront.width / shape(file, 'storefront').width);
    const y = mid(storefront).y;
    return {
      panes: [pane],
      marks: words && orders.x > badge ? (
        <>
          <Stroke i={0} tone="accent" d={`M${badge - 13} ${y + 1}c-1-18 26-19 27-1s-26 19-27 1`} />
          <Stroke i={1} tone="faint" d={`M${badge + 9} ${y - 15}c3-14 10-24 22-30`} />
          <Caption i={2} x={badge + 38} y={y - 44}>
            {`“${words}”`}
          </Caption>
        </>
      ) : null,
    };
  },

  /** The whole top view in another hand: the same diagram, drawn the way its owner likes. */
  yours: (file, render) => {
    const pane = centred(render(file, 'yours', { style: resolveStyle({ v: 1, hand: { base: 'sketch' } }) }), 10, PICTURE_FRAME.height - 20);
    const shopper = pane.box(shape(file, 'shopper'));
    const x = mid(shopper).x;
    const y = shopper.y + shopper.height + 10;
    return {
      panes: [pane],
      marks: (
        <>
          <Stroke i={0} tone="faint" d={`M${x} ${y}c2 22 12 38 34 50`} />
          <Caption i={1} x={x + 44} y={y + 58}>
            the same diagram, in another hand
          </Caption>
        </>
      ),
    };
  },
};

/** Drawn once per picture and theme, and kept: a chapter shown again costs nothing. */
const drawn = new Map<string, Picture>();
let example: DraftDocument | null = null;

function pictureOf(id: EditionPictureId, theme: ThemeName): Picture {
  const key = `${id}:${theme}`;
  const kept = drawn.get(key);
  if (kept) return kept;
  example ??= exampleFileDocument();
  const picture = PICTURES[id](example, (view, scope, options) =>
    renderDocumentSvg(view, {
      theme,
      padding: PADDING,
      // On About's own paper, not a canvas of its own: no card around the picture.
      transparent: true,
      includeBackground: false,
      openPoints: false,
      // Its own arrowheads and shadows, whatever else is on the page (the canvas behind the dialog).
      idScope: `edition-${scope}-${theme}`,
      ...options,
    }),
  );
  drawn.set(key, picture);
  return picture;
}

export default function EditionPicture({ id, alt }: { id: EditionPictureId; alt: string }) {
  const theme = useTheme().name;
  const picture = useMemo(() => pictureOf(id, theme), [id, theme]);
  const panes = useMemo(() => ({ __html: picture.panes.map((pane) => pane.markup).join('') }), [picture]);
  return (
    <svg
      className="dc-edition-drawing"
      viewBox={`0 0 ${PICTURE_FRAME.width} ${PICTURE_FRAME.height}`}
      role="img"
      aria-label={alt}
      data-picture={id}
      data-drawn-in={theme}
    >
      {/* The renderer's own SVG, from the app's own bundled example: nothing in it comes from outside. */}
      <g dangerouslySetInnerHTML={panes} />
      <g className="dc-about-sketch dc-edition-marks" fill="none" aria-hidden="true">
        {picture.marks}
      </g>
    </svg>
  );
}
