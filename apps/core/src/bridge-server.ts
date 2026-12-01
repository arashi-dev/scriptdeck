import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, WebSocket, type RawData } from 'ws';

export interface SidecarBridgeServerOptions {
  port?: number | undefined;
  getTargetPort: () => number | null | undefined | Promise<number | null | undefined>;
  ensureTarget?: (() => Promise<number | null | undefined>) | null | undefined;
}

interface PendingMessage {
  data: RawData;
  isBinary: boolean;
}

/**
 * Lightweight HTTP + WebSocket bridge for Antigravity sidecar mode.
 * Binds ANTIGRAVITY_SIDECAR_WEB_PORT and forwards /api/* + /api/stream
 * to the persistent detached singleton daemon without owning script processes.
 */
export class SidecarBridgeServer {
  desiredPort: number;
  getTargetPort: () => number | null | undefined | Promise<number | null | undefined>;
  ensureTarget: (() => Promise<number | null | undefined>) | null;
  actualPort: number | null;
  httpServer: http.Server | null;
  wss: WebSocketServer | null;

  constructor({ port = 0, getTargetPort, ensureTarget = null }: SidecarBridgeServerOptions) {
    this.desiredPort = port;
    this.getTargetPort = getTargetPort;
    this.ensureTarget = ensureTarget;
    this.actualPort = null;
    this.httpServer = null;
    this.wss = null;
  }

  async _resolveTargetPort(): Promise<number> {
    const port = await this.getTargetPort();
    if (port && Number(port) > 0) return Number(port);
    if (typeof this.ensureTarget === 'function') {
      const ensured = await this.ensureTarget();
      if (ensured && Number(ensured) > 0) return Number(ensured);
    }
    throw new Error('Singleton daemon port unavailable');
  }

  _proxyHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    targetPort: number,
    retried = false
  ): void {
    const headers: http.OutgoingHttpHeaders = { ...req.headers, host: `127.0.0.1:${targetPort}` };
    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: targetPort,
        path: req.url,
        method: req.method,
        headers
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('error', (err) => {
      void (async () => {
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
      })();
    });

    req.pipe(proxyReq);
  }

  start(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        void (async () => {
          try {
            const targetPort = await this._resolveTargetPort();
            this._proxyHttpRequest(req, res, targetPort);
          } catch (err) {
            res.writeHead(502, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: (err as Error).message }));
          }
        })();
      });
      this.httpServer = server;

      this.wss = new WebSocketServer({ server, path: '/api/stream' });
      this.wss.on('connection', (downstreamWs) => {
        let upstreamWs: WebSocket | null = null;
        const pendingMessages: PendingMessage[] = [];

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

        void (async () => {
          try {
            const targetPort = await this._resolveTargetPort();
            const ws = new WebSocket(`ws://127.0.0.1:${targetPort}/api/stream`);
            upstreamWs = ws;

            ws.on('open', () => {
              while (pendingMessages.length > 0 && ws.readyState === WebSocket.OPEN) {
                const item = pendingMessages.shift();
                if (item) {
                  ws.send(item.data, { binary: item.isBinary });
                }
              }
            });

            ws.on('message', (data, isBinary) => {
              if (downstreamWs.readyState === WebSocket.OPEN) {
                downstreamWs.send(data, { binary: isBinary });
              }
            });

            ws.on('close', () => {
              try { downstreamWs.close(); } catch {}
            });

            ws.on('error', () => {
              try { downstreamWs.close(); } catch {}
            });
          } catch {
            try { downstreamWs.close(); } catch {}
          }
        })();
      });

      const tryListen = (portToTry: number) => {
        const onError = (err: NodeJS.ErrnoException) => {
          if (err.code === 'EADDRINUSE' && portToTry !== 0) {
            tryListen(portToTry + 1);
          } else {
            reject(err);
          }
        };
        server.once('error', onError);
        server.listen(portToTry, '127.0.0.1', () => {
          server.off('error', onError);
          const addr = server.address() as AddressInfo | null;
          this.actualPort = addr ? addr.port : portToTry;
          resolve(this.actualPort);
        });
      };

      tryListen(this.desiredPort);
    });
  }

  stop(): Promise<void> {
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
