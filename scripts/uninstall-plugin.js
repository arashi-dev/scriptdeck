import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function loadSharedModule() {
  const candidates = [
    path.resolve(__dirname, '../packages/shared/src/index.js'),
    path.resolve(__dirname, '../node_modules/@scriptdeck/shared/src/index.js'),
    path.resolve(__dirname, '../apps/cli/node_modules/@scriptdeck/shared/src/index.js')
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return await import(pathToFileURL(cand).href);
    }
  }
  return await import('@scriptdeck/shared');
}

const { DEFAULT_PORT, getScriptDeckHome } = await loadSharedModule();

function postJsonQuiet(port, urlPath, bodyObj, headers = {}) {
  return new Promise((resolve) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: urlPath,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      timeout: 1500
    }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode >= 200 && res.statusCode < 300));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { try { req.destroy(); } catch {} resolve(false); });
    if (bodyObj !== undefined) req.write(JSON.stringify(bodyObj));
    req.end();
  });
}

function discoverActiveDaemonPort(homeDir, scriptdeckHome) {
  const candidates = [
    path.join(homeDir, '.gemini', 'config', 'sidecars', 'scriptdeck', 'daemon.json'),
    path.join(scriptdeckHome, 'daemon.json')
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (parsed?.port && Number(parsed.port) > 0) return Number(parsed.port);
      } catch {}
    }
  }
  return DEFAULT_PORT;
}

/**
 * Cleanly uninstalls ScriptDeck daemon, Antigravity sidecar/plugin, legacy hooks, and `~/.scriptdeck` runtime.
 * Preserves user config (`~/.scriptdeck/config.yaml`) and MCP/rules unless `purge: true` is passed.
 */
