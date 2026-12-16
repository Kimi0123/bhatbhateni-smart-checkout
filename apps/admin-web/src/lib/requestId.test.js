import { describe, expect, it, vi } from 'vitest';
import { generateRequestId } from './requestId.js';

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('generateRequestId', () => {
  it('uses crypto.randomUUID when available', () => {
    const fakeCrypto = {
      randomUUID: vi.fn(() => '11111111-2222-4333-8444-555555555555')
    };

    expect(generateRequestId(fakeCrypto)).toBe('11111111-2222-4333-8444-555555555555');
    expect(fakeCrypto.randomUUID).toHaveBeenCalledTimes(1);
  });

  it('falls back to crypto.getRandomValues and produces a valid UUID v4 when randomUUID is missing', () => {
    const getRandomValues = vi.fn((arr) => {
      for (let i = 0; i < arr.length; i += 1) {
        arr[i] = (i * 17 + 1) & 0xff;
      }
      return arr;
    });

    const id = generateRequestId({ getRandomValues });
    expect(getRandomValues).toHaveBeenCalledTimes(1);
    expect(id).toMatch(UUID_V4_REGEX);
  });
});
