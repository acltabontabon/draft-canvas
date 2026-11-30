import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { RelayAccess } from '../../collab/lobby';
import { ENDPOINT_PROBLEMS, endpointHost, endpointIsLocal, parseEndpoint } from '../../collab/relayEndpoint';
import { vetRelay } from '../../collab/relayPolicy';
import { TOKEN_PATTERN, useRelayStore } from '../../store/relayStore';
import { useUiStore } from '../../store/uiStore';
import { Button } from '../common/Button';
import { relayFailureMessage } from './collabCopy';

type Step =
  | { kind: 'idle' }
  | { kind: 'testing' }
  | { kind: 'token'; problem: string }
  | { kind: 'failed'; message: string; detail?: string }
  | { kind: 'ready'; host: string };

const TOKEN_PROBLEMS = new Set(['needs-token', 'unauthorized', 'token-expired']);

/**
 * Use your own relay: paste its address and connect. The address is read the way people write it, the
 * relay is tested (reachable, a Draft Canvas relay that can carry sessions), and only then saved as a
 * relay of theirs, named after its host — nobody sets up a profile first. A token field appears only
 * when the relay asks for one, and the token is kept only once the relay has accepted it.
 *
 * A passed test says the relay is ready, never that anything is encrypted: that is said of a session
 * once its keys are confirmed, not of a relay.
 */
export function RelayConnect({ onConnected, autoFocus = false, initial = '', submitLabel = 'Connect' }: { onConnected?: (access: RelayAccess) => void; autoFocus?: boolean; initial?: string; submitLabel?: string }) {
  const [address, setAddress] = useState(initial);
  const [token, setToken] = useState('');
  const [keepToken, setKeepToken] = useState(true);
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const tokensPersist = useRelayStore((state) => state.tokensPersist);
  const addressId = useId();
  const tokenId = useId();
  const statusId = useId();
  const tokenInput = useRef<HTMLInputElement>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    void useRelayStore.getState().load();
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (step.kind === 'token') tokenInput.current?.focus();
  }, [step.kind]);

  const parsed = parseEndpoint(address);
  const unencryptedLocal = parsed.ok && endpointIsLocal(parsed.endpoint) && parsed.endpoint.startsWith('ws://');

  const connect = async () => {
    if (!parsed.ok) return setStep({ kind: 'failed', message: ENDPOINT_PROBLEMS[parsed.problem] });
    const vetted = vetRelay(parsed.endpoint);
    if (!vetted.ok) return setStep({ kind: 'failed', message: vetted.message });
    const host = endpointHost(vetted.endpoint);
    const given = step.kind === 'token' ? token.trim() : undefined;
    if (given !== undefined && !TOKEN_PATTERN.test(given)) return;
    setStep({ kind: 'testing' });
    const store = useRelayStore.getState();
    try {
      const result = await store.test(vetted.endpoint, given);
      if (!live.current) return;
      if (result.state === 'failed') {
        if (TOKEN_PROBLEMS.has(result.failure)) return setStep({ kind: 'token', problem: result.failure });
        return setStep({ kind: 'failed', message: relayFailureMessage(result.failure, host), detail: result.detail });
      }
      if (result.state !== 'ready') return;
      const used = await store.useRelay(vetted.endpoint);
      if (!live.current) return;
      if (!used.ok) return setStep({ kind: 'failed', message: used.message });
      // Kept only now: a token the relay refused is never stored.
      const accepted = result.auth === 'token' ? given : undefined;
      if (accepted !== undefined && keepToken) {
        await store.setToken(vetted.endpoint, accepted).catch(() => {
          useUiStore.getState().notify('The access token couldn’t be kept on this device. You’ll be asked for it next time.', 'error');
        });
      }
      if (!live.current) return;
      setStep({ kind: 'ready', host });
      setToken('');
      onConnected?.({ endpoint: vetted.endpoint, token: accepted });
    } catch (error) {
      if (live.current) setStep({ kind: 'failed', message: 'The relay couldn’t be kept on this device. Try again.', detail: error instanceof Error ? error.message : undefined });
    }
  };

  const message =
    step.kind === 'testing'
      ? 'Connecting…'
      : step.kind === 'token'
        ? relayFailureMessage(step.problem, parsed.ok ? endpointHost(parsed.endpoint) : '')
        : step.kind === 'failed'
          ? step.message
          : step.kind === 'ready'
            ? `Ready. Sessions you start can run through ${step.host}.`
            : unencryptedLocal
              ? 'A relay on this device. Its connection isn’t encrypted in transit, so use it only for testing.'
              : null;

  // A group, not a form: it is placed inside other forms (Collaborate's own), and a form can't hold
  // another. Enter in either field connects, as submitting would.
  const onEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!disabled) void connect();
  };
  const disabled = address.trim() === '' || step.kind === 'testing' || (step.kind === 'token' && !TOKEN_PATTERN.test(token.trim()));

  return (
    <div className="dc-relay-connect" role="group" aria-label="Use your own relay" aria-describedby={message ? statusId : undefined}>
      <label className="dc-collab-field" htmlFor={addressId}>
        <span>Relay address</span>
        <input
          id={addressId}
          value={address}
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          autoFocus={autoFocus}
          disabled={step.kind === 'testing'}
          placeholder="https://relay.example.com"
          aria-invalid={step.kind === 'failed' ? true : undefined}
          onKeyDown={onEnter}
          onChange={(event) => {
            setAddress(event.target.value);
            setToken('');
            setStep({ kind: 'idle' });
          }}
        />
      </label>
      {step.kind === 'token' && (
        <div className="dc-relay-connect-token">
          <label className="dc-collab-field" htmlFor={tokenId}>
            <span>Access token</span>
            <input ref={tokenInput} id={tokenId} type="password" autoComplete="off" spellCheck={false} value={token} onKeyDown={onEnter} onChange={(event) => setToken(event.target.value)} />
          </label>
          <label className="dc-collab-check">
            <input type="checkbox" checked={keepToken} onChange={(event) => setKeepToken(event.target.checked)} />
            {tokensPersist ? 'Keep it in this device’s keychain, for this relay only' : 'Remember it until this tab closes, for this relay only'}
          </label>
        </div>
      )}
      <div className="dc-relay-connect-row">
        <Button type="button" variant="solid" disabled={disabled} aria-busy={step.kind === 'testing'} onClick={() => void connect()}>
          {step.kind === 'testing' ? 'Connecting…' : submitLabel}
        </Button>
        {message && (
          <p
            id={statusId}
            className={step.kind === 'failed' ? 'dc-collab-error' : 'dc-collab-hint'}
            data-tone={step.kind === 'ready' ? 'on' : undefined}
            role={step.kind === 'failed' ? 'alert' : 'status'}
          >
            {message}
          </p>
        )}
      </div>
      {step.kind === 'failed' && step.detail && (
        <details className="dc-relay-connect-detail">
          <summary>Technical details</summary>
          <code>{step.detail}</code>
        </details>
      )}
    </div>
  );
}
