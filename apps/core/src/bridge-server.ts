import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, WebSocket, type RawData } from 'ws';

export interface SidecarBridgeServerOptions {
  port?: number | undefined;
  getTargetPort: () => number | null | undefined | Promise<number | null | undefined>;
  ensureTarget?: (() => Promise<number | null | undefined>) | null | undefined;
  upstreamConnectTimeoutMs?: number | undefined;
  getSidecarUiHtml?: (() => string | null) | null | undefined;
  resolveConversationProjectId?: ((conversationId: string) => Promise<string | null>) | null | undefined;
}

interface PendingMessage {
  data: RawData;
  isBinary: boolean;
}

function rawDataToStringSafe(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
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
  upstreamConnectTimeoutMs: number;
  getSidecarUiHtml: (() => string | null) | null;
  resolveConversationProjectId: ((conversationId: string) => Promise<string | null>) | null;
  actualPort: number | null;
  httpServer: http.Server | null;
  wss: WebSocketServer | null;
  private _pendingEnsure: Promise<number | null | undefined> | null;

  constructor({
    port = 0,
    getTargetPort,
    ensureTarget = null,
    upstreamConnectTimeoutMs = 3000,
    getSidecarUiHtml = null,
    resolveConversationProjectId = null
  }: SidecarBridgeServerOptions) {
    this.desiredPort = port;
    this.getTargetPort = getTargetPort;
    this.ensureTarget = ensureTarget;
    this.upstreamConnectTimeoutMs = upstreamConnectTimeoutMs;
    this.getSidecarUiHtml = typeof getSidecarUiHtml === 'function' ? getSidecarUiHtml : null;
    this.resolveConversationProjectId =
      typeof resolveConversationProjectId === 'function' ? resolveConversationProjectId : null;
    this.actualPort = null;
    this.httpServer = null;
    this.wss = null;
    this._pendingEnsure = null;
  }

  private async _recoverTargetPort(): Promise<number | null> {
    if (typeof this.ensureTarget !== 'function') return null;
    if (!this._pendingEnsure) {
      this._pendingEnsure = (async () => {
        try {
          return await this.ensureTarget!();
        } finally {
          this._pendingEnsure = null;
        }
      })();
    }
    const port = await this._pendingEnsure;
    const numeric = Number(port);
    return Number.isInteger(numeric) && numeric > 0 ? numeric : null;
  }

  async _resolveTargetPort(): Promise<number> {
    const port = await this.getTargetPort();
    if (port && Number(port) > 0) return Number(port);
    const ensured = await this._recoverTargetPort();
    if (ensured) return ensured;
    throw new Error('Singleton daemon port unavailable');
  }

  _proxyHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    targetPort: number,
    retried = false,
    bufferedBody: Buffer | null = null
  ): void {
    const isIdempotent = req.method === 'GET' || req.method === 'HEAD';
    if (!isIdempotent && bufferedBody === null) {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      const onData = (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes <= 2 * 1024 * 1024) {
          chunks.push(buf);
        }
      };
      req.on('data', onData);
      req.once('end', () => {
        req.off('data', onData);
        this._proxyHttpRequest(req, res, targetPort, retried, Buffer.concat(chunks));
      });
      req.once('error', (err) => {
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `Bridge request error: ${err.message}` }));
        }
      });
      return;
    }

    const headers: http.OutgoingHttpHeaders = { ...req.headers, host: `127.0.0.1:${targetPort}` };
    const isSse = typeof req.url === 'string' && req.url.split('?')[0] === '/api/events';
    let tcpConnected = false;

    if (isSse) {
      req.socket?.setTimeout?.(0);
    }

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
        if (typeof res.flushHeaders === 'function') {
          res.flushHeaders();
        }
        proxyRes.pipe(res);
      }
    );

    const abortUpstream = () => {
      if (!res.writableEnded && !proxyReq.destroyed) {
        try { proxyReq.destroy(); } catch {}
      }
    };
    res.once('close', abortUpstream);

    proxyReq.on('socket', (socket) => {
      if (!socket.connecting) {
        tcpConnected = true;
      } else {
        socket.once('connect', () => {
          tcpConnected = true;
        });
      }
    });

    proxyReq.on('error', (err) => {
      void (async () => {
        const canRetryNonGet = !tcpConnected && bufferedBody !== null;
        if (!retried && (isIdempotent || canRetryNonGet) && typeof this.ensureTarget === 'function') {
          try {
            const recoveredPort = await this._recoverTargetPort();
            if (recoveredPort) {
              this._proxyHttpRequest(req, res, recoveredPort, true, bufferedBody);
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

    if (bufferedBody !== null) {
      proxyReq.end(bufferedBody);
    } else {
      req.pipe(proxyReq);
    }
  }

  start(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        const method = (req.method || 'GET').toUpperCase();
        const pathname = (req.url || '/').split('?')[0] || '/';
        if ((method === 'GET' || method === 'HEAD') && (pathname === '/' || pathname === '/index.html' || pathname === '/panel.html')) {
          const debugHost = process.env.SCRIPTDECK_DEBUG_HOST_CONTEXT === '1';
          if (debugHost) {
            const safeHeaders = Object.fromEntries(
              Object.entries(req.headers).filter(([k]) => !/authorization|cookie|token/i.test(k))
            );
            console.log(
              '[scriptdeck:debug-host-context] bridge request',
              JSON.stringify({ method, url: req.url, headers: safeHeaders })
            );
          }

          void (async () => {
            const rawHtml = this.getSidecarUiHtml?.() || null;
            if (!rawHtml) {
              res.writeHead(503, {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store'
              });
              res.end(
                method === 'HEAD'
                  ? undefined
                  : '<!doctype html><html><body><p>ScriptDeck Sidecar Web UI bundle is not built.</p></body></html>'
              );
              return;
            }

            const injectedScripts: string[] = [];
            if (debugHost) {
              injectedScripts.push('window.__SCRIPTDECK_DEBUG_HOST_CONTEXT__ = true;');
            }

            if (method === 'GET' && this.resolveConversationProjectId && req.url) {
              try {
                const parsedUrl = new URL(req.url, 'http://127.0.0.1');
                const hasExplicitProject = Boolean(parsedUrl.searchParams.get('project'));
                const conversationId = parsedUrl.searchParams.get('conversationId');
                if (!hasExplicitProject && conversationId) {
                  const hostProjectId = await this.resolveConversationProjectId(conversationId);
                  if (hostProjectId) {
                    const serialized = JSON.stringify(hostProjectId).replace(/</g, '\\u003c');
                    injectedScripts.push(`window.__SCRIPTDECK_HOST_PROJECT_ID__ = ${serialized};`);
                  }
                }
              } catch {}
            }

            const html =
              injectedScripts.length > 0
                ? rawHtml.replace('</head>', `<script>${injectedScripts.join('')}</script></head>`)
                : rawHtml;
            res.writeHead(200, {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store'
            });
            res.end(method === 'HEAD' ? undefined : html);
          })();
          return;
        }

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
        let downstreamClosed = false;
        let upstreamConnectTimer: ReturnType<typeof setTimeout> | null = null;
        let pendingPingFallbackTimer: ReturnType<typeof setTimeout> | null = null;
        const pendingMessages: PendingMessage[] = [];

        const clearTimers = () => {
          if (upstreamConnectTimer) {
            clearTimeout(upstreamConnectTimer);
            upstreamConnectTimer = null;
          }
          if (pendingPingFallbackTimer) {
            clearTimeout(pendingPingFallbackTimer);
            pendingPingFallbackTimer = null;
          }
        };

        const closeUpstream = () => {
          clearTimers();
          if (!upstreamWs) return;
          const sock = upstreamWs;
          upstreamWs = null;
          try { sock.removeAllListeners(); } catch {}
          try {
            if (sock.readyState === WebSocket.CONNECTING) {
              sock.terminate();
            } else {
              sock.close();
            }
          } catch {
            try { sock.terminate(); } catch {}
          }
        };

        const closeDownstream = () => {
          downstreamClosed = true;
          clearTimers();
          try { downstreamWs.close(); } catch {}
        };

        const schedulePingFallback = (ws: WebSocket) => {
          if (pendingPingFallbackTimer) clearTimeout(pendingPingFallbackTimer);
          pendingPingFallbackTimer = setTimeout(() => {
            pendingPingFallbackTimer = null;
            if (downstreamClosed || upstreamWs !== ws || ws.readyState !== WebSocket.OPEN) return;
            let gotPong = false;
            const onPong = () => {
              gotPong = true;
            };
            ws.once('pong', onPong);
            try { ws.ping(); } catch {}
            setTimeout(() => {
              ws.off('pong', onPong);
              if (gotPong && !downstreamClosed && downstreamWs.readyState === WebSocket.OPEN) {
                downstreamWs.send(JSON.stringify({ type: 'pong', bridged: true, ts: Date.now() }));
              }
            }, 250);
          }, 250);
        };

        downstreamWs.on('message', (data, isBinary) => {
          if (!isBinary) {
            try {
              const parsed = JSON.parse(rawDataToStringSafe(data)) as { type?: string; action?: string };
              if ((parsed.type === 'ping' || parsed.action === 'ping') && upstreamWs && upstreamWs.readyState === WebSocket.OPEN) {
                schedulePingFallback(upstreamWs);
              }
            } catch {}
          }
          if (upstreamWs && upstreamWs.readyState === WebSocket.OPEN) {
            upstreamWs.send(data, { binary: isBinary });
          } else {
            pendingMessages.push({ data, isBinary });
          }
        });

        downstreamWs.on('close', () => {
          downstreamClosed = true;
          closeUpstream();
        });

        downstreamWs.on('error', () => {
          downstreamClosed = true;
          closeUpstream();
        });

        const connectUpstream = (targetPort: number, allowRecovery: boolean) => {
          if (downstreamClosed) return;
          const ws = new WebSocket(`ws://127.0.0.1:${targetPort}/api/stream`);
          upstreamWs = ws;
          let opened = false;
          let handledFailure = false;

          upstreamConnectTimer = setTimeout(() => {
            if (!opened && upstreamWs === ws && ws.readyState === WebSocket.CONNECTING) {
              try { ws.terminate(); } catch {}
            }
          }, this.upstreamConnectTimeoutMs);

          const handlePreOpenFailure = () => {
            if (handledFailure) return;
            handledFailure = true;
            if (upstreamConnectTimer) {
              clearTimeout(upstreamConnectTimer);
              upstreamConnectTimer = null;
            }
            if (upstreamWs === ws) upstreamWs = null;
            try { ws.removeAllListeners(); } catch {}
            try { ws.terminate(); } catch {}

            if (allowRecovery && !downstreamClosed && typeof this.ensureTarget === 'function') {
              void (async () => {
                try {
                  const recovered = await this._recoverTargetPort();
                  if (recovered && !downstreamClosed) {
                    connectUpstream(recovered, false);
                    return;
                  }
                } catch {}
                closeDownstream();
              })();
              return;
            }
            closeDownstream();
          };

          ws.on('open', () => {
            if (downstreamClosed) {
              closeUpstream();
              return;
            }
            opened = true;
            if (upstreamConnectTimer) {
              clearTimeout(upstreamConnectTimer);
              upstreamConnectTimer = null;
            }
            while (pendingMessages.length > 0 && ws.readyState === WebSocket.OPEN) {
              const item = pendingMessages.shift();
              if (item) {
                ws.send(item.data, { binary: item.isBinary });
              }
            }
          });

          ws.on('message', (data, isBinary) => {
            if (!isBinary && pendingPingFallbackTimer) {
              try {
                const parsed = JSON.parse(rawDataToStringSafe(data)) as { type?: string };
                if (parsed.type === 'pong') {
                  clearTimeout(pendingPingFallbackTimer);
                  pendingPingFallbackTimer = null;
                }
              } catch {}
            }
            if (downstreamWs.readyState === WebSocket.OPEN) {
              downstreamWs.send(data, { binary: isBinary });
            }
          });

          ws.on('close', () => {
            if (!opened) {
              handlePreOpenFailure();
              return;
            }
            clearTimers();
            if (upstreamWs === ws) upstreamWs = null;
            closeDownstream();
          });

          ws.on('error', () => {
            if (!opened) {
              handlePreOpenFailure();
              return;
            }
            clearTimers();
            if (upstreamWs === ws) upstreamWs = null;
            closeDownstream();
          });
        };

        void (async () => {
          try {
            const targetPort = await this._resolveTargetPort();
            connectUpstream(targetPort, true);
          } catch {
            closeDownstream();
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
        try {
          server.listen(portToTry, '127.0.0.1', () => {
            server.off('error', onError);
            const addr = server.address() as AddressInfo | null;
            this.actualPort = addr ? addr.port : portToTry;
            resolve(this.actualPort);
          });
        } catch (err) {
          server.off('error', onError);
          onError(err as NodeJS.ErrnoException);
        }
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
