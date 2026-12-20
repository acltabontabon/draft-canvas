import { useCallback, useEffect, useMemo, useRef } from 'react';
import { focusCanvas } from '../../canvas/canvasFocus';
import { usePopoverPresence } from '../../canvas/usePopoverPresence';
import type { Finding, Severity } from '../../checks/finding';
import { navigateToElement, navigateToRoom } from '../../commands/depthNavigation';
import type { CommandContext } from '../../commands/types';
import { ownerAt, viewOf } from '../../depth/tree';
import type { DraftDocument } from '../../document/types';
import { announce } from '../../lib/announce';
import { isImeKeyEvent } from '../../lib/isEditableTarget';
import { count } from '../../lib/plural';
import { hasProposed } from '../../document/proposed';
import { proposedSection } from '../../checks/proposed';
import { checksOf, useChecksReading } from '../../store/checks';
import { fileOf, useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import { Button } from '../common/Button';

/**
 * Checks: what the drawing itself says is unfinished or tangled, across every view, each one a way
 * to the shape or connector it is about.
 *
 * It grows out of the status bar's count, in the same corner as Open points, and like the outage
 * walk it is a view: nothing here is saved, undone, shared or exported, and it changes nothing by
 * itself. A finding is something to look at, not a verdict; the diagram is the person's to change.
 *
 * Only the drawing is read. Whether the evidence a diagram cites still holds is checked against its
 * connected source by **Check now** (`store/sourceCheck.ts`), shown in the Evidence lens.
 */

const EXIT_MS = 140;

/** "Proposed: 2 parts and 1 relation", only the ones there are. */
function proposedWords(parts: number, relations: number): string {
  return `Proposed: ${[parts ? count(parts, 'part') : '', relations ? count(relations, 'relation') : ''].filter(Boolean).join(' and ')},`;
}

/** A word for each severity, so the list never tells them apart by colour alone. */
const SEVERITY_WORD: Record<Severity, string> = { error: 'Problem', warning: 'Worth a look', info: 'Note' };

export function ChecksPanel({ buildCommandContext }: { buildCommandContext: () => CommandContext }) {
  const open = useUiStore((state) => state.checksPanelOpen);
  const presenting = useEditorStore((state) => state.mode === 'present');
  const { mounted, closing } = usePopoverPresence(open && !presenting, EXIT_MS);
  if (!mounted) return null;
  const close = () => {
    useUiStore.getState().setChecksPanelOpen(false);
    focusCanvas();
  };
  return (
    <div
      className="dc-points dc-checks"
      data-mode="panel"
      data-closing={closing || undefined}
      data-dc-keyboard-region=""
      role="complementary"
      aria-label="Checks"
      // A keyboard region stands the editor's own keys down, so the panel answers Escape itself.
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || isImeKeyEvent(event)) return;
        event.stopPropagation();
        close();
      }}
    >
      <div className="dc-points-header">
        <strong className="dc-points-title">Checks</strong>
        <ProposedToggle />
        <Button variant="quiet" icon="close" aria-label="Close checks" onClick={close} />
      </div>
      <ChecksBody buildCommandContext={buildCommandContext} />
    </div>
  );
}

/**
 * Whether the checks read the design with what is proposed. Only there when the diagram proposes
 * something, and off until asked: by default the checks read what exists.
 */
function ProposedToggle() {
  const revision = useEditorStore((state) => state.revision);
  const proposes = useMemo(() => {
    void revision;
    return hasProposed(fileOf(useEditorStore.getState()));
  }, [revision]);
  const withProposed = useChecksReading((state) => state.withProposed);
  if (!proposes) return null;
  return (
    <label className="dc-checks-proposed" title="Read the design as it would be, with what is proposed">
      <input type="checkbox" checked={withProposed} onChange={(event) => useChecksReading.getState().setWithProposed(event.currentTarget.checked)} />
      <span>Include proposed</span>
    </label>
  );
}

/** Where a finding points: the first of its subjects that is a shape or a connector of its view. */
function targetOf(file: DraftDocument, finding: Finding): { kind: 'node' | 'edge'; id: string; path: string[] } | undefined {
  const path = finding.room ?? [];
  const view = viewOf(file, path);
  if (!view) return undefined;
  for (const id of finding.subjects) {
    if (view.nodes.some((node) => node.id === id)) return { kind: 'node', id, path };
    if (view.edges.some((edge) => edge.id === id)) return { kind: 'edge', id, path };
  }
  return undefined;
}

function ChecksBody({ buildCommandContext }: { buildCommandContext: () => CommandContext }) {
  // Read once per edit, never per frame: `checksOf` also keeps its answer across a move or a restyle.
  const revision = useEditorStore((state) => state.revision);
  const withProposed = useChecksReading((state) => state.withProposed);
  const { file, checks, proposed } = useMemo(() => {
    void revision;
    const current = fileOf(useEditorStore.getState());
    return { file: current, checks: checksOf(current, { proposed: withProposed }), proposed: proposedSection(current, { proposed: withProposed }) };
  }, [revision, withProposed]);

  const goTo = useCallback(
    async (finding: Finding) => {
      const current = fileOf(useEditorStore.getState());
      const target = targetOf(current, finding);
      if (target) await navigateToElement(target, buildCommandContext);
      else await navigateToRoom(finding.room ?? []);
    },
    [buildCommandContext],
  );

  const { error, warning, info } = checks.counts;
  const summary =
    checks.findings.length === 0
      ? 'Read from the drawing alone'
      : [error ? count(error, 'problem') : '', warning ? `${warning} worth a look` : '', info ? count(info, 'note') : ''].filter(Boolean).join(' · ');
  // Asked to read with what is proposed, or without it, the answer changes where the person is not
  // looking: it is said once. An edit's own change is seen where it was made, and is not.
  const readFor = useRef(withProposed);
  useEffect(() => {
    if (readFor.current === withProposed) return;
    readFor.current = withProposed;
    announce(checks.findings.length === 0 ? 'Nothing found' : summary);
  }, [withProposed, checks, summary]);
  return (
    <>
      <div className="dc-points-scroll">
        {proposed && (
          <p className="dc-points-empty dc-checks-proposed-note">
            {proposedWords(proposed.parts.length, proposed.relations.length)} {proposed.included ? 'read with what exists.' : 'not read: these checks read what exists.'}
          </p>
        )}
        {checks.findings.length === 0 ? (
          <p className="dc-points-empty">Nothing found. Checks read the drawing as it stands: a queue nothing consumes, parts that call each other in a loop, connectors that lead nowhere.</p>
        ) : (
          <ul className="dc-points-list">
            {checks.findings.map((finding) => {
              const owner = finding.room?.length ? ownerAt(file, finding.room) : undefined;
              const where = owner ? (owner.text?.split('\n')[0]?.trim() || 'another view') : undefined;
              return (
                <li key={finding.id} className="dc-points-row dc-checks-row" data-severity={finding.severity}>
                  <button type="button" className="dc-checks-main" title="Go to it" onClick={() => void goTo(finding)}>
                    <span className="dc-checks-glyph" aria-hidden="true" />
                    <span className="dc-checks-words">
                      <span className="dc-checks-kind">
                        {SEVERITY_WORD[finding.severity]}
                        {where && <span className="dc-points-room">in {where}</span>}
                      </span>
                      <span className="dc-checks-text">{finding.message}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="dc-points-foot">
        <span className="dc-muted dc-points-hint">{summary}</span>
      </div>
    </>
  );
}
