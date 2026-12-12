import { Fragment, useEffect, useRef } from 'react';
import { MarkStroke } from './Marks';
import { textOf, type Segment, type Thought } from './thoughts';
import './headline.css';

/** Headlines whose mark has been drawn in since the app started: drawn once, then simply there. */
const drawn = new Set<string>();

/**
 * Home's headline, set as it was composed: its own lines, its emphasis in the italic, and its one
 * pencil mark on the words it was chosen for. To a screen reader it is one heading that says the
 * sentence whole (the marked words are a box of their own, which would otherwise be read as a
 * pause before the full stop).
 *
 * The mark draws itself in the first time a headline is shown in a session and is still after
 * that, so going to a diagram and back does not replay it. The words are never hidden for it.
 */
export function Headline({ thought }: { thought: Thought }) {
  const fresh = useRef(!drawn.has(thought.id));
  useEffect(() => {
    drawn.add(thought.id);
  }, [thought.id]);
  return (
    <h2 className="dc-headline" aria-label={textOf(thought)} data-thought={thought.id} data-lines={thought.lines.length} data-still={fresh.current ? undefined : ''}>
      {thought.lines.map((line, i) => (
        <Fragment key={i}>
          {/* The space a line break stands for, for whatever reads the words without the layout. */}
          {i > 0 && ' '}
          <span className="dc-headline-line">
            {line.map((segment, j) => (
              <Words key={j} segment={segment} />
            ))}
          </span>
        </Fragment>
      ))}
    </h2>
  );
}

function Words({ segment }: { segment: Segment }) {
  if (!segment.em) return <>{segment.text}</>;
  if (!segment.mark) return <em>{segment.text}</em>;
  return (
    <em>
      <span className="dc-mark" data-mark={segment.mark}>
        {segment.text}
        <MarkStroke mark={segment.mark} />
      </span>
    </em>
  );
}
