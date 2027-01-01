import { runsConnectors } from '../document/boundaryKinds';
import { canCollapse, canExpand } from '../document/collapse';
import { boundariesRound } from '../document/belonging';
import { boundariesFor, fittedBox } from '../document/containment';
import { displayNameFor } from '../document/factory';
import { isFloor } from '../document/folding';
import { pipelineEnd } from '../document/technologyKind';
import type { DraftNode } from '../document/types';
import { BOUNDARY_PRESET_OPTION_LABELS } from '../lib/nodeKindLabels';
import { headerRoom, outermostSelected } from '../store/editorStore';
import { nodeIndex } from '../store/selectors';
import { groupSelected, GROUP_KINDS } from './grouping';
import type { Command, CommandContext, CommandOption, CommandStage } from './types';

/**
 * Which Boundary shapes stand in, chosen by name: one picker for putting them in one that is drawn,
 * in a new one made round them, or back out of the one they are in. A shape is dragged into a
 * Boundary beside it; this is for one a screen away, one of six inside each other, and for a Boundary
 * itself, which a drop never nests.
 */
export const PUT_IN_BOUNDARY = 'put-in-boundary';

const nameOf = (node: DraftNode) => displayNameFor(node).split('\n')[0]!.trim();

/** "AWS › Shop VPC": where a Boundary is, for telling two private subnets apart. */
export function pathOf(ctx: CommandContext, id: string): string {
  return boundariesRound(nodeIndex(ctx.editor.document.nodes), id).map(nameOf).join(' › ');
}

/** The Boundary every one of these stands directly in, if it is one. */
function sharedParent(ctx: CommandContext, members: readonly DraftNode[]): DraftNode | undefined {
  const parent = members[0]?.parentId;
  return parent && members.every((node) => node.parentId === parent) ? nodeIndex(ctx.editor.document.nodes).get(parent) : undefined;
}

/** Whether a drawn Boundary could take these: what decides if a menu has a row for it. */
export function couldBePutIn(ctx: CommandContext, ids: readonly string[]): boolean {
  return boundariesFor(ctx.editor.document, ids).length > 0;
}

export function putInStage(ctx: CommandContext, ids: readonly string[]): CommandStage {
  const { document } = ctx.editor;
  const members = outermostSelected(document.nodes, ids);
  const moving = members.map((node) => node.id);
  const parent = sharedParent(ctx, members);
  const round = members.length === 1 ? 'round it' : 'round them';
  const drawn = boundariesFor(document, moving).map(({ boundary }): CommandOption => {
    const path = pathOf(ctx, boundary.id);
    const kind = BOUNDARY_PRESET_OPTION_LABELS[boundary.boundaryPreset ?? 'boundary'];
    return {
      id: `put-in:${boundary.id}`,
      title: nameOf(boundary),
      hint: path || kind,
      glyph: 'boundary',
      keywords: [kind, path, boundary.technology ?? ''].filter(Boolean),
      run: (inner) => void inner.editor.putInBoundary(moving, boundary.id),
    };
  });
  return {
    prompt: `Put ${members.length === 1 ? nameOf(members[0]!) : `${members.length} shapes`} in`,
    options: [
      ...drawn,
      ...(parent ? [takeOutCommand(parent, moving)] : []),
      ...GROUP_KINDS.map(({ id, title, keywords, products = [], ...as }): CommandOption => ({
        id: `put-in-new:${id}`,
        title: `New ${title} ${round}`,
        glyph: 'boundary',
        keywords: ['wrap', 'group', ...keywords, ...products],
        run: () => groupSelected(as),
      })),
      { id: 'put-in-new:boundary', title: `New boundary ${round}`, glyph: 'boundary', keywords: ['wrap', 'group', 'plain'], run: () => groupSelected() },
    ],
  };
}

function takeOutCommand(parent: DraftNode, ids: readonly string[]): Command {
  return {
    id: 'take-out-of-boundary',
    title: `Take out of ${nameOf(parent)}`,
    group: 'selection',
    keywords: ['move out', 'leave', 'outside', 'unnest', 'boundary'],
    hint: 'Beside it',
    run: (inner) => void inner.editor.takeOutOfBoundary(ids),
  };
}

