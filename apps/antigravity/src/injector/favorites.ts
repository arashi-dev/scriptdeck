import { sortScriptsWithFavorites } from '@scriptdeck/shared';

export { sortScriptsWithFavorites };

export const STORAGE_PREFIX = 'agy_scripts_favs_';
const memoryFallback = new Map<string, string[]>();

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function getFavoritesStorageKey(project?: string | null): string {
  return `${STORAGE_PREFIX}${project || '__default__'}`;
}

export function loadFavorites(project?: string | null, storage: StorageLike | null = null): Set<string> {
  const key = getFavoritesStorageKey(project);
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);

  if (store) {
    try {
      const raw = store.getItem(key);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return new Set(parsed.filter((item): item is string => typeof item === 'string'));
        }
      }
    } catch {
      // Fallback to in-memory store
    }
  }

  return new Set(memoryFallback.get(key) || []);
}

export function saveFavorites(
  project: string | null | undefined,
  favoritesSet: Iterable<string>,
  storage: StorageLike | null = null
): void {
  const key = getFavoritesStorageKey(project);
  const arr = Array.from(favoritesSet);
  memoryFallback.set(key, arr);

  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (store) {
    try {
      store.setItem(key, JSON.stringify(arr));
    } catch {
      // Ignore storage quota or sandbox errors
    }
  }
}

export function toggleFavorite(
  scriptName: string,
  project?: string | null,
  storage: StorageLike | null = null
): { favorites: Set<string>; isFavorite: boolean } {
  const favs = loadFavorites(project, storage);
  let isFavorite = false;
  if (favs.has(scriptName)) {
    favs.delete(scriptName);
    isFavorite = false;
  } else {
    favs.add(scriptName);
    isFavorite = true;
  }
  saveFavorites(project, favs, storage);
  return { favorites: favs, isFavorite };
}

export async function toggleFavoriteRemote(
  scriptName: string,
  project: string | null | undefined,
  apiBase: string
): Promise<{ ok?: boolean; script?: string; isFavorite?: boolean }> {
  const query = project ? `?project=${encodeURIComponent(project)}` : '';
  const res = await fetch(`${apiBase}/api/scripts/${encodeURIComponent(scriptName)}/favorite${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json() as Promise<{ ok?: boolean; script?: string; isFavorite?: boolean }>;
}

export async function migrateLegacyFavorites(
  project: string | null | undefined,
  apiBase: string,
  storage: StorageLike | null = null
): Promise<boolean> {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return false;

  const key = getFavoritesStorageKey(project);
  let raw: string | null = null;
  try {
    raw = store.getItem(key);
  } catch {
    return false;
  }
  if (!raw) return false;

  let favs: unknown;
  try {
    favs = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!Array.isArray(favs) || favs.length === 0) return false;

  const query = project && project !== '__default__' ? `?project=${encodeURIComponent(project)}` : '';
  const res = await fetch(`${apiBase}/api/favorites${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ favorites: favs })
  });
  if (res.ok) {
    try {
      store.removeItem?.(key);
    } catch {}
    return true;
  }
  return false;
}

export async function migrateAllLegacyFavorites(
  apiBase: string,
  storage: StorageLike | null = null
): Promise<void> {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return;

  try {
    const keys: string[] = [];
    const iterableStore = store as StorageLike & { length?: number; key?: (index: number) => string | null };
    if (typeof iterableStore.length === 'number' && typeof iterableStore.key === 'function') {
      for (let i = 0; i < iterableStore.length; i++) {
        const k = iterableStore.key(i);
        if (k && k.startsWith(STORAGE_PREFIX)) {
          keys.push(k);
        }
      }
    }
    for (const key of keys) {
      const proj = key.slice(STORAGE_PREFIX.length);
      await migrateLegacyFavorites(proj === '__default__' ? null : proj, apiBase, store).catch(() => false);
    }
  } catch {}
}
