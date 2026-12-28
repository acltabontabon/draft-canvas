import { useEffect, useId, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { endpointHost } from '../../collab/relayEndpoint';
import { collaborationAllowed, peerToPeerAllowed, POLICY_INVALID_MESSAGE, vetRelay } from '../../collab/relayPolicy';
import { MAX_RELAY_FILE_BYTES, readRelayFile, relayFileName, RELAY_FILE_EXTENSION, serializeRelayFile, type RelayFileResult } from '../../collab/relayProfile';
import { downloadText } from '../../export/download';
import { effectiveMethod, preferredRelay, TOKEN_PATTERN, useRelayStore, type RelayProfile, type RelayTest } from '../../store/relayStore';
import { isImeKeyEvent } from '../../lib/isEditableTarget';
import { useUiStore } from '../../store/uiStore';
import { Button } from '../common/Button';
import { Icon } from '../common/Icon';
import { RELAY_SEES, relayFailureMessage } from '../collab/collabCopy';
import { RelayConnect } from '../collab/RelayConnect';
import { ChoiceRow, Disclosure, SettingsPage, SettingsSection } from './layout';

/**
 * Collaboration: how live sessions connect, and the relays this person can use. Peer to peer needs no
 * setup at all; a custom relay is an address, connected once and then picked from a list. An
 * organization's policy shows here as what it is — read-only, and said to be theirs.
 */
export function CollaborationSettings() {
  const { loaded, profiles, policy, method, preferred } = useRelayStore(
    useShallow((state) => ({ loaded: state.loaded, profiles: state.profiles, policy: state.policy, method: effectiveMethod(state), preferred: preferredRelay(state) })),
  );
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState<Extract<RelayFileResult, { ok: true }> | null>(null);
  const directAllowed = peerToPeerAllowed(policy);
  const managed = policy.state.kind === 'valid';
  useEffect(() => {
    void useRelayStore.getState().load();
  }, []);

  if (!collaborationAllowed(policy)) {
    return (
      <SettingsPage title="Collaboration">
        <p className="dc-prefs-note" data-tone="warn" role="alert">
          <Icon name="alert" />
          {policy.state.kind === 'invalid' ? `${POLICY_INVALID_MESSAGE} ${policy.state.problem}` : 'Your organization has turned off live sessions on this device.'}
        </p>
      </SettingsPage>
    );
  }

  return (
    <SettingsPage title="Collaboration" lead="How live sessions connect when you start one. Sessions you join use whatever their link says.">
      {managed && (
        <p className="dc-prefs-note" data-tone="on">
          <Icon name="lock" />
          Some of these settings are set by your organization.
        </p>
      )}
      <SettingsSection title="Connection method" group>
        <ChoiceRow
          type="radio"
          name="collab-method"
          label="Peer-to-peer"
          description={directAllowed ? 'Browsers connect directly to each other. Draft Canvas’s relay only introduces them, and never sees the diagram.' : 'Set by your organization: not allowed on this device.'}
          checked={method === 'direct'}
          disabled={!directAllowed}
          onChange={() => useRelayStore.getState().setMethod('direct')}
        />
        <ChoiceRow
          type="radio"
          name="collab-method"
          label="Custom relay"
          description={preferred ? `Sessions run through ${preferred.name}, encrypted end to end.` : 'Sessions run through a relay you or your organization chooses, encrypted end to end.'}
          checked={method === 'relay'}
          disabled={!preferred && !policy.unknownRelays}
          onChange={() => {
            useRelayStore.getState().setMethod('relay');
            if (!preferred) setAdding(true);
          }}
        />
      </SettingsSection>

      <section className="dc-prefs-section" aria-labelledby="dc-relays-title">
        <div className="dc-look-section-head">
          <h4 id="dc-relays-title" className="dc-prefs-section-title">
            Relays
          </h4>
          <span className="dc-look-section-space" />
          {policy.unknownRelays && <ImportRelay onRead={setImporting} />}
        </div>
        {importing && <ImportConfirm file={importing} onDone={() => setImporting(null)} />}
        {loaded && profiles.length === 0 && !adding ? (
          <p className="dc-prefs-empty">No relays yet. Add one by its address — whoever runs it can tell you what that is.</p>
        ) : (
          profiles.length > 0 && (
            <div className="dc-prefs-rows" data-list="">
              {profiles.map((profile) => (
                <RelayRow key={profile.id} profile={profile} preferred={preferred?.id === profile.id} allowed={vetRelay(profile.endpoint, policy).ok} />
              ))}
            </div>
          )
        )}
        {policy.unknownRelays &&
          (adding ? (
            <div className="dc-relay-add">
              <RelayConnect autoFocus submitLabel="Add relay" onConnected={() => setAdding(false)} />
              <Button variant="quiet" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <Button variant="quiet" icon="plus" className="dc-relay-add-button" onClick={() => setAdding(true)}>
              Add a relay
            </Button>
          ))}
      </section>

      <Disclosure summary="What a relay can see">
        <p className="dc-prefs-description">
          A custom relay carries the whole session, encrypted end to end between each person and the session’s owner: it can’t read
          the diagram, the changes, the comments or who points where. {RELAY_SEES} It also sees how much is sent and when, and which
          access token was used. A relay can always refuse or drop a connection; your own copy of a diagram keeps working without it.
        </p>
        <p className="dc-prefs-description">
          Peer-to-peer sessions go directly between browsers. Draft Canvas’s relay and a STUN server help them find each other, and
          see IP addresses, never the diagram.
        </p>
      </Disclosure>
    </SettingsPage>
  );
}

function testLine(test: RelayTest | undefined, host: string): { tone: 'on' | 'warn' | 'error' | undefined; text: string } | null {
  if (!test) return null;
  if (test.state === 'testing') return { tone: undefined, text: 'Testing…' };
  if (test.state === 'ready') return { tone: 'on', text: test.auth === 'token' ? 'Ready. The access token was accepted.' : 'Ready.' };
  return { tone: test.failure === 'needs-token' ? 'warn' : 'error', text: relayFailureMessage(test.failure, host) };
}

function RelayRow({ profile, preferred, allowed }: { profile: RelayProfile; preferred: boolean; allowed: boolean }) {
  const host = endpointHost(profile.endpoint);
  const { test, hasToken, persist } = useRelayStore(useShallow((state) => ({ test: state.tests[profile.endpoint], hasToken: state.tokens[profile.endpoint] === true, persist: state.tokensPersist })));
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(profile.name);
  // Entered, or left by a click elsewhere, a new name is kept, as every other name here is; Escape
  // keeps the old one. Once: the field losing focus as it goes is not a second answer.
  const finishRename = (keep: boolean) => {
    if (!renaming) return;
    if (keep && name.trim() && name !== profile.name) useRelayStore.getState().rename(profile.id, name);
    setRenaming(false);
  };
  const [token, setToken] = useState('');
  const [askToken, setAskToken] = useState(false);
  const own = profile.source !== 'policy';
  const line = testLine(test, host);
  const id = useId();
  const needsToken = (test?.state === 'failed' && ['needs-token', 'unauthorized', 'token-expired'].includes(test.failure)) || askToken;

  return (
    <div className="dc-prefs-row dc-relay-row" data-preferred={preferred ? '' : undefined} data-unavailable={allowed ? undefined : ''}>
      <input
        type="radio"
        name="collab-relay"
        className="dc-relay-pick"
        aria-label={`Use ${profile.name}`}
        checked={preferred}
        disabled={!allowed}
        onChange={() => {
          useRelayStore.getState().select(profile.id);
          useRelayStore.getState().setMethod('relay');
        }}
      />
      <div className="dc-relay-text">
        {renaming ? (
          <form
            className="dc-relay-rename"
            // Settings leaves this Escape to the field (`Modal`).
            data-dc-escape-local="true"
            onSubmit={(event) => {
              event.preventDefault();
              finishRename(true);
            }}
          >
            <span className="dc-field">
              <input
                aria-label="Relay name"
                value={name}
                maxLength={40}
                autoFocus
                onChange={(event) => setName(event.target.value)}
                onBlur={() => finishRename(true)}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape' || isImeKeyEvent(event)) return;
                  // The field's own, not Settings': the dialog stays.
                  event.preventDefault();
                  event.stopPropagation();
                  finishRename(false);
                }}
              />
            </span>
          </form>
        ) : (
          <span className="dc-prefs-label">{profile.name}</span>
        )}
        <span className="dc-relay-host">
          {/* Named after its host until renamed: said once. */}
          {profile.name !== host && <span>{host}</span>}
          {profile.source === 'policy' && <span className="dc-relay-badge">Your organization</span>}
          {hasToken && <span className="dc-relay-badge">Token {persist ? 'in keychain' : 'for this tab'}</span>}
          {!allowed && <span className="dc-relay-badge">Not allowed</span>}
        </span>
        {line && (
          <span className="dc-relay-status" data-tone={line.tone} role={line.tone === 'error' ? 'alert' : 'status'}>
            {line.text}
          </span>
        )}
        {needsToken && (
          <form
            className="dc-relay-token"
            onSubmit={(event) => {
              event.preventDefault();
              const value = token.trim();
              if (!TOKEN_PATTERN.test(value)) return;
              void useRelayStore
                .getState()
                .test(profile.endpoint, value)
                .then(async (result) => {
                  if (result.state !== 'ready') return;
                  if (result.auth === 'token') await useRelayStore.getState().setToken(profile.endpoint, value);
                  setToken('');
                  setAskToken(false);
                })
                .catch(() => useUiStore.getState().notify('The access token couldn’t be kept on this device.', 'error'));
            }}
          >
            <label className="dc-collab-field" htmlFor={`${id}-token`}>
              <span>Access token</span>
              <input id={`${id}-token`} type="password" autoComplete="off" spellCheck={false} value={token} onChange={(event) => setToken(event.target.value)} />
            </label>
            <Button type="submit" variant="solid" disabled={!TOKEN_PATTERN.test(token.trim())}>
              Save token
            </Button>
          </form>
        )}
      </div>
      <div className="dc-relay-actions">
        <Button variant="quiet" disabled={!allowed || test?.state === 'testing'} onClick={() => void useRelayStore.getState().test(profile.endpoint)}>
          Test
        </Button>
        {own && <Button variant="quiet" icon="pencil" aria-label={`Rename ${profile.name}`} title="Rename" onClick={() => { setName(profile.name); setRenaming(true); }} />}
        {hasToken ? (
          <Button
            variant="quiet"
            icon="lock"
            aria-label={`Forget the access token for ${profile.name}`}
            title="Forget the access token"
            onClick={() => {
              void useRelayStore.getState().clearToken(profile.endpoint).catch(() => useUiStore.getState().notify('The access token couldn’t be removed from this device. Try again.', 'error'));
            }}
          />
        ) : (
          profile.auth === 'token' && !needsToken && <Button variant="quiet" icon="lock" aria-label={`Add an access token for ${profile.name}`} title="Add an access token" onClick={() => setAskToken(true)} />
        )}
        <Button
          variant="quiet"
          icon="export"
          aria-label={`Export ${profile.name}`}
          title={`Export as a ${RELAY_FILE_EXTENSION} file to share. It never contains a token.`}
          onClick={() => void downloadText(serializeRelayFile(profile), relayFileName(profile.name), 'application/json').catch(() => {})}
        />
        {own && (
          <Button
            variant="quiet"
            icon="trash"
            aria-label={`Remove ${profile.name}`}
            title="Remove"
            onClick={() => {
              void useRelayStore.getState().remove(profile.id).catch(() => useUiStore.getState().notify('The relay’s access token couldn’t be removed. Try again.', 'error'));
            }}
          />
        )}
      </div>
    </div>
  );
}

