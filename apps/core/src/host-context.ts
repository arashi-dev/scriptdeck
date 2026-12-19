import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

export interface LsEndpointCandidate {
  host: string;
  port: number;
  csrfToken: string;
  source: 'env' | 'hub';
}

export interface ConversationProjectResolverOptions {
  env?: Record<string, string | undefined> | undefined;
  daemonDir?: string | undefined;
  timeoutMs?: number | undefined;
  maxCacheSize?: number | undefined;
  debug?: boolean | undefined;
}

const SAFE_CONVERSATION_ID_RE = /^[a-zA-Z0-9._-]{1,128}$/;

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

function parseLoopbackAddress(rawAddress: string): { host: string; port: number } | null {
  const trimmed = rawAddress.trim().replace(/^https?:\/\//i, '');
  const match = trimmed.match(/^(localhost|127\.0\.0\.1|\[::1\]):(\d+)$/i);
  if (!match || !match[1] || !match[2]) return null;
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  const host = match[1] === '[::1]' ? '::1' : match[1];
  return { host, port };
}

/**
 * Discovers loopback Antigravity Language Server endpoints using documented
 * environment variables first, falling back to live-PID hub_*.json descriptors.
 */
export function discoverLsEndpoints(
  options: Pick<ConversationProjectResolverOptions, 'env' | 'daemonDir'> = {}
): LsEndpointCandidate[] {
  const env = options.env ?? process.env;
  const candidates: LsEndpointCandidate[] = [];

  const envAddr = env.ANTIGRAVITY_LS_ADDRESS;
  const envCsrf = env.ANTIGRAVITY_CSRF_TOKEN;
  if (envAddr && envCsrf) {
    const parsed = parseLoopbackAddress(envAddr);
    if (parsed) {
      candidates.push({
        host: parsed.host,
        port: parsed.port,
        csrfToken: envCsrf,
        source: 'env'
      });
    }
  }

  const homeDir = env.USERPROFILE || env.HOME || os.homedir();
  const daemonDir = options.daemonDir ?? path.join(homeDir, '.gemini', 'antigravity', 'daemon');
  if (fs.existsSync(daemonDir)) {
    try {
      const files = fs
        .readdirSync(daemonDir)
        .filter((f) => f.startsWith('hub_') && f.endsWith('.json'))
        .sort()
        .reverse();
      for (const file of files) {
        try {
          const raw = fs.readFileSync(path.join(daemonDir, file), 'utf8');
          const hub = JSON.parse(raw) as {
            pid?: unknown;
            httpPort?: unknown;
            csrfToken?: unknown;
          };
          const pid = Number(hub.pid);
          const port = Number(hub.httpPort);
          const csrfToken = typeof hub.csrfToken === 'string' ? hub.csrfToken.trim() : '';
          if (!csrfToken || !Number.isInteger(port) || port <= 0 || port > 65535) continue;
          if (Number.isInteger(pid) && pid > 0 && !isProcessAlive(pid)) continue;
          if (candidates.some((c) => c.port === port && c.csrfToken === csrfToken)) continue;
          candidates.push({
            host: '127.0.0.1',
            port,
            csrfToken,
            source: 'hub'
          });
        } catch {}
      }
    } catch {}
  }

  return candidates;
}

function queryGetConversationProjectId(
  endpoint: LsEndpointCandidate,
  conversationId: string,
  timeoutMs: number
): Promise<string | null> {
  return new Promise((resolve) => {
    const payload = JSON.stringify({ conversationId });
    const req = http.request(
      {
        hostname: endpoint.host,
        port: endpoint.port,
        path: '/product.v1.ConversationService/GetConversation',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': endpoint.csrfToken
        },
        timeout: timeoutMs
      },
      (res) => {
        if ((res.statusCode ?? 0) < 200 || (res.statusCode ?? 0) >= 300) {
          res.resume();
          resolve(null);
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          if (body.length < 128 * 1024) {
            body += chunk;
          }
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body) as {
              metadata?: { projectId?: unknown };
              conversation?: { metadata?: { projectId?: unknown } };
            };
            const rawId = parsed?.metadata?.projectId ?? parsed?.conversation?.metadata?.projectId;
            const projectId = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : null;
            resolve(projectId);
          } catch {
            resolve(null);
          }
        });
      }
    );

    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      try { req.destroy(); } catch {}
      resolve(null);
    });
    req.end(payload);
  });
}

/**
 * Creates a cached resolver mapping Antigravity conversationId -> immutable projectId
 * via the documented ConversationService/GetConversation API.
 */
export function createConversationProjectResolver(
  options: ConversationProjectResolverOptions = {}
): (conversationId: string) => Promise<string | null> {
  const timeoutMs = options.timeoutMs ?? 800;
  const maxCacheSize = options.maxCacheSize ?? 200;
  const cache = new Map<string, string>();

  return async (conversationId: string): Promise<string | null> => {
    const cleanId = conversationId.trim();
    if (!SAFE_CONVERSATION_ID_RE.test(cleanId)) return null;

    const cached = cache.get(cleanId);
    if (cached) return cached;

    const endpoints = discoverLsEndpoints(options);
    for (const endpoint of endpoints) {
      const projectId = await queryGetConversationProjectId(endpoint, cleanId, timeoutMs);
      if (projectId) {
        if (cache.size >= maxCacheSize) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey !== undefined) cache.delete(oldestKey);
        }
        cache.set(cleanId, projectId);
        if (options.debug) {
          console.log(
            '[scriptdeck:debug-host-context] resolved conversationId',
            JSON.stringify({ conversationId: cleanId, projectId, source: endpoint.source })
          );
        }
        return projectId;
      }
    }

    if (options.debug) {
      console.log(
        '[scriptdeck:debug-host-context] unresolved conversationId',
        JSON.stringify({ conversationId: cleanId, triedEndpoints: endpoints.length })
      );
    }
    return null;
  };
}
