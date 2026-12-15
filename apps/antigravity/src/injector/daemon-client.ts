import { API_ROUTES, DEFAULT_PORT, getWsStreamUrl } from '@scriptdeck/shared';
import type { ProjectMetaInput } from './project-matcher.ts';
import type { ProjectScriptsApiResponse, ScriptEntry } from './state.ts';
import type { UpdateInfo } from './update-banner.ts';

export type StreamStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface FetchResponseLike {
  ok: boolean;
  status?: number;
  json: () => Promise<unknown>;
}

export type FetchImplLike = (url: string, init?: RequestInit) => Promise<FetchResponseLike>;

export interface DaemonClientOptions {
  getPort?: () => number;
  setPort?: (port: number) => void;
  getCsrfToken?: () => string | null;
  fetchImpl?: FetchImplLike;
  WebSocketImpl?: typeof WebSocket;
  pollIntervalMs?: number;
  pollMaxAttempts?: number;
  handshakeTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  initialReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
}

export interface ConnectWebSocketHandlers {
  onOpen?: () => void;
  onMessage?: (data: Record<string, unknown>) => void;
  onClose?: () => void;
  onStatusChange?: (status: StreamStatus) => void;
}

export interface ApiError extends Error {
  status?: number;
}

interface SidecarDescriptor {
  sidecarId?: string;
  status?: string;
  webPort?: number;
}

interface GetSidecarsResponse {
  sidecars?: SidecarDescriptor[];
}

export interface UpdateActionResponse {
  ok?: boolean;
  message?: string;
  alreadyUpToDate?: boolean;
  currentVersion?: string;
  targetVersion?: string;
}

