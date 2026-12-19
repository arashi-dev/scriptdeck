import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface SharedModuleLike {
  DEFAULT_PORT: number;
  getScriptDeckHome: (opts?: { homeDir?: string; scriptdeckHome?: string }) => string;
}

async function loadSharedModule(): Promise<SharedModuleLike> {
  const candidates = [
    path.resolve(__dirname, '../packages/shared/src/index.ts'),
    path.resolve(__dirname, '../packages/shared/index.js'),
    path.resolve(__dirname, '../node_modules/@scriptdeck/shared/index.js'),
    path.resolve(__dirname, '../node_modules/@scriptdeck/shared/src/index.ts'),
    path.resolve(__dirname, '../apps/cli/node_modules/@scriptdeck/shared/index.js')
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return await import(pathToFileURL(cand).href) as SharedModuleLike;
    }
  }
  return await import('@scriptdeck/shared') as SharedModuleLike;
}

const { DEFAULT_PORT, getScriptDeckHome } = await loadSharedModule();

async function importFirstAvailable<T>(relCandidates: string[]): Promise<T | null> {
  for (const rel of relCandidates) {
    const abs = path.resolve(__dirname, rel);
    if (fs.existsSync(abs)) {
      return await import(pathToFileURL(abs).href) as T;
    }
  }
  return null;
}

function postJsonQuiet(
  port: number,
  urlPath: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {}
): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const payload = JSON.stringify(body || {});
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...headers
        },
        timeout: 1500
      }, (res) => {
        res.resume();
        resolve(true);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
      req.write(payload);
      req.end();
    } catch {
      resolve(false);
    }
  });
}

function discoverActiveDaemonPort(homeDir: string, scriptdeckHome: string): number {
  const candidates = [
    path.join(homeDir, '.gemini', 'config', 'sidecars', 'scriptdeck', 'daemon.json'),
    path.join(scriptdeckHome, 'daemon.json')
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { port?: number };
        if (parsed?.port && Number(parsed.port) > 0) return Number(parsed.port);
      } catch {}
    }
  }
  return DEFAULT_PORT;
}

export interface UninstallOptions {
  purge?: boolean;
  silent?: boolean;
  log?: (...args: unknown[]) => void;
  homeDir?: string;
  appDataDir?: string;
  platform?: NodeJS.Platform;
  scriptdeckHome?: string;
  stopDaemonFn?: () => Promise<void>;
  skipDaemonStop?: boolean;
  skipSidecarNotify?: boolean;
  port?: number;
  unregisterAumidFn?: (() => boolean) | undefined;
}

export function removeWindowsToastAumid(
  options: {
    platform?: NodeJS.Platform | undefined;
    homeDir?: string | undefined;
    unregisterAumidFn?: (() => boolean) | undefined;
    execFileSyncFn?: ((file: string, args: string[], opts: Record<string, unknown>) => unknown) | undefined;
  } = {}
): boolean {
  const platform = options.platform || process.platform;
  if (platform !== 'win32') return false;
  if (typeof options.unregisterAumidFn === 'function') {
    return Boolean(options.unregisterAumidFn());
  }
  const hasCustomHome = Boolean(options.homeDir && path.resolve(options.homeDir) !== path.resolve(os.homedir()));
  const isTestEnv = process.env.NODE_ENV === 'test' || process.env.BUN_ENV === 'test';
  if ((hasCustomHome || isTestEnv) && typeof options.execFileSyncFn !== 'function') {
    return false;
  }
  const execFn = options.execFileSyncFn || execFileSync;
  try {
    execFn(
      'reg',
      ['delete', 'HKCU\\Software\\Classes\\AppUserModelId\\ScriptDeck', '/f'],
      { windowsHide: true, stdio: 'ignore' }
    );
    return true;
  } catch {
    return false;
  }
}

