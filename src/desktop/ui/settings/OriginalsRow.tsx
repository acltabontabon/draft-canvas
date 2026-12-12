import { useEffect, useState } from 'react';
import { Button } from '../../../ui/common/Button';
import { formatBytes } from '../../../lib/formatBytes';
import { ConfirmAction } from '../../../ui/settings/ConfirmAction';
import { SettingRow } from '../../../ui/settings/layout';
import type { OriginalsSummary } from '../../api';
import { useDesktopController } from '../../useDesktop';

/**
 * Settings → History → Storage on the desktop: the copies of diagrams made with Draft Canvas 1.x,
 * kept as they were the first time 2.x saved over them (`src-tauri/src/originals.rs`). Shown only
 * once there are some. Nothing removes them but the confirmed Remove here.
 */
export function OriginalsRow() {
  const controller = useDesktopController();
  const [summary, setSummary] = useState<OriginalsSummary | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void controller.originalsSummary().then((next) => live && setSummary(next));
    return () => {
      live = false;
    };
  }, [controller]);

  if (!summary || (summary.count === 0 && !message)) return null;

  const count = `${summary.count} ${summary.count === 1 ? 'diagram' : 'diagrams'}`;
  return (
    <>
      <SettingRow
        label="Copies from before 2.0"
        description="Diagrams made with an earlier version, kept exactly as they were the first time this version saved over them. Draft Canvas 1.x opens them."
        control={<span className="dc-muted">{summary.count === 0 ? 'None' : `${count} · ${formatBytes(summary.bytes)}`}</span>}
      />
      {summary.count > 0 && (
        <div className="dc-history-settings-actions">
          <Button variant="quiet" onClick={() => void controller.revealOriginals()}>
            Show folder
          </Button>
          <ConfirmAction
            label="Remove…"
            confirmLabel="Remove copies"
            warning={`${summary.count === 1 ? 'The copy from before 2.0 is' : `The ${summary.count} copies from before 2.0 are`} deleted from this computer. Your diagrams stay as they are; only Draft Canvas 1.x needs these copies.`}
            onConfirm={async () => {
              const left = await controller.removeOriginals();
              if (left) setSummary(left);
              setMessage(left && left.count === 0 ? 'The copies from before 2.0 were removed.' : 'Some copies could not be removed. They are still in the folder.');
            }}
          />
        </div>
      )}
      {message && (
        <p className="dc-prefs-description" role="status">
          {message}
        </p>
      )}
    </>
  );
}
