export const DEFAULT_PORT = 54321;
export const DEFAULT_HOST = '127.0.0.1';

export const SCRIPT_STATUS = {
  IDLE: 'idle',
  RUNNING: 'running',
  NEEDS_INTERACTION: 'needs_interaction',
  SUCCESS: 'success',
  FAILED: 'failed',
  STOPPED: 'stopped'
};

export const API_ROUTES = {
  HEALTH: '/api/health',
  SCRIPTS: '/api/scripts',
  STREAM: '/api/stream',
  VIEW_STATE: '/api/view-state',
  FAVORITES: '/api/favorites',
  PS: '/api/ps',
  PROJECTS: '/api/projects',
  STOP_ALL: '/api/stop-all',
  DAEMON_STOP: '/api/daemon/stop'
};

export const WS_EVENT_TYPES = {
  LOG: 'log',
  PTY_DATA: 'pty_data',
  INPUT_ECHO: 'input_echo',
  STATUS: 'status',
  SCRIPTS_CHANGED: 'scripts_changed',
  FAVORITES_CHANGED: 'favorites_changed',
  PROJECTS_CHANGED: 'projects_changed',
  SYNC: 'sync',
  NEEDS_INTERACTION: 'needs_interaction',
  INPUT_SENT: 'input_sent',
  ERROR: 'error'
};

export function getApiBaseUrl(port = DEFAULT_PORT, host = DEFAULT_HOST) {
  return `http://${host}:${port}`;
}

export function getWsStreamUrl(port = DEFAULT_PORT, host = DEFAULT_HOST) {
  return `ws://${host}:${port}${API_ROUTES.STREAM}`;
}

/**
 * Returns true if the script process is currently active (running or waiting for stdin).
 */
export function isActiveScriptStatus(status) {
  return status === SCRIPT_STATUS.RUNNING || status === SCRIPT_STATUS.NEEDS_INTERACTION;
}

/**
 * Returns true if the script is idle (or has no recorded execution status).
 */
export function isIdleScriptStatus(status) {
  return !status || status === SCRIPT_STATUS.IDLE;
}

/**
 * Browser-safe project identifier / filesystem path normalizer.
 * Converts file:// URIs and Windows/POSIX paths into lowercase forward-slash keys.
 */
export function normalizeProjectKey(uriOrPath) {
  if (!uriOrPath || typeof uriOrPath !== 'string') return '__default__';
  let clean = uriOrPath.trim();
  if (!clean) return '__default__';

  if (clean.startsWith('file://')) {
    try {
      clean = decodeURIComponent(clean.replace(/^file:\/\/\/?/i, ''));
    } catch {
      clean = clean.replace(/^file:\/\/\/?/i, '');
    }
    if (/^\/[a-zA-Z]:/.test(clean)) {
      clean = clean.slice(1);
    }
  }

  if (clean.includes('/') || clean.includes('\\')) {
    clean = clean.replace(/\\/g, '/').replace(/\/+/g, '/');
    if (clean.length > 1 && !/^[a-zA-Z]:\/$/.test(clean)) {
      clean = clean.replace(/\/+$/, '');
    }
  }

  return clean.toLowerCase();
}

/**
 * Sorts scripts with favorites pinned first in alpha-numeric order,
 * and non-favorites partitioned with non-idle scripts first (alpha-numeric)
 * followed by idle scripts last (alpha-numeric).
 */
export function sortScriptsWithFavorites(scripts, favoritesSet = null) {
  if (!Array.isArray(scripts)) return [];
  const favs = favoritesSet instanceof Set
    ? favoritesSet
    : (favoritesSet ? new Set(favoritesSet) : null);

  return [...scripts].sort((a, b) => {
    const aFav = favs ? favs.has(a.name) : Boolean(a.isFavorite);
    const bFav = favs ? favs.has(b.name) : Boolean(b.isFavorite);
    if (aFav !== bFav) {
      return aFav ? -1 : 1;
    }

    if (!aFav && !bFav) {
      const aIdle = isIdleScriptStatus(a.status);
      const bIdle = isIdleScriptStatus(b.status);
      if (aIdle !== bIdle) {
        return aIdle ? 1 : -1;
      }
    }

    return (a.name || '').localeCompare(b.name || '', undefined, {
      numeric: true,
      sensitivity: 'base'
    });
  });
}