/** What applies to where the selected shapes stand, for one shape or several. */
export function containmentCommands(ctx: CommandContext, ids: readonly string[]): Command[] {
  const { document } = ctx.editor;
  const members = outermostSelected(document.nodes, ids);
  if (members.length === 0) return [];
  const moving = members.map((node) => node.id);
  const parent = sharedParent(ctx, members);
  const commands: Command[] = [
    {
      id: PUT_IN_BOUNDARY,
      title: 'Put in boundary…',
      group: 'selection',
      glyph: 'boundary',
      keywords: ['move to boundary', 'move into', 'nest', 'wrap', 'inside', 'place inside', 'container', 'reparent'],
      run: (inner) => putInStage(inner, moving),
    },
  ];
  if (parent) {
    commands.push(takeOutCommand(parent, moving), {
      id: 'select-around',
      title: `Select ${nameOf(parent)}`,
      group: 'selection',
      keywords: ['parent', 'outer', 'boundary around', 'container', 'up'],
      hint: 'The boundary around it',
      run: (inner) => inner.editor.setSelection({ nodes: [parent.id], edges: [] }),
    });
  }
  commands.push(...foldCommands(ctx, members));
  const loose = members.filter((node) => isFloor(node) && standsLoose(ctx, node)).map((node) => node.id);
  if (loose.length > 0) {
    commands.push({
      id: 'fit-to-contents',
      title: 'Fit to contents',
      group: 'selection',
      keywords: ['shrink', 'tighten', 'resize boundary', 'empty space', 'trim', 'hug'],
      hint: 'Nothing in it moves',
      run: (inner) => void inner.editor.fitBoundaries(loose),
    });
  }
  return commands;
}

/**
 * Drawing Boundaries collapsed, and opening them again. The button in a Boundary's own corner does the same;
 * this is for several at once, and for the keyboard. What is in one is still there, and still counted.
 */
export function foldCommands(ctx: CommandContext, members: readonly DraftNode[]): Command[] {
  const row = (collapsed: boolean, ids: string[]): Command[] => {
    if (ids.length === 0) return [];
    const verb = collapsed ? 'Collapse' : 'Expand';
    return [
      {
        id: collapsed ? 'boundary-collapse' : 'boundary-expand',
        title: ids.length === 1 ? verb : `${verb} ${ids.length} boundaries`,
        group: 'selection',
        glyph: 'boundary',
        keywords: collapsed ? ['fold', 'compact', 'minimize', 'hide contents', 'close', 'shrink'] : ['unfold', 'open', 'show contents', 'maximize', 'detail'],
        hint: collapsed ? 'One shape; nothing in it changes' : 'Back to what it holds',
        // On a card it is what comes first. An open Boundary has what goes in it to offer before this.
        ...(collapsed ? {} : { primary: true }),
        run: (inner) => void inner.editor.collapseBoundaries(ids, collapsed),
      },
    ];
  };
  const { document } = ctx.editor;
  return [
    ...row(false, members.filter((node) => canExpand(node)).map((node) => node.id)),
    ...row(true, members.filter((node) => canCollapse(document, node)).map((node) => node.id)),
  ];
}

/** Whether a Boundary's box is not already the one it would be fitted to. */
function standsLoose(ctx: CommandContext, node: DraftNode): boolean {
  const box = fittedBox(ctx.editor.document, node, headerRoom(node));
  return box !== undefined && (box.x !== node.x || box.y !== node.y || box.width !== node.width || box.height !== node.height);
}

/**
 * For a connector of a data pipeline that is drawn on its own: into the runtime that is drawn, or a
 * new one round it. Only ever offered. Where it runs is worth drawing when somebody asks about it.
 */
export function runtimeCommands(ctx: CommandContext, node: DraftNode): Command[] {
  if (!pipelineEnd(node)) return [];
  const { nodes } = ctx.editor.document;
  if (boundariesRound(nodeIndex(nodes), node.id).some(runsConnectors)) return [];
  const runtime = nodes.find(runsConnectors);
  return [
    {
      id: 'put-in-runtime',
      title: runtime ? `Put in ${nameOf(runtime)}` : 'Put in connector runtime',
      group: 'selection',
      glyph: 'boundary',
      keywords: ['runtime', 'worker cluster', 'inside', 'host', 'kafka connect', 'msk connect'],
      hint: runtime ? 'Where the other connectors run' : 'A new one round it',
      run: (inner) => {
        if (runtime) inner.editor.putInBoundary([node.id], runtime.id);
        else groupSelected(GROUP_KINDS.find((kind) => kind.id === 'runtime'));
      },
    },
  ];
}
