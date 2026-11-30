import { describe, expect, it } from 'vitest';
import { CURRENT_VERSION } from '../src/document/types';

// Draft Canvas 2.x saves formats from v35 up. If this line minted its own v35, a 2.x file and a 1.x
// file could carry the same number with different meanings, and either line would misread the
// other's files instead of refusing them (#271). So 1.x's format stays at 34: a fix that needs a new
// field belongs in 2.x.
describe('the 1.x document format', () => {
  it('is frozen at v34', () => {
    expect(CURRENT_VERSION).toBe(34);
  });
});
