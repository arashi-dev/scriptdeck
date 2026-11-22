import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PackageWatcher } from './package-watcher.js';
import { ProcessManager } from './process-manager.js';
import { NotificationService } from './notification-service.js';
import { ScriptRunnerServer } from './server.js';
import { CdpBridge } from './cdp-bridge.js';
import { ProjectResolver } from './project-resolver.js';
import { FavoritesStore } from './favorites-store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  console.log('[antigravity-script-menu] Initializing plugin daemon...');

  const workspaceDir = process.env.WORKSPACE_ROOT || process.cwd();
  console.log(`[antigravity-script-menu] Workspace directory: ${workspaceDir}`);

  // 1. Initialize core services
  const projectResolver = new ProjectResolver(workspaceDir);
  const packageWatcher = new PackageWatcher(workspaceDir);
  const processManager = new ProcessManager(workspaceDir);
  const cdpBridge = new CdpBridge();
  const notificationService = new NotificationService(cdpBridge);

  const knownProjects = projectResolver.listProjects();
  console.log(`[antigravity-script-menu] Discovered ${knownProjects.length} projects across Antigravity workspaces`);

  // 2. Start Package Watcher
  packageWatcher.startWatching();
  const initialScripts = packageWatcher.getScripts();
  const pm = packageWatcher.getPackageManager();
  console.log(`[antigravity-script-menu] Default workspace scripts: ${Object.keys(initialScripts).length} using ${pm?.name || 'npm'}`);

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
  console.log(`[antigravity-script-menu] IPC server listening on http://127.0.0.1:${actualPort} (configured: ${configuredPort})`);

  // 4. Inject UI Bundle into Antigravity desktop window via CDP
  const candidateBundlePaths = [
    process.env.AGY_UI_BUNDLE_PATH,
    path.join(__dirname, '..', '..', 'antigravity', 'dist', 'ui-bundle.js'),
    path.join(__dirname, '..', '..', 'antigravity', 'injector', 'ui-bundle.js'),
    path.join(__dirname, '..', 'injector', 'ui-bundle.js')
  ].filter(Boolean);
  const bundlePath = candidateBundlePaths.find(p => fs.existsSync(p)) || candidateBundlePaths[0];

  const injectUi = async () => {
    try {
      if (!fs.existsSync(bundlePath)) {
        console.warn('[antigravity-script-menu] ui-bundle.js not found at:', bundlePath);
        return;
      }
      const bundleContent = fs.readFileSync(bundlePath, 'utf8');
      console.log('[antigravity-script-menu] Injecting UI bundle into Antigravity renderer...');
      // Pass actual port to the injected client
      const bootstrapCode = `
        window.__AGY_SCRIPTS_PORT__ = ${actualPort};
        ${bundleContent}
      `;
      await cdpBridge.injectScript(bootstrapCode);
      console.log('[antigravity-script-menu] UI bundle injected successfully!');
    } catch (err) {
      console.warn('[antigravity-script-menu] Error injecting UI bundle:', err.message);
    }
  };

  cdpBridge.on('connected', () => {
    console.log('[antigravity-script-menu] Connected to Antigravity via CDP');
    injectUi();
  });

  cdpBridge.on('disconnected', () => {
    console.log('[antigravity-script-menu] Disconnected from Antigravity CDP, awaiting reconnection...');
  });

  // Attempt initial CDP connection
  const connected = await cdpBridge.connect();
  if (!connected) {
    console.log('[antigravity-script-menu] Waiting for Antigravity desktop window to be available...');
  }

  // Graceful shutdown
  const shutdown = async () => {
    console.log('\n[antigravity-script-menu] Shutting down daemon...');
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
  console.error('[antigravity-script-menu] Fatal error:', err);
  process.exit(1);
});