export async function uninstallScriptDeck(options = {}) {
  const purge = Boolean(options.purge);
  const silent = Boolean(options.silent);
  const log = options.log || ((...args) => { if (!silent) console.log(...args); });
  const homeDir = options.homeDir || os.homedir();
  const scriptdeckHome = getScriptDeckHome({ homeDir, scriptdeckHome: options.scriptdeckHome });
  const configDir = path.join(homeDir, '.gemini', 'config');

  const removed = [];
  log('--- Uninstalling ScriptDeck ---');

  // 1. Stop running daemon if active
  if (typeof options.stopDaemonFn === 'function') {
    await options.stopDaemonFn().catch(() => {});
  } else if (!options.skipDaemonStop) {
    const port = options.port || discoverActiveDaemonPort(homeDir, scriptdeckHome);
    await postJsonQuiet(port, '/api/daemon/stop', {});
  }

  // 2. Notify Antigravity Language Server to disable sidecar
  if (!options.skipSidecarNotify) {
    const daemonDir = path.join(homeDir, '.gemini', 'antigravity', 'daemon');
    if (fs.existsSync(daemonDir)) {
      const hubFiles = fs.readdirSync(daemonDir).filter(f => f.startsWith('hub_') && f.endsWith('.json'));
      for (const file of hubFiles) {
        try {
          const hub = JSON.parse(fs.readFileSync(path.join(daemonDir, file), 'utf8'));
          if (hub.httpPort && hub.csrfToken) {
            await postJsonQuiet(
              hub.httpPort,
              '/exa.language_server_pb.LanguageServerService/ManageSidecar',
              { sidecarId: 'scriptdeck', action: 'SIDECAR_ACTION_DISABLE', allProjects: true },
              { 'X-Codeium-Csrf-Token': hub.csrfToken }
            );
          }
        } catch {}
      }
    }
  }

  // 3. Remove sidecar and plugin registrations
  const dirsToRemove = [
    path.join(configDir, 'sidecars', 'scriptdeck'),
    path.join(configDir, 'sidecars', 'antigravity-script-menu'),
    path.join(configDir, 'plugins', 'scriptdeck'),
    path.join(configDir, 'plugins', 'antigravity-script-menu')
  ];

  for (const dir of dirsToRemove) {
    if (fs.existsSync(dir)) {
      try {
        const stat = fs.lstatSync(dir);
        if (stat.isSymbolicLink()) fs.unlinkSync(dir);
        else fs.rmSync(dir, { recursive: true, force: true });
        removed.push(dir);
        log(`✅ Removed: ${dir}`);
      } catch {
        log(`⚠️ Could not remove (may be locked): ${dir}`);
      }
    }
  }

  // 4. Clean staged runtime directories in ~/.scriptdeck
  const stagedTargets = [
    path.join(scriptdeckHome, 'versions'),
    path.join(scriptdeckHome, 'bin'),
    path.join(scriptdeckHome, 'tmp'),
    path.join(scriptdeckHome, 'state'),
    path.join(scriptdeckHome, 'launch-core.mjs'),
    path.join(scriptdeckHome, 'launch-cli.mjs'),
    path.join(scriptdeckHome, 'current.json')
  ];
  for (const target of stagedTargets) {
    if (fs.existsSync(target)) {
      try {
        fs.rmSync(target, { recursive: true, force: true });
        removed.push(target);
      } catch {}
    }
  }

  // 4b. Clean up any legacy ScriptDeck hook entries from Gemini CLI / Claude Code settings.json
  let setupMod = null;
  let agentPaths = null;
  try {
    setupMod = await import(pathToFileURL(path.join(__dirname, 'setup-agent.js')).href);
    agentPaths = setupMod.getAgentConfigPaths({
      homeDir,
      appDataDir: options.appDataDir,
      platform: options.platform
    });
    for (const cleanedPath of setupMod.cleanupLegacyHooks({
      homeDir,
      appDataDir: options.appDataDir,
      platform: options.platform
    })) {
      log(`✅ Removed legacy ScriptDeck hook from: ${cleanedPath}`);
    }
  } catch {}

  // 5. Optionally purge preferences, MCP entries, skills, and global rules
  if (purge) {
    try {
      const paths = agentPaths;
      if (setupMod && paths) {
        for (const cfgPath of [
          paths.antigravityMcp,
          paths.geminiCliSettings,
          paths.claudeDesktop,
          paths.claudeCode,
          paths.cursor,
          paths.windsurfMcp
        ]) {
          if (cfgPath && setupMod.unregisterMcpInConfig(cfgPath, 'scriptdeck')) {
            log(`✅ Removed MCP registration from: ${cfgPath}`);
          }
        }
        if (paths.codexToml && setupMod.unregisterMcpInCodexToml(paths.codexToml, 'scriptdeck')) {
          log(`✅ Removed MCP registration from: ${paths.codexToml}`);
        }
        if (paths.opencode && setupMod.unregisterMcpInOpenCode(paths.opencode, 'scriptdeck')) {
          log(`✅ Removed MCP registration from: ${paths.opencode}`);
        }
        if (paths.zedSettings && setupMod.unregisterMcpInZed(paths.zedSettings, 'scriptdeck')) {
          log(`✅ Removed MCP registration from: ${paths.zedSettings}`);
        }
      }

      const catalogMod = await import(pathToFileURL(path.resolve(__dirname, '../apps/cli/src/agent-catalog.js')).href);
      const catalog = catalogMod.buildAgentCatalog({
        homeDir,
        appDataDir: options.appDataDir,
        platform: options.platform
      });
      for (const client of catalog) {
        for (const root of client.skillRoots || []) {
          for (const skillName of ['scriptdeck', 'scriptdeck-setup']) {
            const skillDir = path.join(root, 'skills', skillName);
            if (fs.existsSync(skillDir)) {
              fs.rmSync(skillDir, { recursive: true, force: true });
              removed.push(skillDir);
            }
          }
        }
      }

      const rulesMod = await import(pathToFileURL(path.resolve(__dirname, '../apps/cli/src/agent-rules.js')).href);
      rulesMod.applyRules({
        action: 'disable',
        target: 'all',
        homeDir,
        appDataDir: options.appDataDir,
        platform: options.platform,
        persistConfig: false
      });
    } catch {}

    if (fs.existsSync(scriptdeckHome)) {
      try {
        fs.rmSync(scriptdeckHome, { recursive: true, force: true });
        removed.push(scriptdeckHome);
      } catch {}
    }
  }

  const binPath = path.join(scriptdeckHome, 'bin');
  log('\n✅ ScriptDeck uninstall complete.');
  const preservedCfg = fs.existsSync(path.join(scriptdeckHome, 'config.yaml'))
    ? path.join(scriptdeckHome, 'config.yaml')
    : path.join(scriptdeckHome, 'config.json');
  if (!purge && fs.existsSync(preservedCfg)) {
    log(`   Preserved preferences at ${preservedCfg} (pass --purge to remove everything).`);
  }
  log(`   Note: If '${binPath}' was added to your shell profile or Windows User PATH, you may remove it anytime.`);

  return { ok: true, purge, removed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const purge = process.argv.includes('--purge');
  uninstallScriptDeck({ purge }).catch((err) => {
    console.error('❌ Failed to uninstall ScriptDeck:', err.message);
    process.exit(1);
  });
}
