import type { CreateNodeInput } from '../document/factory';
import { technologyStart } from '../document/technologyKind';
import type { Preset } from '../lib/presets';
import { describeContext, naturalCodeSize } from '../nodes/describe';
import type { Theme } from '../render/theme/tokens';
import { shapeStartFields } from './styleStore';

/** Sample content for a fresh code card, so it is never a blank grey box. */
const CODE_SAMPLES: Record<string, string> = {
  json: '{\n  "accountId": "123",\n  "status": "CANCELLED"\n}',
};

/** What a picked tool puts on the canvas: everything about it but where. */
export function presetInput(preset: Preset, theme: Theme): Omit<CreateNodeInput, 'x' | 'y'> {
  const code = preset.type === 'code' ? (CODE_SAMPLES[preset.language ?? ''] ?? '') : undefined;
  return {
    type: preset.type,
    ...(code ? naturalCodeSize(code, describeContext(theme)) : {}),
    text: preset.text,
    // How this person's shapes of this type start ("Save as my default Service"), unless the shape
    // was picked by a name of its own, which already says what it is.
    ...(preset.start || preset.technology ? {} : shapeStartFields(preset.type)),
    // A preset that names its own colour or kind keeps it.
    ...(preset.accent ? { accent: preset.accent } : {}),
    ...(preset.noteKind ? { noteKind: preset.noteKind } : {}),
    language: preset.language,
    code,
    // Picked by one of its names ("load balancer" in the shape picker): it arrives as that kind.
    ...preset.start,
    // Picked as a technology ("kafka" in the shape picker): it arrives as that technology, with the
    // kind it implies.
    ...(preset.technology ? technologyStart(preset.type, preset.technology) : {}),
  };
}
