import http from 'http';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { DEFAULT_PORT, getApiBaseUrl, getScriptDeckHome, readCurrentManifest } from '@scriptdeck/shared';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function discoverDaemonPort(explicitPort = null, options = {}) {
  if (explicitPort && Number(explicitPort) > 0) {
    return Number(explicitPort);
  }

  const env = options.env || process.env;
  if (env.SCRIPTDECK_PORT) {
    const p = parseInt(env.SCRIPTDECK_PORT, 10);
    if (!isNaN(p) && p > 0) return p;
  }

  const homeDir = options.homeDir || os.homedir();
  const scriptdeckHome = getScriptDeckHome({ homeDir, scriptdeckHome: options.scriptdeckHome, env });
  const candidateFiles = [
    path.join(scriptdeckHome, 'daemon.json'),
    path.join(homeDir, '.gemini', 'config', 'sidecars', 'scriptdeck', 'daemon.json')
  ];

  for (const file of candidateFiles) {
    if (fs.existsSync(file)) {
      try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (data && data.port && Number(data.port) > 0) {
          return Number(data.port);
        }
      } catch {}
    }
  }

  if (env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
    const p = parseInt(env.ANTIGRAVITY_SIDECAR_WEB_PORT, 10);
    if (!isNaN(p) && p > 0) return p;
  }

  return DEFAULT_PORT;
}

export class DaemonClient {
  constructor(port = null, options = {}) {
    this.explicitPort = port && Number(port) > 0 ? Number(port) : null;
    this.options = options;
    this.port = null;
    this.baseUrl = null;
    this.resolvePort();
  }

  resolvePort() {
    const port = discoverDaemonPort(this.explicitPort, this.options);
    this.port = port;
    this.baseUrl = getApiBaseUrl(port);
    return port;
  }

  /**
   * Probes /api/health to check if the daemon is currently running.
   */
  async checkHealth(portOverride = null) {
    const targetPort = portOverride || this.resolvePort();
    const targetBase = getApiBaseUrl(targetPort);
    return new Promise((resolve) => {
      const req = http.get(`${targetBase}/api/health`, { timeout: 1000 }, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data);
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
  resolveCoreEntry(options = {}) {
    const mergedOpts = { ...this.options, ...options };
    const home = getScriptDeckHome(mergedOpts);
    const current = readCurrentManifest(mergedOpts);
    const stagedCore = current?.version
      ? path.join(home, 'versions', current.version, 'apps', 'core', 'src', 'index.js')
      : null;
    const launchCore = path.join(home, 'launch-core.mjs');

    const env = mergedOpts.env || process.env;
    const candidates = [
      env.SCRIPTDECK_CORE_PATH,
      path.resolve(__dirname, '../../core/src/index.js'),
      path.resolve(__dirname, '../../../apps/core/src/index.js'),
      stagedCore,
      launchCore,
      path.resolve(__dirname, '../node_modules/@scriptdeck/core/src/index.js')
    ].filter(Boolean);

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
  async ensureDaemonRunning(silent = false) {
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
    const childEnv = {
      ...env,
      PORT: String(currentPort),
      SCRIPTDECK_ROLE: 'singleton',
      FORCE_COLOR: '1'
    };
    delete childEnv.ANTIGRAVITY_SIDECAR_WEB_PORT;

    const spawnFn = this.options.spawnFn || spawn;
    const child = spawnFn(process.execPath, [coreEntry, '--singleton'], {
      detached: true,
      stdio: 'ignore',
      env: childEnv
    });

    if (typeof child?.unref === 'function') {
      child.unref();
    }

    // Poll until healthy (re-reading daemon.json in case singleton bound a different port)
    const maxRetries = this.options.maxRetries ?? 30;
    const pollDelayMs = this.options.pollDelayMs ?? 150;
    for (let i = 0; i < maxRetries; i++) {
      await new Promise(r => setTimeout(r, pollDelayMs));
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

  _sendHttpRequest(port, method, fullPath, body) {
    return new Promise((resolve, reject) => {
      const opts = {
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
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try {
            const parsed = data ? JSON.parse(data) : {};
            if (res.statusCode >= 200 && res.statusCode < 300) {
              resolve(parsed);
            } else {
              reject(new Error(parsed.error || `HTTP ${res.statusCode}: ${data}`));
            }
          } catch {
            resolve(data);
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

  async request(method, pathname, body = null, query = {}) {
    this.resolvePort();
    await this.ensureDaemonRunning(true);

    const qs = new URLSearchParams(query).toString();
    const fullPath = qs ? `${pathname}?${qs}` : pathname;

    try {
      return await this._sendHttpRequest(this.port, method, fullPath, body);
    } catch (err) {
      if (err?.code === 'ECONNREFUSED' || err?.code === 'ECONNRESET') {
        this.resolvePort();
        await this.ensureDaemonRunning(true);
        return await this._sendHttpRequest(this.port, method, fullPath, body);
      }
      throw err;
    }
  }

  async getScripts(project = null) {
    return this.request('GET', '/api/scripts', null, project ? { project } : {});
  }

  async runScript(scriptName, options = {}, project = null) {
    return this.request('POST', `/api/scripts/${encodeURIComponent(scriptName)}/run`, options, project ? { project } : {});
  }

  async stopScript(scriptName, project = null) {
    return this.request('POST', `/api/scripts/${encodeURIComponent(scriptName)}/stop`, {}, project ? { project } : {});
  }

  async restartScript(scriptName, options = {}, project = null) {
    return this.request('POST', `/api/scripts/${encodeURIComponent(scriptName)}/restart`, options, project ? { project } : {});
  }

  async getLogs(scriptName, project = null) {
    return this.request('GET', `/api/scripts/${encodeURIComponent(scriptName)}/logs`, null, project ? { project } : {});
  }

  async sendInput(scriptName, input, project = null) {
    return this.request('POST', `/api/scripts/${encodeURIComponent(scriptName)}/input`, { input }, project ? { project } : {});
  }

  async getConfig(project = null) {
    return this.request('GET', '/api/config', null, project ? { project } : {});
  }

  async setConfig(payload = {}, project = null) {
    return this.request('POST', '/api/config', payload, project ? { project } : {});
  }

  async stopDaemon() {
    return this.request('POST', '/api/daemon/stop');
  }

  async getProjects() {
    return this.request('GET', '/api/projects');
  }

  async getPs() {
    return this.request('GET', '/api/ps');
  }
}
