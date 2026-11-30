import { DEFAULT_PORT, API_ROUTES, getApiBaseUrl, getWsStreamUrl } from '@scriptdeck/shared';

const DEFAULT_BACKOFF_MS = [1000, 2000, 5000, 10000];

export class AntigravityDaemonClient {
  constructor(options = {}) {
    this.fetch = options.fetchImpl || ((...args) => globalThis.fetch(...args));
    this.WebSocket = options.WebSocketImpl || (typeof WebSocket !== 'undefined' ? WebSocket : null);
    this.getPort = options.getPort || (() => (typeof window !== 'undefined' && window.__AGY_SCRIPTS_PORT__) || DEFAULT_PORT);
    this.setPort = options.setPort || ((port) => {
      if (typeof window !== 'undefined') window.__AGY_SCRIPTS_PORT__ = port;
    });
    this.getCsrfToken = options.getCsrfToken || (() => (typeof window !== 'undefined' ? window.__APP_CONFIG__?.csrfToken : null));
    this.backoffSchedule = options.backoffSchedule || DEFAULT_BACKOFF_MS;
    this.pollIntervalMs = options.pollIntervalMs ?? 450;
    this.pollMaxAttempts = options.pollMaxAttempts ?? 10;

    this.ws = null;
    this.wsReconnectTimer = null;
    this.reconnectAttempt = 0;
    this.inFlightStartPromise = null;
    this.destroyed = false;
    this.wsHandlers = null;
  }

  getApiBase() {
    return getApiBaseUrl(this.getPort());
  }

  getWsUrl() {
    return getWsStreamUrl(this.getPort());
  }

  updateDaemonPort(newPort) {
    const numeric = Number(newPort);
    if (!numeric || numeric <= 0 || this.getPort() === numeric) return false;
    this.setPort(numeric);
    if (this.wsHandlers && !this.destroyed) {
      this.reconnectWebSocketNow();
    }
    return true;
  }

