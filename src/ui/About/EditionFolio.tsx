import { Suspense, lazy, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { offeredAction, type EditionSetting } from '../../commands/whatsNew';
import { inlineOf } from '../../releases/article';
import type { Edition, EditionChapter } from '../../releases/editions';
import { Inlines } from './Article';
import { OutLink } from './parts';

/*
 * A major release's edition, as a small folio inside What's New: its chapters named in a numbered
 * index, and one of them on the page at a time with its picture, a sentence or two, the smaller
 * things that belong to it and one thing to try.
 *
 * The index is a tablist and each chapter its panel, so it reads and is driven the way tabs are:
 * ← and → (Home, End) move through the chapters from anywhere in the folio, and Previous and Next
 * say the same thing in words. Nothing advances by itself. Every chapter is laid out in the same
 * cell, so the folio is as tall as its longest chapter and the page never jumps as one replaces
 * another; the ones not shown are out of the reading order and the tab order alike (`inert`).
 *
 * A chapter arrives from the side it was reached from (`about.css`, the dialog's own timing), and
 * with motion reduced it is simply there.
 */

// The renderer and the example diagram come with the first picture, not with About.
const EditionPicture = lazy(() => import('./EditionPicture'));

const numberOf = (at: number) => String(at + 1).padStart(2, '0');

/** A line of the edition's copy: bold for a control, code for a key, as the changelog writes them. */
function Words({ text }: { text: string }) {
  const parts = useMemo(() => inlineOf(text, 'main'), [text]);
  return <Inlines parts={parts} />;
}

function Action({ chapter, setting }: { chapter: EditionChapter; setting: EditionSetting }) {
  const offered = offeredAction(chapter.action, setting);
  if (offered.kind === 'read') {
    return (
      <OutLink className="dc-edition-action" href={offered.href}>
        {offered.label}
        <span aria-hidden="true"> ↗</span>
      </OutLink>
    );
  }
  return (
    <button type="button" className="dc-edition-action" data-try="" onClick={offered.run}>
      {offered.label}
      <span aria-hidden="true"> →</span>
    </button>
  );
}

export function EditionFolio({
  edition,
  setting,
  startAt = 0,
  onTurn,
}: {
  edition: Edition;
  setting: EditionSetting;
  /** The chapter to open on: the one left, when What's New is come back to. */
  startAt?: number;
  /** A chapter was turned to. About remembers it for as long as it is open. */
  onTurn?: (chapter: number) => void;
}) {
  const { chapters } = edition;
  const last = chapters.length - 1;
  const [at, setAt] = useState(() => Math.min(Math.max(startAt, 0), last));
  const [direction, setDirection] = useState<'forward' | 'back' | null>(null);
  // A picture is drawn when its chapter is first shown, and stays.
  const [shown, setShown] = useState<ReadonlySet<number>>(() => new Set([at]));
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const focusTab = useRef(false);
  const id = useId();
  const current = chapters[at]!;

  const turnTo = (next: number, fromTab = false) => {
    const to = Math.min(Math.max(next, 0), last);
    if (to === at) return;
    focusTab.current = fromTab;
    setDirection(to > at ? 'forward' : 'back');
    setAt(to);
    setShown((before) => (before.has(to) ? before : new Set(before).add(to)));
    onTurn?.(to);
  };

  // Arrowing along the index takes focus with it, as a tablist does; from anywhere else it stays put.
  useEffect(() => {
    if (!focusTab.current) return;
    focusTab.current = false;
    tabs.current[at]?.focus({ preventScroll: true });
  }, [at]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Alt+← is the dialog's way back; a held modifier is never a chapter turn.
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    const fromTab = target.getAttribute('role') === 'tab';
    const to = event.key === 'ArrowRight' ? at + 1 : event.key === 'ArrowLeft' ? at - 1 : fromTab && event.key === 'Home' ? 0 : fromTab && event.key === 'End' ? last : null;
    if (to === null) return;
    event.preventDefault();
    turnTo(to, fromTab);
  };

  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- keys are heard here for the tablist and the turn buttons inside it.
    <section className="dc-edition" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
      <h4 className="dc-about-label" id={`${id}-title`}>
        In {chapters.length === 5 ? 'five' : chapters.length} chapters
      </h4>
      <div className="dc-edition-index" role="tablist" aria-labelledby={`${id}-title`}>
        {chapters.map((chapter, index) => (
          <button
            key={chapter.id}
            ref={(element) => {
              tabs.current[index] = element;
            }}
            type="button"
            role="tab"
            id={`${id}-tab-${index}`}
            className="dc-edition-tab"
            aria-selected={index === at}
            aria-controls={`${id}-panel-${index}`}
            tabIndex={index === at ? 0 : -1}
            onClick={() => turnTo(index)}
          >
            <span className="dc-edition-tab-number" aria-hidden="true">
              {numberOf(index)}
            </span>
            <span className="dc-edition-tab-name">{chapter.name.replace(/\.$/, '')}</span>
          </button>
        ))}
      </div>

      <div className="dc-edition-stage" data-direction={direction ?? undefined}>
        {chapters.map((chapter, index) => {
          const active = index === at;
          return (
            <div
              key={chapter.id}
              role="tabpanel"
              id={`${id}-panel-${index}`}
              className="dc-edition-chapter"
              aria-labelledby={`${id}-tab-${index}`}
              data-active={active ? '' : undefined}
              aria-hidden={active ? undefined : true}
              inert={!active}
            >
              <div className="dc-edition-picture">
                {shown.has(index) && (
                  <Suspense fallback={null}>
                    <EditionPicture id={chapter.picture.id} alt={chapter.picture.alt} />
                  </Suspense>
                )}
              </div>
              <div className="dc-edition-words">
                <p className="dc-about-eyebrow">
                  <span className="dc-edition-number">{numberOf(index)}</span> {chapter.theme}
                </p>
                <h5 className="dc-edition-name">{chapter.name}</h5>
                <p className="dc-edition-body">
                  <Words text={chapter.body} />
                </p>
                <Action chapter={chapter} setting={setting} />
              </div>
              <ul className="dc-edition-also" aria-label="Also">
                {chapter.also.map((line) => (
                  <li key={line}>
                    <Words text={line} />
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>

      <div className="dc-edition-turn">
        <button type="button" className="dc-about-textlink" aria-disabled={at === 0 ? true : undefined} onClick={() => turnTo(at - 1)}>
          <span aria-hidden="true">← </span>Previous <span className="dc-sr-only">chapter</span>
        </button>
        <span className="dc-edition-count" aria-hidden="true">
          {numberOf(at)} / {numberOf(last)}
        </span>
        <button type="button" className="dc-about-textlink" aria-disabled={at === last ? true : undefined} onClick={() => turnTo(at + 1)}>
          Next <span className="dc-sr-only">chapter</span>
          <span aria-hidden="true">→</span>
        </button>
        {/* Said once a chapter is turned to from somewhere other than its tab, where nothing else would say it. */}
        <span className="dc-sr-only" role="status">
          {direction ? `Chapter ${at + 1} of ${chapters.length}: ${current.name}` : ''}
        </span>
      </div>
    </section>
  );
}
