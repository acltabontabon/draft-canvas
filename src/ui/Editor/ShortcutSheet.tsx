import { PRODUCT } from '../../product';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ALL_PRESETS } from '../../lib/presets';
import { shortcutOfChord } from '../../commands/chords';
import { chosenKeys, keysFor, resetAllKeys, resetKey, shownShortcut, titleOf, useKeymap } from '../../commands/keymap';
import { shortcutFor, titleFor } from '../../commands/shortcutLookup';
import { isImeKeyEvent } from '../../lib/isEditableTarget';
import { ariaShortcut, MOD_SYMBOL, plainShortcut } from '../../lib/platform';
import { hostKind } from '../../host/hostInfo';
import { useUiStore } from '../../store/uiStore';
import { Modal } from '../common/Modal';
import { isGestureRow, isMouseRow, SECTIONS, type Row } from './shortcutSections';
import { recorderLine, useKeyRecorder, type KeyRecorder } from './useKeyRecorder';

function Keycap({ keys }: { keys: string[] }) {
  return (
    <>
      {keys.map((key, index) => (
        // Chords can repeat a token (Alt+Shift+→/←'s own two rows each reuse "Shift") — index is
        // fine as a key here since this list is never reordered or filtered on its own.
        <kbd key={index}>{key}</kbd>
      ))}
    </>
  );
}

function matches(query: string, ...haystack: (string | undefined)[]): boolean {
  if (!query) return true;
  const needle = query.toLowerCase();
  return haystack.some((value) => value?.toLowerCase().includes(needle));
}

/**
 * A command's keys, as the button that changes them: press it, then the keys the command should
 * answer to (`useKeyRecorder.ts`). The same recorder ⌘K's rows use, so a key is given the same way
 * in both places. The button stays mounted while it records, so focus stays where the person put it.
 */
function KeyCell({ id, title, builtIn, recorder }: { id: string; title: string; builtIn: string | undefined; recorder: KeyRecorder }) {
  const keys = shownShortcut(id, builtIn);
  const recording = recorder.recording?.id === id ? recorder.recording : null;
  const shown = recording ? (recording.pending ? recording.pending.shortcut.split(' ') : recording.held) : keys ? keys.split(' ') : [];
  return (
    <button
      type="button"
      className={recording ? 'dc-shortcut-keys dc-key-recorder' : 'dc-shortcut-keys'}
      data-asking={recording?.pending ? true : undefined}
      data-fresh={recorder.fresh === id || undefined}
      // The dialog leaves Escape alone while a key is being recorded: it cancels the recording.
      data-dc-escape-local={recording ? 'true' : undefined}
      aria-label={`${title}: ${keys ? ariaShortcut(keys) : 'no key'}. Change its key`}
      aria-pressed={recording ? true : undefined}
      onClick={() => (recording ? recorder.cancel() : recorder.start(id, title, builtIn))}
      onBlur={() => {
        if (recording) recorder.cancel();
      }}
    >
      <Keycap keys={shown} />
      {recording && !recording.pending && <span className="dc-key-recorder-wait">{recording.held.length > 0 ? '…' : 'Press keys'}</span>}
      {!recording && !keys && <span className="dc-palette-key-add">Set key</span>}
    </button>
  );
}

export function ShortcutSheet() {
  const open = useUiStore((state) => state.shortcutsOpen);
  // Mounted only while open, so the filter starts empty each time.
  return open ? <ShortcutSheetBody /> : null;
}

