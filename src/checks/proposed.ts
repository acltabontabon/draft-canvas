/**
 * What a diagram proposes, said apart from what exists.
 *
 * Every analysis reads what exists by default (`document/proposed.ts`'s `existingOf`): a part or a
 * relation someone proposes is not there yet, so nothing is found about it and nothing it would
 * change is counted. What is proposed is still said, in a section of its own, so a clean report is
 * never mistaken for one that read the proposal. Asked to read the design as it would be, the
 * analyses read the file whole and the section says so (`included`).
 */
import { hasProposed, readingFile } from '../document/proposed';
import type { DraftDocument } from '../document/types';
import { labelOf, modelOf, proposedOf, shapeOf, type ArchModel } from '../model/model';

/** How an analysis reads a diagram: what exists (the default), or with what is proposed. */
export interface ReadOptions {
  /** Read the design as it would be, proposed parts and relations included. */
  proposed?: boolean;
}

/** What a diagram proposes: its parts and relations that are proposed, each by name. */
export interface ProposedSection {
  /** Whether the analysis this is beside read them (`ReadOptions.proposed`). */
  included: boolean;
  parts: { id: string; shape: string; name: string }[];
  relations: { id: string; from: string; to: string; edges: string[] }[];
}

/**
 * The file an analysis reads, and the model of exactly that file: what exists, or the file whole.
 * The model is read with `proposed` on so it is never projected a second time.
 */
export function readFor(file: DraftDocument, options: ReadOptions = {}): { file: DraftDocument; model: ArchModel } {
  const read = readingFile(file, options.proposed === true);
  return { file: read, model: modelOf(read, { proposed: true }) };
}

/** What `file` proposes, or `undefined` when it proposes nothing. Read from the file whole, whatever was analysed. */
export function proposedSection(file: DraftDocument, options: ReadOptions = {}): ProposedSection | undefined {
  if (!hasProposed(file)) return undefined;
  const whole = modelOf(file, { proposed: true });
  const { parts, relations } = proposedOf(whole);
  if (parts.length === 0 && relations.length === 0) return undefined;
  const name = (id: string) => {
    const end = whole.entities.get(id) ?? whole.boundaries.get(id);
    return end ? labelOf(end) : id;
  };
  return {
    included: options.proposed === true,
    parts: parts.map((part) => ({ id: part.id, shape: shapeOf(part), name: labelOf(part) })),
    relations: relations.map((relation) => ({ id: relation.id, from: name(relation.from), to: name(relation.to), edges: relation.edges })),
  };
}

/** The section as lines of text: `Proposed (not read): …`, or `Proposed (read with the rest): …`. */
export function proposedLines(section: ProposedSection | undefined): string[] {
  if (!section) return [];
  const lines = [section.included ? 'Proposed, read with what exists' : 'Proposed, not read (add --with-proposed to read it)'];
  for (const part of section.parts.slice(0, 40)) lines.push(`  ${part.name}`);
  if (section.parts.length > 40) lines.push(`  and ${section.parts.length - 40} more parts`);
  for (const relation of section.relations.slice(0, 40)) lines.push(`  ${relation.from} → ${relation.to}`);
  if (section.relations.length > 40) lines.push(`  and ${section.relations.length - 40} more relations`);
  return lines;
}
