export const MAX_PRICE_PAISA = 100_000_000;

const DECIMAL_PRICE_REGEX = /^(?:(\d+)(?:\.(\d+))?|\.(\d+))$/;

export function rupeesTextToPaisa(rawText) {
  const text = typeof rawText === 'string' ? rawText.trim() : '';

  if (!text) {
    return { ok: false, error: 'Price is required' };
  }

  const match = DECIMAL_PRICE_REGEX.exec(text);
  if (!match) {
    return {
      ok: false,
      error: 'Enter a valid non-negative price (for example 145 or 145.50)'
    };
  }

  const wholePart = match[1] ?? '0';
  const fracPart = match[2] ?? match[3] ?? '';

  if (fracPart.length > 2) {
    return { ok: false, error: 'Price cannot have more than 2 decimal places' };
  }

  const normalizedWhole = Number(wholePart);
  const normalizedCents = Number(fracPart.padEnd(2, '0'));

  if (!Number.isSafeInteger(normalizedWhole)) {
    return { ok: false, error: 'Price must be at most Rs 1,000,000.00' };
  }

  const paisa = normalizedWhole * 100 + normalizedCents;

  if (!Number.isSafeInteger(paisa) || paisa > MAX_PRICE_PAISA) {
    return { ok: false, error: 'Price must be at most Rs 1,000,000.00' };
  }

  if (paisa < 1) {
    return { ok: false, error: 'Price must be greater than 0' };
  }

  return { ok: true, paisa };
}

export function formatPaisaAsRupees(paisa) {
  if (!Number.isInteger(paisa) || paisa < 0) {
    return '0.00';
  }
  const whole = Math.floor(paisa / 100);
  const remainder = paisa % 100;
  return `${whole}.${String(remainder).padStart(2, '0')}`;
}
