import { parseVersion } from '../lib/semver';

/*
 * A major release, told as an edition: the few stories it adds up to, each with a picture, a
 * sentence or two and one thing to try. This is product copy, written once for the release and
 * kept here; it is not read out of CHANGELOG.md, whose bullets stay the full account a press away.
 *
 * Pure data, keyed by major version. What's New shows an edition in place of the release's list of
 * highlights when it leads with that `x.0.0` (`ui/About/EditionFolio.tsx`); a release with none is
 * told exactly as before. What an action does, and where it can't be offered, is
 * `commands/whatsNew.ts`; what a picture draws is `ui/About/EditionPicture.tsx`.
 *
 * Text may mark a control in bold (`**Present**`) and a key as code (`` `Tab` ``), as the changelog
 * does. Every claim here is held to the code the way a changelog line is: if the app does not do
 * it, it is not said.
 */

/** What a chapter's one action does. Each is resolved against where About was opened from. */
export type EditionActionId = 'quick-draft' | 'connect-source' | 'open-example' | 'present-example' | 'collaboration-settings';

/** The pictures the app can draw for a chapter, each a true view of the bundled example. */
export type EditionPictureId = 'thought' | 'grounded' | 'levels' | 'story' | 'yours';

export interface EditionAction {
  id: EditionActionId;
  /** The control, named as the app names it. */
  label: string;
  /** What it is called where a diagram can only be read (a window too small to draw in). */
  readingLabel?: string;
  /** Where to read about it instead, wherever the action itself can't be offered. */
  guide: { label: string; href: string };
}

export interface EditionChapter {
  id: string;
  /** The story's name, the same on every surface. */
  name: string;
  /** One word for what it is about, set small above the name. */
  theme: string;
  /** Two sentences at most. */
  body: string;
  /** Smaller things that belong to the same story, a line each. */
  also: string[];
  picture: { id: EditionPictureId; alt: string };
  action: EditionAction;
}

export interface Edition {
  major: number;
  /** What the release is, in one sentence: said once on Home to a workspace arriving from the version before. */
  welcome: string;
  chapters: EditionChapter[];
}

const TWO: Edition = {
  major: 2,
  welcome: 'Draft Canvas 2.0 is the architecture diagram you can trust: draw freely, then hold the drawing to your code when you choose.',
  chapters: [
    {
      id: 'start',
      name: 'Start with a thought.',
      theme: 'Freeform',
      body: 'Open a Quick Draft and draw the way you would on a whiteboard. Shapes are drawn as what they are, and a connector says what it is as soon as you draw it.',
      also: [
        'The next-shape suggestion follows the way your drawing already runs. `Tab` accepts it.',
        '**Tidy up** clears crowded captions, and **Lock position** keeps a shape where it belongs.',
        '**Arrange** shows a preview before anything moves.',
        'Give any command a key of your own, from `⌘K`.',
      ],
      picture: { id: 'thought', alt: 'The Online store example: a Shopper, the Storefront, Orders and its queue, each drawn as what it is, every connector captioned.' },
      action: {
        id: 'quick-draft',
        label: 'Start a Quick Draft',
        guide: { label: 'Read about shapes and connectors', href: 'docs/guides/shapes-and-connectors.md' },
      },
    },
    {
      id: 'ground',
      name: 'Ground it in your code.',
      theme: 'Grounded',
      body: '**Connect a source…** reads a folder on your own computer and lists what it holds. Tick what you want and it is drawn, each shape citing the file it was read from; nothing is run and nothing is sent.',
      also: [
        'When the source changes, the diagram says so: **3 to review**. **Apply** a change, **Keep as drawn**, or leave it for **Later**.',
        'The **Evidence lens** marks what matched, what reads differently and what was not found.',
        '`draftcanvas check` and a GitHub Action read the same diagram from the command line and in CI.',
      ],
      picture: { id: 'grounded', alt: 'Storefront and Orders from the Online store example, each tied to the file it cites.' },
      action: {
        id: 'connect-source',
        label: 'Connect a source…',
        guide: { label: 'Read about connected sources', href: 'docs/guides/connected-sources.md#connect-a-source' },
      },
    },
    {
      id: 'see',
      name: 'See the whole system.',
      theme: 'Aware',
      body: 'Go inside any shape and the big picture stays where you left it. One part can be drawn in more than one view: rename it in one place and every drawing follows.',
      also: [
        '**Checks** counts what the drawing itself says is unfinished: a queue nothing consumes, services that call each other in a loop.',
        '**Outage** takes a shape down and shows what the drawing says happens next.',
        'One **Library** on the web and the desktop, with search inside diagrams and Quick Look.',
      ],
      picture: { id: 'levels', alt: 'Three levels of the Online store example: the top view, inside Orders, and inside Checkout. The Payment provider is drawn in two of them.' },
      action: {
        id: 'open-example',
        label: 'Open the example',
        guide: { label: 'Read about levels', href: 'docs/guides/depth.md' },
      },
    },
    {
      id: 'tell',
      name: 'Tell its story.',
      theme: 'Present',
      body: '**Present** opens on the diagram as drawn and tells each step with its words on the picture. A walkthrough can go inside a shape, play that shape’s own flow, and come back out.',
      also: [
        '**Build up** brings in each step’s shapes as you tell it.',
        'Presenter notes stay with their step. `N` shows them while presenting.',
        'A viewer for reading diagrams anywhere, share links included.',
      ],
      picture: { id: 'story', alt: 'The Online store example with its walkthrough selected: numbered steps along the connectors an order follows.' },
      action: {
        id: 'present-example',
        label: 'Present the example',
        readingLabel: 'Follow the walkthrough',
        guide: { label: 'Read about flows and presenting', href: 'docs/guides/flows-and-presentation.md#present' },
      },
    },
    {
      id: 'yours',
      name: 'Yours, all the way down.',
      theme: 'Ownership',
      body: 'Your diagrams live on your device, and each keeps its history in Git there. There is no account, no telemetry and no server that sees a diagram.',
      also: [
        '**Bring your own relay**: a live session runs end-to-end encrypted through a relay you run.',
        'Your own coding agent works only in the folders you allow: watch each change, undo it in one step, or ask for a proposal to review first.',
        'A style of your own, saved with the diagram.',
      ],
      picture: { id: 'yours', alt: 'The same Online store example, drawn in the sketch hand.' },
      action: {
        id: 'collaboration-settings',
        label: 'Collaboration settings…',
        guide: { label: 'Read about running your own relay', href: 'docs/guides/relay.md' },
      },
    },
  ],
};

/** Every edition there is, by the major version it introduces. */
export const EDITIONS: Readonly<Record<number, Edition>> = { 2: TWO };

/**
 * The edition a release is told as, or null. Only the release that opens a major version has one:
 * `2.0.0` and the previews that lead to it, never `2.1.0` or `2.0.1` (which What's New tells in a
 * few lines above the `2.0.0` it belongs to).
 */
export function editionFor(version: string): Edition | null {
  const parsed = parseVersion(version);
  if (!parsed || parsed.minor !== 0 || parsed.patch !== 0) return null;
  return EDITIONS[parsed.major] ?? null;
}
