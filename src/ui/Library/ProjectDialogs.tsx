import { useState } from 'react';
import type { Project } from '../../document/types';
import { isImeKeyEvent } from '../../lib/isEditableTarget';
import { Button } from '../common/Button';
import { Icon } from '../common/Icon';
import { Modal } from '../common/LazyModal';
import { useNameInHand } from './useNameInHand';
import './project-dialog.css';

/**
 * Asking before a browser project goes: its diagrams stay, back in no project. Used by the Library's
 * project view.
 */
export function DeleteProjectDialog({ project, onClose, onDelete }: { project: Project; onClose: () => void; onDelete: () => void }) {
  return (
    <Modal
      title="Delete this project?"
      onClose={onClose}
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" icon="trash" onClick={onDelete}>
            Delete
          </Button>
        </>
      }
    >
      <p>
        <strong>{project.name}</strong> will be removed.
      </p>
      <p className="dc-muted">Its diagrams are not deleted — they move back to Unorganized.</p>
    </Modal>
  );
}

/** A name for a project or a collection, new or changed. An empty one can't be submitted. */
export function ProjectNameDialog({
  title,
  submitLabel,
  submitIcon,
  initialValue,
  onClose,
  onSubmit,
}: {
  title: string;
  submitLabel: string;
  submitIcon: 'plus' | 'check';
  initialValue: string;
  onClose: () => void;
  onSubmit: (name: string) => void;
}) {
  const [value, setValue] = useState(initialValue);
  const field = useNameInHand();
  // An empty name is simply not submittable (the button says so by being disabled) — not a silent close.
  const submit = () => {
    const name = value.trim();
    if (name) onSubmit(name);
  };

  return (
    <Modal
      title={title}
      className="dc-project-dialog"
      onClose={onClose}
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="solid" icon={submitIcon} disabled={!value.trim()} onClick={submit}>
            {submitLabel}
          </Button>
        </>
      }
    >
      {title === 'New project' && <div className="dc-project-intro"><Icon name="folder" size={48} /><p>A little space for ideas that belong together.</p></div>}
      <label className="dc-field">
        <span>Name</span>
        <input
          ref={field}
          value={value}
          maxLength={200}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !isImeKeyEvent(event)) submit();
          }}
        />
      </label>
    </Modal>
  );
}
