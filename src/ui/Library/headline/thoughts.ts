/**
 * Home's headline, as a small collection: one a day (`rotation.ts`), each set by hand.
 *
 * A headline is content, not a string: its lines are where it is meant to break, its emphasis is
 * chosen word by word, and its one pencil mark (or none) is chosen for what it says. Nothing here
 * is combined at random. To add one, append it with the next `no` and compose it; `no` is what
 * the rotation remembers a headline by, so it is never reused or renumbered, and `id` is never
 * renamed. Removing one is safe: the rotation skips what is no longer here.
 *
 * Words only: no markup, no rendering, no storage.
 */

/** The pencil marks (`Marks.tsx`). */
export type Mark =
  /** Two quick overlapping strokes under a phrase: the signature. */
  | 'double'
  /** One long stroke, a little curved. */
  | 'sweep'
  /** A loop drawn round a word, not quite closed. */
  | 'circle'
  /** Three short strokes off a word's shoulder. */
  | 'accent'
  /** A stroke that carries on from where the phrase ends. */
  | 'flourish'
  /** A broken underline, as a draughtsman marks what is not settled. */
  | 'dotted';

export interface Segment {
  text: string;
  /** Set in the italic, in the accent. */
  em?: boolean;
  /** The mark drawn on these words. One a headline at most. */
  mark?: Mark;
}

export interface Thought {
  /** What it is called in code and in what is stored for today. Never renamed. */
  id: string;
  /** Its place in what the rotation remembers. Never reused, never renumbered. */
  no: number;
  /** The lines it is set in: one, or two where it is too long to sit on one. */
  lines: Segment[][];
}

const plain = (text: string): Segment => ({ text });
const em = (text: string, mark?: Mark): Segment => ({ text, em: true, ...(mark ? { mark } : {}) });
/**
 * A full stop that belongs to the emphasis but stays outside its mark: an underline stops at the
 * word. A loop is the exception, drawn round the full stop too where it closes the sentence, as a
 * pencil would; and an accent sits off the shoulder of whatever ends its phrase.
 */
const end = (): Segment => ({ text: '.', em: true });

/** The first headline anyone sees, and one of the rotation ever after. */
export const SIGNATURE = 'thought';

export const THOUGHTS: readonly Thought[] = [
  // Beginnings
  { id: 'thought', no: 1, lines: [[plain('It starts with '), em('a thought', 'double'), end()]] },
  { id: 'small-once', no: 2, lines: [[plain('Every idea was '), em('small', 'circle'), plain(' once.')]] },
  { id: 'first-line', no: 3, lines: [[plain('The first line is '), em('enough', 'sweep'), end()]] },
  { id: 'begins-here', no: 4, lines: [[plain('Something begins '), em('here', 'accent'), end()]] },
  { id: 'a-sketch', no: 5, lines: [[plain('Before the answer, '), em('a sketch', 'dotted'), end()]] },
  { id: 'what-you-know', no: 6, lines: [[plain('Start with '), em('what you know', 'sweep'), end()]] },
  { id: 'curiosity', no: 7, lines: [[plain('A little curiosity')], [em('goes a long way', 'flourish'), end()]] },
  { id: 'anywhere', no: 8, lines: [[plain('Begin '), em('anywhere'), end()]] },
  { id: 'from-nothing', no: 9, lines: [[plain('From nothing, '), em('something', 'double'), end()]] },
  { id: 'still-open', no: 10, lines: [[plain('The possibilities')], [plain('are '), em('still open', 'dotted'), end()]] },

  // Clarity
  { id: 'a-shape', no: 11, lines: [[plain('Give the invisible '), em('a shape.', 'circle')]] },
  { id: 'what-you-mean', no: 12, lines: [[plain('See what you '), em('mean', 'sweep'), end()]] },
  { id: 'complex-clear', no: 13, lines: [[plain('Make the complex '), em('clear'), end()]] },
  { id: 'in-the-making', no: 14, lines: [[plain('There is clarity')], [em('in the making', 'sweep'), end()]] },
  { id: 'distance', no: 15, lines: [[plain('A little distance')], [em('changes everything'), end()]] },
  { id: 'your-thinking', no: 16, lines: [[plain('Find the shape')], [plain('of '), em('your thinking', 'double'), end()]] },
  { id: 'make-sense', no: 17, lines: [[plain('Let the pieces '), em('make sense', 'dotted'), end()]] },
  { id: 'seeing', no: 18, lines: [[plain('Understanding begins')], [plain('with '), em('seeing.', 'circle')]] },
  { id: 'room-for-clarity', no: 19, lines: [[plain('Make room for '), em('clarity', 'accent'), end()]] },
  { id: 'simpler', no: 20, lines: [[plain('Sometimes, '), em('simpler'), plain(' says more.')]] },

  // Curiosity
  { id: 'follow', no: 21, lines: [[plain('Follow '), em('the thought', 'flourish'), end()]] },
  { id: 'in-between', no: 22, lines: [[plain('Explore the '), em('in-between', 'dotted'), end()]] },
  { id: 'what-if', no: 23, lines: [[plain('Leave room for '), em('what if.', 'circle')]] },
  { id: 'lines-lead', no: 24, lines: [[plain('See where the lines '), em('lead', 'flourish'), end()]] },
  { id: 'the-obvious', no: 25, lines: [[plain('Look beyond '), em('the obvious', 'sweep'), end()]] },
  { id: 'between-boxes', no: 26, lines: [[plain('There is more')], [em('between the boxes'), end()]] },
  { id: 'a-little-longer', no: 27, lines: [[plain('Stay curious '), em('a little longer', 'flourish'), end()]] },
  { id: 'what-else', no: 28, lines: [[plain('What else '), em('could it be?', 'accent')]] },
  { id: 'scenic', no: 29, lines: [[plain('Take the '), em('scenic', 'sweep'), plain(' route.')]] },
  { id: 'wonder', no: 30, lines: [[plain('Wonder is a good '), em('beginning'), end()]] },

  // Making and connecting
  { id: 'beyond-boxes', no: 31, lines: [[plain('Think beyond '), em('the boxes.', 'circle')]] },
  { id: 'connections', no: 32, lines: [[plain('Find beauty')], [plain('in '), em('the connections', 'sweep'), end()]] },
  { id: 'wander', no: 33, lines: [[plain('Let your ideas '), em('wander', 'flourish'), end()]] },
  { id: 'a-plan', no: 34, lines: [[plain('Not every line')], [plain('needs '), em('a plan'), end()]] },
  { id: 'belongs-together', no: 35, lines: [[plain('Connect what')], [em('belongs together', 'double'), end()]] },
  { id: 'sideways', no: 36, lines: [[plain('Some ideas arrive '), em('sideways', 'accent'), end()]] },
  { id: 'different-story', no: 37, lines: [[plain('A different angle,')], [em('a different story', 'sweep'), end()]] },
  { id: 'extraordinary', no: 38, lines: [[plain('Let the ordinary')], [plain('become '), em('extraordinary', 'accent'), end()]] },
  { id: 'worth-exploring', no: 39, lines: [[plain('Make something')], [em('worth exploring', 'dotted'), end()]] },
  { id: 'a-place-to-live', no: 40, lines: [[plain('Give possibility')], [em('a place to live'), end()]] },
];

/** A headline as one sentence: what a screen reader is given, and what a test asks for. */
export function textOf(thought: Thought): string {
  return thought.lines.map((line) => line.map((segment) => segment.text).join('')).join(' ');
}

export function thoughtById(id: string | null | undefined, from: readonly Thought[] = THOUGHTS): Thought | undefined {
  return from.find((thought) => thought.id === id);
}
