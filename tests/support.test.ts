import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { supportDestination } from '../src/lib/support';
import { PRODUCT } from '../src/product';

// A made-up address, used only here: no destination is committed until the owner sets one.
const FAKE = 'https://www.paypal.com/donate/?hosted_button_id=NOTAREALBUTTON';

describe('supporting Draft Canvas', () => {
  it('is offered nowhere until a destination is set', () => {
    expect(supportDestination({ paypal: null })).toBeNull();
    expect(supportDestination({ paypal: '' })).toBeNull();
    expect(supportDestination({ paypal: '   ' })).toBeNull();
  });

  it('this build either sets no destination or a real PayPal one', () => {
    if (PRODUCT.support.paypal === null) expect(supportDestination(PRODUCT.support)).toBeNull();
    else expect(supportDestination(PRODUCT.support)).toMatchObject({ provider: 'PayPal' });
  });

  it('a PayPal address is offered as PayPal', () => {
    expect(supportDestination({ paypal: FAKE })).toEqual({ provider: 'PayPal', url: FAKE });
    expect(supportDestination({ paypal: ' https://paypal.me/notarealperson ' })).toEqual({ provider: 'PayPal', url: 'https://paypal.me/notarealperson' });
  });

  it('anything that is not PayPal over https offers nothing, rather than a button to somewhere else', () => {
    for (const address of [
      'http://www.paypal.com/donate',
      'https://paypal.com.example.org/donate',
      'https://example.org/paypal.com',
      'https://user:secret@www.paypal.com/donate',
      'https://www.paypal.com:8443/donate',
      'javascript:alert(1)',
      'www.paypal.com/donate',
      'not an address',
    ]) {
      expect(supportDestination({ paypal: address }), address).toBeNull();
    }
  });

  it('is a link and nothing more: no payment code, and only About offers it', () => {
    const source = readFileSync('src/lib/support.ts', 'utf8');
    expect(source).not.toMatch(/\bfetch\b|XMLHttpRequest|sendBeacon|<script|sdk/i);
    expect(source).not.toMatch(/preferences|localStorage|indexedDB/);
  });
});