function ShortcutSheetBody() {
  const setOpen = useUiStore((state) => state.setShortcutsOpen);
  const [query, setQuery] = useState('');
  // Re-reads every key when one is given or reset.
  useKeymap();
  const [said, setSaid] = useState('');
  const recorder = useKeyRecorder(setSaid);
  const { recording } = recorder;
  // "Reset all" asks once before it puts every key back.
  const [resetting, setResetting] = useState(false);

  // While a key is being recorded every press is the recorder's. Registered only for that long, in
  // the capture phase like the dialog's own listener, which leaves Escape to it (`data-dc-escape-local`).
  const recorderRef = useRef(recorder);
  recorderRef.current = recorder;
  const isRecording = recording !== null;
  useEffect(() => {
    if (!isRecording) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isImeKeyEvent(event)) recorderRef.current.onKeyDown(event);
    };
    const onKeyUp = (event: KeyboardEvent) => recorderRef.current.onKeyUp(event);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [isRecording]);

  const createRows = useMemo(
    () =>
      ALL_PRESETS.filter((preset) => preset.shortcut).map((preset) => ({
        id: `add-${preset.id}`,
        title: `Add ${preset.label}`,
        builtIn: preset.shortcut,
        label: `${preset.label} — ${preset.hint}`,
      })),
    [],
  );

  const rowMatches = (row: Row) =>
    !('desktopOnly' in row && row.desktopOnly && hostKind() !== 'desktop') &&
    (isGestureRow(row)
      ? matches(query, ...row.keys, row.label)
      : isMouseRow(row)
        ? matches(query, row.gesture, row.label)
        : matches(query, keysFor(row.commandId), row.label ?? titleFor(row.commandId)));

  const sectionsToShow = SECTIONS.map((section) => ({ ...section, rows: section.rows.filter(rowMatches) })).filter(
    (section) => section.rows.length > 0,
  );
  const createRowsToShow = createRows.filter((row) => matches(query, shownShortcut(row.id, row.builtIn), row.label));
  const yours = chosenKeys().filter(({ id, chord }) => matches(query, shortcutOfChord(chord), titleOf(id)));
  const nothingMatched = sectionsToShow.length === 0 && createRowsToShow.length === 0 && yours.length === 0;

  return (
    <Modal title="Keyboard shortcuts" width={680} onClose={() => setOpen(false)}>
      <div className="dc-shortcuts">
        <input
          className="dc-shortcuts-search"
          type="search"
          placeholder="Filter shortcuts…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Filter shortcuts"
          autoFocus
        />
        <p className="dc-shortcuts-yours-how">
          {recording ? (
            <strong>{recorderLine(recording)}</strong>
          ) : (
            <>
              Any command can have a key of your own. Click a key here and press the new one, or press <kbd>Tab</kbd> on a command in{' '}
              <kbd>{plainShortcut(`${MOD_SYMBOL} K`)}</kbd>.
            </>
          )}
        </p>
        <span className="dc-sr-only" role="status">
          {recording ? recorderLine(recording) : said}
        </span>
        <div className="dc-shortcuts-grid">
          {yours.length > 0 && (
            <section className="dc-shortcuts-yours">
              <h3>
                Your keys
                <button
                  type="button"
                  className="dc-shortcuts-reset"
                  onClick={() => {
                    if (!resetting) {
                      setResetting(true);
                      return;
                    }
                    resetAllKeys();
                    setResetting(false);
                    setSaid('Every key is back to the built-in one.');
                  }}
                  onBlur={() => setResetting(false)}
                >
                  {resetting ? `Put all ${chosenKeys().length} back?` : 'Reset all'}
                </button>
              </h3>
              <dl>
                {yours.map(({ id }) => {
                  const builtIn = shortcutFor(id);
                  const title = titleOf(id);
                  return (
                    <div key={id}>
                      <dt>
                        <KeyCell id={id} title={title} builtIn={builtIn} recorder={recorder} />
                      </dt>
                      <dd>
                        <span className="dc-shortcuts-yours-title">{title}</span>
                        {builtIn && <span className="dc-shortcuts-was">was {plainShortcut(builtIn)}</span>}
                        <button
                          type="button"
                          className="dc-shortcuts-reset"
                          aria-label={`Reset the key for ${title}`}
                          onClick={() => {
                            resetKey(id);
                            setSaid(`${title} is back to its built-in key.`);
                          }}
                        >
                          Reset
                        </button>
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          )}
          {createRowsToShow.length > 0 && (
            <section>
              <h3>Create</h3>
              <dl>
                {createRowsToShow.map((row) => (
                  <div key={row.id}>
                    <dt>
                      <KeyCell id={row.id} title={row.title} builtIn={row.builtIn} recorder={recorder} />
                    </dt>
                    <dd>{row.label}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {sectionsToShow.map((section) => (
            <section key={section.title}>
              <h3>{section.title}</h3>
              <dl>
                {section.rows.map((row) => {
                  if (isMouseRow(row)) {
                    return (
                      <div key={row.gesture}>
                        <dt className="dc-shortcut-gesture">{row.gesture}</dt>
                        <dd>{row.label}</dd>
                      </div>
                    );
                  }
                  if (isGestureRow(row)) {
                    return (
                      <div key={row.keys.join('+') + row.label}>
                        <dt>
                          <Keycap keys={row.keys} />
                        </dt>
                        <dd>{row.label}</dd>
                      </div>
                    );
                  }
                  const builtIn = shortcutFor(row.commandId);
                  if (!builtIn) return null;
                  const title = titleFor(row.commandId) ?? row.commandId;
                  return (
                    <div key={row.commandId}>
                      <dt>
                        <KeyCell id={row.commandId} title={title} builtIn={builtIn} recorder={recorder} />
                      </dt>
                      <dd>{row.label ?? title}</dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          ))}
          {nothingMatched && <p className="dc-muted dc-shortcuts-empty">No shortcuts match “{query}”.</p>}
        </div>
        <p className="dc-muted dc-shortcuts-foot">
          The longer walkthroughs are in the{' '}
          <a href={PRODUCT.links.docs} target="_blank" rel="noreferrer">
            documentation
          </a>
          .
        </p>
      </div>
    </Modal>
  );
}