  async querySidecarInfo(csrfToken = this.getCsrfToken()) {
    if (!csrfToken) return null;
    try {
      const res = await this.fetch('/exa.language_server_pb.LanguageServerService/GetSidecars', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Codeium-Csrf-Token': csrfToken
        },
        body: '{}'
      });
      if (!res.ok) return null;
      const data = await res.json();
      return (data.sidecars || []).find(
        (s) => s.sidecarId === 'scriptdeck' || s.sidecarId === 'antigravity-script-menu'
      ) || null;
    } catch {
      return null;
    }
  }

  async manageSidecarAction(csrfToken, action, sidecarId = 'scriptdeck') {
    if (!csrfToken) return false;
    try {
      const res = await this.fetch('/exa.language_server_pb.LanguageServerService/ManageSidecar', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Codeium-Csrf-Token': csrfToken
        },
        body: JSON.stringify({
          sidecarId,
          action,
          allProjects: true
        })
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Passively checks GetSidecars to adopt an already-running dynamic port
   * WITHOUT waking a stopped or errored daemon.
   */
  async adoptRunningPortSilently() {
    const csrfToken = this.getCsrfToken();
    if (!csrfToken) return false;
    const sidecar = await this.querySidecarInfo(csrfToken);
    if (sidecar?.status === 'SIDECAR_STATUS_RUNNING' && sidecar?.webPort) {
      const changed = this.getPort() !== Number(sidecar.webPort);
      this.setPort(Number(sidecar.webPort));
      return changed || true;
    }
    return false;
  }

  /**
   * Discovers dynamic daemon port or requests supervisor on-demand start/restart.
   * Deduplicated via concurrency guard.
   */
  resolveOrStartDaemon(onStarting = null) {
    if (this.inFlightStartPromise) {
      return this.inFlightStartPromise;
    }

    this.inFlightStartPromise = (async () => {
      try {
        const csrfToken = this.getCsrfToken();
        if (!csrfToken) return false;

        let sidecar = await this.querySidecarInfo(csrfToken);
        if (!sidecar) return false;

        if (sidecar.status === 'SIDECAR_STATUS_RUNNING' && sidecar.webPort) {
          this.updateDaemonPort(sidecar.webPort);
          return true;
        }

        if (typeof onStarting === 'function') {
          onStarting('Starting plugin daemon...');
        }

        const action = sidecar.status === 'SIDECAR_STATUS_ERRORED'
          ? 'SIDECAR_ACTION_RESTART'
          : 'SIDECAR_ACTION_ENABLE';

        await this.manageSidecarAction(csrfToken, action, sidecar.sidecarId || 'scriptdeck');

        for (let i = 0; i < this.pollMaxAttempts; i++) {
          await new Promise((r) => setTimeout(r, this.pollIntervalMs));
          sidecar = await this.querySidecarInfo(csrfToken);
          if (sidecar?.status === 'SIDECAR_STATUS_RUNNING' && sidecar?.webPort) {
            this.updateDaemonPort(sidecar.webPort);
            return true;
          }
        }
        return false;
      } catch {
        return false;
      } finally {
        this.inFlightStartPromise = null;
      }
    })();

    return this.inFlightStartPromise;
  }

  _clearReconnectTimer() {
    if (this.wsReconnectTimer) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
  }

  _closeCurrentSocket() {
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }

  reconnectWebSocketNow() {
    if (this.destroyed || !this.wsHandlers) return;
    this._clearReconnectTimer();
    this._closeCurrentSocket();
    this.connectWebSocket(this.wsHandlers);
  }

  _scheduleReconnect() {
    if (this.destroyed || this.wsReconnectTimer || !this.wsHandlers) return;
    const idx = Math.min(this.reconnectAttempt, this.backoffSchedule.length - 1);
    const delayMs = this.backoffSchedule[idx];
    this.reconnectAttempt++;

    this.wsReconnectTimer = setTimeout(async () => {
      this.wsReconnectTimer = null;
      if (this.destroyed) return;
      await this.adoptRunningPortSilently();
      if (!this.destroyed) {
        this.connectWebSocket(this.wsHandlers);
      }
    }, delayMs);
  }

  connectWebSocket(handlers = {}) {
    this.wsHandlers = handlers;
    if (this.destroyed || !this.WebSocket) return null;

    this._clearReconnectTimer();
    this._closeCurrentSocket();

    try {
      const ws = new this.WebSocket(this.getWsUrl());
      this.ws = ws;
      if (typeof window !== 'undefined') {
        window.__AGY_SCRIPTS_WS__ = ws;
      }

      ws.onopen = () => {
        this.reconnectAttempt = 0;
        handlers.onOpen?.();
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          handlers.onMessage?.(data);
        } catch {}
      };

      ws.onclose = () => {
        handlers.onClose?.();
        this._scheduleReconnect();
      };

      ws.onerror = () => {
        try { ws.close(); } catch {}
      };

      return ws;
    } catch {
      this._scheduleReconnect();
      return null;
    }
  }

  async _fetchJson(pathname, options = {}, { recoverDaemon = false, onStarting = null } = {}) {
    const execFetch = async () => {
      const init = {
        ...options,
        signal: options.signal || (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined)
      };
      return this.fetch(`${this.getApiBase()}${pathname}`, init);
    };

    try {
      const res = await execFetch();
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(`HTTP ${res.status}${text ? `: ${text}` : ''}`);
        err.status = res.status;
        throw err;
      }
      return await res.json();
    } catch (err) {
      if (recoverDaemon && !err.status) {
        const started = await this.resolveOrStartDaemon(onStarting);
        if (started) {
          const retryRes = await execFetch();
          if (!retryRes.ok) {
            throw new Error(`HTTP ${retryRes.status}`);
          }
          return await retryRes.json();
        }
      }
      throw err;
    }
  }

  _projectQuery(project) {
    return project ? `?project=${encodeURIComponent(project)}` : '';
  }

  getProjects() {
    return this._fetchJson(API_ROUTES.PROJECTS, { method: 'GET' });
  }

  getPs() {
    return this._fetchJson(API_ROUTES.PS, { method: 'GET' });
  }

  getScripts(project = null, opts = {}) {
    return this._fetchJson(
      `${API_ROUTES.SCRIPTS}${this._projectQuery(project)}`,
      { method: 'GET' },
      opts
    );
  }

  runScript(name, project = null, payload = {}) {
    return this._fetchJson(
      `${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/run${this._projectQuery(project)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceManual: true, ...(payload || {}) })
      },
      { recoverDaemon: true }
    );
  }

  stopScript(name, project = null) {
    return this._fetchJson(
      `${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/stop${this._projectQuery(project)}`,
      { method: 'POST' },
      { recoverDaemon: true }
    );
  }

  restartScript(name, project = null, payload = {}) {
    return this._fetchJson(
      `${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/restart${this._projectQuery(project)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceManual: true, ...(payload || {}) })
      },
      { recoverDaemon: true }
    );
  }

  resetScript(name, project = null) {
    return this._fetchJson(
      `${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/reset${this._projectQuery(project)}`,
      { method: 'POST' }
    );
  }

  stopAll(project = null) {
    return this._fetchJson(
      `${API_ROUTES.STOP_ALL}${this._projectQuery(project)}`,
      { method: 'POST' }
    );
  }

  sendInput(name, input, project = null) {
    return this._fetchJson(
      `${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/input${this._projectQuery(project)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input, project })
      }
    );
  }

  toggleFavorite(name, project = null, isFavorite = undefined) {
    const body = typeof isFavorite === 'boolean' ? JSON.stringify({ isFavorite }) : undefined;
    return this._fetchJson(
      `${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/favorite${this._projectQuery(project)}`,
      {
        method: 'POST',
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body
      }
    );
  }

  batchSetFavorites(favorites, project = null) {
    return this._fetchJson(
      `${API_ROUTES.FAVORITES}${this._projectQuery(project)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ favorites })
      }
    );
  }

  getUpdateStatus(refresh = false) {
    return this._fetchJson(
      `${API_ROUTES.UPDATE_STATUS}${refresh ? '?refresh=1' : ''}`,
      { method: 'GET' }
    );
  }

  applyUpdate(force = false) {
    return this._fetchJson(
      API_ROUTES.UPDATE,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
          ? AbortSignal.timeout(120000)
          : undefined
      }
    );
  }

  destroy() {
    this.destroyed = true;
    this._clearReconnectTimer();
    this._closeCurrentSocket();
  }
}