function isRecoverableGatewayStatus(status?: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

/**
 * Communicates with the local ScriptDeck HTTP/WebSocket daemon and handles
 * Antigravity LanguageServer sidecar port discovery & wake-up.
 */
export class AntigravityDaemonClient {
  private readonly getPort: () => number;
  private readonly setPort: (port: number) => void;
  private readonly getCsrfToken: () => string | null;
  private readonly fetchImpl: FetchImplLike | null;
  private readonly WebSocketImpl: typeof WebSocket | null;
  private readonly pollIntervalMs: number;
  private readonly pollMaxAttempts: number;
  private readonly handshakeTimeoutMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly heartbeatTimeoutMs: number;
  private readonly initialReconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;

  private pendingResolvePromise: Promise<boolean> | null = null;
  private ws: WebSocket | null = null;
  private wsGeneration = 0;
  private wsHandlers: ConnectWebSocketHandlers = {};
  private hasConnectedEver = false;
  private streamStatus: StreamStatus = 'offline';
  private reconnectDelay: number;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatAckTimer: ReturnType<typeof setTimeout> | null = null;
  private isDestroyed = false;

  constructor(options: DaemonClientOptions = {}) {
    this.getPort = options.getPort || (() => window.__AGY_SCRIPTS_PORT__ || DEFAULT_PORT);
    this.setPort = options.setPort || ((p: number) => {
      window.__AGY_SCRIPTS_PORT__ = p;
    });
    this.getCsrfToken = options.getCsrfToken || (() => window.__APP_CONFIG__?.csrfToken || null);
    this.fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.WebSocketImpl = options.WebSocketImpl || (typeof WebSocket === 'function' ? WebSocket : null);
    this.pollIntervalMs = options.pollIntervalMs ?? 500;
    this.pollMaxAttempts = options.pollMaxAttempts ?? 16;
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 4000;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 15000;
    this.heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? 5000;
    this.initialReconnectDelayMs = options.initialReconnectDelayMs ?? 1000;
    this.maxReconnectDelayMs = options.maxReconnectDelayMs ?? 15000;
    this.reconnectDelay = this.initialReconnectDelayMs;
  }

  getApiBase(): string {
    return `http://127.0.0.1:${this.getPort()}`;
  }

  getWsBase(): string {
    return getWsStreamUrl(this.getPort());
  }

  getStreamStatus(): StreamStatus {
    return this.streamStatus;
  }

  private _setStreamStatus(next: StreamStatus): void {
    if (this.streamStatus === next) return;
    this.streamStatus = next;
    this.wsHandlers.onStatusChange?.(next);
  }

  private _clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private _clearWsTimers(): void {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    if (this.heartbeatIdleTimer) {
      clearTimeout(this.heartbeatIdleTimer);
      this.heartbeatIdleTimer = null;
    }
    if (this.heartbeatAckTimer) {
      clearTimeout(this.heartbeatAckTimer);
      this.heartbeatAckTimer = null;
    }
  }

  private _closeSocketQuietly(ws: WebSocket | null): void {
    if (!ws) return;
    try { ws.onopen = null; } catch {}
    try { ws.onmessage = null; } catch {}
    try { ws.onclose = null; } catch {}
    try { ws.onerror = null; } catch {}
    try { ws.close(); } catch {}
  }

  updateDaemonPort(newPort: number): void {
    const portNum = Number(newPort);
    if (!portNum || portNum === this.getPort()) return;
    this.setPort(portNum);
    this.reconnectDelay = this.initialReconnectDelayMs;
    this._clearReconnectTimer();

    const hadSocketOrHandlers = Boolean(
      this.ws ||
      this.hasConnectedEver ||
      this.wsHandlers.onOpen ||
      this.wsHandlers.onMessage ||
      this.wsHandlers.onClose ||
      this.wsHandlers.onStatusChange
    );

    if (this.ws) {
      this.wsGeneration++;
      this._clearWsTimers();
      this._closeSocketQuietly(this.ws);
      this.ws = null;
    }

    if (!this.isDestroyed && hadSocketOrHandlers && this.WebSocketImpl) {
      this.connectWebSocket();
    }
  }

  private async _fetchSidecars(): Promise<SidecarDescriptor[] | null> {
    const csrf = this.getCsrfToken();
    if (!csrf || !this.fetchImpl) return null;

    const init: RequestInit = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-codeium-csrf-token': csrf
      },
      body: JSON.stringify({})
    };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      init.signal = AbortSignal.timeout(1800);
    }

    try {
      const res = await this.fetchImpl('/exa.language_server_pb.LanguageServerService/GetSidecars', init);
      if (!res.ok) return null;
      const data = await res.json() as GetSidecarsResponse;
      return Array.isArray(data?.sidecars) ? data.sidecars : null;
    } catch {
      return null;
    }
  }

  async adoptRunningPortSilently(): Promise<boolean> {
    const sidecars = await this._fetchSidecars();
    if (!sidecars) return false;
    const sd = sidecars.find((s) => s.sidecarId === 'scriptdeck');
    if (sd && sd.status === 'SIDECAR_STATUS_RUNNING' && sd.webPort) {
      this.updateDaemonPort(sd.webPort);
      return true;
    }
    return false;
  }

  async resolveOrStartDaemon(onStarting?: (msg: string) => void): Promise<boolean> {
    if (this.pendingResolvePromise) {
      return this.pendingResolvePromise;
    }

    this.pendingResolvePromise = (async () => {
      try {
        const csrf = this.getCsrfToken();
        if (!csrf || !this.fetchImpl) return false;

        const existingSidecars = await this._fetchSidecars();
        const existingSd = existingSidecars?.find((s) => s.sidecarId === 'scriptdeck');
        if (existingSd && existingSd.status === 'SIDECAR_STATUS_RUNNING' && existingSd.webPort) {
          this.updateDaemonPort(existingSd.webPort);
          return true;
        }

        if (typeof onStarting === 'function') {
          onStarting('Starting plugin daemon...');
        }

        const manageInit: RequestInit = {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-codeium-csrf-token': csrf
          },
          body: JSON.stringify({
            sidecarId: 'scriptdeck',
            action: 'SIDECAR_ACTION_START'
          })
        };
        if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
          manageInit.signal = AbortSignal.timeout(4000);
        }

        const manageRes = await this.fetchImpl('/exa.language_server_pb.LanguageServerService/ManageSidecar', manageInit).catch(() => null);
        if (!manageRes || !manageRes.ok) {
          return false;
        }

        for (let attempt = 0; attempt < this.pollMaxAttempts; attempt++) {
          await new Promise((r) => setTimeout(r, this.pollIntervalMs));
          const polled = await this._fetchSidecars();
          const sd = polled?.find((s) => s.sidecarId === 'scriptdeck');
          if (sd && sd.status === 'SIDECAR_STATUS_RUNNING' && sd.webPort) {
            this.updateDaemonPort(sd.webPort);
            return true;
          }
        }
        return false;
      } catch {
        return false;
      } finally {
        this.pendingResolvePromise = null;
      }
    })();

    return this.pendingResolvePromise;
  }

  private async _fetchJson<T>(
    urlPath: string,
    options: RequestInit = {},
    { recoverDaemon = false, onStarting }: { recoverDaemon?: boolean; onStarting?: (msg: string) => void } = {}
  ): Promise<T> {
    if (!this.fetchImpl) {
      throw new Error('Fetch implementation unavailable');
    }

    const perform = async (): Promise<FetchResponseLike> => {
      const init: RequestInit = { ...options };
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' && !init.signal) {
        init.signal = AbortSignal.timeout(15000);
      }
      return this.fetchImpl!(`${this.getApiBase()}${urlPath}`, init);
    };

    try {
      const res = await perform();
      if (!res.ok) {
        const err: ApiError = new Error(`HTTP ${res.status ?? 0}`);
        if (typeof res.status === 'number') {
          err.status = res.status;
        }
        throw err;
      }
      return await res.json() as T;
    } catch (err) {
      const status = (err as ApiError)?.status;
      const shouldRecover = !status || isRecoverableGatewayStatus(status);
      if (shouldRecover) {
        const prevPort = this.getPort();
        let recovered = false;
        if (recoverDaemon) {
          recovered = await this.resolveOrStartDaemon(onStarting);
        } else {
          const adopted = await this.adoptRunningPortSilently().catch(() => false);
          recovered = adopted && this.getPort() !== prevPort;
        }
        if (recovered) {
          const retryRes = await perform();
          if (!retryRes.ok) {
            const retryErr: ApiError = new Error(`HTTP ${retryRes.status ?? 0}`);
            if (typeof retryRes.status === 'number') {
              retryErr.status = retryRes.status;
            }
            throw retryErr;
          }
          return await retryRes.json() as T;
        }
      }
      throw err;
    }
  }

  async getScripts(
    project: string | null | undefined,
    { recoverDaemon = true, onStarting }: { recoverDaemon?: boolean; onStarting?: (msg: string) => void } = {}
  ): Promise<ProjectScriptsApiResponse> {
    const query = project ? `?project=${encodeURIComponent(project)}` : '';
    const recoverOpts: { recoverDaemon: boolean; onStarting?: (msg: string) => void } = { recoverDaemon };
    if (onStarting) {
      recoverOpts.onStarting = onStarting;
    }
    return this._fetchJson<ProjectScriptsApiResponse>(`${API_ROUTES.SCRIPTS}${query}`, {}, recoverOpts);
  }

  async getProjects(): Promise<{ projects?: ProjectMetaInput[] }> {
    return this._fetchJson<{ projects?: ProjectMetaInput[] }>(API_ROUTES.PROJECTS);
  }

  async getPs(): Promise<{ scripts?: Array<ScriptEntry & { project?: string; dir?: string; labels?: string[] }> }> {
    return this._fetchJson<{ scripts?: Array<ScriptEntry & { project?: string; dir?: string; labels?: string[] }> }>(API_ROUTES.PS);
  }

  async getUpdateStatus(refresh = false): Promise<UpdateInfo> {
    const query = refresh ? '?refresh=1' : '';
    return this._fetchJson<UpdateInfo>(`${API_ROUTES.UPDATE_STATUS}${query}`, { method: 'GET' });
  }

  async applyUpdate(force = false): Promise<UpdateActionResponse> {
    const query = force ? '?force=1' : '';
    return this._fetchJson<UpdateActionResponse>(`${API_ROUTES.UPDATE}${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
  }

  async runScript(name: string, project?: string | null, { forceManual = true }: { forceManual?: boolean } = {}): Promise<unknown> {
    const query = project ? `?project=${encodeURIComponent(project)}` : '';
    return this._fetchJson(`${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/run${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ forceManual })
    }, { recoverDaemon: true });
  }

  async stopScript(name: string, project?: string | null): Promise<unknown> {
    const query = project ? `?project=${encodeURIComponent(project)}` : '';
    return this._fetchJson(`${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/stop${query}`, { method: 'POST' });
  }

  async restartScript(name: string, project?: string | null, { forceManual = true }: { forceManual?: boolean } = {}): Promise<unknown> {
    const query = project ? `?project=${encodeURIComponent(project)}` : '';
    return this._fetchJson(`${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/restart${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ forceManual })
    }, { recoverDaemon: true });
  }

  async resetScript(name: string, project?: string | null): Promise<unknown> {
    const query = project ? `?project=${encodeURIComponent(project)}` : '';
    return this._fetchJson(`${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/reset${query}`, { method: 'POST' });
  }

  async stopAll(project: string | null = null): Promise<unknown> {
    const query = project ? `?project=${encodeURIComponent(project)}` : '';
    return this._fetchJson(`${API_ROUTES.STOP_ALL}${query}`, { method: 'POST' });
  }

  async sendInput(name: string, input: string, project?: string | null): Promise<unknown> {
    const query = project ? `?project=${encodeURIComponent(project)}` : '';
    return this._fetchJson(`${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/input${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input })
    });
  }

  async toggleFavorite(name: string, project: string | null | undefined, favorite: boolean): Promise<{ ok?: boolean; isFavorite?: boolean }> {
    const query = project ? `?project=${encodeURIComponent(project)}` : '';
    return this._fetchJson<{ ok?: boolean; isFavorite?: boolean }>(`${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/favorite${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ favorite })
    });
  }

  private _sendHeartbeatPing(gen: number, ws: WebSocket): void {
    if (this.isDestroyed || gen !== this.wsGeneration || this.ws !== ws || ws.readyState !== 1) return;
    if (this.heartbeatAckTimer) return;

    try {
      ws.send(JSON.stringify({ type: 'ping' }));
    } catch {
      this._forceDropSocket(gen, ws);
      return;
    }

    if (this.heartbeatTimeoutMs > 0) {
      this.heartbeatAckTimer = setTimeout(() => {
        this.heartbeatAckTimer = null;
        if (this.isDestroyed || gen !== this.wsGeneration || this.ws !== ws) return;
        this._forceDropSocket(gen, ws);
      }, this.heartbeatTimeoutMs);
    }
  }

  private _resetHeartbeatIdleTimer(gen: number, ws: WebSocket): void {
    if (this.heartbeatIdleTimer) {
      clearTimeout(this.heartbeatIdleTimer);
      this.heartbeatIdleTimer = null;
    }
    if (this.heartbeatAckTimer) {
      clearTimeout(this.heartbeatAckTimer);
      this.heartbeatAckTimer = null;
    }
    if (this.heartbeatIntervalMs <= 0 || this.isDestroyed || gen !== this.wsGeneration) return;
    this.heartbeatIdleTimer = setTimeout(() => {
      this.heartbeatIdleTimer = null;
      this._sendHeartbeatPing(gen, ws);
    }, this.heartbeatIntervalMs);
  }

  private _scheduleReconnect(gen: number): void {
    if (this.isDestroyed || gen !== this.wsGeneration) return;
    this._clearReconnectTimer();
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(Math.round(this.reconnectDelay * 1.6), this.maxReconnectDelayMs);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.isDestroyed || gen !== this.wsGeneration) return;
      this.connectWebSocket();
    }, delay);
  }

  private _forceDropSocket(gen: number, ws: WebSocket): void {
    if (gen !== this.wsGeneration) return;
    this._clearWsTimers();
    this._closeSocketQuietly(ws);
    if (this.ws === ws) this.ws = null;
    this.wsHandlers.onClose?.();
    if (this.isDestroyed) {
      this._setStreamStatus('offline');
      return;
    }
    this._setStreamStatus('reconnecting');
    void (async () => {
      await this.adoptRunningPortSilently().catch(() => false);
      if (this.isDestroyed || gen !== this.wsGeneration) return;
      this._scheduleReconnect(gen);
    })();
  }

  connectWebSocket(handlers: ConnectWebSocketHandlers = {}): WebSocket | null {
    if (handlers.onOpen || handlers.onMessage || handlers.onClose || handlers.onStatusChange) {
      this.wsHandlers = { ...this.wsHandlers, ...handlers };
    }
    if (!this.WebSocketImpl || this.isDestroyed) return null;
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return this.ws;

    this._clearReconnectTimer();
    this._clearWsTimers();

    const gen = ++this.wsGeneration;
    this._setStreamStatus(this.hasConnectedEver ? 'reconnecting' : 'connecting');

    let ws: WebSocket;
    try {
      ws = new this.WebSocketImpl(this.getWsBase());
    } catch {
      this.ws = null;
      this._setStreamStatus('reconnecting');
      this._scheduleReconnect(gen);
      return null;
    }

    this.ws = ws;
    if (typeof window !== 'undefined') {
      window.__AGY_SCRIPTS_WS__ = ws;
    }

    if (this.handshakeTimeoutMs > 0) {
      this.handshakeTimer = setTimeout(() => {
        this.handshakeTimer = null;
        if (this.isDestroyed || gen !== this.wsGeneration || this.ws !== ws) return;
        if (ws.readyState === 0) {
          this._forceDropSocket(gen, ws);
        }
      }, this.handshakeTimeoutMs);
    }

    ws.onopen = () => {
      if (this.isDestroyed || gen !== this.wsGeneration || this.ws !== ws) return;
      if (this.handshakeTimer) {
        clearTimeout(this.handshakeTimer);
        this.handshakeTimer = null;
      }
      this.hasConnectedEver = true;
      this.reconnectDelay = this.initialReconnectDelayMs;
      this._setStreamStatus('connected');
      this._resetHeartbeatIdleTimer(gen, ws);
      this.wsHandlers.onOpen?.();
    };

    ws.onmessage = (event) => {
      if (this.isDestroyed || gen !== this.wsGeneration || this.ws !== ws) return;
      this._resetHeartbeatIdleTimer(gen, ws);
      try {
        if (typeof event.data !== 'string') return;
        const data = JSON.parse(event.data) as Record<string, unknown>;
        if (data.type === 'pong') return;
        this.wsHandlers.onMessage?.(data);
      } catch {}
    };

    ws.onclose = () => {
      if (gen !== this.wsGeneration) return;
      this._clearWsTimers();
      if (this.ws === ws) this.ws = null;
      this.wsHandlers.onClose?.();
      if (this.isDestroyed) {
        this._setStreamStatus('offline');
        return;
      }
      this._setStreamStatus('reconnecting');

      void (async () => {
        await this.adoptRunningPortSilently().catch(() => false);
        if (this.isDestroyed || gen !== this.wsGeneration) return;
        this._scheduleReconnect(gen);
      })();
    };

    ws.onerror = () => {
      // Triggers onclose in standard WebSocket implementations
    };

    return ws;
  }

  forceReconnectOrProbe(): void {
    if (this.isDestroyed || !this.WebSocketImpl) return;
    const ws = this.ws;
    if (!ws || ws.readyState === 2 || ws.readyState === 3) {
      this._clearReconnectTimer();
      this.reconnectDelay = this.initialReconnectDelayMs;
      this.connectWebSocket();
      return;
    }
    if (ws.readyState === 1) {
      this._sendHeartbeatPing(this.wsGeneration, ws);
    }
  }

  destroy(): void {
    this.isDestroyed = true;
    this.wsGeneration++;
    this._clearReconnectTimer();
    this._clearWsTimers();
    if (this.ws) {
      this._closeSocketQuietly(this.ws);
      this.ws = null;
    }
    this._setStreamStatus('offline');
  }
}
