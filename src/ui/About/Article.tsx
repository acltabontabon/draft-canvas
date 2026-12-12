import { Fragment } from 'react';
import { CATEGORY_LABELS, PLATFORM_LABELS, type ArticleBlock, type ArticleItem, type ArticleSection, type Inline } from '../../releases/article';

/*
 * A release's notes, set as an article: who each part is for as a quiet rule across the page, the
 * kind of change as a label in the margin, and the changes themselves at a reading measure. The
 * margin label is the only thing that tells kinds of change apart, and it is the changelog's own
 * heading: nothing is sorted or styled by a guess at what a line is about.
 */

export function Inlines({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((part, at) => {
        switch (part.kind) {
          case 'strong':
            return <strong key={at}>{part.text}</strong>;
          case 'em':
            return <em key={at}>{part.text}</em>;
          case 'code':
            return <code key={at}>{part.text}</code>;
          case 'link':
            // `useHostDocument` opens anchors in the system browser on the desktop; a second handler opens twice.
            return (
              <a key={at} href={part.href} target="_blank" rel="noreferrer">
                {part.text}
              </a>
            );
          default:
            return <Fragment key={at}>{part.text}</Fragment>;
        }
      })}
    </>
  );
}

function Items({ items }: { items: ArticleItem[] }) {
  return (
    <ul className="dc-article-list">
      {items.map((item, at) => (
        <li key={at}>
          {item.lead && <strong className="dc-article-lead">{item.lead}</strong>}
          <span className="dc-article-text">
            <Inlines parts={item.text} />
          </span>
          {item.children.length > 0 && <Items items={item.children} />}
        </li>
      ))}
    </ul>
  );
}

function Block({ block }: { block: ArticleBlock }) {
  if (block.kind === 'list') return <Items items={block.items} />;
  if (block.kind === 'code') {
    return (
      // Focusable, so a long line can be scrolled sideways from the keyboard.
      <pre className="dc-article-code" tabIndex={0}>
        <code>{block.text}</code>
      </pre>
    );
  }
  return (
    <p className="dc-article-paragraph">
      <Inlines parts={block.text} />
    </p>
  );
}

/** Who a section is for, where saying so tells a reader something. */
function sectionLabel(section: ArticleSection, alone: boolean): string | null {
  const platform = section.platform && !(alone && section.platform === 'shared') ? PLATFORM_LABELS[section.platform] : null;
  const from = section.from ? `first in ${section.from}` : null;
  return [platform, from].filter(Boolean).join(', ') || null;
}

export function Article({ sections }: { sections: ArticleSection[] }) {
  // One part, for everyone, needs no heading to say so.
  const alone = sections.length === 1;
  return (
    <div className="dc-article">
      {sections.map((section, at) => {
        const label = sectionLabel(section, alone);
        return (
          <section key={at} className="dc-article-section">
            {label && <h4 className="dc-article-platform">{label}</h4>}
            {section.groups.map((group, index) => {
              const title = group.category ? CATEGORY_LABELS[group.category] : group.title;
              const count = group.blocks.reduce((sum, block) => sum + (block.kind === 'list' ? block.items.length : 0), 0);
              return (
                <div key={index} className="dc-article-group" data-category={group.category ?? undefined} data-untitled={title ? undefined : ''}>
                  {title && (
                    <h5 className="dc-article-label">
                      {title}
                      {group.category && count > 1 && (
                        <span className="dc-article-count" aria-label={`, ${count} changes`}>
                          {count}
                        </span>
                      )}
                    </h5>
                  )}
                  <div className="dc-article-body">
                    {group.blocks.map((block, order) => (
                      <Block key={order} block={block} />
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
