import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { DocumentSource, SourceEvidence } from '../document/types';
import { relativeTime } from '../lib/relativeTime';
import { useCollabStore } from '../store/collabStore';
import { useEditorStore } from '../store/editorStore';
import { sourceEditorReach, sourceEditorState, subscribeSourceEditor } from '../store/sourceEditor';
import { useUiStore } from '../store/uiStore';

/**
 * What a shape or a connector cites, one reference at a time: where it was read, which source that
 * was, how it is known, what it was read at and what read it. A diagram opened on a computer with
 * no connection at all reads the same: everything said here is in the file.
 *
 * What depends on this device (whether the source's folder can be read here, opening a file in an
 * editor, holding the references against the folder) comes from the connected-sources chunk, which
 * is fetched only when the list is unfolded on a reference that names a source the diagram lists.
 * "Check now" is the command line's own check (`checkAnchors`); what it says is shown here and
 * kept nowhere.
 */

type SourcesModule = typeof import('../store/sourcesStore');
type CheckModule = typeof import('../store/sourceCheck');
interface Tools {
  sources: SourcesModule;
  check: CheckModule;
}

const NO_SOURCES: readonly DocumentSource[] = [];

/** `docker-compose.yml:12`. */
const placeOf = (entry: SourceEvidence): string => `${entry.path}${entry.line ? `:${entry.line}` : ''}`;

/** What a reference was read at, in words. Said only of one read from a connected source: nothing is known of the rest. */
function readAt(entry: SourceEvidence): string | undefined {
  if (entry.commit) return `at ${entry.commit.slice(0, 7)}${entry.dirty ? ', with changes not committed' : ''}`;
  return entry.source === undefined ? undefined : 'the folder as it was';
}

/** `open` starts the list shown, for whoever asked for the sources themselves; it is folded otherwise. */
export function SourceEvidenceDetails({ sources, open }: { sources?: readonly SourceEvidence[]; open?: boolean }) {
  // The owner of a live session may keep references to themselves: said once, where they would be.
  const withheld = useCollabStore((state) => state.role === 'guest' && state.status !== 'ended' && !state.sharesSources);
  if (!sources?.length) return withheld ? <p className="dc-source-evidence-note">The owner is not sharing source references.</p> : null;
  return <Listed sources={sources} open={open} />;
}

