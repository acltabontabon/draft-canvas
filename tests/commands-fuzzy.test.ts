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

describe('letters that only happen to be there', () => {
  it('takes the word that was typed, wherever it stands, over the first place each letter could', () => {
    expect(fuzzyMatch('app', 'Add Web App')?.indices).toEqual([8, 9, 10]);
    // Initials are a match, and never a better one than the word itself.
    const rows = rank('app', [entry('Add Payment Provider'), entry('Add Web App')]);
    expect(rows.map((row) => row.entry.title)).toEqual(['Add Web App', 'Add Payment Provider']);
  });

  it('never joins a real match with a guess, and still guesses when there is nothing else', () => {
    const catalog = [entry('Add Event Schema'), entry('Add DNS')];
    expect(rank('dns', catalog).map((row) => row.entry.title)).toEqual(['Add DNS']);
    expect(rank('evschm', catalog)).toMatchObject([{ entry: { title: 'Add Event Schema' }, guess: true }]);
    // Together, the letters are no guess even inside a word; two of them there say nothing.
    expect(rank('base', [entry('Restore database')])[0]!.guess).toBeUndefined();
    expect(rank('go', [entry('Edit category')])[0]!.guess).toBe(true);
  });

  it('finds a name by a word inside it, however the name is written', () => {
    const names = ['SalesService', 'OrderService', 'salesservice', 'Sales Service'].map((name) => entry(name));
    const add = entry('Add Service');
    expect(rank('service', [add, ...names]).map((row) => row.entry.title).sort()).toEqual(['Add Service', ...names.map((n) => n.title)].sort());
    for (const { entry: { title }, indices } of rank('service', names)) expect(title.slice(indices[0], indices.at(-1)! + 1)).toMatch(/^service$/i);
    // A capital starts a word, so the initials of such a name are a match too.
    expect(fuzzyMatch('os', 'OrderService')?.indices).toEqual([0, 5]);
    expect(fuzzyMatch('s', 'HTTPServer')?.indices).toEqual([4]);
  });

  it('takes two letters of a name a person gave, and not of the app\'s own words', () => {
    const add = entry('Add Data Store', ['db']);
    const given = entry('ordersdb');
    const held = entry('writes to', ['ordersdb']);
    const listed = (named: (e: CommandOption) => boolean) => rank('db', [add, given, held], undefined, named).map((row) => row.entry.title);
    expect(listed((e) => e !== add).sort()).toEqual(['Add Data Store', 'ordersdb', 'writes to']);
    expect(listed(() => false)).toEqual(['Add Data Store']);
    // The same in a script that puts no space between its words.
    expect(rank('服务', [entry('服务网关'), entry('订单服务')], undefined, () => true)).toHaveLength(2);
    // Letters picked out here and there are still a guess, whoever gave the name.
    expect(rank('dns', [entry('DNS'), entry('Dynamic notes')], undefined, () => true).map((row) => row.entry.title)).toEqual(['DNS']);
  });

  it('gives no other word as the reason unless that word is what was typed', () => {
    expect(rank('redis', [entry('Add Secret', ['credentials'])])).toEqual([]);
    // "color" is not a guess at Colour: it is another word for it.
    expect(rank('color', [entry('Colour…', ['color'])])).toMatchObject([{ via: 'color' }]);
    expect(rank('color', [entry('Colour…', ['color'])])[0]!.guess).toBeUndefined();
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

  it('takes a name typed to its end over a longer one that begins with it, however often that one is used', () => {
    const entries = [entry('Add Internet Gateway'), entry('Add Internet')];
    const used = (candidate: CommandOption) => (candidate.title === 'Add Internet Gateway' ? 2.5 : 0);
    for (const query of ['internet', 'add internet', ' Internet ']) expect(rank(query, entries, used)[0]!.entry.title, query).toBe('Add Internet');
    // Not typed out yet, it may still be either.
    expect(rank('intern', entries, used)[0]!.entry.title).toBe('Add Internet Gateway');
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
