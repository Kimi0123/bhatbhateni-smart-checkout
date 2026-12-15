import { describe, expect, it } from 'vitest';
import { formatPaisaAsRupees, rupeesTextToPaisa } from './price.js';

describe('price conversion helpers (rupees text <-> integer paisa)', () => {
  it('converts classic floating-point edge values accurately without float math', () => {
    expect(rupeesTextToPaisa('19.99')).toEqual({ ok: true, paisa: 1999 });
    expect(rupeesTextToPaisa('0.1')).toEqual({ ok: true, paisa: 10 });
    expect(rupeesTextToPaisa('0.01')).toEqual({ ok: true, paisa: 1 });
    expect(rupeesTextToPaisa('.5')).toEqual({ ok: true, paisa: 50 });
    expect(rupeesTextToPaisa('145')).toEqual({ ok: true, paisa: 14500 });
    expect(rupeesTextToPaisa('  145.50  ')).toEqual({ ok: true, paisa: 14550 });
    expect(rupeesTextToPaisa('1000000.00')).toEqual({ ok: true, paisa: 100_000_000 });
  });

  it('rejects more than 2 decimal places, zero/negative values, and malformed input', () => {
    expect(rupeesTextToPaisa('12.345').ok).toBe(false);
    expect(rupeesTextToPaisa('12.345').error).toMatch(/2 decimal places/i);

    expect(rupeesTextToPaisa('0').ok).toBe(false);
    expect(rupeesTextToPaisa('0.00').ok).toBe(false);
    expect(rupeesTextToPaisa('-10.00').ok).toBe(false);
    expect(rupeesTextToPaisa('+10.00').ok).toBe(false);
    expect(rupeesTextToPaisa('12.').ok).toBe(false);
    expect(rupeesTextToPaisa('1e2').ok).toBe(false);
    expect(rupeesTextToPaisa('12,34').ok).toBe(false);
    expect(rupeesTextToPaisa('abc').ok).toBe(false);
    expect(rupeesTextToPaisa('   ').ok).toBe(false);
    expect(rupeesTextToPaisa('1000000.01').ok).toBe(false);
  });

  it('formats integer paisa to fixed 2-decimal rupee text cleanly', () => {
    expect(formatPaisaAsRupees(1999)).toBe('19.99');
    expect(formatPaisaAsRupees(1005)).toBe('10.05');
    expect(formatPaisaAsRupees(5)).toBe('0.05');
    expect(formatPaisaAsRupees(14500)).toBe('145.00');
  });
});
