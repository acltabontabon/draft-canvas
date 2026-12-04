import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { focusCanvas } from '../../../canvas/canvasFocus';
import { usePopoverPresence } from '../../../canvas/usePopoverPresence';
import type { CommandContext } from '../../../commands/types';
import type { Snapshot } from '../../../discovery/contract';
import type { DocumentSource, DraftNode } from '../../../document/types';
import { downloadBlob } from '../../../export/download';
import { fileNameFor } from '../../../export/project';
import { openLink } from '../../../host/openLink';
import { announce } from '../../../lib/announce';
import { isImeKeyEvent } from '../../../lib/isEditableTarget';
import { PRODUCT } from '../../../product';
import { MAX_SNAPSHOT_BYTES } from '../../../sources/storage';
import { useCollabStore } from '../../../store/collabStore';
import { fileOf, useEditorStore } from '../../../store/editorStore';
import {
  allowSourceAgain,
  canConnectFolders,
  cancelDiscovery,
  connectFolder,
  exportLatestSnapshot,
  forgetSource,
  importSnapshotAsSource,
  importSnapshotText,
  loadSource,
  probeSource,
  reconnectSource,
  renameSource,
  runDiscovery,
  setSourceScope,
  useSourcesStore,
  type SourceRun,
  type SourceStanding,
} from '../../../store/sourcesStore';
import { useUiStore } from '../../../store/uiStore';
import { useLivingStore } from '../../../store/livingStore';
import { openEvidenceLens } from '../../../store/living/lens';
import { livingOff } from '../../../store/living/watching';
import { Button } from '../../common/Button';
import { MenuButton } from '../history/MenuButton';
import { AcrossSection } from './AcrossSection';
import { attachToShape, previewAdd } from './actions';
import { useShowBesidePanel } from './showBeside';
import { FactGroups } from './FactRows';
import { coverageOf, coverageSentences, differenceParts, foldersOf, mayBe, mayGoInside, readLine, referencesNaming, rowsOf, selectable, selectionFor, shapeName, type Difference, type SourceRows } from './model';

/**
 * Sources: what a diagram is connected to on this device, what was read from each, and the way to
 * bring some of it into the drawing.
 *
 * It grows out of the status bar's count, in the corner Checks and Open points share, and like them
 * it is a view: nothing here is saved, undone, shared or exported. Reading a source changes nothing
 * in the diagram. What was found is listed with how it is known (`found in source`, `inferred`) and
 * what was not read is said to be not read; nothing is rated, and nothing is ticked for the person.
 * Adding is theirs to ask for, and is shown on the canvas before it is written (`SourcePreviewBar`).
 *
 * The panel and everything it imports is one chunk, loaded the first time it is opened: a diagram
 * that never connects a source never loads it.
 */

const EXIT_MS = 140;

/** Where the guide says how a snapshot is made from the command line. */
const GUIDE = `${PRODUCT.links.docs}connected-sources/`;
const GUIDE_SNAPSHOT = `${GUIDE}#bring-in-a-snapshot`;

const NO_SOURCES: readonly DocumentSource[] = [];

export function SourcesPanel({ buildCommandContext }: { buildCommandContext: () => CommandContext }) {
  const open = useUiStore((state) => state.sourcesPanelOpen);
  const presenting = useEditorStore((state) => state.mode === 'present');
  // While a preview of what would be added is on the canvas, the panel steps aside: it is still
  // open and still holds what was ticked, and comes back as it was on Add or Cancel.
  const previewing = useUiStore((state) => state.sourcePreview !== null);
  const lensOffered = useEditorStore((state) => ((state.outer ?? state.document).sources?.length ?? 0) > 0) && !livingOff();
  const { mounted, closing } = usePopoverPresence(open && !presenting, EXIT_MS);
  if (!mounted) return null;
  const close = () => {
    useUiStore.getState().setSourcesPanelOpen(false);
    focusCanvas();
  };
  return (
    <div
      className="dc-points dc-sources"
      data-mode="panel"
      data-closing={closing || undefined}
      data-dc-keyboard-region=""
      hidden={previewing}
      role="complementary"
      aria-label="Sources"
      // A keyboard region stands the editor's own keys down, so the panel answers Escape itself.
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || isImeKeyEvent(event)) return;
        event.stopPropagation();
        close();
      }}
    >
      <div className="dc-points-header">
        <strong className="dc-points-title">Sources</strong>
        {lensOffered && (
          <Button variant="quiet" title="Show on the canvas what every shape cites, and how it stands in what was last read" onClick={() => void openEvidenceLens()}>
            Evidence lens
          </Button>
        )}
        <Button variant="quiet" icon="close" aria-label="Close sources" onClick={close} />
      </div>
      <SourcesBody buildCommandContext={buildCommandContext} />
    </div>
  );
}

