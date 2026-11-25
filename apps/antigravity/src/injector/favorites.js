import { sortScriptsWithFavorites } from '@scriptdeck/shared';

export const STORAGE_PREFIX = 'agy_favorite_scripts_';
const memoryFallbackMap = new Map();

export { sortScriptsWithFavorites };

/**
 * Returns the storage key for a project.
 */
export function getFavoritesStorageKey(project) {
  const projKey = project || '__default__';
  return `${STORAGE_PREFIX}${projKey}`;
}

/**
 * Retrieves the Set of favorited script names for a given project from localStorage/memory.
 */
export function loadFavorites(project, storage = (typeof window !== 'undefined' ? window.localStorage : null)) {
  const key = getFavoritesStorageKey(project);
  if (storage) {
    try {
      const raw = storage.getItem(key);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          return new Set(arr);
        }
      }
      return new Set();
    } catch {
      // Fallback if storage throws
    }
  }
  return new Set(memoryFallbackMap.get(key) || []);
}

/**
 * Saves the Set of favorited script names for a given project.
 */
export function saveFavorites(project, favoritesSet, storage = (typeof window !== 'undefined' ? window.localStorage : null)) {
  const key = getFavoritesStorageKey(project);
  const arr = Array.from(favoritesSet);
  if (storage) {
    try {
      storage.setItem(key, JSON.stringify(arr));
      return true;
    } catch {
      // Storage failed or quota exceeded
    }
  }
  memoryFallbackMap.set(key, arr);
  return false;
}

/**
 * Toggles a script's favorite state in client cache.
 */
export function toggleFavorite(scriptName, project, storage = (typeof window !== 'undefined' ? window.localStorage : null)) {
  const favorites = loadFavorites(project, storage);
  let isFavorite = false;
  if (favorites.has(scriptName)) {
    favorites.delete(scriptName);
    isFavorite = false;
  } else {
    favorites.add(scriptName);
    isFavorite = true;
  }
  saveFavorites(project, favorites, storage);
  return { isFavorite, favorites };
}

/**
 * Sends a toggle request to the daemon REST API.
 */
export async function toggleFavoriteRemote(scriptName, project, apiBase = 'http://127.0.0.1:54321') {
  try {
    const projParam = project ? `?project=${encodeURIComponent(project)}` : '';
    const res = await fetch(`${apiBase}/api/scripts/${encodeURIComponent(scriptName)}/favorite${projParam}`, {
      method: 'POST'
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Migrates any legacy localStorage favorites for a specific project to the daemon.
 */
export async function migrateLegacyFavorites(project, apiBase, storage = (typeof window !== 'undefined' ? window.localStorage : null)) {
  if (!storage) return;
  const key = getFavoritesStorageKey(project);
  try {
    const raw = storage.getItem(key);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length > 0) {
        const projParam = project ? `?project=${encodeURIComponent(project)}` : '';
        await fetch(`${apiBase}/api/favorites${projParam}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ favorites: arr })
        });
      }
      storage.removeItem(key);
    }
  } catch {}
}

/**
 * Migrates all legacy localStorage favorite keys across projects to the daemon.
 */
export async function migrateAllLegacyFavorites(apiBase, storage = (typeof window !== 'undefined' ? window.localStorage : null)) {
  if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function') return;
  try {
    const keysToMigrate = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(STORAGE_PREFIX)) {
        keysToMigrate.push(k);
      }
    }
    for (const k of keysToMigrate) {
      const projKey = k.slice(STORAGE_PREFIX.length);
      const proj = projKey === '__default__' ? null : projKey;
      await migrateLegacyFavorites(proj, apiBase, storage);
    }
  } catch {}
}
