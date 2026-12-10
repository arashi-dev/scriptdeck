import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import {
  DEFAULT_PORT,
  compareSemver,
  getScriptDeckHome,
  writeFileAtomic
} from '@scriptdeck/shared';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isPidAlive(pid: unknown): boolean {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException | undefined)?.code === 'EPERM';
  }
}

export interface ResolveRoleOptions {
  argv?: string[] | undefined;
  env?: Record<string, string | undefined> | undefined;
}

export function resolveRole({
  argv = process.argv,
  env = process.env
}: ResolveRoleOptions = {}): 'singleton' | 'bridge' {
  if (argv.includes('--singleton') || env.SCRIPTDECK_ROLE === 'singleton') {
    return 'singleton';
  }
  if (env.ANTIGRAVITY_SIDECAR_WEB_PORT && String(env.ANTIGRAVITY_SIDECAR_WEB_PORT).trim()) {
    return 'bridge';
  }
  return 'singleton';
}

export interface DaemonStatePathsOptions {
  homeDir?: string | undefined;
  scriptdeckHome?: string | undefined;
}

export interface DaemonStatePaths {
  scriptdeckHome: string;
  lockPath: string;
  primaryDaemonFile: string;
  sidecarDaemonFile: string;
}

export function getDaemonStatePaths({
  homeDir = os.homedir(),
  scriptdeckHome
}: DaemonStatePathsOptions = {}): DaemonStatePaths {
  const resolvedScriptdeckHome = getScriptDeckHome({ homeDir, scriptdeckHome });
  return {
    scriptdeckHome: resolvedScriptdeckHome,
    lockPath: path.join(resolvedScriptdeckHome, 'daemon.lock'),
    primaryDaemonFile: path.join(resolvedScriptdeckHome, 'daemon.json'),
    sidecarDaemonFile: path.join(homeDir, '.gemini', 'config', 'sidecars', 'scriptdeck', 'daemon.json')
  };
}

export interface DaemonStateRecord {
  port: number;
  pid: number;
  version?: string | null | undefined;
  role?: string | undefined;
  updatedAt?: number | undefined;
}

export interface DaemonHealthPayload {
  status?: string | undefined;
  pid?: number | undefined;
  version?: string | null | undefined;
  role?: string | undefined;
  activeScriptCount?: number | undefined;
  [key: string]: unknown;
}

function readJsonSafe<T = Record<string, unknown>>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function readDaemonState(paths: Partial<DaemonStatePaths>): DaemonStateRecord | null {
  const candidates = [paths.primaryDaemonFile, paths.sidecarDaemonFile].filter(
    (p): p is string => Boolean(p)
  );
  for (const file of candidates) {
    const parsed = readJsonSafe<DaemonStateRecord>(file);
    if (parsed && Number(parsed.port) > 0) {
      return parsed;
    }
  }
  return null;
}

export function writeDaemonState(
  paths: Partial<DaemonStatePaths>,
  state: DaemonStateRecord
): void {
  const payload = JSON.stringify(
    {
      port: state.port,
      pid: state.pid,
      version: state.version || null,
      role: state.role || 'singleton',
      updatedAt: state.updatedAt || Date.now()
    },
    null,
    2
  );

  const targets = [paths.primaryDaemonFile, paths.sidecarDaemonFile].filter(
    (p): p is string => Boolean(p)
  );
  for (const target of targets) {
    writeFileAtomic(target, payload);
  }
}

export function clearDaemonState(
  paths: Partial<DaemonStatePaths>,
  expectedPid: number = process.pid
): void {
  const targets = [paths.primaryDaemonFile, paths.sidecarDaemonFile].filter(
    (p): p is string => Boolean(p)
  );
  for (const target of targets) {
    try {
      const existing = readJsonSafe<DaemonStateRecord>(target);
      if (!existing || existing.pid === expectedPid) {
        if (fs.existsSync(target)) {
          fs.unlinkSync(target);
        }
      }
    } catch {}
  }
}

