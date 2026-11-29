import { SettingRow, SettingsSection } from './layout';

/** The editors a connected source's file can be opened in: the fixed list the desktop shell keeps (`SourceEditor` in `desktop/api.ts`). */
export type SourceEditorChoice = 'none' | 'vscode' | 'cursor' | 'idea' | 'zed';

const SOURCE_EDITORS: readonly { value: SourceEditorChoice; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'vscode', label: 'VS Code' },
  { value: 'cursor', label: 'Cursor' },
  { value: 'idea', label: 'IntelliJ IDEA' },
  { value: 'zed', label: 'Zed' },
];

/**
 * Settings → General, desktop only: which editor a file of a connected source opens in. One of a
 * fixed list; the shell builds the address itself, so nothing here names a program or a path.
 * Presentation only: whoever shows it reads the setting and writes it (`DesktopController.setSourceEditor`).
 */
export function SourceEditorSetting({ value, onChange }: { value: SourceEditorChoice; onChange: (next: SourceEditorChoice) => void }) {
  return (
    <SettingsSection title="Connected sources">
      <SettingRow
        label="Open source files in"
        control={
          <select className="dc-select" aria-label="Open source files in" value={value} onChange={(event) => onChange(event.target.value as SourceEditorChoice)}>
            {SOURCE_EDITORS.map((editor) => (
              <option key={editor.value} value={editor.value}>
                {editor.label}
              </option>
            ))}
          </select>
        }
      />
    </SettingsSection>
  );
}
