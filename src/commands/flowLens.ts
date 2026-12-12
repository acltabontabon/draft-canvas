import type { DraftFlow } from '../document/types';
import { count } from '../lib/plural';
import type { CommandContext, CommandOption } from './types';

/**
 * One row of a picker that puts a flow on as the canvas lens: its title, and whether it is the one
 * showing. Shared by "Switch flow…" and by "Which flows include this?", which lists the same rows
 * for fewer flows, so a flow reads the same wherever it is offered. `pick` is what choosing it does.
 */
export function lensOption(ctx: CommandContext, flow: DraftFlow, pick: (ctx: CommandContext, flowId: string) => void): CommandOption {
  return {
    id: `switch-flow:${flow.id}`,
    title: flow.title,
    hint: ctx.editor.selectedFlowId === flow.id ? 'Current' : count(flow.steps.length, 'step'),
    run: (deep) => pick(deep, flow.id),
  };
}