/** A snapshot file the person picked, as text: bounded before it is read. */
async function textOf(file: File): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  if (file.size > MAX_SNAPSHOT_BYTES) return { ok: false, error: 'The snapshot is too large.' };
  try {
    return { ok: true, text: await file.text() };
  } catch {
    return { ok: false, error: 'That file could not be read.' };
  }
}

/** A hidden file input and the way to open it: one snapshot file at a time, handed over as text. */
function useSnapshotPicker(onText: (text: string) => void, onError: (error: string) => void): { input: ReactNode; pick: () => void } {
  const ref = useRef<HTMLInputElement>(null);
  const input = (
    <input
      ref={ref}
      type="file"
      accept=".json,application/json"
      hidden
      aria-hidden="true"
      tabIndex={-1}
      onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        void textOf(file).then((read) => (read.ok ? onText(read.text) : onError(read.error)));
      }}
    />
  );
  return { input, pick: () => ref.current?.click() };
}

interface Chosen {
  sourceId: string;
  ids: ReadonlySet<string>;
}

function SourcesBody({ buildCommandContext }: { buildCommandContext: () => CommandContext }) {
  // The list by identity: root-only, carried into every view, and the same array until it changes.
  const sources = useEditorStore((state) => state.document.sources) ?? NO_SOURCES;
  const focus = useUiStore((state) => state.sourcesPanelFocus);
  // In someone else's live session the list of sources is the owner's: nothing here can change it.
  const guest = useCollabStore((state) => state.role === 'guest' && state.status !== 'ended');
  const readOnly = useUiStore((state) => Boolean(state.readOnly)) || guest;
  const [connecting, setConnecting] = useState(false);
  const [note, setNote] = useState('');
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [rowsBySource, setRowsBySource] = useState<Readonly<Record<string, { rows: SourceRows; snapshot: Snapshot }>>>({});
  const showConnect = sources.length === 0 || connecting || focus === 'connect';
  const folders = canConnectFolders();
  useEffect(() => {
    if (note) announce(note);
  }, [note]);

  // What this device keeps for each source, and whether its folder can be read here: asked when
  // the panel opens and when the list changes, never while the panel is closed.
  useEffect(() => {
    for (const source of sources) {
      void loadSource(source.id);
      void probeSource(source.id);
    }
  }, [sources]);

  const connect = async () => {
    setNote('');
    let made: Awaited<ReturnType<typeof connectFolder>>;
    try {
      made = await connectFolder();
    } catch (error) {
      // The shell refuses some folders (a whole disk, the home folder, a folder of settings) and
      // says why: a refusal that is not shown looks like a dialog that did nothing.
      return setNote(refusalOf(error, 'That folder could not be connected.'));
    }
    if (!made) return;
    setConnecting(false);
    useUiStore.getState().setSourcesPanelOpen(true, made.id);
    void probeSource(made.id);
  };
  const imported = async (text: string) => {
    const result = await importSnapshotAsSource(text);
    if (!result.ok) return setNote(result.error);
    setNote('');
    setConnecting(false);
    useUiStore.getState().setSourcesPanelOpen(true, result.sourceId);
  };
  const picker = useSnapshotPicker((text) => void imported(text), setNote);

  // What was ticked is let go once it has gone in: an undo afterwards starts from nothing ticked.
  // A preview that is cancelled keeps it, so the same choice can be looked at again.
  useEffect(
    () =>
      useUiStore.subscribe((state, before) => {
        if (before.sourcePreview?.committing && !state.sourcePreview) setChosen(null);
      }),
    [],
  );

  const report = useCallback((sourceId: string, rows: SourceRows | null, snapshot?: Snapshot) => {
    setRowsBySource((known) => {
      if (!rows || !snapshot) {
        if (!(sourceId in known)) return known;
        const { [sourceId]: _gone, ...rest } = known;
        return rest;
      }
      return known[sourceId]?.rows === rows ? known : { ...known, [sourceId]: { rows, snapshot } };
    });
  }, []);

  // What is ticked, held to what can still be ticked: a row that was drawn since is no longer a choice.
  const held = chosen ? rowsBySource[chosen.sourceId] : undefined;
  const picked = useMemo(() => (chosen && held ? held.rows.rows.filter((row) => chosen.ids.has(row.id) && selectable(held.rows, row)) : []), [chosen, held]);
  const source = chosen ? sources.find((entry) => entry.id === chosen.sourceId) : undefined;

  return (
    <>
      <div className="dc-points-scroll dc-sources-scroll">
        {sources.length >= 2 && <AcrossSection sources={sources} readOnly={readOnly} />}
        {sources.map((entry) => (
          <SourceBlock
            key={entry.id}
            source={entry}
            focused={focus === entry.id}
            readOnly={readOnly}
            folders={folders}
            chosen={chosen?.sourceId === entry.id ? chosen.ids : EMPTY_IDS}
            onChoose={(ids) => setChosen(ids.size > 0 ? { sourceId: entry.id, ids } : null)}
            onRows={report}
            buildCommandContext={buildCommandContext}
          />
        ))}
        {showConnect ? (
          <div className="dc-sources-connect" data-first={sources.length === 0 || undefined}>
            <p className="dc-points-empty">
              Connect a folder of source on this computer, and Draft Canvas reads what it holds: applications, stores, brokers and the parts inside them. Nothing is run, built or sent anywhere, and
              nothing is added to the diagram unless you add it.
            </p>
            {guest && <p className="dc-points-empty">In a live session, the diagram’s sources are its owner’s to connect.</p>}
            {!guest && !folders && <p className="dc-points-empty">This browser cannot read a folder. Bring in a snapshot made with the command line.</p>}
            <div className="dc-sources-actions">
              {folders && (
                <Button variant="solid" disabled={readOnly} onClick={() => void connect()}>
                  Connect a folder…
                </Button>
              )}
              <Button variant={folders ? 'quiet' : 'solid'} disabled={readOnly} onClick={picker.pick}>
                Import a snapshot…
              </Button>
              <a className="dc-sources-link" href={folders ? GUIDE : GUIDE_SNAPSHOT} target="_blank" rel="noreferrer" onClick={(event) => (event.preventDefault(), openLink(folders ? GUIDE : GUIDE_SNAPSHOT))}>
                How this works
              </a>
            </div>
            {note && <p className="dc-sources-note">{note}</p>}
          </div>
        ) : (
          !readOnly && (
            <button type="button" className="dc-sources-more" onClick={() => setConnecting(true)}>
              Connect another source…
            </button>
          )
        )}
        {picker.input}
      </div>
      {source && held && picked.length > 0 && (
        <SelectionFoot source={source} snapshot={held.snapshot} rows={held.rows} picked={picked} ids={chosen!.ids} onSettled={() => setChosen(null)} />
      )}
    </>
  );
}

