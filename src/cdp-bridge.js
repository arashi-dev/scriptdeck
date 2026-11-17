import fs from 'fs';
import path from 'path';
import os from 'os';
import { EventEmitter } from 'events';
import WebSocket from 'ws';

const DEVTOOLS_PORT_PATH = path.join(
  process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  'Antigravity',
  'DevToolsActivePort'
);

export class CdpBridge extends EventEmitter {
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

  getDevToolsPort() {
    if (!fs.existsSync(DEVTOOLS_PORT_PATH)) return null;
    try {
      const content = fs.readFileSync(DEVTOOLS_PORT_PATH, 'utf8').trim().split('\n');
      const port = parseInt(content[0], 10);
      return isNaN(port) ? null : port;
    } catch (e) {
      return null;
    }
  }

  async findMainTarget() {
    this.port = this.getDevToolsPort();
    if (!this.port) return null;

    try {
      const res = await fetch(`http://127.0.0.1:${this.port}/json/list`, {
        signal: AbortSignal.timeout(3000)
      });
      if (!res.ok) return null;
      const targets = await res.json();
      return (
        targets.find(t =>
          t.type === 'page' &&
          t.title?.includes('Antigravity') &&
          t.url &&
          (t.url.startsWith('https://127.0.0.1') || t.url.startsWith('http://127.0.0.1'))
        ) ||
        targets.find(t => t.type === 'page' && t.url?.includes('127.0.0.1')) ||
        targets.find(t => t.type === 'page' && t.title?.includes('Antigravity'))
      );
    } catch {
      return null;
    }
  }

  async connect() {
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
        this.scheduleReconnect();
        return false;
      }

      return await new Promise((resolve) => {
        let settled = false;
        const connectTimeout = setTimeout(() => {
          try { this.ws?.close(); } catch {}
          done(false);
        }, 6000);

        const done = (val) => {
          if (!settled) {
            settled = true;
            clearTimeout(connectTimeout);
            resolve(val);
          }
        };

        try {
          this.ws = new WebSocket(target.webSocketDebuggerUrl);

          this.ws.on('open', async () => {
            this.isConnected = true;
            this.isConnecting = false;
            this.emit('connected', target);
            done(true);
          });

          this.ws.on('message', (data) => {
            try {
              const res = JSON.parse(data.toString());
              if (res.id && this.pendingCallbacks.has(res.id)) {
                const cb = this.pendingCallbacks.get(res.id);
                this.pendingCallbacks.delete(res.id);
                cb(res);
              }
            } catch {}
          });

          this.ws.on('close', () => {
            this.handleDisconnect();
            done(false);
          });

          this.ws.on('error', () => {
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

  handleDisconnect() {
    this.isConnected = false;
    this.isConnecting = false;
    this.emit('disconnected');
    this.scheduleReconnect();
  }

  scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      await this.connect();
    }, 4000);
  }

  evaluate(expression) {
    if (!this.isConnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP is not connected'));
    }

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

      this.ws.send(JSON.stringify({
        id,
        method: 'Runtime.evaluate',
        params: {
          expression,
          returnByValue: true,
          awaitPromise: true
        }
      }));
    });
  }

  async injectScript(code) {
    return this.evaluate(`(() => { ${code} })()`);
  }

  disconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
    this.isConnected = false;
    this.isConnecting = false;
  }
}
