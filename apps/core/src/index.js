import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { getInstallMode, getRuntimeVersion } from '@scriptdeck/shared';
import { PackageWatcher } from './package-watcher.js';
import { ProcessManager } from './process-manager.js';
import { NotificationService } from './notification-service.js';
import { ScriptRunnerServer } from './server.js';
import { CdpBridge } from './cdp-bridge.js';
import { ProjectResolver, canonicalizeDiskPath } from './project-resolver.js';
import { FavoritesStore } from './favorites-store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  console.log('[scriptdeck] Initializing plugin daemon...');

  const rawWorkspaceDir = process.env.WORKSPACE_ROOT || process.cwd();
  const workspaceDir = canonicalizeDiskPath(path.resolve(rawWorkspaceDir)) || path.resolve(rawWorkspaceDir);
  console.log(`[scriptdeck] Workspace directory: ${workspaceDir}`);

  // 1. Initialize core services
  const projectResolver = new ProjectResolver(workspaceDir);
  const packageWatcher = new PackageWatcher(workspaceDir);
  const processManager = new ProcessManager(workspaceDir);
  const cdpBridge = new CdpBridge();
  const notificationService = new NotificationService(cdpBridge);

  const knownProjects = projectResolver.listProjects();
  console.log(`[scriptdeck] Discovered ${knownProjects.length} projects across Antigravity workspaces`);

  // 2. Start Package Watcher across primary and known Antigravity projects
  packageWatcher.startWatching();
  packageWatcher.watchProjects(knownProjects.map(p => p.dir));
  const initialScripts = packageWatcher.getScripts();
  const pm = packageWatcher.getPackageManager();
  console.log(`[scriptdeck] Default workspace scripts: ${Object.keys(initialScripts).length} using ${pm?.name || 'npm'}`);

  // 3. Start IPC Server
  const configuredPort = parseInt(
    process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || process.env.PORT || '54321',
    10
  );
  const favoritesStore = new FavoritesStore();
  const server = new ScriptRunnerServer({
    packageWatcher,
    processManager,
    notificationService,
    projectResolver,
    favoritesStore,
    port: configuredPort
  });

  const actualPort = await server.start();
  console.log(`[scriptdeck] IPC server listening on http://127.0.0.1:${actualPort} (configured: ${configuredPort})`);

  // Non-blocking background update check (uses 6h TTL cache; never blocks startup)
  server.refreshUpdateStatus({ refresh: false }).catch(() => {});
  const updateTimer = setInterval(() => {
    server.refreshUpdateStatus({ refresh: false }).catch(() => {});
  }, 6 * 60 * 60 * 1000);
  if (typeof updateTimer.unref === 'function') updateTimer.unref();

  // Persist active port and PID for CLI discovery
  try {
    const sidecarStateDir = path.join(os.homedir(), '.gemini', 'config', 'sidecars', 'scriptdeck');
    if (!fs.existsSync(sidecarStateDir)) fs.mkdirSync(sidecarStateDir, { recursive: true });
    fs.writeFileSync(path.join(sidecarStateDir, 'daemon.json'), JSON.stringify({
      port: actualPort,
      pid: process.pid,
      updatedAt: Date.now()
    }, null, 2), 'utf8');
  } catch (err) {
    console.warn('[scriptdeck] Could not persist daemon state:', err.message);
  }

  // 4. Inject UI Bundle into Antigravity desktop window via CDP
  const candidateBundlePaths = [
    process.env.AGY_UI_BUNDLE_PATH,
    path.join(__dirname, '..', '..', 'antigravity', 'dist', 'ui-bundle.js'),
    path.join(__dirname, '..', '..', 'antigravity-plugin', 'dist', 'ui-bundle.js'),
    path.join(__dirname, '..', '..', 'antigravity', 'injector', 'ui-bundle.js'),
    path.join(__dirname, '..', 'injector', 'ui-bundle.js')
  ].filter(Boolean);
  const bundlePath = candidateBundlePaths.find(p => fs.existsSync(p)) || candidateBundlePaths[0];

  const injectUi = async () => {
    try {
      if (!fs.existsSync(bundlePath)) {
        console.warn('[scriptdeck] ui-bundle.js not found at:', bundlePath);
        return;
      }
      const bundleContent = fs.readFileSync(bundlePath, 'utf8');
      const runtimeVersion = getRuntimeVersion({ fromDir: __dirname });
      const runtimeInstallMode = getInstallMode({ fromDir: __dirname });
      console.log(`[scriptdeck] Injecting UI bundle v${runtimeVersion} (${runtimeInstallMode}) into Antigravity renderer...`);
      // Pass actual port and version metadata to the injected client
      const bootstrapCode = `
        window.__AGY_SCRIPTS_PORT__ = ${actualPort};
        window.__SCRIPTDECK_VERSION__ = ${JSON.stringify(runtimeVersion)};
        window.__SCRIPTDECK_INSTALL_MODE__ = ${JSON.stringify(runtimeInstallMode)};
        ${bundleContent}
      `;
      await cdpBridge.injectScript(bootstrapCode);
      console.log('[scriptdeck] UI bundle injected successfully!');
    } catch (err) {
      console.warn('[scriptdeck] Error injecting UI bundle:', err.message);
    }
  };

  cdpBridge.on('connected', () => {
    console.log('[scriptdeck] Connected to Antigravity via CDP');
    injectUi();
  });

  cdpBridge.on('disconnected', () => {
    console.log('[scriptdeck] Disconnected from Antigravity CDP, awaiting reconnection...');
  });

  // Watch UI bundle for rebuilds so plugin updates hot-reload into Antigravity without restarting the daemon
  let bundleWatcher = null;
  let bundleReloadTimer = null;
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
                injectUi();
              }
            }, 200);
          }
        });
        bundleWatcher.on('error', () => {});
      }
    } catch {}
  }

  // Attempt initial CDP connection
  const connected = await cdpBridge.connect();
  if (!connected) {
    console.log('[scriptdeck] Waiting for Antigravity desktop window to be available...');
  }

  // Graceful shutdown
  const shutdown = async () => {
    console.log('\n[scriptdeck] Shutting down daemon...');
    clearInterval(updateTimer);
    if (bundleReloadTimer) clearTimeout(bundleReloadTimer);
    if (bundleWatcher) {
      try { bundleWatcher.close(); } catch {}
    }
    packageWatcher.stopWatching();
    cdpBridge.disconnect();
    await processManager.stopAll();
    await server.stop();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[scriptdeck] Fatal error:', err);
  process.exit(1);
});
