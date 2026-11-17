import fs from 'fs';
import path from 'path';
import os from 'os';
import { EventEmitter } from 'events';
import WebSocket from 'ws';

function getDevToolsPortPath() {
  const base = process.env.APPDATA ||
    (process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : path.join(os.homedir(), '.config'));
  return path.join(base, 'Antigravity', 'DevToolsActivePort');
}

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
    const portFilePath = getDevToolsPortPath();
    if (!fs.existsSync(portFilePath)) return null;
    try {
      const content = fs.readFileSync(portFilePath, 'utf8').trim().split('\n');
      const port = parseInt(content[0], 10);
      return (isNaN(port) || port <= 0) ? null : port;
    } catch {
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
        this.isConnecting = false;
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
            this.isConnecting = false;
            resolve(val);
          }
        };

        try {
          if (this.ws) {
            try {
              this.ws.removeAllListeners();
              this.ws.close();
            } catch {}
            this.ws = null;
          }

          this.ws = new WebSocket(target.webSocketDebuggerUrl);

          this.ws.on('open', () => {
            this.isConnected = true;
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

  scheduleReconnect(delayMs = 3000) {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (!this.isConnected && !this.isConnecting) {
        await this.connect();
      }
    }, delayMs);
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
