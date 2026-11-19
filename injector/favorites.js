/**
 * Favorite Scripts manager for Antigravity Script Menu
 */
export const STORAGE_PREFIX = 'agy_favorite_scripts_';
const memoryFallbackMap = new Map();

/**
 * Returns the storage key for a project.
 */
export function getFavoritesStorageKey(project) {
  const projKey = project || '__default__';
  return `${STORAGE_PREFIX}${projKey}`;
}

/**
 * Retrieves the Set of favorited script names for a given project.
 * Uses window.localStorage if available; falls back to an in-memory Map.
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
 * Toggles a script's favorite state for a given project and persists it.
 * Returns { isFavorite: boolean, favorites: Set<string> }.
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
 * Sorts scripts:
 * 1. Favorited scripts first
 * 2. Non-favorited scripts next
 * 3. Within each group: alphanumeric order (localeCompare with numeric: true)
 */
export function sortScriptsWithFavorites(scripts, favoritesSet) {
  if (!Array.isArray(scripts)) return [];
  const favs = favoritesSet instanceof Set ? favoritesSet : new Set(favoritesSet || []);
  return [...scripts].sort((a, b) => {
    const aFav = favs.has(a.name);
    const bFav = favs.has(b.name);
    if (aFav !== bFav) {
      return aFav ? -1 : 1;
    }
    return (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' });
  });
}
