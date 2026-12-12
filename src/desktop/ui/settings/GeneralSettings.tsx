import { useState } from 'react';
import { launchChoice, setLaunchChoice, type LaunchChoice } from '../../../lib/launch';
import type { CloseBehavior } from '../../api';
import { useDesktopController, useDesktopState } from '../../useDesktop';
import { ChoiceRow, SettingsPage, SettingsSection } from '../../../ui/settings/layout';
import { SourceEditorSetting } from '../../../ui/settings/SourceEditorSetting';

/** Settings → General: what closing the window does, and which editor a connected source's files open in. */
export function GeneralSettings() {
  const { settings, platform } = useDesktopState();
  const controller = useDesktopController();
  const place = platform === 'macos' ? 'the menu bar' : 'the system tray';
  const choices: { value: CloseBehavior; label: string; description: string }[] = [
    { value: 'tray', label: `Keep running in ${place}`, description: 'Hide the window. Reopen it from the app icon.' },
    { value: 'quit', label: 'Quit Draft Canvas', description: 'Closing the window ends the app.' },
    { value: 'ask', label: 'Ask me next time', description: 'Hide the window, then ask which behavior to keep.' },
  ];

  const [launch, setLaunch] = useState<LaunchChoice>(launchChoice);
  const launchChoices: { value: LaunchChoice; label: string; description: string }[] = [
    { value: 'home', label: 'Home', description: 'Start from Home, with your recent work and projects.' },
    { value: 'last', label: 'The diagram open last', description: 'Carry on where you left off. A file opened with Draft Canvas comes first.' },
  ];

  return (
    <SettingsPage title="General">
      <SettingsSection title="When Draft Canvas opens" group list>
        {launchChoices.map((choice) => (
          <ChoiceRow
            key={choice.value}
            type="radio"
            name="launch"
            label={choice.label}
            description={choice.description}
            checked={launch === choice.value}
            onChange={() => {
              setLaunchChoice(choice.value);
              setLaunch(choice.value);
            }}
          />
        ))}
      </SettingsSection>
      <SettingsSection title="When you close the window" group list>
        {choices.map((choice) => (
          <ChoiceRow
            key={choice.value}
            type="radio"
            name="close-behavior"
            label={choice.label}
            description={choice.description}
            checked={settings.closeBehavior === choice.value}
            onChange={() => void controller.setCloseBehavior(choice.value)}
          />
        ))}
      </SettingsSection>
      {/* The value shown is the setting as the shell holds it. Choosing an editor asks the shell,
          which asks the person in a dialog of its own; until they agree the row stays as it was,
          and after a no it still is. Nothing here shows the choice before it is made. */}
      <SourceEditorSetting value={settings.sourceEditor} onChange={(next) => void controller.setSourceEditor(next)} />
    </SettingsPage>
  );
}
