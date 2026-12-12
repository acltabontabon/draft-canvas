import { vi } from 'vitest';
// History's in-thread compute (no Worker under jsdom) is imported lazily; loaded up front so a
// capture still settling when a short test ends never asks for a module after teardown.
import '../../src/evolution/workerHost';
import { createDocument } from '../../src/document/factory';
import { serializeDocument } from '../../src/export/project';
import type { CommandMessage, ToHostMessage } from '../../src/host/embeddedHost';
import {
  DesktopError,
  type AgentClient,
  type AgentClientSetup,
  type AgentSkillSetup,
  type AgentSkillTarget,
  type AgentSettings,
  type DesktopApi,
  type DocState,
  type FileFilter,
  type HostEvent,
  type OpenedDoc,
  type Proposal,
  type ProjectInfo,
  type QuitDecision,
  type RecentItem,
  type DeletedDraft,
  type RecoveryEntry,
  type SavedAs,
  type SaveResult,
  type StartLocation,
  type UpdateSnapshot,
  type SourceDocument,
} from '../../src/desktop/api';
import type { HostLink } from '../../src/desktop/channel';
import { DesktopController, type DesktopUi } from '../../src/desktop/controller';
import { DesktopStore } from '../../src/desktop/store';

export const decoder = new TextDecoder();

/** A `.draftcanvas` document's text, as the app writes it. */
async function noHistory(): Promise<never> {
  throw new DesktopError('Unsupported', 'This harness keeps no diagram history.');
}

export function documentText(title = 'Payments'): string {
  return serializeDocument(createDocument(title));
}

interface FakeFile {
  name: string;
  displayPath: string;
  text: string;
  /** Bumped by every write, so a stale stamp is a conflict. */
  version: number;
  readOnly?: boolean;
}

/**
 * An in-memory stand-in for the shell: files by handle, recovery entries, and scripted answers for
 * the dialogs. It follows the contract in `src/desktop/api.ts`, so the controller can be driven
 * through its whole life without a window.
 */
