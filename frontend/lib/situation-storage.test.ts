import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearSituation,
  loadSituation,
  saveSituation,
  skipSituation,
} from './situation-storage';

const KEY = 'hausy.situation.v1';
const DAY = 24 * 60 * 60 * 1000;
const declared = { guarantee: ['caucion'], income_band: ['2000000-3000000'] };

// localStorage is not available in this test environment; a Map stands in.
function installStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  });
  return values;
}

function installThrowingStorage() {
  const fail = () => {
    throw new DOMException('blocked', 'SecurityError');
  };
  vi.stubGlobal('localStorage', {
    getItem: fail,
    setItem: fail,
    removeItem: fail,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-28T12:00:00Z'));
  installStorage();
  clearSituation();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('situation storage', () => {
  it('keeps a saved situation under its versioned key', () => {
    const values = installStorage();
    saveSituation(declared);

    expect(JSON.parse(values.get(KEY) ?? '')).toEqual({
      version: 1,
      data: declared,
      savedAt: Date.now(),
      skippedAt: null,
    });
    expect(loadSituation()).toEqual({ data: declared, skipped: false });
  });

  it('forgets the data after 90 days', () => {
    saveSituation(declared);
    vi.setSystemTime(Date.now() + 90 * DAY - 1);
    expect(loadSituation().data).toEqual(declared);
    vi.setSystemTime(Date.now() + 2);
    expect(loadSituation().data).toBeNull();
  });

  it('remembers a skip for 30 days', () => {
    skipSituation();
    expect(loadSituation()).toEqual({ data: null, skipped: true });
    vi.setSystemTime(Date.now() + 30 * DAY + 1);
    expect(loadSituation().skipped).toBe(false);
  });

  it('drops a skip once a situation is saved', () => {
    skipSituation();
    saveSituation(declared);
    expect(loadSituation()).toEqual({ data: declared, skipped: false });
  });

  it('clears everything on "Borrar mis datos"', () => {
    const values = installStorage();
    saveSituation(declared);
    clearSituation();
    expect(values.has(KEY)).toBe(false);
    expect(loadSituation()).toEqual({ data: null, skipped: false });
  });

  it.each([
    ['unreadable JSON', '{"version":1,'],
    ['another version', JSON.stringify({ version: 2, data: declared })],
    [
      'a malformed qualification',
      JSON.stringify({ version: 1, data: { guarantee: 'caucion' }, savedAt: 1 }),
    ],
    ['a missing date', JSON.stringify({ version: 1, data: declared })],
  ])('treats %s as nothing saved', (_, stored) => {
    installStorage({ [KEY]: stored });
    expect(loadSituation()).toEqual({ data: null, skipped: false });
  });

  it('reads what was last saved when storage reads but a full quota refuses writes', () => {
    const values = installStorage();
    saveSituation(declared);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
      removeItem: (key: string) => void values.delete(key),
    });
    skipSituation();
    expect(loadSituation()).toEqual({ data: null, skipped: true });
  });

  it('keeps working in memory when storage throws', () => {
    installThrowingStorage();
    expect(loadSituation()).toEqual({ data: null, skipped: false });
    saveSituation(declared);
    expect(loadSituation()).toEqual({ data: declared, skipped: false });
    clearSituation();
    skipSituation();
    expect(loadSituation()).toEqual({ data: null, skipped: true });
  });
});
