import { useEffect, useState } from 'react';
import { count } from '../../lib/plural';
import { parseVersion } from '../../lib/semver';
import { PRODUCT } from '../../product';
import { EDITIONS } from '../../releases/editions';
import { markWelcomed, readWelcomedMajor, shouldWelcome, type WelcomeEvidence } from '../../releases/majorWelcome';
import { releaseSeenBeforeThisRun, workspaceBeforeThisRun } from '../../releases/seen';
import type { DraftRepository } from '../../storage';
import { readProfiles } from '../../storage/styleProfiles';
import { useUiStore } from '../../store/uiStore';
import { Button } from '../common/Button';
import './preview-intro.css';

/**
 * Whether to welcome this device to a new major version, and what can be said, from the cheapest
 * evidence there is: what the device remembered before this run, the Library's own list and counts
 * the stores keep. Nothing is loaded or migrated to decide.
 */
function useMajorWelcome(input: {
  /** Something an earlier build left on this device (diagrams listed, or desktop's own evidence). */
  earlierWorkspace: () => Promise<boolean>;
  evidence: () => Promise<Omit<WelcomeEvidence, 'styles'>>;
}): { evidence: WelcomeEvidence; dismiss: () => void } | null {
  const [state, setState] = useState<WelcomeEvidence | null>(null);
  const [done, setDone] = useState(false);
  const { earlierWorkspace, evidence } = input;
  useEffect(() => {
    let live = true;
    void (async () => {
      const previous = releaseSeenBeforeThisRun();
      const welcomedMajor = readWelcomedMajor();
      // Cheap answers first: most runs end here.
      if (!shouldWelcome({ previous, current: PRODUCT.version, welcomedMajor, earlierWorkspace: true })) return;
      if (!shouldWelcome({ previous, current: PRODUCT.version, welcomedMajor, earlierWorkspace: await workspaceBeforeThisRun(earlierWorkspace) })) return;
      const [found, styles] = await Promise.all([evidence().catch(() => null), readProfiles().then((profiles) => profiles.length).catch(() => null)]);
      if (live) setState(found ? { ...found, styles } : { storageOpened: false, diagrams: null, originals: null, styles });
    })();
    return () => {
      live = false;
    };
    // Decided once per mount: the evidence is about the run that just began.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!state || done) return null;
  return {
    evidence: state,
    dismiss: () => {
      markWelcomed(PRODUCT.version);
      setDone(true);
    },
  };
}

/**
 * A new major version's welcome: short, on Home, put away for good with either action. It says only
 * what it was shown to be true; when the storage couldn't be opened it says that instead.
 */
export function MajorWelcome({ evidence, dismiss }: { evidence: WelcomeEvidence; dismiss: () => void }) {
  const major = parseVersion(PRODUCT.version)?.major ?? 2;
  const facts = [
    evidence.diagrams ? `${count(evidence.diagrams, 'diagram')} in your Library` : null,
    evidence.originals ? `${evidence.originals === 1 ? '1 copy' : `${evidence.originals} copies`} from before ${major}.0 kept as they were` : null,
    evidence.styles ? `${count(evidence.styles, 'style')} of your own` : null,
  ].filter((fact): fact is string => fact !== null);

  if (!evidence.storageOpened) {
    return (
      <section className="dc-preview-intro dc-major-welcome" aria-labelledby="dc-major-welcome-title">
        <h2 id="dc-major-welcome-title" className="dc-preview-intro-title">
          Draft Canvas {major}.0 is here.
        </h2>
        <p className="dc-preview-intro-body">This browser’s storage couldn’t be opened yet, so nothing has been changed. Close other Draft Canvas tabs, then reload.</p>
      </section>
    );
  }

  return (
    <section className="dc-preview-intro dc-major-welcome" aria-labelledby="dc-major-welcome-title">
      <p className="dc-preview-intro-eyebrow" aria-hidden="true">
        Draft Canvas {major}.0
      </p>
      <h2 id="dc-major-welcome-title" className="dc-preview-intro-title">
        A new chapter.
      </h2>
      <p className="dc-preview-intro-body">
        {/* What the release is, in its edition's own sentence; a major with no edition is simply welcomed. */}
        {EDITIONS[major]?.welcome ?? `Welcome to Draft Canvas ${major}.0.`} Your workspace is ready, and your diagrams are upgraded as you work with them.
      </p>
      {facts.length > 0 && (
        <ul className="dc-major-welcome-facts">
          {facts.map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
      )}
      <div className="dc-preview-intro-actions">
        <Button variant="solid" onClick={dismiss}>
          Continue to your workspace
        </Button>
        <button
          type="button"
          className="dc-preview-intro-link dc-preview-intro-button"
          onClick={() => {
            dismiss();
            useUiStore.getState().setAboutOpen(true, 'whats-new');
          }}
        >
          Explore what’s new
        </button>
      </div>
    </section>
  );
}

/** The web Library's welcome: its evidence is the repository's own list and kept copies. */
export function WebMajorWelcome({ repository }: { repository: DraftRepository }) {
  const welcome = useMajorWelcome({
    // Older than this run: a share link opens the editor first, and Home is asked after something is drawn.
    earlierWorkspace: async () => [...(await repository.list()), ...(await repository.listProjects())].some((entry) => entry.createdAt < performance.timeOrigin),
    evidence: async () => ({
      storageOpened: repository.durable,
      diagrams: (await repository.list()).length,
      // Only the browser's own storage keeps copies from before a new major version.
      originals: 'originalsSummary' in repository && typeof repository.originalsSummary === 'function' ? ((await repository.originalsSummary()) as { count: number }).count : null,
    }),
  });
  return welcome ? <MajorWelcome {...welcome} /> : null;
}

/** What the desktop controller can tell the welcome (`installEvidence`, `originalsSummary`); null when it couldn't say. */
interface DesktopWelcomeSource {
  installEvidence?: () => Promise<{ recents: boolean; recovery: boolean; history: boolean; earlierSettings: boolean } | null>;
  originalsSummary?: () => Promise<{ count: number } | null>;
}

/**
 * The desktop app's welcome: an earlier build's recents, recovery copies, histories or settings mean
 * there is a workspace to welcome back to; the kept copies are the shell's own count.
 */
export function DesktopMajorWelcome({ source }: { source: DesktopWelcomeSource }) {
  const welcome = useMajorWelcome({
    earlierWorkspace: async () => {
      const found = await source.installEvidence?.();
      return found ? found.recents || found.recovery || found.history || found.earlierSettings : false;
    },
    evidence: async () => ({ storageOpened: true, diagrams: null, originals: (await source.originalsSummary?.())?.count ?? null }),
  });
  return welcome ? <MajorWelcome {...welcome} /> : null;
}
