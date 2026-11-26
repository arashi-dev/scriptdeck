import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';
import { spawn } from 'child_process';
import {
  DEFAULT_PORT,
  compareSemver,
  getScriptDeckHome,
  writeFileAtomic
} from '@scriptdeck/shared';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isPidAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function resolveRole({ argv = process.argv, env = process.env } = {}) {
  if (argv.includes('--singleton') || env.SCRIPTDECK_ROLE === 'singleton') {
    return 'singleton';
  }
  if (env.ANTIGRAVITY_SIDECAR_WEB_PORT && String(env.ANTIGRAVITY_SIDECAR_WEB_PORT).trim()) {
    return 'bridge';
  }
  return 'singleton';
}

export function getDaemonStatePaths({ homeDir = os.homedir(), scriptdeckHome } = {}) {
  const resolvedScriptdeckHome = getScriptDeckHome({ homeDir, scriptdeckHome });
  return {
    scriptdeckHome: resolvedScriptdeckHome,
    lockPath: path.join(resolvedScriptdeckHome, 'daemon.lock'),
    primaryDaemonFile: path.join(resolvedScriptdeckHome, 'daemon.json'),
    sidecarDaemonFile: path.join(homeDir, '.gemini', 'config', 'sidecars', 'scriptdeck', 'daemon.json')
  };
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function readDaemonState(paths) {
  const candidates = [paths.primaryDaemonFile, paths.sidecarDaemonFile].filter(Boolean);
  for (const file of candidates) {
    const parsed = readJsonSafe(file);
    if (parsed && Number(parsed.port) > 0) {
      return parsed;
    }
  }
  return null;
}

export function writeDaemonState(paths, state) {
  const payload = JSON.stringify({
    port: state.port,
    pid: state.pid,
    version: state.version || null,
    role: state.role || 'singleton',
    updatedAt: state.updatedAt || Date.now()
  }, null, 2);

  const targets = [paths.primaryDaemonFile, paths.sidecarDaemonFile].filter(Boolean);
  for (const target of targets) {
    writeFileAtomic(target, payload);
  }
}

export function clearDaemonState(paths, expectedPid = process.pid) {
  const targets = [paths.primaryDaemonFile, paths.sidecarDaemonFile].filter(Boolean);
  for (const target of targets) {
    try {
      const existing = readJsonSafe(target);
      if (!existing || existing.pid === expectedPid) {
        if (fs.existsSync(target)) {
          fs.unlinkSync(target);
        }
      }
    } catch {}
  }
}

export function probeHealth(port, timeoutMs = 1000) {
  const numeric = Number(port);
  if (!Number.isInteger(numeric) || numeric <= 0) return Promise.resolve(null);

  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${numeric}/api/health`, { timeout: timeoutMs }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve(parsed?.status === 'ok' ? parsed : null);
        } catch {
          resolve(null);
        }
      });
    });

    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      try { req.destroy(); } catch {}
      resolve(null);
    });
  });
}

export function stopRemoteDaemon(port, timeoutMs = 2000) {
  const numeric = Number(port);
  if (!Number.isInteger(numeric) || numeric <= 0) return Promise.resolve(false);

  return new Promise((resolve) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: numeric,
      path: '/api/daemon/stop',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      timeout: timeoutMs
    }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode >= 200 && res.statusCode < 300));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      try { req.destroy(); } catch {}
      resolve(false);
    });
    req.write('{}');
    req.end();
  });
}

export async function acquireDaemonLock(lockPath, {
  timeoutMs = 10000,
  staleMs = 10000,
  pollMs = 40,
  pid = process.pid,
  isPidAliveFn = isPidAlive,
  nowFn = Date.now
} = {}) {
  const dir = path.dirname(lockPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const deadline = nowFn() + timeoutMs;

  while (true) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeFileSync(fd, JSON.stringify({ pid, createdAt: nowFn() }), 'utf8');
      } finally {
        fs.closeSync(fd);
      }

      return () => {
        try {
          const current = readJsonSafe(lockPath);
          if (!current || current.pid === pid) {
            fs.unlinkSync(lockPath);
          }
        } catch {}
      };
    } catch (err) {
      if (err?.code !== 'EEXIST') {
        throw err;
      }

      const existing = readJsonSafe(lockPath);
      const age = existing?.createdAt ? nowFn() - Number(existing.createdAt) : staleMs + 1;
      const ownerAlive = existing?.pid ? isPidAliveFn(existing.pid) : false;

      if (!ownerAlive || age > staleMs) {
        try { fs.unlinkSync(lockPath); } catch {}
        continue;
      }

      if (nowFn() >= deadline) {
        throw new Error(`Timed out waiting for daemon lock at ${lockPath}`);
      }

      await sleep(pollMs);
    }
  }
}

export async function waitForDaemonStop(port, pid, {
  probeFn = probeHealth,
  isPidAliveFn = isPidAlive,
  timeoutMs = 5000,
  pollMs = 100
} = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const alive = pid ? isPidAliveFn(pid) : false;
    const healthy = await probeFn(port, 300);
    if (!alive && !healthy) {
      return true;
    }
    await sleep(pollMs);
  }
  return false;
}

export function shouldReplaceSingleton(health, currentVersion) {
  if (!health || health.status !== 'ok') return false;
  if (!currentVersion || !health.version) return false;
  if (compareSemver(currentVersion, health.version) <= 0) return false;
  return Number(health.activeScriptCount ?? 0) === 0;
}

export async function ensureSingletonDaemon({
  paths,
  currentVersion,
  coreEntry,
  nodePath = process.execPath,
  configuredPort = DEFAULT_PORT,
  env = process.env,
  probeFn = probeHealth,
  stopFn = stopRemoteDaemon,
  isPidAliveFn = isPidAlive,
  spawnFn = spawn,
  timeoutMs = 10000,
  pollMs = 100
} = {}) {
  const release = await acquireDaemonLock(paths.lockPath, { timeoutMs, isPidAliveFn });

  try {
    const existing = readDaemonState(paths);
    if (existing?.port) {
      const health = await probeFn(existing.port);
      if (health?.status === 'ok') {
        const isNewer = Boolean(currentVersion && health.version && compareSemver(currentVersion, health.version) > 0);
        if (shouldReplaceSingleton(health, currentVersion)) {
          await stopFn(existing.port);
          await waitForDaemonStop(existing.port, health.pid || existing.pid, { probeFn, isPidAliveFn });
        } else {
          // Ensure both daemon.json locations stay mirrored to the active singleton
          writeDaemonState(paths, {
            port: existing.port,
            pid: health.pid || existing.pid,
            version: health.version || existing.version,
            role: health.role || 'singleton'
          });
          return {
            action: 'reused',
            port: existing.port,
            pid: health.pid || existing.pid,
            health,
            versionMismatch: isNewer
          };
        }
      }
    }

    const childEnv = {
      ...env,
      PORT: String(configuredPort),
      SCRIPTDECK_ROLE: 'singleton',
      FORCE_COLOR: '1'
    };
    delete childEnv.ANTIGRAVITY_SIDECAR_WEB_PORT;

    const child = spawnFn(nodePath, [coreEntry, '--singleton'], {
      detached: true,
      stdio: 'ignore',
      env: childEnv
    });
    if (typeof child?.unref === 'function') {
      child.unref();
    }

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await sleep(pollMs);
      const state = readDaemonState(paths);
      if (state?.port) {
        const health = await probeFn(state.port, 500);
        if (health?.status === 'ok') {
          return {
            action: 'spawned',
            port: state.port,
            pid: health.pid || state.pid,
            health,
            versionMismatch: false
          };
        }
      }
    }

    throw new Error('Timed out waiting for singleton ScriptDeck daemon to become healthy');
  } finally {
    release();
  }
}

export function startParentWatcher({
  ppid = process.ppid,
  intervalMs = 2000,
  onOrphan,
  isPidAliveFn = isPidAlive,
  getPpidFn = () => process.ppid
} = {}) {
  if (!Number.isInteger(ppid) || ppid <= 1 || typeof onOrphan !== 'function') {
    return { stop: () => {} };
  }

  let stopped = false;
  let timer = null;

  const check = () => {
    if (stopped) return;
    const currentPpid = getPpidFn();
    const reassignedToInit = process.platform !== 'win32' && currentPpid === 1 && ppid !== 1;
    if (reassignedToInit || !isPidAliveFn(ppid)) {
      stopped = true;
      if (timer) clearInterval(timer);
      onOrphan();
    }
  };

  timer = setInterval(check, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    checkNow: check,
    stop: () => {
      stopped = true;
      if (timer) clearInterval(timer);
    }
  };
}