export function createHarness() {
  const agent = {
    acks: [] as number[],
    gates: [] as number[],
    gateOpen: true,
    /** Requests the person cancelled from the status line: their gate stays shut. */
    cancelled: new Set<number>(),
    /** Stage phrases the page passed on for the requesting agent. */
    progress: [] as { id: number; message: string }[],
    responses: new Map<number, unknown>(),
    /** In-memory stand-in for `proposals.rs`: enough of its rules (idempotent resolve, wrong-stage,
     *  version/identity check at accept) to drive `ProposalPanel` through a real round trip in tests. */
    proposals: new Map<string, Proposal>(),
    settings: {
      enabled: false,
      listening: false,
      connections: 0,
      sidecarPath: null,
      sidecarWarning: null,
      background: 'unverified' as const,
      projects: [],
    } as AgentSettings,
  };
  const files = new Map<string, FakeFile>();
  const recovery = new Map<string, { entry: RecoveryEntry; text: string }>();
  const deleted = new Map<string, { entry: RecoveryEntry; text: string; deletedAtMs: number }>();
  /**
   * The docs pictures in the (one, shared) folder, by file name: `payments.svg`, `payments.ledger.svg`.
   * A diagram's are those named after it, as the shell lists them.
   */
  const docsImages = new Map<string, string>();
  const stemOf = (handle: string) => files.get(handle)?.name ?? 'diagram';
  const isPictureOf = (handle: string, name: string) => name === `${stemOf(handle)}.svg` || (name.startsWith(`${stemOf(handle)}.`) && name.endsWith('.svg'));
  const docsOurs = (svg: string | undefined) => svg !== undefined && svg.includes('<metadata id="draftcanvas-docs">');
  /** The note's JSON, as the shell lifts it out (`docs.rs`'s `marker_of`). */
  const noteOf = (svg: string) => {
    const open = '<metadata id="draftcanvas-docs">';
    const start = svg.indexOf(open) + open.length;
    return svg.slice(start, svg.indexOf('</metadata>', start)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  };
  const sourceOf = (svg: string) => {
    try {
      return String((JSON.parse(noteOf(svg)) as { source?: unknown }).source ?? '');
    } catch {
      return '';
    }
  };
  const answers: number[] = [];
  const asked: { title: string; message: string; buttons: string[] }[] = [];
  const errors: { title: string; message: string }[] = [];
  const delivered: unknown[] = [];
  const posted: string[] = [];
  const notices: string[] = [];
  /** A notice's action button, by the notice's text. */
  const noticeActions = new Map<string, () => void>();
  let saveAsPath: { name: string; displayPath: string } | null = null;
  let lastSaveAsStartIn: StartLocation | null = null;
  let hostEvents: (event: HostEvent) => void = () => {};
  let nextHandle = 1;
  let update: UpdateSnapshot = { currentVersion: '1.9.4', state: { phase: 'idle' }, dismissed: false, held: null, error: null };

  const stampOf = (file: FakeFile) => `v1:${file.version}`;
  const opened = (handle: string, file: FakeFile): OpenedDoc => ({
    handle,
    name: file.name,
    displayPath: file.displayPath,
    text: file.text,
    stamp: stampOf(file),
    readOnly: Boolean(file.readOnly),
  });

  const addFile = (name: string, text = documentText(name)): string => {
    const handle = `h_${nextHandle++}`;
    files.set(handle, { name, displayPath: `~/work/${name}.draftcanvas`, text, version: 1 });
    return handle;
  };

  // Project folders: a name, and diagrams in it by path. `listed` is the shell's project list, most
  // recent first; a folder can be on it and gone (`missing`).
  interface FakeProject {
    info: ProjectInfo;
    files: Map<string, { text: string; mtimeMs: number }>;
    missing: boolean;
  }
  const folders = new Map<string, FakeProject>();
  let listed: string[] = [];
  let pickedProject: string | null = null;
  /** Handles granted for a file inside a project, and which file. */
  const granted = new Map<string, { project: string; relPath: string }>();
  const addProject = (name: string, diagrams: string[] = []): string => {
    const handle = `p_${nextHandle++}`;
    const at = Date.now();
    folders.set(handle, {
      info: { handle, name, displayPath: `~/work/${name}` },
      files: new Map(diagrams.map((path, i) => [path, { text: documentText(path.replace(/\.draftcanvas$/, '')), mtimeMs: at - i * 60_000 }])),
      missing: false,
    });
    return handle;
  };
  const folder = (handle: string) => {
    const found = folders.get(handle);
    if (!found || found.missing) throw new DesktopError('NotFound', 'That folder is no longer there.');
    return found;
  };
  const toFront = (handle: string) => void (listed = [handle, ...listed.filter((known) => known !== handle)]);

  const api = {
    hostReady: vi.fn(async (onEvent: (event: HostEvent) => void) => {
      hostEvents = onEvent;
      return {
        version: '1.9.4',
        platform: 'macos' as const,
        settings: { closeBehavior: 'ask' as const, autoCheckUpdates: true, sourceEditor: 'none' as const },
        projects: listed.filter((handle) => !folders.get(handle)!.missing).map((handle) => folders.get(handle)!.info),
        tray: true,
      };
    }),
    reportState: vi.fn(async (_state: DocState) => {}),
    quitAck: vi.fn(async (_decision: QuitDecision) => {}),
    windowFullscreen: vi.fn(async (on?: boolean) => on ?? false),
    openHandle: vi.fn(async (handle: string) => {
      const file = files.get(handle);
      if (!file) throw new DesktopError('InvalidHandle', 'That file is no longer available.');
      return opened(handle, file);
    }),
    saveDocument: vi.fn(async (handle: string, bytes: Uint8Array, expectedStamp: string | null | undefined): Promise<SaveResult> => {
      const file = files.get(handle);
      if (!file) throw new DesktopError('NotFound', 'Draft Canvas couldn’t find that file.');
      if (file.readOnly) throw new DesktopError('ReadOnly', `Draft Canvas couldn’t save ${file.name}.draftcanvas because the file is read-only.`);
      // `null` asks for a file that has gone, and every file here is there: a conflict, as in the shell.
      if (expectedStamp === null || (expectedStamp !== undefined && expectedStamp !== stampOf(file))) {
        return { outcome: 'conflict' as const, current: stampOf(file) };
      }
      file.text = decoder.decode(bytes);
      file.version += 1;
      return { outcome: 'saved' as const, stamp: stampOf(file) };
    }),
    saveAs: vi.fn(async (_suggested: string, bytes: Uint8Array, startIn?: StartLocation, _draft?: string): Promise<SavedAs | null> => {
      lastSaveAsStartIn = startIn ?? null;
      if (!saveAsPath) return null;
      const handle = addFile(saveAsPath.name, decoder.decode(bytes));
      return { handle, name: saveAsPath.name, displayPath: files.get(handle)!.displayPath, stamp: stampOf(files.get(handle)!) };
    }),
    renameFile: vi.fn(async (handle: string, newStem: string) => {
      const file = files.get(handle);
      if (!file) throw new DesktopError('InvalidHandle', 'Draft Canvas no longer has access to that file.');
      const dir = file.displayPath.slice(0, file.displayPath.lastIndexOf('/'));
      const displayPath = `${dir}/${newStem}.draftcanvas`;
      if ([...files.values()].some((other) => other !== file && other.displayPath === displayPath)) {
        throw new DesktopError('AlreadyExists', `A file named ${newStem}.draftcanvas already exists there. Pick another name.`);
      }
      const newHandle = `h_${nextHandle++}`;
      files.delete(handle);
      files.set(newHandle, { ...file, name: newStem, displayPath });
      // Inside a project, the file moves in that folder's listing too, as it would on disk.
      const grant = granted.get(handle);
      if (grant) {
        const listing = folder(grant.project).files;
        const entry = listing.get(grant.relPath);
        const at = grant.relPath.lastIndexOf('/');
        if (entry) {
          listing.delete(grant.relPath);
          listing.set(`${at >= 0 ? grant.relPath.slice(0, at + 1) : ''}${newStem}.draftcanvas`, entry);
        }
        granted.delete(handle);
      }
      return { handle: newHandle, name: newStem, displayPath };
    }),
    checkStamp: vi.fn(async (handle: string, stamp: string) => {
      const file = files.get(handle);
      if (!file) return 'missing' as const;
      return stamp === stampOf(file) ? ('unchanged' as const) : ('changed' as const);
    }),
    reveal: vi.fn(async () => {}),
    docsStatus: vi.fn(async (handle: string, withSvg = false) => ({
      images: [...docsImages]
        .filter(([name]) => isPictureOf(handle, name))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, svg]) => {
          const ours = docsOurs(svg);
          return { name, state: ours ? ('ours' as const) : ('foreign' as const), marker: ours ? noteOf(svg) : null, svg: ours && withSvg ? svg : null, modifiedMs: null };
        }),
    })),
    docsPublish: vi.fn(async (handle: string, name: string, svg: string, fresh = false) => {
      if (!isPictureOf(handle, name)) throw new DesktopError('Io', `${name} isn't a picture name for this diagram`);
      const current = docsImages.get(name);
      if (current !== undefined && !docsOurs(current)) throw new DesktopError('AlreadyExists', `${name} already exists beside this diagram and wasn't made by Draft Canvas.`);
      if (current !== undefined && (fresh || sourceOf(current).toLowerCase() !== `${stemOf(handle)}.draftcanvas`.toLowerCase())) {
        throw new DesktopError('AlreadyExists', `${name} is another picture, so it was left alone.`);
      }
      docsImages.set(name, svg);
      return { outcome: current === svg ? ('unchanged' as const) : ('written' as const), imageName: name };
    }),
    docsPickMarkdown: vi.fn(async (_handle: string) => null),
    docsAddToMarkdown: vi.fn(async (_markdown: string, _text: string, _stamp: string) => ({ outcome: 'saved' as const, stamp: 'v1:md' })),
    docsReveal: vi.fn(async (_handle: string, _name: string) => {}),
    exportFile: vi.fn(async (_name: string, _filters: FileFilter[], _bytes: Uint8Array) => true),
    openExternal: vi.fn(async (_url: string) => {}),
    peekDocument: vi.fn(async (handle: string) => files.get(handle)?.text ?? null),
    projectPeek: vi.fn(async (project: string, relPath: string): Promise<string | null> => folders.get(project)?.files.get(relPath)?.text ?? null),
    explorerOpen: vi.fn(async () => ({ session: 'x_test', places: [], directory: { location: { handle: 'b_home', name: 'Home', displayPath: '~' }, breadcrumbs: [], entries: [], total: 0, nextOffset: null, truncated: false } })),
    explorerList: vi.fn(async () => { throw new Error('No explorer directory seeded.'); }),
    explorerSaveFile: vi.fn(async () => { throw new Error('No explorer save target selected.'); }),
    explorerCreateFolder: vi.fn(async () => ({ handle: 'b_new', name: 'New folder', displayPath: '~/New folder' })),
    explorerPeek: vi.fn(async () => null),
    explorerAddProject: vi.fn(async () => { throw new Error('No explorer folder selected.'); }),
    explorerOpenFile: vi.fn(async () => { throw new Error('No explorer file selected.'); }),
    explorerClose: vi.fn(async () => {}),
    pickProject: vi.fn(async (): Promise<ProjectInfo | null> => {
      if (!pickedProject) return null;
      toFront(pickedProject);
      return folder(pickedProject).info;
    }),
    openProject: vi.fn(async (handle: string) => {
      toFront(handle);
      return folder(handle).info;
    }),
    projectForget: vi.fn(async (handle: string) => void (listed = listed.filter((known) => known !== handle))),
    projectScan: vi.fn(async (handle: string) => {
      const project = folder(handle);
      return {
        files: [...project.files].map(([relPath, file]) => ({
          relPath,
          name: relPath.slice(relPath.lastIndexOf('/') + 1).replace(/\.draftcanvas$/, ''),
          mtimeMs: file.mtimeMs,
          size: file.text.length,
        })),
        truncatedDirs: [],
      };
    }),
    projectOpenFile: vi.fn(async (project: string, relPath: string) => {
      const text = folder(project).files.get(relPath)?.text;
      if (text === undefined) throw new DesktopError('NotFound', 'Draft Canvas couldn’t find that file.');
      const name = relPath.slice(relPath.lastIndexOf('/') + 1).replace(/\.draftcanvas$/, '');
      const handle = `h_${nextHandle++}`;
      files.set(handle, { name, displayPath: `${folder(project).info.displayPath}/${relPath}`, text, version: 1 });
      return opened(handle, files.get(handle)!);
    }),
    projectGrantFile: vi.fn(async (project: string, relPath: string) => {
      const text = folder(project).files.get(relPath)?.text;
      if (text === undefined) throw new DesktopError('NotFound', 'Draft Canvas couldn’t find that file.');
      const name = relPath.slice(relPath.lastIndexOf('/') + 1).replace(/\.draftcanvas$/, '');
      const handle = `h_${nextHandle++}`;
      files.set(handle, { name, displayPath: `${folder(project).info.displayPath}/${relPath}`, text, version: 1 });
      granted.set(handle, { project, relPath });
      return handle;
    }),
    projectSaveNew: vi.fn(async (project: string, name: string, bytes: Uint8Array) => {
      const relPath = `${name}.draftcanvas`;
      folder(project).files.set(relPath, { text: decoder.decode(bytes), mtimeMs: Date.now() });
      const handle = `h_${nextHandle++}`;
      const displayPath = `${folder(project).info.displayPath}/${relPath}`;
      files.set(handle, { name, displayPath, text: decoder.decode(bytes), version: 1 });
      return { handle, name, displayPath, stamp: stampOf(files.get(handle)!) };
    }),
    projectMoveFile: vi.fn(async (handle: string, project: string, keepBoth: boolean) => {
      const file = files.get(handle);
      if (!file) throw new DesktopError('InvalidHandle', 'Draft Canvas no longer has access to that file.');
      const into = folder(project);
      const taken = (name: string) => into.files.has(`${name}.draftcanvas`);
      let name = file.name;
      if (taken(name)) {
        if (!keepBoth) throw new DesktopError('AlreadyExists', `A file named ${name}.draftcanvas already exists there. Pick another name.`);
        let n = 2;
        while (taken(`${file.name} ${n}`)) n += 1;
        name = `${file.name} ${n}`;
      }
      // Out of whichever project's listing it was in, as it would leave that folder on disk.
      for (const source of folders.values()) {
        const prefix = `${source.info.displayPath}/`;
        if (file.displayPath.startsWith(prefix)) source.files.delete(file.displayPath.slice(prefix.length));
      }
      into.files.set(`${name}.draftcanvas`, { text: file.text, mtimeMs: Date.now() });
      const newHandle = `h_${nextHandle++}`;
      const displayPath = `${into.info.displayPath}/${name}.draftcanvas`;
      files.delete(handle);
      granted.delete(handle);
      files.set(newHandle, { ...file, name, displayPath });
      return { handle: newHandle, name, displayPath };
    }),
    projectTrashFile: vi.fn(async (project: string, relPath: string) => {
      if (!folder(project).files.delete(relPath)) throw new DesktopError('NotFound', `${relPath} isn't there any more.`);
    }),
    recentsList: vi.fn(async (): Promise<RecentItem[]> => []),
    recentsRemove: vi.fn(async () => {}),
    recentsClear: vi.fn(async () => {}),
    recoveryWrite: vi.fn(
      async (id: string, origin: RecoveryEntry['origin'] | { kind: 'file'; handle: string; baseStamp: string }, title: string, bytes: Uint8Array) => {
        const file = origin.kind === 'file' ? files.get(origin.handle) : undefined;
        recovery.set(id, {
          text: decoder.decode(bytes),
          entry: {
            id,
            title,
            updatedAt: Date.now(),
            bytes: bytes.length,
            origin:
              origin.kind === 'file' && file
                ? { kind: 'file', name: file.name, displayPath: file.displayPath, handle: origin.handle, baseStamp: origin.baseStamp }
                : { kind: 'quick' },
          },
        });
      },
    ),
    recoveryList: vi.fn(async () => [...recovery.values()].map((held) => held.entry)),
    recoveryRead: vi.fn(async (id: string) => recovery.get(id)!.text),
    recoveryDiscard: vi.fn(async (id: string) => void recovery.delete(id)),
    // Recently deleted: what the shell keeps of a trashed Quick Draft, with when it went.
    recoveryTrash: vi.fn(async (id: string) => {
      const held = recovery.get(id);
      if (!held) throw new DesktopError('NotFound', 'That draft no longer exists.');
      recovery.delete(id);
      deleted.set(id, { ...held, deletedAtMs: Date.now() });
    }),
    recoveryDeleted: vi.fn(async (): Promise<DeletedDraft[]> =>
      [...deleted.entries()]
        .map(([id, held]) => ({ id, title: held.entry.title, deletedAtMs: held.deletedAtMs, expiresAtMs: held.deletedAtMs + 30 * 24 * 60 * 60 * 1000 }))
        .sort((a, b) => b.deletedAtMs - a.deletedAtMs)),
    recoveryRestore: vi.fn(async (id: string) => {
      const held = deleted.get(id);
      if (!held) throw new DesktopError('NotFound', 'That draft no longer exists.');
      deleted.delete(id);
      const to = recovery.has(id) ? `q_${crypto.randomUUID()}` : id;
      recovery.set(to, { entry: { ...held.entry, id: to }, text: held.text });
      return { id: to };
    }),
    recoveryPurge: vi.fn(async (id: string) => deleted.delete(id)),
    installEvidence: vi.fn(async () => ({ recents: false, recovery: recovery.size > 0, history: false, earlierSettings: false })),
    originalsSummary: vi.fn(async () => ({ count: 0, bytes: 0 })),
    originalsReveal: vi.fn(async () => {}),
    originalsRemove: vi.fn(async () => ({ count: 0, bytes: 0 })),
    settingsSet: vi.fn(async (patch: { closeBehavior?: 'ask' | 'tray' | 'quit'; autoCheckUpdates?: boolean; sourceEditor?: 'none' | 'vscode' | 'cursor' | 'idea' | 'zed' }) => ({
      closeBehavior: patch.closeBehavior ?? ('ask' as const),
      autoCheckUpdates: patch.autoCheckUpdates ?? true,
      sourceEditor: patch.sourceEditor ?? ('none' as const),
    })),
    ask: vi.fn(async (title: string, message: string, buttons: string[]) => {
      asked.push({ title, message, buttons });
      // An unscripted box is closed the way Escape closes it: the last button, which changes nothing.
      return answers.shift() ?? buttons.length - 1;
    }),
    showError: vi.fn(async (title: string, message: string) => void errors.push({ title, message })),
    // The shell decides everything about updates; the fake just answers with whatever the test set.
    updateStatus: vi.fn(async () => update),
    updateCheck: vi.fn(async (_manual: boolean) => update),
    updateDownload: vi.fn(async () => update),
    updateInstall: vi.fn(async () => update),
    updateDismiss: vi.fn(async () => ({ ...update, dismissed: true })),
    // The agent bridge: the fake records what the page said and opens the gate unless told not to.
    agentAck: vi.fn(async (id: number) => void agent.acks.push(id)),
    agentGate: vi.fn(async (id: number) => {
      agent.gates.push(id);
      return agent.gateOpen && !agent.cancelled.has(id);
    }),
    agentCancel: vi.fn(async (id: number) => {
      if (agent.gates.includes(id)) return false;
      agent.cancelled.add(id);
      return true;
    }),
    agentProgress: vi.fn(async (id: number, message: string) => void agent.progress.push({ id, message })),
    agentRespond: vi.fn(async (id: number, outcome: unknown) => void agent.responses.set(id, outcome)),
    agentStatus: vi.fn(async () => agent.settings),
    agentConfigure: vi.fn(async () => agent.settings),
    agentClients: vi.fn(async () => [] as AgentClientSetup[]),
    agentConnectClient: vi.fn(async (client: AgentClient): Promise<AgentClientSetup> => ({ client, state: 'ready', automatic: true, location: null, configuredCommand: null })),
    agentSkills: vi.fn(async () => [] as AgentSkillSetup[]),
    agentInstallSkill: vi.fn(async (target: AgentSkillTarget): Promise<AgentSkillSetup> => ({ target, state: 'ready', location: null, installedVersion: '1', bundledVersion: '1', backup: null })),
    agentRemoveSkill: vi.fn(async (target: AgentSkillTarget): Promise<AgentSkillSetup> => ({ target, state: 'not-installed', location: null, installedVersion: null, bundledVersion: '1', backup: null })),
    agentProposalList: vi.fn(async (diagramId?: string) => {
      const all = [...agent.proposals.values()].filter((p) => diagramId === undefined || p.diagramId === diagramId);
      return all.sort((a, b) => b.updatedAt - a.updatedAt);
    }),
    agentProposalGet: vi.fn(async (id: string) => agent.proposals.get(id) ?? null),
    agentProposalBeginAccept: vi.fn(async (id: string, version: number, diagramId: string, path: string[]) => {
      const proposal = agent.proposals.get(id);
      if (!proposal) return { ok: false, code: 'NOT_FOUND' } as const;
      if (proposal.status !== 'pending' && proposal.status !== 'accepting') return { ok: false, code: 'WRONG_STAGE', status: proposal.status } as const;
      if (proposal.version !== version || proposal.diagramId !== diagramId || JSON.stringify(proposal.path) !== JSON.stringify(path)) {
        return { ok: false, code: 'PROPOSAL_CHANGED', proposal } as const;
      }
      const next = { ...proposal, status: 'accepting' as const };
      agent.proposals.set(id, next);
      return { ok: true, proposal: next } as const;
    }),
    agentProposalResolve: vi.fn(async (id: string, status: 'accepted' | 'rejected' | 'dismissed') => {
      const proposal = agent.proposals.get(id);
      if (!proposal) return { ok: false, code: 'NOT_FOUND' } as const;
      if (proposal.status === status) return { ok: true, proposal } as const;
      const terminal = new Set(['accepted', 'rejected', 'dismissed', 'informational', 'accept-failed']);
      if (terminal.has(proposal.status)) return { ok: false, code: 'ALREADY_RESOLVED', status: proposal.status } as const;
      const valid =
        (proposal.status === 'accepting' && (status === 'accepted' || status === 'dismissed')) || (proposal.status === 'pending' && (status === 'rejected' || status === 'dismissed'));
      if (!valid) return { ok: false, code: 'WRONG_STAGE', status: proposal.status } as const;
      const next = { ...proposal, status, resolvedAt: Date.now() };
      agent.proposals.set(id, next);
      return { ok: true, proposal: next } as const;
    }),
    collabLanStart: vi.fn(async (_options: { token: string }) => ({ port: 49152, addresses: ['192.168.1.20'] })),
    collabLanStop: vi.fn(async () => {}),
    collabLanSend: vi.fn(async (_connId: string, _text: string) => {}),
    collabLanClose: vi.fn(async (_connId: string, _reason: string) => {}),
    relaySecretGet: vi.fn(async (_endpoint: string): Promise<string | null> => null),
    relaySecretSet: vi.fn(async (_endpoint: string, _token: string) => {}),
    relaySecretDelete: vi.fn(async (_endpoint: string) => {}),
    relayPolicyRead: vi.fn(async () => ({ policy: { state: 'none' as const }, secrets: true })),
    // No connected sources in this harness: `tests/sources/` has a shell of its own for them.
    sourceConnect: vi.fn(async (_doc: SourceDocument, _sourceId: string) => null),
    sourceReconnect: vi.fn(async (_doc: SourceDocument, _sourceId: string, _commit?: string) => null),
    sourceResolve: vi.fn(async (_doc: SourceDocument, _sourceId: string) => null),
    sourceSetScope: vi.fn(async (_doc: SourceDocument, _handle: string, _scope: string) => {}),
    sourceList: vi.fn(async (_doc: SourceDocument, _handle: string, _scope: string) => ({ paths: [], truncated: true })),
    sourceRead: vi.fn(async (_doc: SourceDocument, _handle: string, _path: string) => ({ status: 'unreadable' as const })),
    sourceRevision: vi.fn(async (_doc: SourceDocument, _handle: string) => ({})),
    sourceForget: vi.fn(async (_doc: SourceDocument, _handle: string) => {}),
    sourceOpenInEditor: vi.fn(async (_doc: SourceDocument, _handle: string, _path: string, _line?: number) => {}),
    sourceWatch: vi.fn(async (_doc: SourceDocument, _handle: string, _on: boolean) => 'off' as const),
    sourceObserve: vi.fn(async (_doc: SourceDocument, _handle: string, _known?: string, _fresh?: string[]) => ({
      state: 'unreachable' as const,
      root: '',
      tree: '',
      context: { kind: 'none' as const, token: '' },
      unchanged: false,
    })),
    sourceNote: vi.fn(async (_doc: SourceDocument, _handle: string, _note: { tree: string; pending: number; uncertain: number }) => {}),
    sourcePending: vi.fn(async (_limit: number) => []),
    // No diagram history in this harness: Canvas Evolution's desktop backend has its own Rust tests.
    historyList: vi.fn(async () => []),
    historyCreate: vi.fn(noHistory),
    historyRemove: vi.fn(noHistory),
    historyMeta: vi.fn(noHistory),
    historyWriteMeta: vi.fn(noHistory),
    historyWriteSnapshot: vi.fn(noHistory),
    historyUpdateRef: vi.fn(noHistory),
    historyReadRef: vi.fn(noHistory),
    historyListRefs: vi.fn(noHistory),
    historyReadCommits: vi.fn(noHistory),
    historyReadSnapshot: vi.fn(noHistory),
    historyLog: vi.fn(noHistory),
    historyMergeBases: vi.fn(noHistory),
    historyIsAncestor: vi.fn(noHistory),
    historyWriteTag: vi.fn(noHistory),
    historyListTags: vi.fn(noHistory),
    historyJournalPut: vi.fn(noHistory),
    historyJournalList: vi.fn(noHistory),
    historyJournalDelete: vi.fn(noHistory),
    historyUsage: vi.fn(noHistory),
    historyMaintain: vi.fn(noHistory),
    historyPackReachable: vi.fn(noHistory),
    historyImportBegin: vi.fn(noHistory),
    historyImportCommit: vi.fn(noHistory),
    historyImportAbort: vi.fn(noHistory),
    historyBindingGet: vi.fn(async () => null),
    historyBindingPut: vi.fn(noHistory),
    historyBindingDelete: vi.fn(noHistory),
    historyBindingList: vi.fn(async () => []),
    historyGitStatus: vi.fn(async () => ({ available: false, version: null, reason: 'This harness runs no Git.' })),
    historyRemoteSet: vi.fn(noHistory),
    historyRemoteRemove: vi.fn(noHistory),
    historyFetch: vi.fn(noHistory),
    historyPushPreview: vi.fn(noHistory),
    historyPush: vi.fn(noHistory),
    historyProjectRepo: vi.fn(async () => null),
    historyProjectPublishBranch: vi.fn(noHistory),
    historyProjectCommitCurrent: vi.fn(noHistory),
    historyProjectPushPreview: vi.fn(noHistory),
    historyProjectPush: vi.fn(noHistory),
    // An empty library: the library's own tests (`tests/library/`) drive it with a shell of their own.
    libraryList: vi.fn(async () => ({ readOnly: false, epoch: 0, seq: 0, roots: [], entries: [], collections: [], folios: [] })),
    libraryScan: vi.fn(async (root: string) => ({
      root,
      generation: 0,
      coverage: { state: 'complete' as const, listed: 0, truncatedDirs: [] },
      added: [],
      changed: [],
      unavailable: [],
    })),
    libraryReadBatch: vi.fn(async (_root: string, _generation: number, ids: string[]) => ids.map((id) => ({ id, outcome: 'gone' as const }))),
    libraryCachePut: vi.fn(async () => ({ stored: 0, stale: false })),
    libraryMetaUpdate: vi.fn(async () => ({ seq: 1, readOnly: false })),
    librarySetPolicy: vi.fn(async (root: string, policy: 'full' | 'namesOnly') => ({
      root,
      name: root,
      generation: 1,
      policy,
      coverage: { state: 'complete' as const, listed: 0, truncatedDirs: [] },
    })),
    libraryClearCache: vi.fn(async () => ({ epoch: 1 })),
  } satisfies DesktopApi;

  // The load the stand-in app last showed, which its `closed` names, as the app's does.
  let shownSeq: number | undefined;
  const link: HostLink = {
    deliver: (message) => {
      delivered.push(message);
      const typed = message as { type?: string; command?: CommandMessage['command']; id?: number; text?: string; seq?: number };
      // Stands in for the app: it answers a flush, opens what it is sent, and closes when told to.
      if (typed.type === 'draft-canvas:command' && typed.command === 'flush') {
        queueMicrotask(() => link.onMessage({ type: 'draft-canvas:flushed', id: typed.id! }));
      } else if (typed.type === 'draft-canvas:command' && typed.command === 'close') {
        const seq = shownSeq;
        queueMicrotask(() => link.onMessage({ type: 'draft-canvas:closed', ...(seq !== undefined ? { seq } : {}) }));
      } else if (typed.type === 'draft-canvas:load') {
        shownSeq = typed.seq;
        queueMicrotask(() => link.onOpened({ text: typed.text!, seq: typed.seq }));
      }
    },
    onMessage: () => {},
    onOpened: () => {},
  };

  const ui: DesktopUi = {
    openAbout: vi.fn(),
    openShortcuts: vi.fn(),
    openSettings: vi.fn(),
    notify: (message, action) => {
      notices.push(message);
      if (action) noticeActions.set(message, action.run);
    },
    editCommand: vi.fn(),
    canvasCommand: vi.fn(),
    openRename: vi.fn(),
    openMove: vi.fn(),
  };

  const store = new DesktopStore();
  const controller = new DesktopController({ api, link, store, ui });
  const originalOnMessage = link.onMessage;
  link.onMessage = (message: ToHostMessage) => {
    posted.push(message.type);
    originalOnMessage(message);
  };

  const loads = () => delivered.filter((message): message is { type: 'draft-canvas:load'; text: string; title: string; seq: number } => (message as { type?: string }).type === 'draft-canvas:load');
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };

  return {
    api,
    agent,
    controller,
    store,
    ui,
    link,
    files,
    recovery,
    docsImages,
    delivered,
    posted,
    notices,
    noticeActions,
    errors,
    asked,
    loads,
    settle,
    addFile,
    /** The dialogs' answers, in order. */
    answer: (...choices: number[]) => void answers.push(...choices),
    saveAsTo: (target: { name: string; displayPath: string } | null) => void (saveAsPath = target),
    /** What the last `saveAs` call was asked to start in, or `null` if none was given. */
    lastSaveAsStartIn: () => lastSaveAsStartIn,
    hostEvent: (event: HostEvent) => hostEvents(event),
    /** A project folder with these diagrams (paths inside it), not yet on the list. */
    addProject,
    /** Puts projects on the shell's list, as an earlier session left it (first is most recent). */
    listProjects: (...handles: string[]) => void (listed = [...handles]),
    listedProjects: () => [...listed],
    /** What the next folder dialog picks (`null` cancels it). */
    pickFolder: (handle: string | null) => void (pickedProject = handle),
    /** Rewrites (or, with `null`, deletes) one file in a project behind the app's back, as another program would. */
    setProjectFile: (handle: string, relPath: string, text: string | null) => {
      const listing = folders.get(handle)!.files;
      if (text === null) listing.delete(relPath);
      else listing.set(relPath, { text, mtimeMs: Date.now() });
    },
    /** The folder goes away (an unplugged drive), or comes back. */
    setMissing: (handle: string, missing: boolean) => void (folders.get(handle)!.missing = missing),
    /** What the shell's updater answers with from now on. */
    setUpdate: (next: UpdateSnapshot) => void (update = next),
    /** What the app says: a committed edit. */
    edit: (text: string, baseSeq?: number) => link.onMessage({ type: 'draft-canvas:change', text, ...(baseSeq !== undefined ? { baseSeq } : {}) }),
  };
}

export type Harness = ReturnType<typeof createHarness>;
