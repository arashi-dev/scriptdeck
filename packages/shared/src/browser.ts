export const DEFAULT_PORT = 54321;
export const DEFAULT_HOST = '127.0.0.1';

export const GITHUB_OWNER = 'arashi-dev';
export const GITHUB_REPO = 'scriptdeck';
export const NPM_PACKAGE_NAME = 'scriptdeck';
export const RELEASE_MANIFEST_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest/download/latest.json`;

export const SCRIPT_STATUS = {
  IDLE: 'idle',
  RUNNING: 'running',
  NEEDS_INTERACTION: 'needs_interaction',
  SUCCESS: 'success',
  FAILED: 'failed',
  STOPPED: 'stopped'
} as const;

export type ScriptStatus = (typeof SCRIPT_STATUS)[keyof typeof SCRIPT_STATUS];

export const API_ROUTES = {
  HEALTH: '/api/health',
  SCRIPTS: '/api/scripts',
  CONFIG: '/api/config',
  STREAM: '/api/stream',
  EVENTS: '/api/events',
  VIEW_STATE: '/api/view-state',
  FAVORITES: '/api/favorites',
  PS: '/api/ps',
  PROJECTS: '/api/projects',
  STOP_ALL: '/api/stop-all',
  DAEMON_STOP: '/api/daemon/stop',
  UPDATE_STATUS: '/api/update/status',
  UPDATE: '/api/update'
} as const;

export const MCP_APP_RESOURCE_URI = 'ui://scriptdeck/deck.html';
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';

export const WS_EVENT_TYPES = {
  LOG: 'log',
  PTY_DATA: 'pty_data',
  INPUT_ECHO: 'input_echo',
  STATUS: 'status',
  SCRIPTS_CHANGED: 'scripts_changed',
  CONFIG_CHANGED: 'config_changed',
  FAVORITES_CHANGED: 'favorites_changed',
  PROJECTS_CHANGED: 'projects_changed',
  SYNC: 'sync',
  NEEDS_INTERACTION: 'needs_interaction',
  INPUT_SENT: 'input_sent',
  UPDATE_STATUS: 'update_status',
  ERROR: 'error'
} as const;

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<string | number>;
}

export interface SortableScriptItem {
  name?: string | undefined;
  status?: string | undefined;
  isFavorite?: boolean | undefined;
  allowed?: boolean | undefined;
}

export type EndpointProtocol = 'http' | 'https' | 'ws' | 'wss';

export interface ExposedEndpoint {
  ip: string;
  port: number;
  transport: 'tcp';
  protocol: EndpointProtocol | null;
  display: string;
  pid?: number | null | undefined;
  processName?: string | null | undefined;
}

/**
 * Formats an IP address and TCP port, bracketing IPv6 literals.
 */
export function formatEndpointAddress(ip: string, port: number): string {
  const bare = String(ip || '').trim().replace(/^\[|\]$/g, '');
  if (!bare) return `:${port}`;
  return bare.includes(':') ? `[${bare}]:${port}` : `${bare}:${port}`;
}

/**
 * Formats an exposed endpoint as `<scheme>://ip:port` when protocol is known,
 * or plain `ip:port` when protocol is unknown.
 */
export function formatExposedEndpoint(
  endpoint: Pick<ExposedEndpoint, 'ip' | 'port' | 'protocol'> & { display?: string | undefined }
): string {
  const addr = formatEndpointAddress(endpoint.ip, endpoint.port);
  if (endpoint.protocol === 'http' || endpoint.protocol === 'https' || endpoint.protocol === 'ws' || endpoint.protocol === 'wss') {
    return `${endpoint.protocol}://${addr}`;
  }
  return addr;
}

/**
 * Formats an array of exposed endpoints into a comma-separated display string.
 */
export function formatEndpointsCommaList(
  endpoints: ReadonlyArray<ExposedEndpoint | string> | null | undefined
): string {
  if (!Array.isArray(endpoints) || endpoints.length === 0) return '';
  return endpoints
    .map((ep) => (typeof ep === 'string' ? ep : ep.display || formatExposedEndpoint(ep)))
    .filter(Boolean)
    .join(', ');
}

/**
 * Returns a navigable browser URL for HTTP/HTTPS endpoints, rewriting wildcard
 * bind addresses (`0.0.0.0`, `::`) to `127.0.0.1` while returning null for non-HTTP endpoints.
 */
export function getEndpointBrowserUrl(
  endpoint: Pick<ExposedEndpoint, 'ip' | 'port' | 'protocol'>
): string | null {
  if (endpoint.protocol !== 'http' && endpoint.protocol !== 'https') {
    return null;
  }
  const bare = String(endpoint.ip || '').trim().replace(/^\[|\]$/g, '');
  const host = !bare || bare === '0.0.0.0' || bare === '::' || bare === '*'
    ? '127.0.0.1'
    : bare;
  return `${endpoint.protocol}://${formatEndpointAddress(host, endpoint.port)}`;
}

