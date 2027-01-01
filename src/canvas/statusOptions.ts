import type { InspectorSelectOption } from './InspectorSelect';

/** Whether a drawing shows what is there or a change to it (`document/proposed.ts`). */
export const STATUS_OPTIONS: InspectorSelectOption[] = [
  { value: 'existing', label: 'Existing', description: 'Drawn as what is there.' },
  { value: 'proposed', label: 'Proposed', description: 'Drawn as a change that is not there yet.' },
];
