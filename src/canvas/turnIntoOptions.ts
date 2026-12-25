import type { ReactNode } from 'react';
import { CONVERTIBLE_TYPES, CONVERTIBLE_TYPE_NAMES, isConvertibleType, type ConvertibleType } from '../document/convert';
import type { DraftNodeType } from '../document/types';
import { ACTOR_ICON_OPTIONS } from './actorOptions';
import { COMPONENT_ICON_OPTIONS } from './componentOptions';
import { DATABASE_ICON_OPTIONS } from './dataStoreOptions';
import type { InspectorSelectOption } from './InspectorSelect';
import { QUEUE_ICON_OPTIONS } from './queueOptions';
import { SERVICE_ICON_OPTIONS } from './serviceOptions';

const PREFIX = 'turn-into:';

const ICONS: Record<ConvertibleType, ReactNode> = {
  service: SERVICE_ICON_OPTIONS[0]!.icon,
  database: DATABASE_ICON_OPTIONS[0]!.icon,
  queue: QUEUE_ICON_OPTIONS[0]!.icon,
  actor: ACTOR_ICON_OPTIONS[0]!.icon,
  component: COMPONENT_ICON_OPTIONS[0]!.icon,
};

/**
 * The other shapes a shape can become, for the foot of its own kind menu: someone who put down a
 * Service and meant a Data Store looks for it where the kinds are, and found only kinds of Service.
 * None for a shape that turns into nothing (a Note, a Boundary, an Artifact).
 */
export function turnIntoOptions(type: DraftNodeType): InspectorSelectOption[] {
  if (!isConvertibleType(type)) return [];
  return CONVERTIBLE_TYPES.filter((other) => other !== type).map((other) => ({
    value: `${PREFIX}${other}`,
    label: CONVERTIBLE_TYPE_NAMES[other],
    section: 'Turn into',
    icon: ICONS[other],
  }));
}

/** What a chosen option turns the shape into, or `null` when it is one of the shape's own kinds. */
export function turnedInto(value: string): ConvertibleType | null {
  return value.startsWith(PREFIX) ? (value.slice(PREFIX.length) as ConvertibleType) : null;
}
