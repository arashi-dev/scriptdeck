import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_PORT,
  getApiBaseUrl,
  getScriptDeckHome,
  readCurrentManifest,
  type ProjectConfigPatch,
  type SharedPathOptions
} from '@scriptdeck/shared';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface DaemonClientOptions extends SharedPathOptions {
  spawnFn?: typeof spawn | ((cmd: string, args: string[], opts: Record<string, unknown>) => Partial<ChildProcess>) | undefined;
  maxRetries?: number | undefined;
  pollDelayMs?: number | undefined;
}

export function discoverDaemonPort(
  explicitPort: number | null = null,
  options: DaemonClientOptions = {}
): number {
  if (explicitPort && explicitPort > 0) {
    return explicitPort;
  }

  const env = options.env || process.env;
  if (env.SCRIPTDECK_PORT) {
    const p = parseInt(env.SCRIPTDECK_PORT, 10);
    if (!Number.isNaN(p) && p > 0) return p;
  }

  const homeDir = options.homeDir || os.homedir();
  const scriptdeckHome = getScriptDeckHome({
    homeDir,
    ...(options.scriptdeckHome !== undefined ? { scriptdeckHome: options.scriptdeckHome } : {}),
    env
  });
  const candidateFiles = [
    path.join(scriptdeckHome, 'daemon.json'),
    path.join(homeDir, '.gemini', 'config', 'sidecars', 'scriptdeck', 'daemon.json')
  ];

  for (const file of candidateFiles) {
    if (fs.existsSync(file)) {
      try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { port?: unknown } | null;
        if (data && data.port && Number(data.port) > 0) {
          return Number(data.port);
        }
      } catch {}
    }
  }

  if (env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
    const p = parseInt(env.ANTIGRAVITY_SIDECAR_WEB_PORT, 10);
    if (!Number.isNaN(p) && p > 0) return p;
  }

  return DEFAULT_PORT;
}

export class DaemonClient {
  explicitPort: number | null;
  options: DaemonClientOptions;
  port: number;
  baseUrl: string;

  constructor(port: number | null = null, options: DaemonClientOptions = {}) {
    this.explicitPort = port && port > 0 ? port : null;
    this.options = options;
    this.port = DEFAULT_PORT;
    this.baseUrl = getApiBaseUrl(DEFAULT_PORT);
    this.resolvePort();
  }

  resolvePort(): number {
    const port = discoverDaemonPort(this.explicitPort, this.options);
    this.port = port;
    this.baseUrl = getApiBaseUrl(port);
    return port;
  }