interface SetupAgentModuleLike {
  getAgentConfigPaths: (opts: Record<string, unknown>) => Record<string, string | null>;
  cleanupLegacyHooks: (opts: Record<string, unknown>) => string[];
  unregisterMcpInConfig: (p: string, name: string) => boolean;
  unregisterMcpInCodexToml: (p: string, name: string) => boolean;
  unregisterMcpInOpenCode: (p: string, name: string) => boolean;
  unregisterMcpInZed: (p: string, name: string) => boolean;
}

interface AgentCatalogModuleLike {
  buildAgentCatalog: (opts: Record<string, unknown>) => Array<{ skillRoots?: string[] }>;
}

interface AgentRulesModuleLike {
  applyRules: (opts: Record<string, unknown>) => unknown;
}

/**
 * Cleanly uninstalls ScriptDeck daemon, Antigravity sidecar/plugin, legacy hooks, and `~/.scriptdeck` runtime.
 * Preserves user config (`~/.scriptdeck/config.yaml`) and MCP/rules unless `purge: true` is passed.
 */
export async function uninstallScriptDeck(
  options: UninstallOptions = {}
): Promise<{ ok: boolean; purge: boolean; removed: string[] }> {
  const purge = Boolean(options.purge);
  const silent = Boolean(options.silent);
  const log = options.log || ((...args: unknown[]) => { if (!silent) console.log(...args); });
  const homeDir = options.homeDir || os.homedir();
  const scriptdeckHome = getScriptDeckHome({
    homeDir,
    ...(options.scriptdeckHome ? { scriptdeckHome: options.scriptdeckHome } : {})
  });
  const configDir = path.join(homeDir, '.gemini', 'config');

  const removed: string[] = [];
  log('--- Uninstalling ScriptDeck ---');

  if (typeof options.stopDaemonFn === 'function') {
    await options.stopDaemonFn().catch(() => {});
  } else if (!options.skipDaemonStop) {
    const port = options.port || discoverActiveDaemonPort(homeDir, scriptdeckHome);
    await postJsonQuiet(port, '/api/daemon/stop', {});
  }

  if (!options.skipSidecarNotify) {
    const daemonDir = path.join(homeDir, '.gemini', 'antigravity', 'daemon');
    if (fs.existsSync(daemonDir)) {
      const hubFiles = fs.readdirSync(daemonDir).filter((f) => f.startsWith('hub_') && f.endsWith('.json'));
      for (const file of hubFiles) {
        try {
          const hub = JSON.parse(fs.readFileSync(path.join(daemonDir, file), 'utf8')) as {
            pid?: number;
            httpPort?: number;
            csrfToken?: string;
          };
          let pidAlive = false;
          if (typeof hub.pid === 'number' && Number.isInteger(hub.pid) && hub.pid > 0) {
            try {
              process.kill(hub.pid, 0);
              pidAlive = true;
            } catch {
              pidAlive = false;
            }
          }
          if (pidAlive && hub.httpPort && hub.csrfToken) {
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

  let setupMod: SetupAgentModuleLike | null = null;
  let agentPaths: Record<string, string | null> | null = null;
  try {
    setupMod = await importFirstAvailable<SetupAgentModuleLike>(['./setup-agent.ts', './setup-agent.js']);
    if (setupMod) {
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
    }
  } catch {}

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

      const catalogMod = await importFirstAvailable<AgentCatalogModuleLike>([
        '../apps/cli/src/agent-catalog.ts',
        '../apps/cli/src/agent-catalog.js',
        '../apps/cli/dist/src/agent-catalog.js'
      ]);
      if (catalogMod) {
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
      }

      const rulesMod = await importFirstAvailable<AgentRulesModuleLike>([
        '../apps/cli/src/agent-rules.ts',
        '../apps/cli/src/agent-rules.js',
        '../apps/cli/dist/src/agent-rules.js'
      ]);
      rulesMod?.applyRules({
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
  if (
    removeWindowsToastAumid({
      platform: options.platform,
      homeDir,
      unregisterAumidFn: options.unregisterAumidFn
    })
  ) {
    removed.push('HKCU\\Software\\Classes\\AppUserModelId\\ScriptDeck');
  }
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
    console.error('❌ Failed to uninstall ScriptDeck:', (err as Error).message);
    process.exit(1);
  });
}
