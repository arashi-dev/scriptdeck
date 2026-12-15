import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT, compareSemver, getInstallMode, getRuntimeVersion } from '@scriptdeck/shared';
import { PackageWatcher } from './package-watcher.ts';
import { ProcessManager } from './process-manager.ts';
import { NotificationService } from './notification-service.ts';
import { ScriptRunnerServer } from './server.ts';
import { SidecarBridgeServer } from './bridge-server.ts';
import { CdpBridge } from './cdp-bridge.ts';
import { ProjectResolver, canonicalizeDiskPath } from './project-resolver.ts';
import { FavoritesStore } from './favorites-store.ts';
import {
  acquireDaemonLock,
  clearDaemonState,
  ensureSingletonDaemon,
  getDaemonStatePaths,
  probeHealth,
  readDaemonState,
  resolveRole,
  shouldReplaceSingleton,
  startParentWatcher,
  stopRemoteDaemon,
  waitForDaemonStop,
  writeDaemonState
} from './daemon-lifecycle.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function resolveUiBundlePath(): string | undefined {
  const candidateBundlePaths = [
    process.env.AGY_UI_BUNDLE_PATH,
    // Monorepo dev / uncompiled execution (`apps/core/src/index.ts` -> `<root>/dist/apps/antigravity/ui-bundle.js`)
    path.join(__dirname, '..', '..', '..', 'dist', 'apps', 'antigravity', 'ui-bundle.js'),
    // Monorepo built execution (`<root>/dist/apps/core/index.js` -> `<root>/dist/apps/antigravity/ui-bundle.js`)
    path.join(__dirname, '..', 'antigravity', 'ui-bundle.js'),
    // Staged archive execution (`versions/<ver>/apps/core/dist/index.js` -> `versions/<ver>/apps/antigravity/dist/ui-bundle.js`)
    path.join(__dirname, '..', '..', 'antigravity', 'dist', 'ui-bundle.js'),
    path.join(__dirname, '..', '..', 'antigravity-plugin', 'dist', 'ui-bundle.js'),
    path.join(__dirname, '..', '..', 'antigravity', 'injector', 'ui-bundle.js'),
    path.join(__dirname, '..', 'injector', 'ui-bundle.js')
  ].filter((p): p is string => Boolean(p));
  return candidateBundlePaths.find((p) => fs.existsSync(p)) || candidateBundlePaths[0];
}

