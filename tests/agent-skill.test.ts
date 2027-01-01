import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CROWDED_BOUNDARY, CROWDED_VIEW } from '../src/agent/advice';
import { CONTRACT_VERSION } from '../src/agent/capabilities';
import { CREATE_FIELDS, ROOM_FIELDS } from '../src/agent/fields';
import { ELEMENT_TYPE_ALIASES, ELEMENT_TYPE_NAMES, GROUP_KINDS, NOTE_FORM_NAMES, resolveType } from '../src/agent/vocabulary';
import { LIMITS } from '../src/document/limits';
import { ACCENTS, CODE_LANGUAGES, CONNECTOR_KINDS, EDGE_SEMANTICS } from '../src/document/types';
import { productNamedIn } from '../src/nodes/technology';
import { skillPairingsJson } from '../scripts/agent-schemas';

/**
 * The agent skill (`skills/draft-canvas/`) is installed into agents' skill folders and read there, far
 * from this code. Its checker script and instructions restate the app's vocabulary and thresholds;
 * these tests fail when the app changes them and the skill hasn't caught up.
 */

const SKILL = join(__dirname, '..', 'skills', 'draft-canvas');
const checker = readFileSync(join(SKILL, 'scripts', 'check_diagram.py'), 'utf8');
const skillMd = readFileSync(join(SKILL, 'SKILL.md'), 'utf8');

function python(): string | undefined {
  for (const command of ['python3', 'python']) {
    const found = spawnSync(command, ['-c', 'import sys; print(sys.version_info >= (3, 9))'], { encoding: 'utf8' });
    if (found.status === 0 && found.stdout.trim() === 'True') return command;
  }
  return undefined;
}
const interpreter = python();

/** Every technology `draft.py` can write: the survey's stores, brokers and providers, its frameworks
 *  and its languages, each as `product` names it. Run from the scripts folder, which `-I` leaves off
 *  the path, so it is added by hand. */
const DRAFTED_TECHNOLOGIES = `
import json, os, sys
sys.dont_write_bytecode = True
sys.path.insert(0, os.getcwd())
import draft, scan_repo as s
names = {name for name, _, _ in s.KNOWN.values()}
names |= {name for _, name, _ in s.FRAMEWORKS if name not in draft.NOT_PRODUCTS}
names |= {language.split('/')[0] for language in s.LANGUAGES.values()}
print(json.dumps(sorted({draft.product(name) for name in names})))
`;

