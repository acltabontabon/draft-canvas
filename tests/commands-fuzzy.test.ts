import { describe, expect, it } from 'vitest';
import { fold, fuzzyMatch, rank, rankLoose } from '../src/commands/fuzzy';
import type { CommandOption } from '../src/commands/types';

const noop = () => {};
const entry = (title: string, keywords?: string[]): CommandOption => ({
  id: title.toLowerCase().replace(/\W+/g, '-'),
  title,
  keywords,
  run: noop,
});

const CATALOG: CommandOption[] = [
  entry('Add Text', ['label']),
  entry('Add Note', ['remark', 'sticky']),
  entry('Add Code', ['snippet', 'json']),
  entry('Add Service', ['api', 'app']),
  entry('Add Data Store', ['db', 'database', 'sql']),
  entry('Add Queue', ['topic', 'stream']),
  entry('Add Actor', ['user', 'person']),
  entry('Connect to…', ['link', 'edge', 'arrow']),
  entry('Spotlight selection', ['focus', 'highlight']),
  entry('Start presentation', ['present', 'walkthrough']),
  entry('Canvas settings…', ['background', 'personality']),
  entry('Keyboard shortcuts', ['help']),
];

const top = (query: string) => rank(query, CATALOG).map((row) => row.entry.title);

describe('fuzzyMatch', () => {
  it('requires every query character in order', () => {
    expect(fuzzyMatch('ads', 'Add Data Store')).not.toBeNull();
    expect(fuzzyMatch('sda', 'Add Data Store')).toBeNull();
    expect(fuzzyMatch('xyz', 'Add Data Store')).toBeNull();
  });

  it('matches everything on an empty query', () => {
    expect(fuzzyMatch('', 'anything')).toEqual({ score: 0, indices: [] });
    expect(rank('', CATALOG)).toHaveLength(CATALOG.length);
  });

  it('reports the indices it matched, for highlighting', () => {
    expect(fuzzyMatch('ad', 'Add Data Store')?.indices).toEqual([0, 1]);
    expect(fuzzyMatch('ds', 'Add Data Store')?.indices).toEqual([4, 9]);
  });

  it('prefers word starts and consecutive runs over scattered letters', () => {
    const wordStarts = fuzzyMatch('ds', 'Data Store')!.score;
    const scattered = fuzzyMatch('ds', 'Address book')!.score;
    expect(wordStarts).toBeGreaterThan(scattered);
    const prefix = fuzzyMatch('spot', 'Spotlight selection')!.score;
    const later = fuzzyMatch('spot', 'Hotspot list')!.score;
    expect(prefix).toBeGreaterThan(later);
  });
});

describe('rank — the roadmap abbreviations', () => {
  it('"db" surfaces Add Data Store first', () => {
    expect(top('db')[0]).toBe('Add Data Store');
  });

  it('"conn" surfaces Connect to… first', () => {
    expect(top('conn')[0]).toBe('Connect to…');
  });

  it('"spot" surfaces Spotlight selection first', () => {
    expect(top('spot')[0]).toBe('Spotlight selection');
  });

  it('"serv" surfaces Add Service first', () => {
    expect(top('serv')[0]).toBe('Add Service');
  });

  it('a title hit outranks a keyword-only hit on a tie', () => {
    const rows = rank('present', CATALOG);
    expect(rows[0]!.entry.title).toBe('Start presentation');
  });

  it('drops entries that do not match, and a shorter title wins an otherwise equal match', () => {
    const rows = rank('add', CATALOG);
    expect(rows.every((row) => row.entry.title.startsWith('Add'))).toBe(true);
    expect(rows).toHaveLength(CATALOG.filter((c) => c.title.startsWith('Add')).length);
    const lengths = rows.map((row) => row.entry.title.length);
    expect(lengths).toEqual([...lengths].sort((a, b) => a - b));
  });

  it('applies a caller-supplied bonus without reordering a clearly better text match', () => {
    const rows = rank('spot', CATALOG, (candidate) => (candidate.title === 'Add Note' ? 1 : 0));
    expect(rows[0]!.entry.title).toBe('Spotlight selection');
  });
});