function startCdpUiBridge(actualPort: number): { stop: () => void } {
  const cdpBridge = new CdpBridge();
  const bundlePath = resolveUiBundlePath();

  const injectUi = async () => {
    try {
      if (!bundlePath || !fs.existsSync(bundlePath)) {
        console.warn('[scriptdeck] ui-bundle.js not found at:', bundlePath);
        return;
      }
      const bundleContent = fs.readFileSync(bundlePath, 'utf8');
      const runtimeVersion = getRuntimeVersion({ fromDir: __dirname });
      const runtimeInstallMode = getInstallMode({ fromDir: __dirname });
      console.log(`[scriptdeck] Injecting UI bundle v${runtimeVersion} (${runtimeInstallMode}) into Antigravity renderer...`);
      const bootstrapCode = `
        window.__AGY_SCRIPTS_PORT__ = ${actualPort};
        window.__SCRIPTDECK_VERSION__ = ${JSON.stringify(runtimeVersion)};
        window.__SCRIPTDECK_INSTALL_MODE__ = ${JSON.stringify(runtimeInstallMode)};
        ${bundleContent}
      `;
      await cdpBridge.injectScript(bootstrapCode);
      console.log('[scriptdeck] UI bundle injected successfully!');
    } catch (err) {
      console.warn('[scriptdeck] Error injecting UI bundle:', (err as Error).message);
    }
  };

  cdpBridge.on('connected', () => {
    console.log('[scriptdeck] Connected to Antigravity via CDP');
    void injectUi();
  });

  cdpBridge.on('disconnected', () => {
    console.log('[scriptdeck] Disconnected from Antigravity CDP, awaiting reconnection...');
  });

  let bundleWatcher: fs.FSWatcher | null = null;
  let bundleReloadTimer: ReturnType<typeof setTimeout> | null = null;
  if (bundlePath) {
    try {
      const bundleDir = path.dirname(bundlePath);
      const bundleFile = path.basename(bundlePath);
      if (fs.existsSync(bundleDir)) {
        bundleWatcher = fs.watch(bundleDir, (_evt, filename) => {
          if (!filename || path.basename(String(filename)) === bundleFile) {
            if (bundleReloadTimer) clearTimeout(bundleReloadTimer);
            bundleReloadTimer = setTimeout(() => {
              if (cdpBridge.isConnected && fs.existsSync(bundlePath)) {
                console.log('[scriptdeck] UI bundle changed on disk, hot-reloading into Antigravity...');
                void injectUi();
              }
            }, 200);
          }
        });
        bundleWatcher.on('error', () => {});
      }
    } catch {}
  }

  cdpBridge
    .connect()
    .then((connected) => {
      if (!connected) {
        console.log('[scriptdeck] Waiting for Antigravity desktop window to be available...');
      }
    })
    .catch(() => {});

  return {
    stop() {
      if (bundleReloadTimer) clearTimeout(bundleReloadTimer);
      if (bundleWatcher) {
        try { bundleWatcher.close(); } catch {}
      }
      cdpBridge.disconnect();
    }
  };
}

