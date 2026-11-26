import http from 'http';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { DEFAULT_PORT, getApiBaseUrl, getScriptDeckHome, readCurrentManifest } from '@scriptdeck/shared';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function discoverDaemonPort(explicitPort = null) {
  if (explicitPort && Number(explicitPort) > 0) {
    return Number(explicitPort);
  }
  if (process.env.SCRIPTDECK_PORT) {
    const p = parseInt(process.env.SCRIPTDECK_PORT, 10);
    if (!isNaN(p) && p > 0) return p;
  }
  if (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
    const p = parseInt(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT, 10);
    if (!isNaN(p) && p > 0) return p;
  }

  const candidateFiles = [
    path.join(os.homedir(), '.gemini', 'config', 'sidecars', 'scriptdeck', 'daemon.json'),
    path.join(os.homedir(), '.scriptdeck', 'daemon.json')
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

  return DEFAULT_PORT;
}

export class DaemonClient {
  constructor(port = null) {
    this.port = discoverDaemonPort(port);
    this.baseUrl = getApiBaseUrl(this.port);
  }

  /**
   * Probes /api/health to check if the daemon is currently running.
   */
  async checkHealth() {
    return new Promise((resolve) => {
      const req = http.get(`${this.baseUrl}/api/health`, { timeout: 1000 }, (res) => {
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
    const home = getScriptDeckHome(options);
    const current = readCurrentManifest(options);
    const stagedCore = current?.version
      ? path.join(home, 'versions', current.version, 'apps', 'core', 'src', 'index.js')
      : null;
    const launchCore = path.join(home, 'launch-core.mjs');

    const candidates = [
      process.env.SCRIPTDECK_CORE_PATH,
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
   * Spawns the daemon in the background if it is not currently healthy.
   */
  async ensureDaemonRunning(silent = false) {
    const existing = await this.checkHealth();
    if (existing) {
      return existing;
    }

    const coreEntry = this.resolveCoreEntry();
    if (!silent) {
      console.log('\x1b[36m[scriptdeck]\x1b[0m Starting background daemon...');
    }

    const child = spawn(process.execPath, [coreEntry], {
      detached: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        ANTIGRAVITY_SIDECAR_WEB_PORT: String(this.port),
        FORCE_COLOR: '1'
      }
    });

    child.unref();

    // Poll until healthy
    const maxRetries = 30;
    for (let i = 0; i < maxRetries; i++) {
      await new Promise(r => setTimeout(r, 150));
      const healthy = await this.checkHealth();
      if (healthy) {
        if (!silent) {
          console.log(`\x1b[32m[scriptdeck]\x1b[0m Daemon is ready on port ${this.port}`);
        }
        return healthy;
      }
    }

    throw new Error(`Timed out waiting for daemon to start on port ${this.port}`);
  }

  async request(method, pathname, body = null, query = {}) {
    await this.ensureDaemonRunning(true);

    const qs = new URLSearchParams(query).toString();
    const fullPath = qs ? `${pathname}?${qs}` : pathname;

    return new Promise((resolve, reject) => {
      const opts = {
        hostname: '127.0.0.1',
        port: this.port,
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

  async getScripts(project = null) {
    return this.request('GET', '/api/scripts', null, project ? { project } : {});
  }

  async runScript(scriptName, options = {}, project = null) {
    return this.request('POST', `/api/scripts/${encodeURIComponent(scriptName)}/run`, options, project ? { project } : {});
  }

  async stopScript(scriptName, project = null) {
    return this.request('POST', `/api/scripts/${encodeURIComponent(scriptName)}/stop`, {}, project ? { project } : {});
  }

  async getLogs(scriptName, project = null) {
    return this.request('GET', `/api/scripts/${encodeURIComponent(scriptName)}/logs`, null, project ? { project } : {});
  }

  async sendInput(scriptName, input, project = null) {
    return this.request('POST', `/api/scripts/${encodeURIComponent(scriptName)}/input`, { input }, project ? { project } : {});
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
