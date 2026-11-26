import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';

/**
 * Lightweight HTTP + WebSocket bridge for Antigravity sidecar mode.
 * Binds ANTIGRAVITY_SIDECAR_WEB_PORT and forwards /api/* + /api/stream
 * to the persistent detached singleton daemon without owning script processes.
 */
export class SidecarBridgeServer {
  constructor({ port = 0, getTargetPort, ensureTarget = null }) {
    this.desiredPort = port;
    this.getTargetPort = getTargetPort;
    this.ensureTarget = ensureTarget;
    this.actualPort = null;
    this.httpServer = null;
    this.wss = null;
  }

  async _resolveTargetPort() {
    const port = await this.getTargetPort();
    if (port && Number(port) > 0) return Number(port);
    if (typeof this.ensureTarget === 'function') {
      const ensured = await this.ensureTarget();
      if (ensured && Number(ensured) > 0) return Number(ensured);
    }
    throw new Error('Singleton daemon port unavailable');
  }

  _proxyHttpRequest(req, res, targetPort, retried = false) {
    const headers = { ...req.headers, host: `127.0.0.1:${targetPort}` };
    const proxyReq = http.request({
      hostname: '127.0.0.1',
      port: targetPort,
      path: req.url,
      method: req.method,
      headers
    }, (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    });

    proxyReq.on('error', async (err) => {
      if (!retried && (req.method === 'GET' || req.method === 'HEAD') && typeof this.ensureTarget === 'function') {
        try {
          const recoveredPort = await this.ensureTarget();
          if (recoveredPort && recoveredPort !== targetPort) {
            this._proxyHttpRequest(req, res, recoveredPort, true);
            return;
          }
        } catch {}
      }
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Bridge upstream error: ${err.message}` }));
      } else {
        try { res.end(); } catch {}
      }
    });

    req.pipe(proxyReq);
  }

  start() {
    return new Promise((resolve, reject) => {
      this.httpServer = http.createServer(async (req, res) => {
        try {
          const targetPort = await this._resolveTargetPort();
          this._proxyHttpRequest(req, res, targetPort);
        } catch (err) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err.message }));
        }
      });

      this.wss = new WebSocketServer({ server: this.httpServer, path: '/api/stream' });
      this.wss.on('connection', async (downstreamWs) => {
        let upstreamWs = null;
        const pendingMessages = [];

        downstreamWs.on('message', (data, isBinary) => {
          if (upstreamWs && upstreamWs.readyState === WebSocket.OPEN) {
            upstreamWs.send(data, { binary: isBinary });
          } else {
            pendingMessages.push({ data, isBinary });
          }
        });

        downstreamWs.on('close', () => {
          if (upstreamWs) {
            try { upstreamWs.close(); } catch {}
          }
        });

        downstreamWs.on('error', () => {
          if (upstreamWs) {
            try { upstreamWs.close(); } catch {}
          }
        });

        try {
          const targetPort = await this._resolveTargetPort();
          upstreamWs = new WebSocket(`ws://127.0.0.1:${targetPort}/api/stream`);

          upstreamWs.on('open', () => {
            while (pendingMessages.length > 0 && upstreamWs.readyState === WebSocket.OPEN) {
              const item = pendingMessages.shift();
              upstreamWs.send(item.data, { binary: item.isBinary });
            }
          });

          upstreamWs.on('message', (data, isBinary) => {
            if (downstreamWs.readyState === WebSocket.OPEN) {
              downstreamWs.send(data, { binary: isBinary });
            }
          });

          upstreamWs.on('close', () => {
            try { downstreamWs.close(); } catch {}
          });

          upstreamWs.on('error', () => {
            try { downstreamWs.close(); } catch {}
          });
        } catch {
          try { downstreamWs.close(); } catch {}
        }
      });

      const tryListen = (portToTry) => {
        const onError = (err) => {
          if (err.code === 'EADDRINUSE' && portToTry !== 0) {
            tryListen(portToTry + 1);
          } else {
            reject(err);
          }
        };
        this.httpServer.once('error', onError);
        this.httpServer.listen(portToTry, '127.0.0.1', () => {
          this.httpServer.off('error', onError);
          this.actualPort = this.httpServer.address().port;
          resolve(this.actualPort);
        });
      };

      tryListen(this.desiredPort);
    });
  }

  stop() {
    return new Promise((resolve) => {
      if (this.wss) {
        for (const client of this.wss.clients) {
          try { client.terminate(); } catch {}
        }
        this.wss.close();
      }
      if (this.httpServer) {
        this.httpServer.close(() => resolve());
        if (typeof this.httpServer.closeAllConnections === 'function') {
          this.httpServer.closeAllConnections();
        }
      } else {
        resolve();
      }
    });
  }
}