async function runSingleton(): Promise<void> {
  const paths = getDaemonStatePaths();
  const runtimeVersion = getRuntimeVersion({ fromDir: __dirname });
  const configuredPort = parseInt(process.env.PORT || String(DEFAULT_PORT), 10);

  const releaseLock = await acquireDaemonLock(paths.lockPath);
  let server: ScriptRunnerServer | null = null;
  let projectResolver: ProjectResolver | null = null;
  let packageWatcher: PackageWatcher | null = null;
  let processManager: ProcessManager | null = null;
  let updateTimer: ReturnType<typeof setInterval> | null = null;

  try {
    const existing = readDaemonState(paths);
    if (existing?.port) {
      const health = await probeHealth(existing.port);
      if (health?.status === 'ok') {
        if (shouldReplaceSingleton(health, runtimeVersion)) {
          console.log(`[scriptdeck] Replacing idle singleton v${health.version} with v${runtimeVersion}...`);
          await stopRemoteDaemon(existing.port);
          await waitForDaemonStop(existing.port, health.pid || existing.pid);
        } else {
          const mismatch = Boolean(
            runtimeVersion && health.version && compareSemver(runtimeVersion, health.version) > 0
          );
          if (mismatch) {
            console.log(
              `[scriptdeck] Existing singleton v${health.version} has ${health.activeScriptCount} active script(s); preserving active runner.`
            );
          } else {
            console.log(
              `[scriptdeck] Healthy singleton already running on port ${existing.port} (PID ${health.pid || existing.pid}).`
            );
          }
          writeDaemonState(paths, {
            port: existing.port,
            pid: health.pid || existing.pid,
            version: health.version || existing.version,
            role: health.role || 'singleton'
          });
          return;
        }
      }
    }

    console.log('[scriptdeck] Initializing singleton daemon...');

    const rawWorkspaceDir = process.env.WORKSPACE_ROOT || process.cwd();
    const workspaceDir = canonicalizeDiskPath(path.resolve(rawWorkspaceDir)) || path.resolve(rawWorkspaceDir);
    console.log(`[scriptdeck] Workspace directory: ${workspaceDir}`);

    projectResolver = new ProjectResolver(workspaceDir);
    packageWatcher = new PackageWatcher(workspaceDir);
    processManager = new ProcessManager(workspaceDir);
    const cdpBridge = new CdpBridge();
    const notificationService = new NotificationService(cdpBridge);

    const knownProjects = projectResolver.listProjects();
    console.log(`[scriptdeck] Discovered ${knownProjects.length} projects across Antigravity workspaces`);

    packageWatcher.startWatching();
    packageWatcher.watchProjects(knownProjects.map((p) => p.dir));
    projectResolver.startWatching();
    const initialScripts = packageWatcher.getScripts();
    const pm = packageWatcher.getPackageManager();
    console.log(`[scriptdeck] Default workspace scripts: ${Object.keys(initialScripts).length} using ${pm?.name || 'npm'}`);

    const favoritesStore = new FavoritesStore();
    server = new ScriptRunnerServer({
      packageWatcher,
      processManager,
      notificationService,
      projectResolver,
      favoritesStore,
      port: configuredPort,
      role: 'singleton',
      onDaemonStop: () => clearDaemonState(paths, process.pid)
    });

    const actualPort = await server.start();
    console.log(`[scriptdeck] Singleton IPC server listening on http://127.0.0.1:${actualPort} (configured: ${configuredPort})`);

    server.refreshUpdateStatus({ refresh: false }).catch(() => {});
    updateTimer = setInterval(() => {
      server?.refreshUpdateStatus({ refresh: false }).catch(() => {});
    }, 6 * 60 * 60 * 1000);
    if (typeof updateTimer.unref === 'function') updateTimer.unref();

    writeDaemonState(paths, {
      port: actualPort,
      pid: process.pid,
      version: runtimeVersion,
      role: 'singleton',
      updatedAt: Date.now()
    });
  } finally {
    releaseLock();
  }

  if (!server) return;

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\n[scriptdeck] Shutting down singleton daemon...');
    if (updateTimer) clearInterval(updateTimer);
    clearDaemonState(paths, process.pid);
    projectResolver?.stopWatching();
    packageWatcher?.stopWatching();
    await processManager?.stopAll();
    await server.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

async function runSidecarBridge(): Promise<void> {
  const paths = getDaemonStatePaths();
  const runtimeVersion = getRuntimeVersion({ fromDir: __dirname });
  const bridgePort = parseInt(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || '0', 10);

  console.log('[scriptdeck] Starting Antigravity sidecar bridge...');

  const ensureTarget = async () => {
    const res = await ensureSingletonDaemon({
      paths,
      currentVersion: runtimeVersion,
      coreEntry: __filename,
      configuredPort: DEFAULT_PORT
    });
    return res.port;
  };

  const initialPort = await ensureTarget();
  console.log(`[scriptdeck] Attached sidecar bridge to singleton on port ${initialPort}`);

  const bridgeServer = new SidecarBridgeServer({
    port: bridgePort,
    getTargetPort: () => readDaemonState(paths)?.port ?? null,
    ensureTarget
  });

  const actualBridgePort = await bridgeServer.start();
  console.log(`[scriptdeck] Sidecar bridge listening on http://127.0.0.1:${actualBridgePort}`);

  const cdpController = startCdpUiBridge(actualBridgePort);

  let shuttingDown = false;
  const shutdownBridge = async (reason = 'signal') => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[scriptdeck] Closing sidecar bridge (${reason}) without stopping singleton scripts...`);
    parentWatcher.stop();
    cdpController.stop();
    await bridgeServer.stop();
    process.exit(0);
  };

  const parentWatcher = startParentWatcher({
    onOrphan: () => {
      void shutdownBridge('parent exited');
    }
  });

  process.on('SIGINT', () => {
    void shutdownBridge('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdownBridge('SIGTERM');
  });
}

async function main(): Promise<void> {
  const role = resolveRole({ argv: process.argv, env: process.env });
  if (role === 'bridge') {
    await runSidecarBridge();
  } else {
    await runSingleton();
  }
}

main().catch((err) => {
  console.error('[scriptdeck] Fatal error:', err);
  process.exit(1);
});