/** The quoted strings of one `NAME = {...}` set in the Python checker. */
function pythonSet(name: string): string[] {
  const match = new RegExp(`^${name} = \\{([^}]*)\\}`, 'ms').exec(checker);
  if (!match) throw new Error(`no ${name} set in check_diagram.py`);
  return [...match[1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!).sort();
}

describe('the agent skill', () => {
  it('says in the file every session loads what the skill is for and how to draw well, and no more', () => {
    // It was held to 300 bytes for a rename benchmark, with "Draft Canvas diagrams." for a
    // description: no agent chose the skill unless it was named, and one that did learned how to
    // rename. The description is what an agent decides by; the body is the handful of rules that
    // decide how a diagram comes out, and where the rest is. Still small: it is read every time.
    const description = /^description: (.+)$/m.exec(skillMd)?.[1] ?? '';
    for (const word of ['architecture', 'diagram', 'C4', 'flow', 'repository', 'update', 'review']) expect(description, word).toContain(word);
    expect(description.length).toBeLessThanOrEqual(1024);
    for (const rule of ['Never send positions or sizes', 'layout.primaryFlow', 'linked junctions', 'read the receipt', 'picture of it', 'Draw from a description']) expect(skillMd, rule).toContain(rule);
    expect(Buffer.byteLength(skillMd)).toBeLessThanOrEqual(3200);
  });

  it('names exactly the element types, meanings, behaviours and colours the app accepts', () => {
    expect(pythonSet('TYPES')).toEqual([...ELEMENT_TYPE_NAMES].sort());
    expect(pythonSet('SEMANTICS')).toEqual([...EDGE_SEMANTICS].sort());
    expect(pythonSet('KINDS')).toEqual([...CONNECTOR_KINDS].sort());
    expect(pythonSet('COLORS')).toEqual([...ACCENTS].sort());
    expect(pythonSet('GROUP_KINDS')).toEqual(Object.keys(GROUP_KINDS).sort());
    expect(pythonSet('NOTE_KINDS')).toEqual([...NOTE_FORM_NAMES].sort());
    expect(pythonSet('LANGUAGES')).toEqual([...CODE_LANGUAGES].sort());
  });

  it('allows exactly the fields a create request may carry', () => {
    // An unknown field refuses the whole request, after the checker called it ready to send.
    expect(pythonSet('REQUEST_FIELDS')).toEqual([...CREATE_FIELDS.request].sort());
    expect(pythonSet('ROOM_FIELDS')).toEqual([...ROOM_FIELDS].sort());
    expect(pythonSet('GROUP_FIELDS')).toEqual([...CREATE_FIELDS.group].sort());
    expect(pythonSet('ELEMENT_FIELDS')).toEqual([...CREATE_FIELDS.element].sort());
    expect(pythonSet('RELATIONSHIP_FIELDS')).toEqual([...CREATE_FIELDS.relationship].sort());
    expect(pythonSet('FLOW_FIELDS')).toEqual([...CREATE_FIELDS.flow].sort());
    expect(pythonSet('NOTE_FIELDS')).toEqual([...CREATE_FIELDS.note].sort());
    expect(pythonSet('SEQUENCE_FIELDS')).toEqual([...CREATE_FIELDS.sequence].sort());
  });

  it('knows the meanings each pair of element types takes, as the editor does', () => {
    // `npm run agent:schemas` rewrites the file when the capability matrix changes.
    expect(readFileSync(join(SKILL, 'scripts', 'pairings.json'), 'utf8')).toBe(skillPairingsJson());
  });

  it('accepts exactly the aliases the app resolves', () => {
    for (const alias of pythonSet('ALIASES')) expect(resolveType(alias), alias).toBeDefined();
    expect(pythonSet('ALIASES')).toEqual([...ELEMENT_TYPE_ALIASES].sort());
  });

  it('names only error codes the tools answer with, and every code language', () => {
    const playbook = readFileSync(join(SKILL, 'references', 'mcp-playbook.md'), 'utf8');
    const named = [...playbook.matchAll(/`([A-Z][A-Z_]{2,})`/g)].map((m) => m[1]!);
    expect(named.length).toBeGreaterThan(10);
    // The app's codes, and the ones the desktop broker answers with before a request reaches it.
    const known = new Set(
      [
        readFileSync(join(__dirname, '..', 'src', 'agent', 'errors.ts'), 'utf8'),
        readFileSync(join(__dirname, '..', 'src-tauri', 'src', 'agent', 'broker.rs'), 'utf8'),
      ]
        .flatMap((source) => [...source.matchAll(/['"]([A-Z][A-Z_]{2,})['"]/g)].map((m) => m[1]!)),
    );
    expect(named.filter((code) => !known.has(code))).toEqual([]);
    const modeling = readFileSync(join(SKILL, 'references', 'modeling.md'), 'utf8');
    const languages = /`language` — one of ([^.]+)\./.exec(modeling)?.[1] ?? '';
    expect([...languages.matchAll(/`([a-z]+)`/g)].map((m) => m[1]!).sort()).toEqual([...CODE_LANGUAGES].sort());
  });

  // The refusal table is what an agent does when told no. Most UNSUPPORTED refusals are a request
  // the app won't draw that way and says what to send instead (only an unreadable file is the
  // person's to fix), and DUPLICATE_FLOW from an add means "update the flow that is there".
  it('tells an agent what the app itself says to do for each refusal', () => {
    const playbook = readFileSync(join(SKILL, 'references', 'mcp-playbook.md'), 'utf8');
    const row = (code: string) => {
      const found = playbook.split('\n').find((line) => line.startsWith(`| \`${code}\``));
      if (!found) throw new Error(`no row for ${code}`);
      const [, meaning, todo] = found.split(' | ');
      return { meaning: meaning ?? '', todo: todo ?? '' };
    };
    const unsupported = row('UNSUPPORTED');
    expect(unsupported.meaning).toMatch(/relationship|pairing|self-loop/);
    expect(unsupported.todo).toMatch(/resend|send/i);
    // What the add's own refusal says: "change it with {op:"update", id, set:{steps}} instead".
    const errors = readFileSync(join(__dirname, '..', 'src', 'agent', 'patch.ts'), 'utf8');
    expect(errors).toContain('change it with {op:"update", id:"${same.id}", set:{steps}} instead');
    expect(row('DUPLICATE_FLOW').todo).toContain('{op: "update", id, set: {steps}}');
    const notFound = row('NOT_FOUND');
    expect(notFound.meaning).toMatch(/previewId/);
    expect(notFound.meaning).toMatch(/starter/);
  });

  it('teaches technologies the app shows as logos', () => {
    // Agents copy the example and the vocabulary's examples, so neither may draw the advisory below.
    const technologies: string[] = [];
    const walk = (room: { nodes?: { technology?: string; inside?: object }[] }) => {
      for (const node of room.nodes ?? []) {
        if (node.technology) technologies.push(node.technology);
        if (node.inside) walk(node.inside);
      }
    };
    walk(JSON.parse(readFileSync(join(SKILL, 'references', 'example-create.json'), 'utf8')));
    const vocabulary = readFileSync(join(SKILL, 'references', 'vocabulary.md'), 'utf8');
    for (const row of vocabulary.matchAll(/^\|[^|\n]*\| `[a-z-]+`[^|\n]*\|([^|\n]*)\|$/gm)) {
      technologies.push(...[...row[1]!.matchAll(/`([^`]+)`/g)].map((m) => m[1]!));
    }
    expect(technologies.length).toBeGreaterThan(30);
    expect(technologies.filter((t) => productNamedIn(t))).toEqual([]);
  });

  it.skipIf(!interpreter)('drafts each technology as the product whose logo the app shows', () => {
    // A technology that starts with a known product but isn't one ("Anthropic API", "TypeScript,
    // Express") shows a plain mark and draws an advisory on create: an update to fix every draft.
    const run = spawnSync(interpreter!, ['-I', '-c', DRAFTED_TECHNOLOGIES], { cwd: join(SKILL, 'scripts'), encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    const technologies = JSON.parse(run.stdout) as string[];
    expect(technologies.length).toBeGreaterThan(100);
    const flagged = technologies.filter((t) => productNamedIn(t));
    expect(flagged).toEqual([]);
  });

  it.skipIf(!interpreter)('reads a type word as the app does wherever it sorts elements by type', () => {
    // "External System" is the app's external-system and "Junction" its junction (`typeNameOf`); the
    // checker compared the raw word, so a junction counted as an element and an external was asked
    // for its technology.
    const request = {
      title: 'Shop',
      groups: [{ id: 'partners', label: 'Partners' }],
      nodes: [
        { id: 'web', type: 'gateway', label: 'Gateway', description: 'Takes requests.', technology: 'NGINX' },
        { id: 'pay', type: 'External System', label: 'Payments', description: 'Takes payments.', group: 'partners' },
        { id: 'ship', type: 'external-system', label: 'Shipping', description: 'Ships orders.', group: 'partners' },
        { id: 'j', type: 'Junction', label: 'A' },
      ],
      relationships: [{ id: 'r1', from: 'web', to: 'pay', label: 'Charges' }, { id: 'r2', from: 'web', to: 'ship', label: 'Books' }],
    };
    const run = spawnSync(interpreter!, ['-I', join(SKILL, 'scripts', 'check_diagram.py'), '-', '--json'], { input: JSON.stringify(request), encoding: 'utf8' });
    const report = JSON.parse(run.stdout) as { warnings: string[] };
    const said = report.warnings.join('\n');
    expect(said).toContain('groups only external systems');
    expect(said).not.toMatch(/no technology on/);
    expect(said).not.toMatch(/"?j"? connect to nothing/);
  });

  it('warns at the app’s own crowding thresholds', () => {
    expect(checker).toContain(`'viewElements': ${CROWDED_VIEW}`);
    expect(checker).toContain(`'boundaryMembers': ${CROWDED_BOUNDARY}`);
  });

  it('holds a classification to the lengths the app does', () => {
    expect(checker).toContain(`'classification': ${LIMITS.maxClassificationLength}`);
    expect(checker).toContain(`'classifications': ${LIMITS.maxClassifications}`);
  });

  it('says which tool contract it was written for, and it is this one', () => {
    // Bumping CONTRACT_VERSION means re-reading the skill against the new tools, then bumping its
    // `contract` and `version` (so installed copies are replaced; see src-tauri/src/agent/skill.rs).
    expect(skillMd).toContain(`contract: "${CONTRACT_VERSION}"`);
  });
});