const EMPTY_IDS: ReadonlySet<string> = new Set();

/**
 * What can be done with the ticked rows, at the foot of the panel and only while something is
 * ticked. `This is ‹shape›` and `Add inside ‹shape›` are offered only when the canvas's own
 * selection makes them a plain thing to say: one fact and one shape it could be, or parts of one
 * thing and one shape that can hold a view of its own.
 */
function SelectionFoot({ source, snapshot, rows, picked, ids, onSettled }: { source: DocumentSource; snapshot: Snapshot; rows: SourceRows; picked: SourceRows['rows']; ids: ReadonlySet<string>; onSettled: () => void }) {
  // Only while something is ticked: the canvas's selection is no business of a closed foot.
  const shape = useEditorStore((state): DraftNode | null => {
    if (state.selection.nodes.length !== 1 || state.selection.edges.length > 0) return null;
    return state.document.nodes.find((node) => node.id === state.selection.nodes[0]) ?? null;
  });
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState('');
  const showBeside = useShowBesidePanel();
  const one = picked.length === 1 ? picked[0]! : undefined;
  const same = one && shape && mayBe(one.fact, shape) ? shape : null;
  const inside = shape && mayGoInside(picked, shape) ? shape : null;

  const run = async (work: () => Promise<{ ok: boolean; why?: string; settled?: boolean }>) => {
    if (busy) return;
    setBusy(true);
    setWhy('');
    try {
      const done = await work();
      if (!done.ok) setWhy(done.why ?? '');
      else if (done.settled) onSettled();
    } finally {
      setBusy(false);
    }
  };
  const add = (into?: DraftNode) =>
    run(async () => {
      // Shown, not settled: what was ticked stays ticked until the preview is added, so one that is
      // cancelled comes back to the same choice.
      const shown = await previewAdd(source.id, source.name, selectionFor(snapshot, rows, ids, useEditorStore.getState().path), into);
      return shown.shown ? { ok: true } : { ok: false, why: shown.why };
    });

  return (
    <div className="dc-points-foot dc-sources-foot" role="group" aria-label="What was chosen">
      <span className="dc-muted dc-points-hint" role="status">
        {why || `${picked.length} chosen`}
      </span>
      <span className="dc-sources-foot-actions">
        {same && one && (
          <Button variant="quiet" disabled={busy} title={`Add the references of ${one.fact.name} to ${shapeName(same)}. Nothing else is added.`} onClick={() => void run(async () => {
              const attached = await attachToShape(source.id, one.fact.id, same);
              // The shape it went on is the thing to look at: not left under this panel.
              if (attached.ok) void showBeside([same.id], { onlyIfCovered: true });
              return { ...attached, settled: true };
            })}>
            <span className="dc-sources-clip">This is {shapeName(same)}</span>
          </Button>
        )}
        {inside && (
          <Button variant="quiet" disabled={busy} title={`Show what would be added inside ${shapeName(inside)}`} onClick={() => void add(inside)}>
            <span className="dc-sources-clip">Add inside {shapeName(inside)}</span>
          </Button>
        )}
        <Button variant="solid" disabled={busy} aria-busy={busy || undefined} title="Show what would be added, before anything is" onClick={() => void add()}>
          Add to the diagram
        </Button>
      </span>
    </div>
  );
}

