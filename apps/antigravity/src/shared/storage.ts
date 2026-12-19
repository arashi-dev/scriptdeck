const memoryStore = new Map<string, string>();

function getSafeStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {}
  return null;
}

/**
 * Safely reads a UI preference from localStorage with an in-memory fallback
 * for isolated iframes (such as MCP App views) where storage may be blocked.
 */
export function readPref(key: string, fallback: string): string {
  const store = getSafeStorage();
  if (store) {
    try {
      const val = store.getItem(key);
      if (val !== null && val !== undefined) return val;
    } catch {}
  }
  return memoryStore.get(key) ?? fallback;
}

/**
 * Safely writes a UI preference to localStorage and mirrors it in memory.
 */
export function writePref(key: string, value: string): void {
  memoryStore.set(key, value);
  const store = getSafeStorage();
  if (store) {
    try {
      store.setItem(key, value);
    } catch {}
  }
}

/**
 * Clears the in-memory preference cache (useful in unit tests).
 */
export function clearMemoryPrefs(): void {
  memoryStore.clear();
}
