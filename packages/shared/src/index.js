export const DEFAULT_PORT = 54321;
export const DEFAULT_HOST = '127.0.0.1';

export const API_ROUTES = {
  SCRIPTS: '/api/scripts',
  STREAM: '/api/stream',
  VIEW_STATE: '/api/view-state',
  FAVORITES: '/api/favorites'
};

export const WS_EVENT_TYPES = {
  LOG: 'log',
  STATUS: 'status',
  SCRIPTS_CHANGED: 'scripts_changed',
  NEEDS_INTERACTION: 'needs_interaction',
  INPUT_SENT: 'input_sent'
};

export function getApiBaseUrl(port = DEFAULT_PORT, host = DEFAULT_HOST) {
  return `http://${host}:${port}`;
}

export function getWsStreamUrl(port = DEFAULT_PORT, host = DEFAULT_HOST) {
  return `ws://${host}:${port}${API_ROUTES.STREAM}`;
}