const STANDING_WORDS: Readonly<Record<SourceStanding, string>> = {
  connected: 'Connected on this device',
  'not-connected': 'Not connected on this device',
  unreachable: 'Not connected on this device. The folder is not where it was.',
  permission: 'This browser needs you to allow reading the folder again.',
  'no-reach': 'This browser cannot read a folder. Bring in a snapshot made with the command line.',
};

type Form = null | 'scope' | 'remove' | 'disconnect';

function SourceBlock({
  source,
  focused,
  readOnly,
  folders,
  chosen,
  onChoose,
  onRows,
  buildCommandContext,
}: {
  source: DocumentSource;
  focused: boolean;
  readOnly: boolean;
  folders: boolean;
  chosen: ReadonlySet<string>;
  onChoose: (ids: ReadonlySet<string>) => void;
  onRows: (sourceId: string, rows: SourceRows | null, snapshot?: Snapshot) => void;
  buildCommandContext: () => CommandContext;
}) {
  const held = useSourcesStore((state) => state.snapshots[source.id]);
  const record = useSourcesStore((state) => state.records[source.id]);
  const standing = useSourcesStore((state) => state.standings[source.id]);
  const run = useSourcesStore((state): SourceRun | null => ('sourceId' in state.run && state.run.sourceId === source.id ? state.run : null));
  const anyRunning = useSourcesStore((state) => state.run.phase === 'listing' || state.run.phase === 'reading');
  // Which shapes already draw a fact is read from the file, once per edit and never per frame.
  const revision = useEditorStore((state) => state.revision);
  const [note, setNote] = useState('');
  const [hint, setHint] = useState(false);
  const [form, setForm] = useState<Form>(null);
  const [filter, setFilter] = useState<Difference | null>(null);
  const block = useRef<HTMLElement>(null);
  const headingId = useId();

  const latest = held?.latest;
  const rows = useMemo(() => {
    void revision;
    return latest ? rowsOf(fileOf(useEditorStore.getState()), source.id, latest, held?.previous) : null;
  }, [latest, held?.previous, source.id, revision]);
  useEffect(() => {
    onRows(source.id, rows, latest);
  }, [onRows, source.id, rows, latest]);
  useEffect(() => () => onRows(source.id, null), [onRows, source.id]);
  // Opened on this source (from a reference's name, or just connected): brought into view, once.
  useEffect(() => {
    if (focused) block.current?.scrollIntoView?.({ block: 'nearest' });
  }, [focused]);

  // How a read goes is said through the app's one voice (`lib/announce.ts`), once at each turn: a
  // status line that appears with its words is often not read at all, and the count of files read
  // would be read file by file.
  const phase = run?.phase;
  useEffect(() => {
    if (!run) return;
    if (run.phase === 'listing') announce(`Reading ${source.name}`);
    else if (run.phase === 'done') announce(`${source.name}: ${readLine(latest)}${run.kept ? '' : '. This read could not be kept on this device.'}`);
    else if (run.phase === 'cancelled') announce(run.partial ? 'Stopped. What was reached is shown; it is not kept.' : 'Stopped. Nothing was reached.');
    else if (run.phase === 'failed') announce(run.reason, { assertive: true });
    // Once a turn: the run's own updates (a file count) are not news.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);
  useEffect(() => {
    if (note) announce(note);
  }, [note]);
  useEffect(() => {
    if (hint) announce('This folder does not hold the revision it was last read at.');
  }, [hint]);

  const partial = run?.phase === 'cancelled' ? held?.partial : undefined;
  const partialRows = useMemo(() => (partial ? rowsOf(fileOf(useEditorStore.getState()), source.id, partial) : null), [partial, source.id]);
  const coverage = useMemo(() => (latest ? coverageOf(latest) : null), [latest]);
  const parts = rows ? differenceParts(rows.differences) : [];
  const reading = run?.phase === 'listing' || run?.phase === 'reading';
  const connected = standing === 'connected';

  const read = async () => {
    setNote('');
    setFilter(null);
    await runDiscovery(source.id);
    void probeSource(source.id);
  };
  const reconnect = async () => {
    setNote('');
    let picked: Awaited<ReturnType<typeof reconnectSource>>;
    try {
      picked = await reconnectSource(source.id);
    } catch (error) {
      return setNote(refusalOf(error, 'That folder could not be connected.'));
    }
    if (!picked) return;
    // Said only when the folder is known not to hold it; `unknown` says nothing.
    setHint(picked.commit === 'absent');
    void probeSource(source.id);
  };
  const importText = async (text: string) => {
    const result = await importSnapshotText(source.id, text);
    setNote(result.ok ? '' : result.error);
  };
  const picker = useSnapshotPicker((text) => void importText(text), setNote);
  const exportLast = async () => {
    const bytes = exportLatestSnapshot(source.id);
    if (!bytes) return setNote('There is nothing read from this source to export yet.');
    try {
      await downloadBlob(new Blob([bytes.slice().buffer], { type: 'application/json' }), fileNameFor(source.name, '.discovery.json'));
    } catch (error) {
      // A Save dialog that was closed is no failure.
      if (!(error instanceof DOMException && error.name === 'AbortError')) setNote('The snapshot could not be saved.');
    }
  };

  const menu = () => [
    ...(connected ? [{ id: 'scope', label: 'Change what is read…', onSelect: () => setForm('scope') }] : []),
    ...(latest ? [{ id: 'export', label: 'Export the last snapshot…', onSelect: () => void exportLast() }] : []),
    { id: 'import', label: 'Import a snapshot…', onSelect: picker.pick },
    ...(standing !== undefined && standing !== 'no-reach' && standing !== 'not-connected'
      ? [{ id: 'disconnect', label: 'Disconnect from this device…', onSelect: () => setForm('disconnect') }]
      : []),
    { id: 'remove', label: 'Remove from this diagram…', onSelect: () => setForm('remove') },
  ];

  return (
    <section ref={block} className="dc-sources-block" aria-labelledby={headingId} data-focused={focused || undefined}>
      <div className="dc-sources-head">
        <SourceName id={headingId} source={source} readOnly={readOnly} />
        {!readOnly && <MenuButton icon="more" label={`More for ${source.name}`} items={menu} placement="below" />}
      </div>

      <p className="dc-sources-line">
        <span>{standing ? STANDING_WORDS[standing] : ' '}</span>
        {!readOnly && (standing === 'not-connected' || standing === 'unreachable') && folders && (
          <button type="button" className="dc-sources-inline" onClick={() => void reconnect()}>
            Connect…
          </button>
        )}
        {!readOnly && standing === 'permission' && (
          <button type="button" className="dc-sources-inline" onClick={() => void allowSourceAgain(source.id)}>
            Allow
          </button>
        )}
        {!readOnly && standing === 'no-reach' && (
          <>
            <button type="button" className="dc-sources-inline" onClick={picker.pick}>
              Import a snapshot…
            </button>
            <a className="dc-sources-inline" href={GUIDE_SNAPSHOT} target="_blank" rel="noreferrer" onClick={(event) => (event.preventDefault(), openLink(GUIDE_SNAPSHOT))}>
              How to make one
            </a>
          </>
        )}
      </p>
      {hint && (
        <p className="dc-sources-line">
          <span>This folder does not hold the revision it was last read at.</span>
          <button type="button" className="dc-sources-inline" onClick={() => setHint(false)}>
            Continue
          </button>
          <button type="button" className="dc-sources-inline" onClick={() => void reconnect()}>
            Pick another…
          </button>
        </p>
      )}

      {reading ? (
        <p className="dc-sources-line">
          <span>{run?.phase === 'reading' ? `Reading ${run.read} of ${run.of} ${run.of === 1 ? 'file' : 'files'}` : 'Listing files'}</span>
          <button type="button" className="dc-sources-inline" onClick={cancelDiscovery}>
            Cancel
          </button>
        </p>
      ) : (
        <p className="dc-sources-line">
          <span>
            {readLine(latest)}
            {record?.scope ? `, in ${record.scope}` : ''}
          </span>
          {!readOnly && connected && (
            <button type="button" className="dc-sources-inline" disabled={anyRunning} onClick={() => void read()}>
              {latest ? 'Read again' : 'Read'}
            </button>
          )}
        </p>
      )}
      {run?.phase === 'cancelled' && (
        <p className="dc-sources-line">
          {run.partial ? 'Stopped. What was reached is shown below; it is not kept.' : 'Stopped. Nothing was reached.'}
        </p>
      )}
      {run?.phase === 'failed' && (
        <p className="dc-sources-line">
          <span>{run.reason}</span>
          {!readOnly && connected && (
            <button type="button" className="dc-sources-inline" disabled={anyRunning} onClick={() => void read()}>
              Try again
            </button>
          )}
        </p>
      )}
      {run?.phase === 'done' && !run.kept && (
        <p className="dc-sources-line">
          This read could not be kept on this device. It is shown until the diagram is closed.
        </p>
      )}
      {note && <p className="dc-sources-note">{note}</p>}
      <LivingLine sourceId={source.id} readOnly={readOnly} />

      {/* The file input the menu's and the line's "Import a snapshot…" open: without it there was nothing for them to open. */}
      {picker.input}
      {form === 'scope' && <ScopeForm source={source} current={record?.scope ?? ''} folders={foldersOf(latest)} onDone={(said) => (setForm(null), setNote(said))} />}
      {form === 'remove' && <RemoveForm source={source} onDone={() => setForm(null)} />}
      {form === 'disconnect' && <DisconnectForm source={source} onDone={() => setForm(null)} />}

      {partialRows ? (
        <FactGroups sourceId={source.id} rows={partialRows} filter={null} chosen={EMPTY_IDS} connected={false} buildCommandContext={buildCommandContext} />
      ) : (
        rows && (
          <>
            {parts.length > 0 && (
              <p className="dc-sources-line dc-sources-since">
                <span>Since the last read:</span>
                {parts.map((part, index) => (
                  <Fragment key={part.difference}>
                    {index > 0 && <span aria-hidden="true">·</span>}
                    <button type="button" className="dc-sources-inline" aria-pressed={filter === part.difference} onClick={() => setFilter(filter === part.difference ? null : part.difference)}>
                      {part.label}
                    </button>
                  </Fragment>
                ))}
              </p>
            )}
            {rows.readerChanged && <p className="dc-sources-line">Read by a newer version of the reader: some differences may come from that.</p>}
            {rows.rows.length === 0 ? (
              <p className="dc-sources-line">Nothing was found in what was read.</p>
            ) : (
              <FactGroups sourceId={source.id} rows={rows} filter={filter} chosen={chosen} onChoose={readOnly ? undefined : onChoose} connected={connected} buildCommandContext={buildCommandContext} />
            )}
            {coverage && (
              <details className="dc-sources-coverage">
                <summary>{coverageSentences(coverage).join(' ')}</summary>
                {coverage.files.length > 0 && (
                  <ul>
                    {coverage.files.slice(0, COVERAGE_SHOWN).map((file) => (
                      <li key={`${file.path}\u0000${file.words}`}>
                        <code>{file.path}</code> <span>{file.words}</span>
                        {file.reason && <span className="dc-sources-reason">{file.reason}</span>}
                      </li>
                    ))}
                    {coverage.files.length > COVERAGE_SHOWN && <li>and {coverage.files.length - COVERAGE_SHOWN} more</li>}
                  </ul>
                )}
              </details>
            )}
            <LeftOut source={source} latest={latest} readOnly={readOnly} />
          </>
        )
      )}
    </section>
  );
}

/**
 * What the person said does not belong on this diagram ("Not relevant here"), by the name the latest
 * reading has for it: written in the diagram, so it is the same for whoever has the file, and each
 * can be brought back to be offered again where it is relevant.
 */
function LeftOut({ source, latest, readOnly }: { source: DocumentSource; latest: Snapshot | undefined; readOnly: boolean }) {
  const ids = source.leftOut ?? [];
  const names = useMemo(() => {
    const byId = new Map<string, string>();
    for (const fact of latest?.facts ?? []) byId.set(fact.id, fact.name);
    for (const link of latest?.links ?? []) byId.set(link.id, `${byId.get(link.from) ?? 'something'} ${link.kind} ${typeof link.to === 'string' ? (byId.get(link.to) ?? 'something') : link.to.unresolved}`);
    return byId;
  }, [latest]);
  if (ids.length === 0) return null;
  return (
    <details className="dc-sources-coverage">
      <summary>
        Left out of this diagram: {ids.length} {ids.length === 1 ? 'thing' : 'things'}
      </summary>
      <ul>
        {ids.map((id) => (
          <li key={id}>
            <span>{names.get(id) ?? 'Not in the latest reading'}</span>{' '}
            {!readOnly && (
              <Button variant="quiet" onClick={() => void import('../../../store/living/actions').then((actions) => actions.bringBack(source.id, id))}>
                Bring back
              </Button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * What Living Architecture says of the source as a whole, when there is something to say: another
 * branch that is not compared (and the way to compare it), a repository part way through a
 * checkout, a baseline carried from another branch. Nothing for a source that reads as it should.
 */
function LivingLine({ sourceId, readOnly }: { sourceId: string; readOnly: boolean }) {
  const standing = useLivingStore((state) => state.bySource[sourceId]?.standing);
  const said = useLivingStore((state) => state.bySource[sourceId]?.drift?.notes[0]);
  if (!said || (standing !== 'other' && standing !== 'busy' && standing !== 'carried')) return null;
  return (
    <p className="dc-sources-line">
      <span>{said}</span>
      {standing === 'other' && !readOnly && (
        <button type="button" className="dc-sources-inline" onClick={() => void import('../../../store/living/actions').then((actions) => actions.compareOnThisBranch(sourceId))}>
          Compare on this branch
        </button>
      )}
    </p>
  );
}

/** How many unread files the list behind the sentence names before it says how many are left. */
const COVERAGE_SHOWN = 200;

/** A source's name, changed in place: it is the person's word for it, and nothing is read from the source for it. */
function SourceName({ id, source, readOnly }: { id: string; source: DocumentSource; readOnly: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const next = draft?.trim();
    setDraft(null);
    if (next && next !== source.name) renameSource(source.id, next);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isImeKeyEvent(event)) return;
    if (event.key === 'Enter') event.currentTarget.blur();
    else if (event.key === 'Escape' && draft !== null) {
      // Escape puts the name back; the panel stays open.
      event.stopPropagation();
      setDraft(null);
    }
  };
  return (
    <h3 id={id} className="dc-sources-name">
      {readOnly ? (
        source.name
      ) : (
        <input
          className="dc-sources-name-input"
          aria-label="Source name"
          dir="auto"
          value={draft ?? source.name}
          maxLength={80}
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={onKeyDown}
        />
      )}
    </h3>
  );
}

/** The folder inside the source to keep to: a path typed by hand, completed from the folders the last read saw. */
function ScopeForm({ source, current, folders, onDone }: { source: DocumentSource; current: string; folders: readonly string[]; onDone: (said: string) => void }) {
  const [value, setValue] = useState(current);
  const [refused, setRefused] = useState(false);
  const listId = useId();
  const fieldId = useId();
  const save = async () => {
    const scope = value.trim().replace(/^\/+|\/+$/g, '');
    if (await setSourceScope(source.id, scope)) onDone(scope ? `The next read keeps to ${scope}.` : 'The next read takes all of it.');
    else setRefused(true);
  };
  return (
    <form
      className="dc-sources-form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label htmlFor={fieldId}>Folder to read</label>
      <input id={fieldId} className="dc-inspector-control" list={listId} value={value} autoFocus spellCheck={false} placeholder="All of it" onChange={(event) => (setValue(event.target.value), setRefused(false))} />
      <datalist id={listId}>
        {folders.map((folder) => (
          <option key={folder} value={folder} />
        ))}
      </datalist>
      {refused && <p role="alert">That is not a folder in this source.</p>}
      <span className="dc-sources-actions">
        <Button type="submit" variant="solid">
          Use this folder
        </Button>
        <Button variant="quiet" onClick={() => onDone('')}>
          Cancel
        </Button>
      </span>
    </form>
  );
}

/** Taking a source off the diagram's list. Says what stays: every reference that names it, readable as before. */
function RemoveForm({ source, onDone }: { source: DocumentSource; onDone: () => void }) {
  const naming = useMemo(() => referencesNaming(fileOf(useEditorStore.getState()), source.id), [source.id]);
  return (
    <div className="dc-sources-form" role="group" aria-label={`Remove ${source.name} from this diagram`}>
      <p>
        {naming === 0 ? 'No reference names this source.' : `${naming} ${naming === 1 ? 'reference names' : 'references name'} this source. ${naming === 1 ? 'It stays' : 'They stay'} in the diagram and can still be read.`} What this
        device kept for it is let go.
      </p>
      <span className="dc-sources-actions">
        <Button variant="solid" autoFocus onClick={() => void forgetSource(source.id, { removeEntry: true }).then(onDone)}>
          Remove
        </Button>
        <Button variant="quiet" onClick={onDone}>
          Cancel
        </Button>
      </span>
    </div>
  );
}

/** Letting go of a source on this device. Says what goes (the folder, and what was read from it) and what stays, before anything does. */
function DisconnectForm({ source, onDone }: { source: DocumentSource; onDone: () => void }) {
  return (
    <div className="dc-sources-form" role="group" aria-label={`Disconnect ${source.name} from this device`}>
      <p>This device lets go of the folder and of what it read from it. The diagram keeps its references.</p>
      <span className="dc-sources-actions">
        <Button
          variant="solid"
          autoFocus
          onClick={() =>
            void forgetSource(source.id)
              .then(() => probeSource(source.id))
              .then(onDone)
          }
        >
          Disconnect
        </Button>
        <Button variant="quiet" onClick={onDone}>
          Cancel
        </Button>
      </span>
    </div>
  );
}

/** What the shell said when it refused, which is already worded for a person; else `fallback`. */
function refusalOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.name === 'DesktopError' && error.message ? error.message : fallback;
}