function Listed({ sources, open }: { sources: readonly SourceEvidence[]; open?: boolean }) {
  const listed = useEditorStore((state) => state.document.sources) ?? NO_SOURCES;
  const [unfolded, setUnfolded] = useState(Boolean(open));
  const [tools, setTools] = useState<Tools | null>(null);
  // The sources these references name that the diagram still lists, in the order first cited.
  const named = useMemo(() => {
    const ids = [...new Set(sources.map((entry) => entry.source).filter((id): id is string => id !== undefined))];
    return ids.map((id) => listed.find((source) => source.id === id)).filter((source): source is DocumentSource => source !== undefined);
  }, [sources, listed]);
  // Opened on the references (`open`) or unfolded by hand: either way they are being looked at.
  const wanted = (unfolded || Boolean(open)) && named.length > 0;

  useEffect(() => {
    if (!wanted || tools) return;
    let live = true;
    // A chunk that cannot be fetched leaves the references as they are: readable, with nothing to do about them.
    void Promise.all([import('../store/sourcesStore'), import('../store/sourceCheck')]).then(
      ([sourcesModule, check]) => live && setTools({ sources: sourcesModule, check }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [wanted, tools]);

  return (
    <details className="dc-source-evidence" open={open || undefined} onToggle={(event) => setUnfolded(event.currentTarget.open)}>
      <summary tabIndex={0}>Source evidence ({sources.length})</summary>
      {wanted && tools ? <Connected sources={sources} listed={listed} named={named} tools={tools} /> : <Entries sources={sources} listed={listed} />}
      {sources.some((entry) => entry.source === undefined) && <p>References supplied by the author; check them against the repository.</p>}
    </details>
  );
}

/** What "Check now" said, and of what: the references, the diagram and the connections it was asked about, and when. */
interface Checked {
  of: readonly SourceEvidence[];
  standings: unknown;
  documentId: string;
  /** By source id: when its references were last held against its folder. */
  at: Readonly<Record<string, number>>;
  results: (string | undefined)[];
}

interface EntriesProps {
  sources: readonly SourceEvidence[];
  listed: readonly DocumentSource[];
  /** By position: what "Check now" found, in words. */
  results?: readonly (string | undefined)[];
  /** The sources whose folder can be read here: a reference of one can be opened in the editor. */
  opens?: ReadonlySet<string>;
}

function Entries({ sources, listed, results, opens }: EntriesProps) {
  return (
    <ol>
      {sources.map((entry, index) => {
        const source = entry.source === undefined ? undefined : listed.find((candidate) => candidate.id === entry.source);
        const at = readAt(entry);
        return (
          <li key={index}>
            <span className="dc-source-evidence-place">
              <code>{placeOf(entry)}</code>
              {entry.symbol && <span>{entry.symbol}</span>}
              {source && opens?.has(source.id) && (
                <button type="button" className="dc-source-evidence-action" onClick={() => void sourceEditorReach()?.open(source.id, entry.path, entry.line)}>
                  Open in editor
                </button>
              )}
            </span>
            <span className="dc-source-evidence-about">
              {source ? (
                <button type="button" className="dc-source-evidence-action" title="Show this source" onClick={() => useUiStore.getState().setSourcesPanelOpen(true, source.id)}>
                  {source.name}
                </button>
              ) : (
                <span>{entry.source === undefined ? 'no source named' : 'a source no longer listed'}</span>
              )}
              <span>{entry.basis === 'observed' ? 'read in source' : 'inferred'}</span>
              {at && <span>{at}</span>}
            </span>
            {entry.explanation && <span>{entry.explanation}</span>}
            {results?.[index] && (
              <span className="dc-source-evidence-result" role="status">
                {results[index]}
              </span>
            )}
            {entry.via && <span className="dc-source-evidence-via">read by {entry.via}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** The same list, with what this device can do about each source the references name. */
function Connected({ sources, listed, named, tools }: { sources: readonly SourceEvidence[]; listed: readonly DocumentSource[]; named: readonly DocumentSource[]; tools: Tools }) {
  const { useSourcesStore, probeSource, reconnectSource, allowSourceAgain } = tools.sources;
  const standings = useSourcesStore((state) => state.standings);
  const editor = useSyncExternalStore(subscribeSourceEditor, sourceEditorState, sourceEditorState);
  const readOnly = useUiStore((state) => Boolean(state.readOnly));
  const documentId = useEditorStore((state) => state.document.metadata.id);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, tick] = useState(0);

  useEffect(() => {
    for (const source of named) void probeSource(source.id);
  }, [named, probeSource]);

  // An answer is about one moment: these references, this diagram, and the connections as they
  // stood. When any of the three is no longer what was checked, the answer is not shown, so an old
  // one never sits beside a new state.
  const current = checked !== null && checked.of === sources && checked.standings === standings && checked.documentId === documentId ? checked : null;
  const results = current?.results;
  // "checked just now" ages while it is on screen.
  useEffect(() => {
    if (!current) return;
    const timer = setInterval(() => tick((count) => count + 1), 30_000);
    return () => clearInterval(timer);
  }, [current]);
  const opens = useMemo(() => new Set(editor === 'open' ? named.filter((source) => standings[source.id] === 'connected').map((source) => source.id) : []), [editor, named, standings]);

  const check = async (sourceId: string) => {
    setBusy(sourceId);
    try {
      const answer = await tools.check.checkReferences(sourceId, sources);
      if (!answer.ok) return void probeSource(sourceId);
      const words = answer.results.map((result) => (result ? tools.check.checkWords(result) : undefined));
      // As the connections stand once the check is done; beside what an earlier check said of
      // another source's references, while that still holds.
      const now = useSourcesStore.getState().standings;
      setChecked((before) => {
        const held = before !== null && before.of === sources && before.standings === now && before.documentId === documentId ? before : null;
        return { of: sources, standings: now, documentId, at: { ...held?.at, [sourceId]: Date.now() }, results: sources.map((_, index) => words[index] ?? held?.results[index]) };
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Entries sources={sources} listed={listed} results={results} opens={opens} />
      {named.map((source) => {
        const standing = standings[source.id];
        if (standing === undefined) return null;
        const connected = standing === 'connected';
        return (
          <p key={source.id} className="dc-source-evidence-standing">
            <span>
              {named.length > 1 ? `${source.name}: ` : ''}
              {connected ? 'Connected on this device' : standing === 'permission' ? 'This browser needs you to allow reading the folder again' : 'Not connected on this device'}
            </span>
            {connected && (
              <button type="button" className="dc-source-evidence-action" disabled={busy !== null} onClick={() => void check(source.id)}>
                Check now
              </button>
            )}
            {connected && current?.at[source.id] !== undefined && <span className="dc-source-evidence-when">checked {relativeTime(current.at[source.id]!)}</span>}
            {connected && editor === 'choose' && (
              <button type="button" className="dc-source-evidence-action" onClick={() => sourceEditorReach()?.choose()}>
                Choose an editor…
              </button>
            )}
            {!readOnly && (standing === 'not-connected' || standing === 'unreachable') && (
              <button type="button" className="dc-source-evidence-action" onClick={() => void reconnectSource(source.id).then(() => probeSource(source.id))}>
                Connect…
              </button>
            )}
            {!readOnly && standing === 'permission' && (
              <button type="button" className="dc-source-evidence-action" onClick={() => void allowSourceAgain(source.id)}>
                Allow
              </button>
            )}
          </p>
        );
      })}
    </>
  );
}
