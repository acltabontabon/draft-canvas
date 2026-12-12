import { useCallback, useEffect, useId, useState } from 'react';
import { downloadBlob } from '../../export/download';
import { formatBytes } from '../../lib/formatBytes';
import { isImeKeyEvent } from '../../lib/isEditableTarget';
import { logDiagnostic } from '../../lib/diagnostics';
import { getRepository } from '../../storage';
import { IndexedDbRepository, type OriginalsSummary } from '../../storage/IndexedDbRepository';
import {
  buildOriginalsExport,
  defaultOriginalsForm,
  MIN_PASSPHRASE_LENGTH,
  type OriginalsExportForm,
} from '../../storage/originalsExport';
import { Button } from '../common/Button';
import { ConfirmAction } from './ConfirmAction';
import { ChoiceRow, SettingRow } from './layout';

type Form = OriginalsExportForm['form'];

const diagrams = (count: number) => (count === 1 ? '1 diagram' : `${count} diagrams`);

/**
 * Settings → Storage → "Copies from before 2.0": what this browser kept of diagrams as Draft Canvas
 * 1.x last saved them, the moment 2.0 first changed each one (see `putBody`). One row: how many and
 * how much, a download, and a remove that asks first. Shown only when there is something kept.
 */
export function OriginalsSetting() {
  const [repository, setRepository] = useState<IndexedDbRepository | null>(null);
  const [summary, setSummary] = useState<OriginalsSummary | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [form, setForm] = useState<Form>('protected');
  const [passphrase, setPassphrase] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const ruleId = useId();

  const refresh = useCallback(async (repo: IndexedDbRepository) => {
    setSummary(await repo.originalsSummary());
  }, []);

  useEffect(() => {
    let live = true;
    void getRepository()
      .then(async (repo) => {
        if (!live || !(repo instanceof IndexedDbRepository)) return;
        setRepository(repo);
        const found = await repo.originalsSummary();
        if (live) setSummary(found);
      })
      .catch((error: unknown) => logDiagnostic(error, { operation: 'originals-summary' }));
    return () => {
      live = false;
    };
  }, []);

  if (!repository || !summary || summary.count === 0) {
    return message ? (
      <p className="dc-prefs-description" role="status">
        {message}
      </p>
    ) : null;
  }

  const startChoosing = () => {
    setForm(defaultOriginalsForm(summary.encrypted));
    setPassphrase('');
    setConfirmation('');
    setMessage(null);
    setChoosing(true);
  };

  const tooShort = passphrase.length > 0 && passphrase.length < MIN_PASSPHRASE_LENGTH;
  const mismatch = confirmation.length > 0 && passphrase !== confirmation;
  const ready = form === 'plain' || (passphrase.length >= MIN_PASSPHRASE_LENGTH && passphrase === confirmation);

  const download = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const originals = await repository.readOriginals();
      const result = await buildOriginalsExport(originals, form === 'protected' ? { form, passphrase } : { form });
      await downloadBlob(new Blob([result.bytes], { type: 'application/zip' }), result.fileName);
      setChoosing(false);
      setPassphrase('');
      setConfirmation('');
      const left = result.unreadable === 0 ? '' : ` ${diagrams(result.unreadable)} couldn’t be read in this browser and ${result.unreadable === 1 ? 'was' : 'were'} left out.`;
      setMessage(`Downloaded ${diagrams(result.count)} from before 2.0.${left}`);
    } catch (error) {
      // Choosing not to save (a Save dialog dismissed) is not a failure.
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        logDiagnostic(error, { operation: 'originals-download' });
        setMessage('Couldn’t download the copies from before 2.0. Try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SettingRow
        label="Copies from before 2.0"
        description={`Each diagram exactly as Draft Canvas 1.x last saved it, kept in this browser when 2.0 first changed it. ${diagrams(summary.count)}, ${formatBytes(summary.bytes)}.`}
        control={
          <span className="dc-originals-actions">
            <Button variant="quiet" aria-expanded={choosing} onClick={() => (choosing ? setChoosing(false) : startChoosing())}>
              Download…
            </Button>
            <ConfirmAction
              label="Remove…"
              confirmLabel="Remove copies"
              warning="The copies from before 2.0 are deleted from this browser. Your diagrams stay as they are. Download them first if you might go back to Draft Canvas 1.x."
              onConfirm={async () => {
                try {
                  await repository.removeOriginals();
                  setChoosing(false);
                  setMessage('The copies from before 2.0 were removed from this browser.');
                  await refresh(repository);
                } catch (error) {
                  logDiagnostic(error, { operation: 'originals-remove' });
                  setMessage('Couldn’t remove the copies from before 2.0. Try again.');
                }
              }}
            />
          </span>
        }
      />
      {choosing && (
        <div className="dc-originals-download" role="group" aria-label="Download copies from before 2.0" aria-busy={busy || undefined}>
          <ChoiceRow
            type="radio"
            name="originals-form"
            checked={form === 'protected'}
            onChange={() => setForm('protected')}
            label="Protected"
            description="One protected file per diagram, all opened with one passphrase."
          />
          <ChoiceRow
            type="radio"
            name="originals-form"
            checked={form === 'plain'}
            onChange={() => setForm('plain')}
            label="Plain backup"
            description="A backup Draft Canvas 1.x can restore. Anyone with the file can read it."
          />
          {form === 'plain' && summary.encrypted > 0 && (
            <p className="dc-export-note">
              {summary.encrypted === summary.count
                ? `All ${diagrams(summary.count)} were stored encrypted in this browser.`
                : `${summary.encrypted} of these ${diagrams(summary.count)} ${summary.encrypted === 1 ? 'was' : 'were'} stored encrypted in this browser.`}{' '}
              This backup is not.
            </p>
          )}
          {form === 'protected' && (
            <>
              <label className="dc-field">
                <span>Passphrase</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={passphrase}
                  aria-describedby={ruleId}
                  aria-invalid={tooShort || undefined}
                  onChange={(event) => setPassphrase(event.target.value)}
                  onKeyDown={(event) => event.stopPropagation()}
                />
              </label>
              <p id={ruleId} className="dc-export-note" data-invalid={tooShort || undefined}>
                At least {MIN_PASSPHRASE_LENGTH} characters. Draft Canvas can’t recover it.
              </p>
              <label className="dc-field">
                <span>Confirm passphrase</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={confirmation}
                  aria-invalid={mismatch || undefined}
                  onChange={(event) => setConfirmation(event.target.value)}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Enter' && !isImeKeyEvent(event)) void download();
                  }}
                />
              </label>
              {mismatch && (
                <p className="dc-export-note" data-invalid="true">
                  Passphrases don’t match.
                </p>
              )}
            </>
          )}
          <span className="dc-originals-actions">
            <Button variant="solid" icon="export" disabled={!ready || busy} onClick={() => void download()}>
              {busy ? 'Preparing…' : 'Download'}
            </Button>
            <Button variant="quiet" disabled={busy} onClick={() => setChoosing(false)}>
              Cancel
            </Button>
          </span>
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
