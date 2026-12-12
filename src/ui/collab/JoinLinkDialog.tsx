import { useId, useState } from 'react';
import { readSessionPayload } from '../../collab/rendezvous';
import { hostKind } from '../../host/hostInfo';
import { openLink } from '../../host/openLink';
import { joinPayloadFromHash } from '../../lib/joinFragment';
import { useUiStore } from '../../store/uiStore';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';

/** The `#join=` payload in whatever someone pasted: a whole link, or just its fragment. */
export function payloadFromPasted(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const hash = trimmed.includes('#') ? trimmed.slice(trimmed.indexOf('#')) : `#${trimmed.startsWith('join=') ? trimmed : `join=${trimmed}`}`;
  return joinPayloadFromHash(hash);
}

/**
 * Join a live session from a link someone sent. The desktop app opens no links of its own, so this is
 * how it joins: paste the link. A session carried by a custom relay joins right here; any other kind is
 * a browser's to join, and opens there. Nothing is connected to until the join dialog that follows has
 * shown where the link goes.
 */
export function JoinLinkDialog() {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const close = () => useUiStore.getState().setJoinLinkOpen(false);
  const desktop = __DESKTOP__ && hostKind() === 'desktop';

  const submit = () => {
    const payload = payloadFromPasted(text);
    if (!payload) return setProblem('That isn’t a Draft Canvas session link.');
    const carried = readSessionPayload(payload)?.relay !== undefined;
    if (desktop && !carried) {
      // Peer-to-peer sessions are joined in a browser; the desktop app joins only relay-carried ones.
      const link = text.trim().startsWith('http') ? text.trim() : null;
      if (!link) return setProblem('This kind of session opens in a browser. Paste the whole link, starting with https://, to open it there.');
      openLink(link);
      close();
      useUiStore.getState().notify('That session opens in your browser.');
      return;
    }
    close();
    useUiStore.getState().setJoinInvite(payload);
  };

  return (
    <Modal title="Join a live session" onClose={close} width={460} className="dc-collab-dialog">
      <form
        className="dc-collab dc-relay-connect"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <p className="dc-collab-lead">Paste the session link you were sent. You’ll see where it connects before anything does.</p>
        <label className="dc-collab-field" htmlFor={id}>
          <span>Session link</span>
          <input
            id={id}
            value={text}
            spellCheck={false}
            autoComplete="off"
            autoFocus
            placeholder="https://…#join=…"
            aria-invalid={problem ? true : undefined}
            onChange={(event) => {
              setText(event.target.value);
              setProblem(null);
            }}
          />
        </label>
        {problem && (
          <p className="dc-collab-error" role="alert">
            {problem}
          </p>
        )}
        <div className="dc-collab-actions">
          <Button variant="quiet" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" variant="solid" disabled={text.trim() === ''}>
            Continue
          </Button>
        </div>
      </form>
    </Modal>
  );
}
