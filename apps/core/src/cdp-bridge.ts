import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import WebSocket, { type RawData } from 'ws';

function rawDataToString(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

interface DevToolsTarget {
  id?: string | undefined;
  type?: string | undefined;
  title?: string | undefined;
  url?: string | undefined;
  webSocketDebuggerUrl?: string | undefined;
}

interface CdpResponseMessage {
  id?: number | undefined;
  error?: { message?: string | undefined } | undefined;
  result?: { result?: { value?: unknown } | undefined } | undefined;
}

function getDevToolsPortPath(): string {
  const base =
    process.env.APPDATA ||
    (process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : path.join(os.homedir(), '.config'));
  return path.join(base, 'Antigravity', 'DevToolsActivePort');
}

export class CdpBridge extends EventEmitter {
  ws: WebSocket | null;
  port: number | null;
  targetUrl: string | null;
  msgId: number;
  pendingCallbacks: Map<number, (res: CdpResponseMessage) => void>;
  isConnected: boolean;
  isConnecting: boolean;
  reconnectTimer: ReturnType<typeof setTimeout> | null;

  constructor() {
    super();
    this.ws = null;
    this.port = null;
    this.targetUrl = null;
    this.msgId = 1;
    this.pendingCallbacks = new Map();
    this.isConnected = false;
    this.isConnecting = false;
    this.reconnectTimer = null;
  }

  getDevToolsPort(): number | null {
    const portFilePath = getDevToolsPortPath();
    if (!fs.existsSync(portFilePath)) return null;
    try {
      const content = fs.readFileSync(portFilePath, 'utf8').trim().split('\n');
      const port = parseInt(content[0] || '', 10);
      return Number.isNaN(port) || port <= 0 ? null : port;
    } catch {
      return null;
    }
  }

  async findMainTarget(): Promise<DevToolsTarget | null> {
    this.port = this.getDevToolsPort();
    if (!this.port) return null;

    try {
      const res = await fetch(`http://127.0.0.1:${this.port}/json/list`, {
        signal: AbortSignal.timeout(3000)
      });
      if (!res.ok) return null;
      const targets = (await res.json()) as DevToolsTarget[];
      return (
        targets.find(
          (t) =>
            t.type === 'page' &&
            t.title?.includes('Antigravity') &&
            t.url &&
            (t.url.startsWith('https://127.0.0.1') || t.url.startsWith('http://127.0.0.1'))
        ) ||
        targets.find((t) => t.type === 'page' && t.url?.includes('127.0.0.1')) ||
        targets.find((t) => t.type === 'page' && t.title?.includes('Antigravity')) ||
        null
      );
    } catch {
      return null;
    }
  }

  async connect(): Promise<boolean> {
    if (this.isConnected && this.ws?.readyState === WebSocket.OPEN) {
      return true;
    }
    if (this.isConnecting) {
      return false;
    }
    this.isConnecting = true;

    try {
      const target = await this.findMainTarget();
      if (!target || !target.webSocketDebuggerUrl) {
        this.isConnecting = false;
        this.scheduleReconnect();
        return false;
      }

      const wsDebuggerUrl = target.webSocketDebuggerUrl;
      return await new Promise<boolean>((resolve) => {
        let settled = false;
        const done = (val: boolean) => {
          if (!settled) {
            settled = true;
            clearTimeout(connectTimeout);
            this.isConnecting = false;
            resolve(val);
          }
        };

        const connectTimeout = setTimeout(() => {
          try { this.ws?.close(); } catch {}
          done(false);
        }, 6000);

        try {
          if (this.ws) {
            try {
              this.ws.removeAllListeners();
              this.ws.close();
            } catch {}
            this.ws = null;
          }

          const ws = new WebSocket(wsDebuggerUrl);
          this.ws = ws;

          ws.on('open', () => {
            this.isConnected = true;
            this.emit('connected', target);
            done(true);
          });

          ws.on('message', (data) => {
            try {
              const res = JSON.parse(rawDataToString(data)) as CdpResponseMessage;
              if (res.id && this.pendingCallbacks.has(res.id)) {
                const cb = this.pendingCallbacks.get(res.id);
                this.pendingCallbacks.delete(res.id);
                if (cb) cb(res);
              }
            } catch {}
          });

          ws.on('close', () => {
            this.handleDisconnect();
            done(false);
          });

          ws.on('error', () => {
            this.handleDisconnect();
            done(false);
          });
        } catch {
          this.handleDisconnect();
          done(false);
        }
      });
    } catch {
      this.handleDisconnect();
      return false;
    }
  }

  handleDisconnect(): void {
    const wasConnected = this.isConnected;
    this.isConnected = false;
    this.isConnecting = false;
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    if (wasConnected) {
      this.emit('disconnected');
    }
    this.scheduleReconnect();
  }

  scheduleReconnect(delayMs = 3000): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.isConnected && !this.isConnecting) {
        void this.connect();
      }
    }, delayMs);
  }

  evaluate(expression: string): Promise<unknown> {
    if (!this.isConnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP is not connected'));
    }

    const ws = this.ws;
    return new Promise((resolve, reject) => {
      const id = this.msgId++;
      const timeout = setTimeout(() => {
        this.pendingCallbacks.delete(id);
        reject(new Error('CDP evaluate timed out'));
      }, 10000);

      this.pendingCallbacks.set(id, (res) => {
        clearTimeout(timeout);
        if (res.error) {
          reject(new Error(res.error.message || 'CDP Error'));
        } else {
          resolve(res.result?.result?.value);
        }
      });

      ws.send(
        JSON.stringify({
          id,
          method: 'Runtime.evaluate',
          params: {
            expression,
            returnByValue: true,
            awaitPromise: true
          }
        })
      );
    });
  }

  async injectScript(code: string): Promise<unknown> {
    return this.evaluate(`(() => { ${code} })()`);
  }

  disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.isConnected = false;
    this.isConnecting = false;
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }
}