/** Import a `.draftrelay` file someone was given: read strictly, then shown before it is kept. */
function ImportRelay({ onRead }: { onRead: (file: Extract<RelayFileResult, { ok: true }>) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const notify = useUiStore((state) => state.notify);
  return (
    <>
      <Button variant="quiet" icon="upload" className="dc-look-section-action" onClick={() => input.current?.click()}>
        Import
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        accept={`${RELAY_FILE_EXTENSION},application/json`}
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          if (file.size > MAX_RELAY_FILE_BYTES) return notify('That file is too large to be a relay profile.', 'error');
          const read = readRelayFile(await file.text());
          if (!read.ok) return notify(read.error, 'error');
          onRead(read);
        }}
      />
    </>
  );
}

/** Where an imported relay points, said before it is kept — and it is never made the one in use. */
function ImportConfirm({ file, onDone }: { file: Extract<RelayFileResult, { ok: true }>; onDone: () => void }) {
  const verdict = vetRelay(file.endpoint);
  const [problem, setProblem] = useState<string | null>(verdict.ok ? null : verdict.message);
  return (
    <div className="dc-relay-import" role="group" aria-label="Import a relay">
      <p className="dc-prefs-description">
        <strong>{file.name}</strong> at <strong className="dc-relay-address">{file.endpoint}</strong>. Sessions you start with it will go through that address
        {file.auth === 'token' ? ', and it will ask for an access token' : ''}. Only add relays from people you trust to run one.
      </p>
      {problem && (
        <p className="dc-prefs-note" data-tone="error" role="alert">
          {problem}
        </p>
      )}
      <div className="dc-relay-import-actions">
        <Button variant="quiet" onClick={onDone}>
          Cancel
        </Button>
        <Button
          variant="solid"
          disabled={!verdict.ok}
          onClick={() =>
            void useRelayStore
              .getState()
              .addImported(file)
              .then((result) => (result.ok ? onDone() : setProblem(result.message)))
          }
        >
          Add relay
        </Button>
      </div>
    </div>
  );
}