export function getApiBaseUrl(port: number = DEFAULT_PORT, host: string = DEFAULT_HOST): string {
  return `http://${host}:${port}`;
}

export function getWsStreamUrl(port: number = DEFAULT_PORT, host: string = DEFAULT_HOST): string {
  return `ws://${host}:${port}${API_ROUTES.STREAM}`;
}

/**
 * Returns true if the script process is currently active (running or waiting for stdin).
 */
export function isActiveScriptStatus(status?: string | null): boolean {
  return status === SCRIPT_STATUS.RUNNING || status === SCRIPT_STATUS.NEEDS_INTERACTION;
}

/**
 * Returns true if the script is idle (or has no recorded execution status).
 */
export function isIdleScriptStatus(status?: string | null): boolean {
  return !status || status === SCRIPT_STATUS.IDLE;
}

/**
 * Browser-safe project identifier / filesystem path normalizer.
 * Converts file:// URIs and Windows/POSIX paths into lowercase forward-slash keys.
 */
export function normalizeProjectKey(uriOrPath?: string | null): string {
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
 * Parses a semantic version string (with optional leading "v" and build metadata).
 * Returns null if invalid.
 */
export function parseSemver(version?: string | null): ParsedSemver | null {
  if (typeof version !== 'string') return null;
  const trimmed = version.trim().replace(/^v/i, '');
  const match = trimmed.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.').map((id) => (/^\d+$/.test(id) ? Number(id) : id)) : []
  };
}

/**
 * Compares two SemVer 2.0.0 strings.
 * Returns 1 if a > b, -1 if a < b, 0 if equal (or when unparseable strings match).
 */
export function compareSemver(a?: string | null, b?: string | null): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    if (a === b) return 0;
    return String(a || '').localeCompare(String(b || ''));
  }

  for (const field of ['major', 'minor', 'patch'] as const) {
    if (pa[field] !== pb[field]) {
      return pa[field] > pb[field] ? 1 : -1;
    }
  }

  const preA = pa.prerelease;
  const preB = pb.prerelease;
  if (preA.length === 0 && preB.length === 0) return 0;
  if (preA.length === 0) return 1;
  if (preB.length === 0) return -1;

  const len = Math.max(preA.length, preB.length);
  for (let i = 0; i < len; i++) {
    if (i >= preA.length) return -1;
    if (i >= preB.length) return 1;
    const idA = preA[i];
    const idB = preB[i];
    if (idA === idB) continue;

    const numA = typeof idA === 'number';
    const numB = typeof idB === 'number';
    if (numA && numB) return (idA as number) > (idB as number) ? 1 : -1;
    if (numA && !numB) return -1;
    if (!numA && numB) return 1;
    return String(idA) < String(idB) ? -1 : 1;
  }

  return 0;
}

interface GlobalRuntimeGlobals {
  __SCRIPTDECK_VERSION__?: string;
  __SCRIPTDECK_INSTALL_MODE__?: string;
}

/**
 * Browser fallback for runtime version lookup (injected by Core Daemon via CDP).
 */
export function getRuntimeVersion(): string {
  const g = globalThis as GlobalRuntimeGlobals;
  if (typeof g !== 'undefined' && typeof g.__SCRIPTDECK_VERSION__ === 'string') {
    return g.__SCRIPTDECK_VERSION__;
  }
  return '0.0.0';
}

/**
 * Browser fallback for install mode lookup.
 */
export function getInstallMode(): string {
  const g = globalThis as GlobalRuntimeGlobals;
  if (typeof g !== 'undefined' && typeof g.__SCRIPTDECK_INSTALL_MODE__ === 'string') {
    return g.__SCRIPTDECK_INSTALL_MODE__;
  }
  return 'browser';
}

/**
 * Sorts scripts with favorites pinned first in alpha-numeric order,
 * and non-favorites partitioned with non-idle scripts first (alpha-numeric)
 * followed by idle scripts last (alpha-numeric).
 */
export function sortScriptsWithFavorites<T extends SortableScriptItem>(
  scripts: readonly T[],
  favoritesSet: Iterable<string> | null = null
): T[] {
  if (!Array.isArray(scripts)) return [];
  const favs = favoritesSet instanceof Set
    ? favoritesSet
    : (favoritesSet ? new Set(favoritesSet) : null);

  return [...scripts].sort((a, b) => {
    const aAllowed = a?.allowed !== false;
    const bAllowed = b?.allowed !== false;
    if (aAllowed !== bAllowed) {
      return aAllowed ? -1 : 1;
    }

    const aName = a.name || '';
    const bName = b.name || '';
    const aFav = favs ? favs.has(aName) : Boolean(a.isFavorite);
    const bFav = favs ? favs.has(bName) : Boolean(b.isFavorite);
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

    return aName.localeCompare(bName, undefined, {
      numeric: true,
      sensitivity: 'base'
    });
  });
}
