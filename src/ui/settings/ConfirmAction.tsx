import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../common/Button';

/** A destructive action asked twice, with what it does and does not do said before the second press. */
export function ConfirmAction({ label, confirmLabel, warning, onConfirm, disabled }: { label: string; confirmLabel: string; warning: ReactNode; onConfirm: () => Promise<void> | void; disabled?: boolean }) {
  const [asking, setAsking] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) cancel.current?.focus();
  }, [asking]);
  if (!asking) {
    return (
      <Button variant="quiet" disabled={disabled} onClick={() => setAsking(true)}>
        {label}
      </Button>
    );
  }
  return (
    <span className="dc-history-confirm" role="group" aria-label={label}>
      <span className="dc-prefs-description">{warning}</span>
      <Button
        variant="danger"
        onClick={() => {
          setAsking(false);
          void onConfirm();
        }}
      >
        {confirmLabel}
      </Button>
      <Button ref={cancel} variant="quiet" onClick={() => setAsking(false)}>
        Cancel
      </Button>
    </span>
  );
}