  /**
   * Probes /api/health to check if the daemon is currently running.
   */
  async checkHealth(portOverride: number | null = null): Promise<Record<string, unknown> | null> {
    const targetPort = portOverride || this.resolvePort();
    const targetBase = getApiBaseUrl(targetPort);
    return new Promise((resolve) => {
      const req = http.get(`${targetBase}/api/health`, { timeout: 1000 }, (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data) as Record<string, unknown>;
            resolve(parsed.status === 'ok' ? parsed : null);
          } catch {
            resolve(null);
          }
        });
      });

      req.on('error', () => resolve(null));
      req.on('timeout', () => {
        req.destroy();
        resolve(null);
      });
    });
  }

  /**
   * Resolves the entry point of @scriptdeck/core daemon.
   */
  resolveCoreEntry(options: DaemonClientOptions = {}): string {
    const mergedOpts: DaemonClientOptions = { ...this.options, ...options };
    const home = getScriptDeckHome(mergedOpts);
    const current = readCurrentManifest(mergedOpts);
    const stagedCoreDist = current?.version
      ? path.join(home, 'versions', current.version, 'apps', 'core', 'dist', 'index.js')
      : null;
    const stagedCoreSrc = current?.version
      ? path.join(home, 'versions', current.version, 'apps', 'core', 'src', 'index.js')
      : null;
    const launchCore = path.join(home, 'launch-core.mjs');

    const env = mergedOpts.env || process.env;
    const runningTs = __filename.endsWith('.ts');
    const candidates = [
      env.SCRIPTDECK_CORE_PATH,
      ...(runningTs
        ? [
            path.resolve(__dirname, '../../core/src/index.ts'),
            path.resolve(__dirname, '../../../apps/core/src/index.ts'),
            path.resolve(__dirname, '../../core/index.js')
          ]
        : [
            path.resolve(__dirname, '../../core/index.js'),
            path.resolve(__dirname, '../../core/dist/index.js'),
            path.resolve(__dirname, '../../../core/dist/index.js'),
            path.resolve(__dirname, '../../core/src/index.ts')
          ]),
      stagedCoreDist,
      stagedCoreSrc,
      launchCore,
      path.resolve(__dirname, '../node_modules/@scriptdeck/core/dist/index.js')
    ].filter((c): c is string => Boolean(c));

    for (const cand of candidates) {
      if (fs.existsSync(cand)) {
        return cand;
      }
    }

    throw new Error('Could not locate @scriptdeck/core entry point');
  }

  /**
   * Spawns the singleton daemon in the background if it is not currently healthy.
   */
  async ensureDaemonRunning(silent = false): Promise<Record<string, unknown>> {
    const currentPort = this.resolvePort();
    const existing = await this.checkHealth(currentPort);
    if (existing) {
      return existing;
    }

    const coreEntry = this.resolveCoreEntry();
    if (!silent) {
      console.log('\x1b[36m[scriptdeck]\x1b[0m Starting background daemon...');
    }

    const env = this.options.env || process.env;
    const childEnv: Record<string, string | undefined> = {
      ...env,
      PORT: String(currentPort),
      SCRIPTDECK_ROLE: 'singleton',
      FORCE_COLOR: '1'
    };
    delete childEnv.ANTIGRAVITY_SIDECAR_WEB_PORT;

    const spawnExec = coreEntry.endsWith('.ts') && !process.versions.bun ? 'bun' : process.execPath;
    const spawnFn = this.options.spawnFn || spawn;
    const child = (spawnFn as (cmd: string, args: string[], opts: Record<string, unknown>) => Partial<ChildProcess>)(
      spawnExec,
      [coreEntry, '--singleton'],
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: childEnv
      }
    );

    if (typeof child?.unref === 'function') {
      child.unref();
    }

    // Poll until healthy (re-reading daemon.json in case singleton bound a different port)
    const maxRetries = this.options.maxRetries ?? 30;
    const pollDelayMs = this.options.pollDelayMs ?? 150;
    for (let i = 0; i < maxRetries; i++) {
      await new Promise((r) => setTimeout(r, pollDelayMs));
      const discoveredPort = this.resolvePort();
      const healthy = await this.checkHealth(discoveredPort);
      if (healthy) {
        if (!silent) {
          console.log(`\x1b[32m[scriptdeck]\x1b[0m Daemon is ready on port ${discoveredPort}`);
        }
        return healthy;
      }
    }

    throw new Error(`Timed out waiting for daemon to start on port ${this.port}`);
  }

  _sendHttpRequest<T = Record<string, unknown>>(
    port: number,
    method: string,
    fullPath: string,
    body: unknown
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const opts: http.RequestOptions = {
        hostname: '127.0.0.1',
        port,
        path: fullPath,
        method,
        headers: {
          'Content-Type': 'application/json'
        }
      };

      const req = http.request(opts, (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            const parsed = (data ? JSON.parse(data) : {}) as T & { error?: string };
            const code = res.statusCode ?? 0;
            if (code >= 200 && code < 300) {
              resolve(parsed);
            } else {
              reject(new Error(parsed.error || `HTTP ${code}: ${data}`));
            }
          } catch {
            resolve(data as unknown as T);
          }
        });
      });

      req.on('error', reject);

      if (body) {
        req.write(typeof body === 'string' ? body : JSON.stringify(body));
      }
      req.end();
    });
  }

  async request<T = Record<string, unknown>>(
    method: string,
    pathname: string,
    body: unknown = null,
    query: Record<string, string> = {}
  ): Promise<T> {
    this.resolvePort();
    await this.ensureDaemonRunning(true);

    const qs = new URLSearchParams(query).toString();
    const fullPath = qs ? `${pathname}?${qs}` : pathname;

    try {
      return await this._sendHttpRequest<T>(this.port, method, fullPath, body);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === 'ECONNREFUSED' || code === 'ECONNRESET') {
        this.resolvePort();
        await this.ensureDaemonRunning(true);
        return await this._sendHttpRequest<T>(this.port, method, fullPath, body);
      }
      throw err;
    }
  }

  async getScripts(project: string | null = null): Promise<Record<string, unknown>> {
    return this.request('GET', '/api/scripts', null, project ? { project } : {});
  }

  async runScript(
    scriptName: string,
    options: Record<string, unknown> = {},
    project: string | null = null
  ): Promise<Record<string, unknown>> {
    return this.request('POST', `/api/scripts/${encodeURIComponent(scriptName)}/run`, options, project ? { project } : {});
  }

  async stopScript(scriptName: string, project: string | null = null): Promise<Record<string, unknown>> {
    return this.request('POST', `/api/scripts/${encodeURIComponent(scriptName)}/stop`, {}, project ? { project } : {});
  }

  async restartScript(
    scriptName: string,
    options: Record<string, unknown> = {},
    project: string | null = null
  ): Promise<Record<string, unknown>> {
    return this.request('POST', `/api/scripts/${encodeURIComponent(scriptName)}/restart`, options, project ? { project } : {});
  }

  async getLogs(scriptName: string, project: string | null = null): Promise<Record<string, unknown>> {
    return this.request('GET', `/api/scripts/${encodeURIComponent(scriptName)}/logs`, null, project ? { project } : {});
  }

  async sendInput(
    scriptName: string,
    input: string,
    project: string | null = null
  ): Promise<Record<string, unknown>> {
    return this.request('POST', `/api/scripts/${encodeURIComponent(scriptName)}/input`, { input }, project ? { project } : {});
  }

  async getConfig(project: string | null = null): Promise<Record<string, unknown>> {
    return this.request('GET', '/api/config', null, project ? { project } : {});
  }

  async setConfig(
    payload: ProjectConfigPatch | Record<string, unknown> = {},
    project: string | null = null
  ): Promise<Record<string, unknown>> {
    return this.request('POST', '/api/config', payload, project ? { project } : {});
  }

  async stopDaemon(): Promise<Record<string, unknown>> {
    return this.request('POST', '/api/daemon/stop');
  }

  async getProjects(): Promise<Record<string, unknown>> {
    return this.request('GET', '/api/projects');
  }

  async getPs(): Promise<Record<string, unknown>> {
    return this.request('GET', '/api/ps');
  }

  async toggleFavorite(scriptName: string, project: string | null = null): Promise<Record<string, unknown>> {
    return this.request(
      'POST',
      `/api/scripts/${encodeURIComponent(scriptName)}/favorite`,
      project ? { project } : {},
      project ? { project } : {}
    );
  }

  async stopAll(project: string | null = null): Promise<Record<string, unknown>> {
    return this.request('POST', '/api/stop-all', project ? { project } : {}, project ? { project } : {});
  }

  async clearLogs(scriptName: string, project: string | null = null): Promise<Record<string, unknown>> {
    return this.request(
      'POST',
      `/api/scripts/${encodeURIComponent(scriptName)}/clear`,
      project ? { project } : {},
      project ? { project } : {}
    );
  }

  async resetScript(scriptName: string, project: string | null = null): Promise<Record<string, unknown>> {
    return this.request(
      'POST',
      `/api/scripts/${encodeURIComponent(scriptName)}/reset`,
      project ? { project } : {},
      project ? { project } : {}
    );
  }

  async setViewState(patch: {
    activeScript?: string | null | undefined;
    project?: string | null | undefined;
    isFocused?: boolean | undefined;
  }): Promise<Record<string, unknown>> {
    return this.request('POST', '/api/view-state', patch);
  }

  async getUpdateStatus(refresh = false): Promise<Record<string, unknown>> {
    return this.request('GET', '/api/update/status', null, refresh ? { refresh: '1' } : {});
  }

  async applyUpdate(force = false): Promise<Record<string, unknown>> {
    return this.request('POST', '/api/update', { force });
  }
}
