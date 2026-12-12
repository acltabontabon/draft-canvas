import { useEffect, useRef, useState } from 'react';
import { CURRENT_VERSION } from '../../document/types';
import { count } from '../../lib/plural';
import { PRODUCT } from '../../product';
import type { DraftRepository } from '../../storage';
import type { DocPlan } from '../../storage/transfer/plan';
import { receiveFromPreview, type Confirmation, type IncomingOutcome } from '../../storage/transfer/receive';
import { stableTransferStore } from '../../store/transfer';
import { useUiStore } from '../../store/uiStore';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import './bring-to-stable.css';

const PREVIEW_ORIGIN = 'https://preview.draftcanvas.dev';

const GROUPS: { plan: DocPlan; label: string }[] = [
  { plan: 'ready', label: 'Ready to bring over' },
  { plan: 'keep-both', label: 'Different version in Stable — both will be kept' },
  { plan: 'already', label: 'Already in Stable' },
  { plan: 'too-new', label: 'Requires a newer Stable release' },
];

/**
 * Stable's half of Bring to Stable: when Preview opened this tab to bring diagrams, show what would
 * happen, take only what the person confirms, then show the Library with them in it. Mounted only on
 * the hosted Stable origin, and does nothing unless the address asks for it (`#from-preview`).
 */
export function FromPreview({ repository, onReceived }: { repository: DraftRepository; onReceived: () => Promise<void> }) {
  const [pending, setPending] = useState<{ plan: Confirmation; answer: (yes: boolean) => void } | null>(null);
  const latest = useRef(onReceived);
  useEffect(() => {
    latest.current = onReceived;
  });

  useEffect(() => {
    let live = true;
    void receiveFromPreview({
      store: stableTransferStore(repository),
      stableOrigin: PRODUCT.web.appOrigin,
      previewOrigin: PREVIEW_ORIGIN,
      formats: { min: 1, max: CURRENT_VERSION },
      app: PRODUCT.version,
      confirm: (plan) => new Promise<boolean>((resolve) => setPending({ plan, answer: resolve })),
    }).then(async (outcome) => {
      if (!live) return;
      setPending(null);
      await latest.current().catch(() => {});
      announce(outcome);
    });
    return () => {
      live = false;
    };
  }, [repository]);

  if (!pending) return null;
  const { plan, answer } = pending;
  const ready = plan.items.filter((item) => item.doc === 'ready' || item.doc === 'keep-both').length;
  const histories = plan.items.filter((item) => item.history === 'ready').length;
  const styles = plan.styles.filter((style) => style.plan === 'ready').length;
  const anything = ready + histories + styles > 0;
  const decide = (yes: boolean) => {
    setPending(null);
    answer(yes);
  };

  return (
    <Modal
      title="Bring diagrams from Preview"
      onClose={() => decide(false)}
      width={520}
      className="dc-transfer"
      footer={
        <>
          <Button variant="quiet" onClick={() => decide(false)}>
            Cancel
          </Button>
          <Button variant="solid" icon="check" onClick={() => decide(true)}>
            {anything ? 'Bring them over' : 'OK'}
          </Button>
        </>
      }
    >
      <div className="dc-transfer-body">
        <p className="dc-transfer-lede">
          {anything
            ? 'They will be copied into this Library. Nothing here is replaced, and Preview keeps its own.'
            : 'Everything Preview offered is already here, or needs a newer Stable release.'}
        </p>
        <ul className="dc-transfer-groups">
          {GROUPS.map(({ plan: kind, label }) => {
            const group = plan.items.filter((item) => item.doc === kind);
            if (group.length === 0) return null;
            return (
              <li key={kind} data-plan={kind}>
                <span className="dc-transfer-group-label">
                  {label} <span className="dc-transfer-reason">({group.length})</span>
                </span>
                <ul>
                  {group.slice(0, 8).map((item) => (
                    <li key={item.ref}>{item.title || 'Untitled'}</li>
                  ))}
                  {group.length > 8 && <li>and {group.length - 8} more</li>}
                </ul>
              </li>
            );
          })}
        </ul>
        {(histories > 0 || styles > 0) && (
          <p className="dc-transfer-note">
            {[histories > 0 && `With ${histories === 1 ? 'its history' : `${histories} histories`}`, styles > 0 && count(styles, 'style')].filter(Boolean).join(' · ')}
          </p>
        )}
      </div>
    </Modal>
  );
}

function announce(outcome: IncomingOutcome) {
  const { notify } = useUiStore.getState();
  if (outcome.kind === 'failed') notify(`Nothing came across from Preview: ${outcome.message}`, 'error');
  if (outcome.kind === 'timeout') notify('Preview stopped answering. Nothing was taken that wasn’t complete; try again from Preview.', 'error');
  if (outcome.kind !== 'received') return;
  const added = outcome.items.filter((item) => item.doc === 'added' || item.doc === 'kept-both').length;
  const failed = outcome.items.filter((item) => item.doc === 'failed').length;
  if (failed > 0) notify(`${count(added, 'diagram')} came across from Preview; ${count(failed, 'diagram')} couldn’t be stored here.`, 'error');
  else if (added > 0) notify(`${count(added, 'diagram')} came across from Preview.`);
}
