import fs from 'fs';
import path from 'path';
import os from 'os';

/**
 * Normalizes disk paths and project keys to ensure consistent cross-platform lookup.
 */
export function normalizeProjectKey(uriOrPath) {
  if (!uriOrPath || typeof uriOrPath !== 'string') return '__default__';
  let clean = uriOrPath.trim();
  if (!clean) return '__default__';

  if (clean.startsWith('file:///')) {
    clean = decodeURIComponent(clean.replace(/^file:\/\/\/?/, ''));
  }

  // If it's a directory or path
  if (clean.includes('/') || clean.includes('\\')) {
    clean = path.normalize(clean);
    if (/^[a-zA-Z]:[/\\]/.test(clean)) {
      clean = clean[0].toLowerCase() + clean.slice(1);
    }
    return clean.toLowerCase();
  }

  return clean.toLowerCase();
}

/**
 * Resolves the persistent storage directory for favorites.json.
 */
export function getDefaultStorageFilePath() {
  const home = os.homedir();
  const sidecarDir = process.env.SIDECAR_DATA_DIR
    ? path.join(process.env.SIDECAR_DATA_DIR, 'data')
    : path.join(home, '.gemini', 'antigravity', 'sidecar_data', 'scriptdeck', 'data');

  return path.join(sidecarDir, 'favorites.json');
}

/**
 * Manages persistent favorite scripts storage with atomic writes.
 */
export class FavoritesStore {
  constructor(filePath = null) {
    this.filePath = filePath || getDefaultStorageFilePath();
    this.data = new Map(); // normalized project key -> Set of script names
    this.load();
  }

  /**
   * Loads favorites from disk. Silently recovers from missing or corrupted files.
   * Checks legacy path as fallback for seamless migration.
   */
  load() {
    this.data.clear();
    try {
      let targetFile = this.filePath;
      if (!fs.existsSync(targetFile)) {
        const home = os.homedir();
        const legacyFile = path.join(home, '.gemini', 'antigravity', 'sidecar_data', 'antigravity-script-menu', 'data', 'favorites.json');
        if (fs.existsSync(legacyFile)) {
          targetFile = legacyFile;
        }
      }

      if (fs.existsSync(targetFile)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.projects === 'object' && parsed.projects !== null) {
          for (const [projKey, scripts] of Object.entries(parsed.projects)) {
            if (Array.isArray(scripts)) {
              this.data.set(normalizeProjectKey(projKey), new Set(scripts.filter(s => typeof s === 'string')));
            }
          }
        }
      }
    } catch (err) {
      console.warn('[favorites-store] Failed to parse favorites file, initializing empty store:', err.message);
    }
  }

  /**
   * Persists favorites to disk using atomic temporary file write + rename.
   */
  save() {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      const projectsObj = {};
      for (const [key, scriptSet] of this.data.entries()) {
        if (scriptSet.size > 0) {
          projectsObj[key] = Array.from(scriptSet);
        }
      }

      const payload = JSON.stringify({ version: 1, projects: projectsObj }, null, 2);
      const tmpPath = `${this.filePath}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(tmpPath, payload, 'utf8');
      fs.renameSync(tmpPath, this.filePath);
      return true;
    } catch (err) {
      console.error('[favorites-store] Error writing favorites file:', err.message);
      return false;
    }
  }

  /**
   * Resolves the primary key and possible alias keys for a project.
   */
  _getKeys(project, projectDir = null) {
    const keys = [];
    if (projectDir) {
      keys.push(normalizeProjectKey(projectDir));
    }
    if (project) {
      const k = normalizeProjectKey(project);
      if (!keys.includes(k)) keys.push(k);
    }
    if (keys.length === 0) {
      keys.push('__default__');
    }
    return keys;
  }

  /**
   * Gets the Set of favorited script names for a project.
   */
  getFavorites(project, projectDir = null) {
    const keys = this._getKeys(project, projectDir);
    for (const key of keys) {
      const set = this.data.get(key);
      if (set && set.size > 0) {
        return new Set(set);
      }
    }
    return new Set();
  }

  /**
   * Checks if a script is favorited for a project.
   */
  isFavorite(scriptName, project, projectDir = null) {
    const favs = this.getFavorites(project, projectDir);
    return favs.has(scriptName);
  }

  /**
   * Sets the favorite status of a script.
   */
  setFavorite(scriptName, isFav, project, projectDir = null) {
    const keys = this._getKeys(project, projectDir);
    const primaryKey = keys[0];

    let currentSet = this.data.get(primaryKey);
    if (!currentSet) {
      // Check alias keys
      for (const k of keys.slice(1)) {
        if (this.data.has(k)) {
          currentSet = new Set(this.data.get(k));
          break;
        }
      }
      if (!currentSet) {
        currentSet = new Set();
      }
      this.data.set(primaryKey, currentSet);
    }

    if (isFav) {
      currentSet.add(scriptName);
    } else {
      currentSet.delete(scriptName);
    }

    // Mirror to alias keys to keep lookups synchronized
    for (const k of keys) {
      this.data.set(k, currentSet);
    }

    this.save();
    return {
      isFavorite: currentSet.has(scriptName),
      favorites: Array.from(currentSet)
    };
  }

  /**
   * Toggles the favorite status of a script.
   */
  toggleFavorite(scriptName, project, projectDir = null) {
    const current = this.isFavorite(scriptName, project, projectDir);
    return this.setFavorite(scriptName, !current, project, projectDir);
  }

  /**
   * Replaces all favorites for a project.
   */
  setFavorites(scriptsArray, project, projectDir = null) {
    const keys = this._getKeys(project, projectDir);
    const newSet = new Set(Array.isArray(scriptsArray) ? scriptsArray : []);
    for (const k of keys) {
      this.data.set(k, newSet);
    }
    this.save();
    return Array.from(newSet);
  }

  /**
   * Returns a copy of all stored data.
   */
  listAll() {
    const res = {};
    for (const [k, v] of this.data.entries()) {
      res[k] = Array.from(v);
    }
    return res;
  }
}
