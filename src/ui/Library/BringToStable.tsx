import { useEffect, useMemo, useState } from 'react';
import type { DraftSummary } from '../../document/types';
import { writePreference } from '../../lib/preferences';
import { count } from '../../lib/plural';
import { PRODUCT } from '../../product';
import type { DraftRepository } from '../../storage';
import { readProfiles } from '../../storage/styleProfiles';
import type { ItemResult } from '../../storage/transfer/protocol';
import { bringToStable, type SendOutcome } from '../../storage/transfer/send';
import { previewCandidates } from '../../store/transfer';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import { BROUGHT_AT_PREFERENCE, STABLE_FORMATS_PREFERENCE } from './transferPreferences';
import './bring-to-stable.css';

const STABLE_HOST = new URL(PRODUCT.web.app).host;

type View =
  | { kind: 'choose' }
  | { kind: 'waiting' }
  | { kind: 'done'; items: (ItemResult & { title: string })[]; styles: number; unreadable: number }
  | { kind: 'problem'; message: string };

/**
 * Bring to Stable, from Preview: choose diagrams (and, if wanted, their history and your styles),
 * then confirm in the Stable tab this opens. Copies, never moves: everything stays here as it is.
 */
export function BringToStableDialog({ repository, library, onClose }: { repository: DraftRepository; library: DraftSummary[]; onClose: () => void }) {
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(library.map((entry) => entry.id)));
  const [withHistory, setWithHistory] = useState(false);
  const [withStyles, setWithStyles] = useState(true);
  const [styleCount, setStyleCount] = useState(0);
  const [view, setView] = useState<View>({ kind: 'choose' });
  const titles = useMemo(() => new Map(library.map((entry) => [entry.id, entry.title || 'Untitled'])), [library]);

  useEffect(() => {
    let live = true;
    void readProfiles()
      .then((profiles) => live && setStyleCount(profiles.length))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const toggle = (id: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const send = () => {
    const ids = library.filter((entry) => chosen.has(entry.id)).map((entry) => entry.id);
    let unreadable = 0;
    // Straight from the click: Stable's tab opens before anything is awaited.
    const transfer = bringToStable({
      stableApp: PRODUCT.web.app,
      stableOrigin: PRODUCT.web.appOrigin,
      onReady: (ready) => writePreference(STABLE_FORMATS_PREFERENCE, String(ready.formats.max)),
      collect: async () => {
        const read = await previewCandidates(repository, ids, { origin: window.location.origin, history: withHistory, styles: withStyles && styleCount > 0 });
        unreadable = read.unreadable;
        setView({ kind: 'waiting' });
        return read;
      },
    });
    setView({ kind: 'waiting' });
    void transfer.then((outcome) => setView(viewOf(outcome, titles, unreadable)));
  };

  const footer =
    view.kind === 'choose' ? (
      <>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="solid" icon="forward" disabled={chosen.size === 0} onClick={send}>
          {chosen.size === 0 ? 'Bring to Stable' : `Bring ${count(chosen.size, 'diagram')} to Stable`}
        </Button>
      </>
    ) : view.kind === 'waiting' ? null : (
      <>
        <a className="dc-transfer-link" href={PRODUCT.web.app} target="_blank" rel="noopener noreferrer">
          Open Stable
        </a>
        <Button variant="solid" onClick={onClose}>
          Done
        </Button>
      </>
    );

  return (
    <Modal title="Bring to Stable" onClose={onClose} footer={footer} width={520} className="dc-transfer">
      {view.kind === 'choose' && (
        <div className="dc-transfer-body">
          <p className="dc-transfer-lede">
            Copy diagrams to your everyday Draft Canvas at {STABLE_HOST}. They travel from this tab to Stable’s, nothing is uploaded, and they stay here too.
          </p>
          <div className="dc-transfer-list-head">
            <span>{count(chosen.size, 'diagram')} chosen</span>
            <button type="button" className="dc-transfer-toggle-all" onClick={() => setChosen(chosen.size === library.length ? new Set() : new Set(library.map((entry) => entry.id)))}>
              {chosen.size === library.length ? 'Choose none' : 'Choose all'}
            </button>
          </div>
          <ul className="dc-transfer-list" aria-label="Diagrams to bring">
            {library.map((entry) => (
              <li key={entry.id}>
                <label className="dc-check">
                  <input type="checkbox" checked={chosen.has(entry.id)} onChange={() => toggle(entry.id)} />
                  <span>{entry.title || 'Untitled'}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="dc-transfer-options">
            {styleCount > 0 && (
              <label className="dc-check">
                <input type="checkbox" checked={withStyles} onChange={(event) => setWithStyles(event.target.checked)} />
                <span>Your styles ({styleCount})</span>
              </label>
            )}
            <label className="dc-check">
              <input type="checkbox" checked={withHistory} onChange={(event) => setWithHistory(event.target.checked)} />
              <span>Each diagram’s history</span>
            </label>
            <p className="dc-transfer-note">History includes earlier versions, including anything you’ve since removed.</p>
          </div>
        </div>
      )}
      {view.kind === 'waiting' && (
        <div className="dc-transfer-body" role="status">
          <p className="dc-transfer-lede">Stable opened in a new tab. Check what will come across there, and confirm.</p>
          <p className="dc-transfer-note">Keep both tabs open for a moment.</p>
        </div>
      )}
      {view.kind === 'done' && <Outcome items={view.items} styles={view.styles} unreadable={view.unreadable} />}
      {view.kind === 'problem' && (
        <div className="dc-transfer-body" role="alert">
          <p className="dc-transfer-lede dc-transfer-problem">{view.message}</p>
          <p className="dc-transfer-note">Or by hand: use Back up here, then Restore at {STABLE_HOST}. Everything arrives beside what is already there.</p>
        </div>
      )}
    </Modal>
  );
}

function viewOf(outcome: SendOutcome, titles: Map<string, string>, unreadable: number): View {
  switch (outcome.kind) {
    case 'done': {
      if (outcome.items.some((item) => item.doc === 'added' || item.doc === 'kept-both')) writePreference(BROUGHT_AT_PREFERENCE, new Date().toISOString());
      return {
        kind: 'done',
        items: outcome.items.map((item) => ({ ...item, title: titles.get(item.ref) ?? 'A diagram' })),
        styles: outcome.styles.filter((style) => style.outcome === 'added').length,
        unreadable,
      };
    }
    case 'cancelled':
      return { kind: 'problem', message: 'Nothing was brought: it was cancelled in Stable.' };
    case 'unsupported':
      return { kind: 'problem', message: `${STABLE_HOST} can’t take diagrams from Preview yet.` };
    case 'blocked':
      return { kind: 'problem', message: 'Your browser blocked the new tab. Allow pop-ups for this site, then try again.' };
    case 'closed':
      return { kind: 'problem', message: 'The Stable tab closed before anything arrived. Try again and leave it open for a moment.' };
    case 'timeout':
      return {
        kind: 'problem',
        message:
          outcome.stage === 'ack'
            ? 'Stable didn’t answer in time. What arrived is safe there; try again to see what is already in Stable.'
            : 'Stable didn’t answer in time. Try again.',
      };
    case 'failed':
      return { kind: 'problem', message: `That didn’t work: ${outcome.message}` };
  }
}

const GROUPS: { key: ItemResult['doc']; label: (n: number) => string }[] = [
  { key: 'added', label: (n) => `${count(n, 'diagram')} brought over` },
  { key: 'kept-both', label: (n) => `${count(n, 'diagram')} differed from Stable’s copy: both are kept` },
  { key: 'already', label: (n) => `${count(n, 'diagram')} already in Stable` },
  { key: 'too-new', label: (n) => `${count(n, 'diagram')} need a newer Stable release` },
  { key: 'failed', label: (n) => `${count(n, 'diagram')} couldn’t be brought` },
];

function Outcome({ items, styles, unreadable }: { items: (ItemResult & { title: string })[]; styles: number; unreadable: number }) {
  const histories = items.filter((item) => item.history === 'added').length;
  const keptHistories = items.filter((item) => item.history === 'kept').length;
  return (
    <div className="dc-transfer-body" role="status">
      <ul className="dc-transfer-outcome">
        {GROUPS.map(({ key, label }) => {
          const group = items.filter((item) => item.doc === key);
          if (group.length === 0) return null;
          return (
            <li key={key} data-outcome={key}>
              <span className="dc-transfer-outcome-label">{label(group.length)}</span>
              {key !== 'added' && key !== 'already' && (
                <ul>
                  {group.map((item) => (
                    <li key={item.ref}>
                      {item.title}
                      {item.reason && <span className="dc-transfer-reason"> — {item.reason}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
        {histories > 0 && <li>{histories === 1 ? '1 history' : `${histories} histories`} came along</li>}
        {keptHistories > 0 && <li>{count(keptHistories, 'diagram')} kept the history Stable already has</li>}
        {styles > 0 && <li>{count(styles, 'style')} added to your styles</li>}
        {unreadable > 0 && <li>{count(unreadable, 'diagram')} couldn’t be read here</li>}
      </ul>
      <p className="dc-transfer-note">Everything is still here in Preview too.</p>
    </div>
  );
}
