import { useState } from 'react';
import { readPreference, writePreference } from '../../lib/preferences';
import { useUiStore } from '../../store/uiStore';
import { ChoiceRow, SettingsPage, SettingsSection } from './layout';

/** Where the switch is kept: `store/living/analyse.ts`'s `WATCH_PREFERENCE`, read on every reading. */
const WATCH_PREFERENCE = 'living.watch';

/**
 * Settings → Canvas, on the web and the desktop: how the canvas behaves. This device's preferences
 * hold for every diagram. What is behind a diagram (its canvas colour and backdrop) is part of its
 * style, in Appearance.
 */
export function CanvasSettings() {
  return (
    <SettingsPage title="Canvas" lead="Suggestions are yours, on this device.">
      <SettingsSection
        title="Next-shape suggestions"
        description="Select a shape with an obvious follow-on — a queue after a topic, a worker after a queue — and Draft Canvas sketches it in place. The shape picker a dropped connector opens still lists these first."
      >
        <NextShapeSuggestions />
      </SettingsSection>
      <SettingsSection
        title="Connected sources"
        description="A diagram that cites a source is compared with it again by itself, and the Sources chip says when something you drew reads differently there. Nothing in a diagram changes until you apply it."
      >
        <WatchSources />
      </SettingsSection>
    </SettingsPage>
  );
}

/** The one switch: whether a likely next shape is sketched in place. Also in the Appearance panel's Canvas tab. */
export function NextShapeSuggestions() {
  const continuationsEnabled = useUiStore((state) => state.continuationsEnabled);
  const setContinuationsEnabled = useUiStore((state) => state.setContinuationsEnabled);
  return (
    <ChoiceRow
      type="checkbox"
      toggle
      label="Suggest the next shape while drawing"
      description={
        <>
          <kbd>Tab</kbd> adds it, <kbd>]</kbd> shows the alternatives, <kbd>Esc</kbd> waves it away.
        </>
      }
      checked={continuationsEnabled}
      onChange={(event) => setContinuationsEnabled(event.target.checked)}
    />
  );
}

/** Whether connected sources are looked at again by themselves on this device. On unless turned off. */
export function WatchSources() {
  const [on, setOn] = useState(() => readPreference(WATCH_PREFERENCE) !== 'off');
  return (
    <ChoiceRow
      type="checkbox"
      toggle
      label="Watch connected sources"
      description="In the desktop app, folders are watched while a diagram is open. In a browser, they are looked at when you come back to the tab."
      checked={on}
      onChange={(event) => {
        setOn(event.target.checked);
        writePreference(WATCH_PREFERENCE, event.target.checked ? 'on' : 'off');
      }}
    />
  );
}
