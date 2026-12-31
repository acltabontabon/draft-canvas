import { AgentError } from '../agent/errors';

/**
 * Creates that were refused, kept a while so that the agent that sent one can correct it in a few ops
 * (`agent/amend.ts`) and not write it all out again. Never a diagram: in memory only, for the session
 * that sent it, gone when the page is.
 */
interface Refused {
  session: string;
  args: Record<string, unknown>;
  chars: number;
  expiresAt: number;
}

const TTL = 30 * 60_000;
const MAX_HELD = 8;
const MAX_CHARS = 8 * 1024 * 1024;
const held = new Map<string, Refused>();
const keyOf = (session: string, requestId: string) => JSON.stringify([session, requestId]);

/** Keeps `args`, and says the id it can be amended by; `undefined` where there is nothing to keep it under. */
export function holdRefused(session: string, args: Record<string, unknown>, now = Date.now()): string | undefined {
  const { requestId } = args;
  const chars = JSON.stringify(args).length;
  if (typeof requestId !== 'string' || !requestId || chars > MAX_CHARS) return undefined;
  const key = keyOf(session, requestId);
  held.delete(key);
  for (const [id, item] of held) if (item.expiresAt <= now) held.delete(id);
  while (held.size >= MAX_HELD || [...held.values()].reduce((sum, item) => sum + item.chars, chars) > MAX_CHARS) held.delete(held.keys().next().value!);
  held.set(key, { session, args, chars, expiresAt: now + TTL });
  return requestId;
}

export function refusedCreate(session: string, requestId: unknown, now = Date.now()): Record<string, unknown> {
  const found = typeof requestId === 'string' ? held.get(keyOf(session, requestId)) : undefined;
  if (!found || found.expiresAt <= now) {
    throw new AgentError('NOT_FOUND', 'No refused create with that requestId is held for this session: it expired, or it was made.', { path: '/amend', hint: 'Nothing was created. Send the whole request, without amend.' });
  }
  return found.args;
}

export function clearRefused(): void {
  held.clear();
}
