import { recordUse } from './history';
import { commandsFor } from './registry';
import { isStage, type CommandContext } from './types';

/**
 * Runs the command `id` as it stands right now, for a key the person gave it (`keymap.ts`).
 *
 * The command is looked up in the catalogue the registry builds for this moment, the same list ⌘K
 * would show, so a key runs nothing the palette would not offer: with nothing selected Duplicate is
 * not there to find, and its key does nothing. A command that needs an argument ("Connect to…")
 * opens the palette on its picker, as picking it there does.
 *
 * `false` when the command does not apply here.
 */
export function runCommandById(ctx: CommandContext, id: string): boolean {
  const command = commandsFor(ctx).find((entry) => entry.id === id);
  if (!command) return false;
  try {
    const result = command.run(ctx);
    if (isStage(result)) ctx.ui.openCommandPaletteOn(result);
    else recordUse(id);
  } catch (error) {
    ctx.ui.notify(error instanceof Error ? error.message : 'That command failed.', 'error');
  }
  return true;
}
