import { describe, expect, it } from 'vitest';
import { memoryReader, type RepoReader } from '../../src/discovery/reader';
import type { SourceEvidence } from '../../src/document/types';
import { checkEvidence, checkWords } from '../../src/store/sourceCheck';

/**
 * "Check now": one element's references held against a folder, by the check the command line runs.
 * Four answers, in plain words, none of them an alarm, and an answer only for the references that
 * are this source's to hold.
 */

const SOURCE = 'src_shop';
const ref = (path: string, extra: Partial<SourceEvidence> = {}): SourceEvidence => ({ path, basis: 'observed', source: SOURCE, ...extra });
const lines = (count: number, at: number, text: string) => Array.from({ length: count }, (_, index) => (index + 1 === at ? text : '# filler')).join('\n');

describe('holding references against a folder', () => {
  const files = {
    'docker-compose.yml': lines(60, 12, '  orders:'),
    'far/compose.yml': lines(120, 110, '  orders:'),
    'empty/compose.yml': '# nothing here',
  };

  it('says still there, moved to a line, no longer found, or could not be read', async () => {
    const evidence = [
      ref('docker-compose.yml', { symbol: 'orders', line: 12 }),
      ref('far/compose.yml', { symbol: 'orders', line: 48 }),
      ref('empty/compose.yml', { symbol: 'orders', line: 1 }),
      ref('gone/compose.yml', { symbol: 'orders' }),
      ref('../outside.yml'),
    ];
    const results = await checkEvidence(SOURCE, evidence, memoryReader(files));
    expect(results.map((result) => (result ? checkWords(result) : undefined))).toEqual(['still there', 'moved to line 110', 'no longer found', 'no longer found', 'could not be read']);
  });

  it('answers only for the references that name this source', async () => {
    const evidence = [ref('docker-compose.yml', { source: 'src_other' }), { path: 'docker-compose.yml', basis: 'observed' as const }, ref('docker-compose.yml')];
    expect(await checkEvidence(SOURCE, evidence, memoryReader(files))).toEqual([undefined, undefined, { state: 'there' }]);
  });

  it('says could not be read of a file that is not text or is too large, never that it is gone', async () => {
    const reader: RepoReader = { list: async () => ({ paths: ['a.bin', 'b.yml'], truncated: false }), read: async (path) => (path === 'a.bin' ? { status: 'binary' } : { status: 'unreadable' }) };
    const results = await checkEvidence(SOURCE, [ref('a.bin'), ref('b.yml')], reader);
    expect(results.map((result) => checkWords(result!))).toEqual(['could not be read', 'could not be read']);
  });

  it('lists the folder once and reads each file once, however many references name it', async () => {
    const inner = memoryReader(files);
    let lists = 0;
    const reads: string[] = [];
    const reader: RepoReader = { list: async () => ((lists += 1), inner.list()), read: async (path) => (reads.push(path), inner.read(path)) };
    await checkEvidence(SOURCE, [ref('docker-compose.yml', { symbol: 'orders' }), ref('docker-compose.yml', { line: 3 }), ref('docker-compose.yml')], reader);
    expect(lists).toBe(1);
    expect(reads).toEqual(['docker-compose.yml']);
  });
});
