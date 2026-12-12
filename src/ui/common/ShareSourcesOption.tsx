import { useId, type ReactNode } from 'react';

/** What the one line under the option says, wherever it is asked. */
const SHARE_SOURCES_LABEL = 'Include source references';
const SHARE_SOURCES_ABOUT = 'File paths and names from your source. Off: they stay on this device.';

/**
 * The one question about source references, asked where something leaves the editor: a live
 * session, a share link, an editable picture, a download for docs, an exported file. Whoever shows
 * it shows it only for a diagram that cites or lists a source, so a diagram with no source never
 * sees it, and decides how it starts: off for what is made for other eyes, on for the exported
 * file, which is the person's own copy.
 *
 * The line that says what it is sits under the words it explains, inside the same label: it lines
 * up with them whatever the size of the box beside them, and a press on it ticks the box too. The
 * box is named by the question alone and described by the line.
 */
export function ShareSourcesOption({ checked, onChange, disabled, more }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; more?: ReactNode }) {
  const id = useId();
  return (
    <label className="dc-check dc-share-sources" data-disabled={disabled ? 'true' : undefined}>
      <input type="checkbox" checked={checked} disabled={disabled} aria-label={SHARE_SOURCES_LABEL} aria-describedby={id} onChange={(event) => onChange(event.target.checked)} />
      <span className="dc-share-sources-words">
        <span>{SHARE_SOURCES_LABEL}</span>
        <span id={id} className="dc-share-sources-about">
          {SHARE_SOURCES_ABOUT}
          {more && (
            <>
              <br />
              {more}
            </>
          )}
        </span>
      </span>
    </label>
  );
}
