import type { Qualification } from './types';

// What a searcher declared about themselves stays on this device only: never
// in a cookie, never sent anywhere but the search request that already
// carries it. The version lets a future shape migrate or discard this one.
const KEY = 'hausy.situation.v1';
const DAY = 24 * 60 * 60 * 1000;
const KEEP_DATA = 90 * DAY;
const KEEP_SKIP = 30 * DAY;

interface StoredSituation {
  version: 1;
  data: Qualification | null;
  savedAt: number | null;
  skippedAt: number | null;
}

export interface Situation {
  data: Qualification | null;
  // "Saltar" on the interview, remembered so it does not open again.
  skipped: boolean;
}

export function isQualification(value: unknown): value is Qualification {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(
      (values) =>
        Array.isArray(values) && values.every((v) => typeof v === 'string'),
    )
  );
}

// Private mode or a full quota throws on access; the page then keeps the
// situation for as long as it is open. After a refused write, storage holds
// an older situation, so reads come from memory until a write succeeds.
let memory: string | null = null;
let writeFailed = false;

function read(): string | null {
  if (writeFailed) return memory;
  try {
    return localStorage.getItem(KEY);
  } catch {
    return memory;
  }
}

function write(stored: StoredSituation | null) {
  memory = stored && JSON.stringify(stored);
  try {
    if (memory === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, memory);
    writeFailed = false;
  } catch {
    writeFailed = true;
  }
}

function parse(raw: string | null): StoredSituation | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || !('version' in value)) {
    return null;
  }
  // Only version 1 exists; a later one migrates here or is dropped.
  if (value.version !== 1) return null;
  const { data, savedAt, skippedAt } = value as Record<string, unknown>;
  const date = (at: unknown) => (typeof at === 'number' ? at : null);
  const kept = isQualification(data) && date(savedAt) !== null ? data : null;
  return {
    version: 1,
    data: kept,
    savedAt: kept ? date(savedAt) : null,
    skippedAt: date(skippedAt),
  };
}

export function loadSituation(): Situation {
  const stored = parse(read());
  const now = Date.now();
  const fresh = (at: number | null | undefined, keep: number) =>
    at != null && now - at < keep;
  return {
    data: stored && fresh(stored.savedAt, KEEP_DATA) ? stored.data : null,
    skipped: fresh(stored?.skippedAt, KEEP_SKIP),
  };
}

export function saveSituation(data: Qualification) {
  write({ version: 1, data, savedAt: Date.now(), skippedAt: null });
}

export function skipSituation() {
  write({ version: 1, data: null, savedAt: null, skippedAt: Date.now() });
}

// "Borrar mis datos".
export function clearSituation() {
  write(null);
}
