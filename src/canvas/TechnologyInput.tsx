import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { LIMITS } from '../document/limits';
import { isImeKeyEvent } from '../lib/isEditableTarget';
import { clusterProducts, unlistedProducts } from '../lib/products';
import { GENERIC_TECHNOLOGY_ICON, markTechnology, meansTechnology, technologyIcon, technologySuggestions, type TechnologyIcon } from '../nodes/technology';
import { useTechnologyIcon } from './useTechnologyIcon';

function Icon({ icon: candidate }: { icon: TechnologyIcon }) {
  const icon = useTechnologyIcon(candidate.slug) ?? GENERIC_TECHNOLOGY_ICON;
  return <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d={icon.path} fill="currentColor" /></svg>;
}

/** How many products without a logo of their own are listed under the ones that have one. */
const UNLISTED_SHOWN = 4;

/** What a value can be completed to: for a cluster what a cluster can be, else the logos and then
 *  the cloud products the catalogue has no logo for. */
function suggestionsFor(draft: string, cluster: boolean): { value: string; icon: TechnologyIcon }[] {
  if (cluster) return clusterProducts(draft).map((value) => ({ value, icon: technologyIcon(markTechnology({ type: 'group', technology: value })) ?? GENERIC_TECHNOLOGY_ICON }));
  const known = technologySuggestions(draft);
  if (!draft.trim()) return known;
  return [...known, ...unlistedProducts(draft).slice(0, UNLISTED_SHOWN).map((value) => ({ value, icon: GENERIC_TECHNOLOGY_ICON }))];
}

/** Suggestions only advertise bundled brand icons and named cloud products. Typing a custom value is always allowed;
 * draft text stays local until selection, Enter or blur, so browsing never creates undo steps. */
export function TechnologyInput({ value, onCommit, onConfirm, autoFocus, cluster = false }: {
  value: string;
  onCommit: (value: string) => void;
  onConfirm?: () => void;
  autoFocus?: boolean;
  /** The product of a cluster: what it can be is a short list, offered from the start. */
  cluster?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const [previousValue, setPreviousValue] = useState(value);
  const [open, setOpen] = useState(false);
  /** The suggestion picked with an arrow or the pointer, until something else is typed. */
  const [picked, setPicked] = useState<number | null>(null);
  // Undo must replace the draft without remounting a focused field after a suggestion is picked.
  if (previousValue !== value) {
    setPreviousValue(value);
    setDraft(value);
    setOpen(false);
    setPicked(null);
  }
  const [placement, setPlacement] = useState({ above: false, height: 188 });
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const id = useId();
  const suggestions = suggestionsFor(draft, cluster);
  const expanded = open && suggestions.length > 0;
  /** What Enter takes from the list; -1 takes what was typed, as it was typed. */
  const active = picked ?? (suggestions[0] && meansTechnology(draft, suggestions[0].icon) ? 0 : -1);
  const desiredHeight = suggestions.length * 30 + 8;

  const measure = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const rect = root.getBoundingClientRect();
    const canvas = root.closest('.react-flow')?.getBoundingClientRect();
    const below = Math.max(0, (canvas?.bottom ?? window.innerHeight) - rect.bottom - 8);
    const above = Math.max(0, rect.top - (canvas?.top ?? 0) - 8);
    const opensAbove = below < desiredHeight && above > below;
    const height = Math.min(desiredHeight, opensAbove ? above : below);
    setPlacement((current) => current.above === opensAbove && current.height === height ? current : { above: opensAbove, height });
  }, [desiredHeight]);

  useLayoutEffect(() => { if (expanded) measure(); }, [expanded, measure]);
  useLayoutEffect(() => {
    if (expanded) listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [expanded, active]);
  useEffect(() => {
    if (!expanded) return;
    window.addEventListener('resize', measure);
    window.addEventListener('wheel', measure, { passive: true });
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('wheel', measure);
    };
  }, [expanded, measure]);

  const choose = (selected: string) => {
    setDraft(selected);
    setOpen(false);
    if (selected !== value) onCommit(selected);
  };

  return (
    <div className="dc-c4-field">
      <label htmlFor={id}>{cluster ? 'Product' : 'Technology'}</label>
      <div className="dc-technology-input" ref={rootRef}>
        <span className="dc-technology-input-icon"><Icon icon={technologyIcon(draft) ?? GENERIC_TECHNOLOGY_ICON} /></span>
        <input
          id={id}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={expanded ? `${id}-options` : undefined}
          aria-activedescendant={expanded && active >= 0 ? `${id}-option-${active}` : undefined}
          dir="auto"
          className="dc-inspector-control"
          value={draft}
          maxLength={LIMITS.maxTechnologyLength}
          placeholder={cluster ? 'Amazon MSK, Kubernetes…' : 'Spring Boot, PostgreSQL…'}
          spellCheck={false}
          autoComplete="off"
          autoFocus={autoFocus}
          // Opened by a click, by typing or by an arrow key, never by focus alone: arriving here from
          // Edit details or Tab opened the list over the rest of the panel, its source evidence too.
          onPointerDown={() => { setOpen(true); setPicked(null); }}
          onChange={(event) => { setDraft(event.currentTarget.value); setOpen(true); setPicked(null); }}
          onBlur={() => {
            setOpen(false);
            if (draft.trim() !== value) onCommit(draft);
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (isImeKeyEvent(event)) return;
            if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && suggestions.length) {
              event.preventDefault();
              setOpen(true);
              const last = suggestions.length - 1;
              if (!open) setPicked(0);
              else if (event.key === 'ArrowDown') setPicked(active === last ? 0 : active + 1);
              else setPicked(active <= 0 ? last : active - 1);
            } else if (event.key === 'Enter') {
              event.preventDefault();
              if (expanded && active >= 0) choose(suggestions[active]!.value);
              else {
                event.currentTarget.blur();
                onConfirm?.();
              }
            } else if (event.key === 'Escape') {
              event.preventDefault();
              setOpen(false);
            }
          }}
        />
        {expanded && (
          <ul
            ref={listRef}
            id={`${id}-options`}
            className="dc-technology-suggestions"
            role="listbox"
            aria-label="Technologies with icons"
            data-above={placement.above || undefined}
            style={{ maxHeight: placement.height }}
          >
            {suggestions.map((suggestion, index) => (
              <li
                id={`${id}-option-${index}`}
                key={suggestion.value}
                role="option"
                aria-selected={active === index}
                onPointerMove={() => setPicked(index)}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => choose(suggestion.value)}
              >
                <Icon icon={suggestion.icon} />
                <span>{suggestion.value}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {open && draft.trim() && !suggestions.length && <span className="dc-technology-custom" role="status">Custom technology · generic icon</span>}
    </div>
  );
}