describe('fuzzyMatch — how a name is spelled', () => {
  it('ignores case and accents, and still highlights the right letters', () => {
    expect(fuzzyMatch('CAFE', 'Café orders')?.indices).toEqual([0, 1, 2, 3]);
    expect(fuzzyMatch('café', 'Cafe orders')?.indices).toEqual([0, 1, 2, 3]);
    expect(fuzzyMatch('zurich', 'Zürich region')).not.toBeNull();
    // One character out for each one in: an index into the folded text is an index into the name.
    for (const text of ['Zürich', 'Ærø', 'İstanbul', 'naïve façade', 'plain', '결제 서비스', 'ガス']) expect(fold(text)).toHaveLength(text.length);
    // An accent typed as its own mark is the same letter.
    expect(fuzzyMatch('cafe\u0301', 'Café orders')?.indices).toEqual([0, 1, 2, 3]);
    expect(fuzzyMatch('Tiền', 'Thanh toán tien')).not.toBeNull();
  });

  it('folds accents only: other scripts are matched as they are written', () => {
    // Taken apart, a Korean syllable is its sounds and a voiced kana its unvoiced one: other words.
    expect(fold('결제')).toBe('결제');
    expect(fuzzyMatch('결제', '결제 서비스')?.indices).toEqual([0, 1]);
    expect(fuzzyMatch('ガス', 'ガス料金')?.indices).toEqual([0, 1]);
    expect(fuzzyMatch('カス', 'ガス料金')).toBeNull();
    expect(fuzzyMatch('ΑΘΗΝΑ', 'Αθηνα')).not.toBeNull();
  });

  it('reads a separator in the query as spelling, not as a letter the name has to have', () => {
    const spaced = fuzzyMatch('load balancer', 'Add Load Balancer');
    expect(spaced).not.toBeNull();
    for (const typed of ['load-balancer', 'load_balancer', 'loadbalancer', '  load   balancer ']) {
      expect(fuzzyMatch(typed, 'Add Load Balancer'), typed).not.toBeNull();
    }
    // A separator the name does have is still matched where it stands, so its run is kept.
    expect(fuzzyMatch('node.js', 'Node.js')!.score).toBeGreaterThan(fuzzyMatch('node.js', 'Node jobs')!.score);
    expect(fuzzyMatch('.net', '.NET')).not.toBeNull();
  });

  it('says which keyword answered when the title could not have', () => {
    const queue = rank('topic', CATALOG)[0]!;
    expect(queue.entry.title).toBe('Add Queue');
    expect(queue.via).toBe('topic');
    // "Add Data Store" has the typed letters in its own name: nothing to explain.
    const store = rank('data', CATALOG)[0]!;
    expect(store.entry.title).toBe('Add Data Store');
    expect(store.via).toBeUndefined();
  });
});

describe('rankLoose — one slip forgiven, when nothing else matched', () => {
  const loose = (query: string) => rankLoose(query, CATALOG).map((row) => row.entry.title);

  it('finds a name typed with two letters swapped, one extra or one wrong', () => {
    // None of these is found by `rank`: the letters are not all there in order.
    for (const typed of ['sevrice', 'servvice', 'serbice']) {
      expect(rank(typed, CATALOG), typed).toEqual([]);
      expect(loose(typed), typed).toEqual(['Add Service']);
    }
    // A letter left out needs no forgiving: what is there is still in order, and `rank` finds it.
    expect(top('servce')).toEqual(['Add Service']);
    expect(loose('servce')).toEqual(['Add Service']);
    expect(loose('spotlihgt')).toEqual(['Spotlight selection']);
    expect(loose('keybaord short')).toEqual(['Keyboard shortcuts']);
  });

  it('forgives the slip in a word still being typed', () => {
    expect(loose('presnet')).toEqual(['Start presentation']);
  });

  it('reaches a keyword too, and says which', () => {
    const rows = rankLoose('databsae', CATALOG);
    expect(rows.map((row) => row.entry.title)).toEqual(['Add Data Store']);
    expect(rows[0]!.via).toBe('database');
  });

  it('guesses nothing from a short word, a wrong first letter or two slips', () => {
    expect(loose('quue')).toEqual([]);
    expect(loose('zervice')).toEqual([]);
    expect(loose('sevrcie')).toEqual([]);
    expect(loose('zzzzqq')).toEqual([]);
    expect(loose('')).toEqual([]);
  });

  it('asks every typed word to be in the same name', () => {
    expect(loose('sevrice canvas')).toEqual([]);
  });

  it('is deterministic, and keeps a handicap and a bonus in the order', () => {
    const entries: CommandOption[] = [
      { ...entry('Arrange snug'), handicap: 0.5 },
      entry('Arrange diagram'),
      entry('Add Range'),
    ];
    const first = rankLoose('arrnage', entries).map((row) => row.entry.title);
    expect(first).toEqual(['Arrange diagram', 'Arrange snug']);
    expect(rankLoose('arrnage', entries).map((row) => row.entry.title)).toEqual(first);
    expect(rankLoose('arrnage', entries, (candidate) => (candidate.title === 'Arrange snug' ? 2 : 0))[0]!.entry.title).toBe('Arrange snug');
  });

  it('stays bounded on a large catalogue', () => {
    const many: CommandOption[] = Array.from({ length: 5000 }, (_, i) => entry(`Service number ${i} in the payments platform`, ['orders', 'ledger']));
    const started = performance.now();
    expect(rankLoose('paymnets', many)).toHaveLength(5000);
    // Generous: this is a guard against something quadratic, not a benchmark.
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('rank — the start of the name in a title', () => {
  const proxy = entry('Add Reverse Proxy', ['tls termination', 'nginx']);
  const certificate = { ...entry('Add TLS Certificate', ['ssl', 'https']), nameStart: 4 };

  it('counts as the start of the title, so a keyword that begins the same way does not outrank it', () => {
    expect(rank('tls', [proxy, certificate])[0]!.entry.title).toBe('Add TLS Certificate');
    expect(rank('tl', [proxy, certificate])[0]!.entry.title).toBe('Add TLS Certificate');
    // Without it the title can never earn what the keyword does: this is the order that was wrong.
    expect(rank('tls', [proxy, { ...certificate, nameStart: undefined }])[0]!.entry.title).toBe('Add Reverse Proxy');
  });

  it('is earned only at the start of the name, not at a later word of it', () => {
    const plain = { ...certificate, nameStart: undefined };
    expect(rank('cert', [certificate])[0]!.score).toBe(rank('cert', [plain])[0]!.score);
    expect(rank('tls', [certificate])[0]!.score).toBeGreaterThan(rank('tls', [plain])[0]!.score);
  });

  it('still shows what was typed in the title', () => {
    expect(rank('tls', [certificate])[0]!.indices).toEqual([4, 5, 6]);
  });
});