export function probeHealth(
  port: number | string | null | undefined,
  timeoutMs = 1000
): Promise<DaemonHealthPayload | null> {
  const numeric = Number(port);
  if (!Number.isInteger(numeric) || numeric <= 0) return Promise.resolve(null);

  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${numeric}/api/health`, { timeout: timeoutMs }, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data) as DaemonHealthPayload | null;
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

export function stopRemoteDaemon(
  port: number | string | null | undefined,
  timeoutMs = 2000
): Promise<boolean> {
  const numeric = Number(port);
  if (!Number.isInteger(numeric) || numeric <= 0) return Promise.resolve(false);

  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: numeric,
        path: '/api/daemon/stop',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        timeout: timeoutMs
      },
      (res) => {
        res.resume();
        res.on('end', () => {
          const code = res.statusCode ?? 0;
          resolve(code >= 200 && code < 300);
        });
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      try { req.destroy(); } catch {}
      resolve(false);
    });
    req.write('{}');
    req.end();
  });
}

export interface AcquireLockOptions {
  timeoutMs?: number | undefined;
  staleMs?: number | undefined;
  pollMs?: number | undefined;
  pid?: number | undefined;
  isPidAliveFn?: ((pid: unknown) => boolean) | undefined;
  nowFn?: (() => number) | undefined;
}

export async function acquireDaemonLock(
  lockPath: string,
  {
    timeoutMs = 30000,
    staleMs = 30000,
    pollMs = 40,
    pid = process.pid,
    isPidAliveFn = isPidAlive,
    nowFn = Date.now
  }: AcquireLockOptions = {}
): Promise<() => void> {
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
          const current = readJsonSafe<{ pid?: number; createdAt?: number }>(lockPath);
          if (!current || current.pid === pid) {
            fs.unlinkSync(lockPath);
          }
        } catch {}
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException | undefined)?.code !== 'EEXIST') {
        throw err;
      }

      const existing = readJsonSafe<{ pid?: number; createdAt?: number }>(lockPath);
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

export interface WaitForDaemonStopOptions {
  probeFn?: ((port: number | string | null | undefined, timeoutMs?: number) => Promise<DaemonHealthPayload | null>) | undefined;
  isPidAliveFn?: ((pid: unknown) => boolean) | undefined;
  timeoutMs?: number | undefined;
  pollMs?: number | undefined;
}

export async function waitForDaemonStop(
  port: number | string | null | undefined,
  pid: number | null | undefined,
  {
    probeFn = probeHealth,
    isPidAliveFn = isPidAlive,
    timeoutMs = 5000,
    pollMs = 100
  }: WaitForDaemonStopOptions = {}
): Promise<boolean> {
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

export function shouldReplaceSingleton(
  health: DaemonHealthPayload | null | undefined,
  currentVersion: string | null | undefined
): boolean {
  if (!health || health.status !== 'ok') return false;
  if (!currentVersion || !health.version) return false;
  if (compareSemver(currentVersion, health.version) <= 0) return false;
  return Number(health.activeScriptCount ?? 0) === 0;
}

export interface EnsureSingletonDaemonOptions {
  paths: Partial<DaemonStatePaths> & { lockPath: string };
  currentVersion?: string | null | undefined;
  coreEntry: string;
  nodePath?: string | undefined;
  configuredPort?: number | undefined;
  env?: Record<string, string | undefined> | undefined;
  probeFn?: ((port: number | string | null | undefined, timeoutMs?: number) => Promise<DaemonHealthPayload | null>) | undefined;
  stopFn?: ((port: number | string | null | undefined, timeoutMs?: number) => Promise<boolean>) | undefined;
  isPidAliveFn?: ((pid: unknown) => boolean) | undefined;
  spawnFn?: typeof spawn | ((command: string, args: string[], options: Record<string, unknown>) => Partial<ChildProcess>) | undefined;
  timeoutMs?: number | undefined;
  pollMs?: number | undefined;
}

export interface EnsureSingletonDaemonResult {
  action: 'reused' | 'spawned';
  port: number;
  pid: number;
  health: DaemonHealthPayload;
  versionMismatch: boolean;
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
  timeoutMs = 30000,
  pollMs = 100
}: EnsureSingletonDaemonOptions): Promise<EnsureSingletonDaemonResult> {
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

    const childEnv: Record<string, string | undefined> = {
      ...env,
      PORT: String(configuredPort),
      SCRIPTDECK_ROLE: 'singleton',
      FORCE_COLOR: '1'
    };
    delete childEnv.ANTIGRAVITY_SIDECAR_WEB_PORT;

    const child = (spawnFn as (cmd: string, args: string[], opts: Record<string, unknown>) => Partial<ChildProcess>)(
      nodePath,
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

export interface StartParentWatcherOptions {
  ppid?: number | undefined;
  intervalMs?: number | undefined;
  onOrphan?: (() => void) | undefined;
  isPidAliveFn?: ((pid: unknown) => boolean) | undefined;
  getPpidFn?: (() => number) | undefined;
}

export interface ParentWatcherHandle {
  checkNow?: () => void;
  stop: () => void;
}

export function startParentWatcher({
  ppid = process.ppid,
  intervalMs = 2000,
  onOrphan,
  isPidAliveFn = isPidAlive,
  getPpidFn = () => process.ppid
}: StartParentWatcherOptions = {}): ParentWatcherHandle {
  if (!Number.isInteger(ppid) || ppid <= 1 || typeof onOrphan !== 'function') {
    return { stop: () => {} };
  }

  let stopped = false;
  let timer: ReturnType<typeof setInterval> | null = null;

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
