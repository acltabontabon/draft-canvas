/**
 * `draftcanvas`: the headless side of Draft Canvas. It reads `.draftcanvas` files with the same
 * code the editor does (the same migrations, validation, model and renderer), prints what it
 * finds, and never changes a diagram. `discover` reads a repository the same way, into a snapshot.
 * It reads and explains; it never passes or fails a build on what it finds.
 * It has no network code and runs no other program.
 */

import pkg from '../package.json' with { type: 'json' };
import { StaticTextMeasurer, setMeasurer } from '../src/render/text/measure';
import { EXIT, run, type Args } from './commands';

const HELP = `draftcanvas ${pkg.version}

Usage
  draftcanvas inspect <diagram> [--with-proposed] [--json]
      What the diagram describes: its parts, boundaries and relations, every view.
  draftcanvas impact <diagram> <part> [--with-proposed] [--json]
      What a change to one part touches: what it reaches and is reached by, what it shares and
      crosses, which flows run over it, and what the drawing says fails if it stops.
  draftcanvas diff <before> <after> [--with-proposed] [--json]
      What changed between two versions, in the diagram's own terms.
  draftcanvas render <diagram> [--output <file.svg>] [--theme light|dark] [--view <ids>] [--transparent]
      The diagram as SVG. The same bytes on every machine.
  draftcanvas discover --repo <folder> [--scope <sub-path>] [--name <display name>] [--previous <snapshot.json>] --output <snapshot.json>
      What a repository holds, read from its files: the applications, stores and brokers a Compose
      file declares, a Spring Boot application's outline, what OpenAPI and AsyncAPI documents
      describe, and the kinds of project there are. Writes a snapshot of facts and where each was
      read, never file contents. Runs nothing, fetches nothing and changes no diagram.
  draftcanvas discover --compare <earlier.json> <later.json> [--json]
      What two snapshots of one repository say differently: new, no longer found, changed, or not
      read this time.
  draftcanvas discover --across <a.json> <b.json> [more.json …] [--json]
      What in one source may talk to what in another, where both declare the same explicit key (a
      host and port, a service name, a channel on the same brokers; never a name alone). Candidates
      only: nothing is joined.

What is proposed
  A shape or connector marked proposed shows a change someone sketched, not what exists. inspect,
  impact and diff read what exists and list what is proposed apart, under "Proposed";
  --with-proposed reads the design as it would be, with it.

Exit codes
  0 done   2 wrong input   3 could not finish
`;

/** Options that take the next argument as their value. */
const VALUED = new Set(['repo', 'output', 'theme', 'view', 'scope', 'name', 'previous', 'compare', 'across']);
const SHORT: Record<string, string> = { o: 'output', h: 'help', v: 'version' };

export function parseArgs(argv: readonly string[]): { command?: string; args: Args; error?: string } {
  const args: Args = { positional: [], flags: {} };
  let command: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--') {
      args.positional.push(...argv.slice(index + 1));
      break;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      const [raw, inline] = arg.replace(/^--?/, '').split(/=(.*)/s, 2) as [string, string | undefined];
      const name = arg.startsWith('--') ? raw : (SHORT[raw] ?? raw);
      if (VALUED.has(name)) {
        const value = inline ?? argv[++index];
        if (value === undefined) return { command, args, error: `--${name} needs a value.` };
        args.flags[name] = value;
      } else {
        args.flags[name] = true;
      }
    } else if (command === undefined) {
      command = arg;
    } else {
      args.positional.push(arg);
    }
  }
  return { command, args };
}

export async function main(argv: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const { command, args, error } = parseArgs(argv);
  if (error) return { code: EXIT.usage, stdout: '', stderr: `${error}\n` };
  if (args.flags.version) return { code: EXIT.ok, stdout: `${pkg.version}\n`, stderr: '' };
  if (!command || args.flags.help || command === 'help') return { code: command || args.flags.help ? EXIT.ok : EXIT.usage, stdout: HELP, stderr: '' };
  // No browser here, so text is measured from a fixed table: the same widths on every machine.
  setMeasurer(new StaticTextMeasurer());
  return run(command, args, pkg.version);
}
