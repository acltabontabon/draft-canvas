/**
 * The signal of the step being told, as the canvas asks for it: per connector and per shape, each
 * a string out of the step's one memoized reading (`stepContextOf`), so a selector that runs for
 * every shape on every store update is two map lookups and allocates nothing.
 *
 * What a connector's signal is comes from `interaction.ts`. The one thing that reading cannot see
 * is added here: whether the connector is drawn as proposed, which takes the room it is in
 * (`store/proposed.ts`). What is only proposed is traced, never shown working.
 */
import type { DraftDocument } from '../document/types';
import type { DepthPath } from '../depth/tree';
import type { FlowPlaybackState } from '../store/editorStore';
import { drawnAsProposed } from '../store/proposed';
import { arrivalOf, type Arrival, type Messaging, type Signal } from './interaction';
import { stepContextOf } from './stepContext';

type Told = { document: DraftDocument; flowPlayback: FlowPlaybackState; path: DepthPath; outer: DraftDocument | null };

/** The signal the step tells connector `edgeId` with, or `null` when it is not one of the step's. */
export function signalForEdge(state: Told, edgeId: string): Signal | null {
  const signal = stepContextOf(state)?.signals.get(edgeId);
  if (!signal) return null;
  return drawnAsProposed(state, edgeId) ? 'trace' : signal;
}

/**
 * The messaging shape the step's connector `edgeId` lets an event go into or takes one from, as
 * one string (`stream:deliver`), or `null`. A string so a selector that asks returns a primitive.
 */
export function messagingForEdge(state: Told, edgeId: string): `${Messaging['channel']}:${Messaging['leg']}` | null {
  const through = stepContextOf(state)?.messaging.get(edgeId);
  if (!through || drawnAsProposed(state, edgeId)) return null;
  return `${through.channel}:${through.leg}`;
}

/** How many of the step's other connectors `edgeId` waits for before it is told: 0 for nearly all. */
export function waitForEdge(state: Told, edgeId: string): number {
  return stepContextOf(state)?.waits.get(edgeId) ?? 0;
}

/** How many of the step's connectors land before the one on its way to shape `nodeId`. */
export function waitForArrival(state: Told, nodeId: string): number {
  const context = stepContextOf(state);
  const landing = context?.landing.get(nodeId);
  return landing ? (context?.waits.get(landing.edgeId) ?? 0) : 0;
}

/** Which end of the step's connector `edgeId` is a Junction, where one is: the end its handoff thins out at. */
export function junctionEndOf(state: Told, edgeId: string): 'source' | 'target' | 'both' | null {
  return stepContextOf(state)?.via.get(edgeId) ?? null;
}

/** How the step's signal lands on shape `nodeId`, or `null` where none is on its way there. */
export function arrivalFor(state: Told, nodeId: string): Arrival | null {
  const context = stepContextOf(state);
  const landing = context?.landing.get(nodeId);
  if (!context || !landing) return null;
  if (drawnAsProposed(state, landing.edgeId)) return arrivalOf('trace');
  // Out of a Junction and onto a shape: the line that carried on from somewhere else ends here,
  // so it lands as a call does. Only the end that is a Junction has nothing arrive at it.
  if (landing.signal === 'handoff' && context.via.get(landing.edgeId) === 'source') return 'swell';
  return arrivalOf(landing.signal);
}
