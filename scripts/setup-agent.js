import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';
import readline from 'readline/promises';
import { execSync } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';
import { applyRules, readAgentRulesConfig } from '../apps/cli/src/agent-rules.js';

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

const {
  ensureStagedLaunchers,
  getInstallMode,
  getRuntimeVersion,
  getScriptDeckHome,
  writeCurrentManifest
} = await loadSharedModule();
export const monorepoRoot = path.resolve(__dirname, '..');
export const cliDir = path.join(monorepoRoot, 'apps', 'cli');
export const coreDir = path.join(monorepoRoot, 'apps', 'core');
export const antigravityDir = path.join(monorepoRoot, 'apps', 'antigravity');

/**
 * Returns the canonical MCP server command configuration using absolute Node and CLI paths
 * (or the stable `~/.scriptdeck/launch-cli.mjs` shim in staged mode) so GUI apps and
 * cross-platform launchers survive updates without shell shim issues.
 */
export function getMcpServerConfig(options = {}) {
  const nodePath = options.nodePath || process.execPath;
  const mode = options.mode || (options.stagedRoot ? 'staged' : getInstallMode({
    fromDir: options.fromDir || __dirname,
    homeDir: options.homeDir,
    scriptdeckHome: options.scriptdeckHome,
    ignoreEnv: Boolean(options.stagedRoot || options.ignoreEnv)
  }));

  if (mode === 'staged') {
    const scriptdeckHome = getScriptDeckHome(options);
    const launchCli = options.launchCliPath || path.join(scriptdeckHome, 'launch-cli.mjs');
    return {
      command: nodePath,
      args: [launchCli, 'mcp']
    };
  }

  const targetCliDir = options.cliDir || cliDir;
  const cliEntry = path.join(targetCliDir, 'bin', 'scriptdeck.js');
  return {
    command: nodePath,
    args: [cliEntry, 'mcp']
  };
}

/**
 * Returns candidate configuration paths for Antigravity and third-party AI agents.
 */
export function getAgentConfigPaths(options = {}) {
  const home = options.homeDir || os.homedir();
  const platform = options.platform || process.platform;
  const isWin = platform === 'win32';
  const isMac = platform === 'darwin';
  const appData = options.appDataDir !== undefined
    ? options.appDataDir
    : (process.env.APPDATA || (isWin ? path.join(home, 'AppData', 'Roaming') : ''));

  return {
    antigravityMcp: path.join(home, '.gemini', 'config', 'mcp_config.json'),
    geminiCliSettings: path.join(home, '.gemini', 'settings.json'),
    claudeDesktop: isWin
      ? (appData ? path.join(appData, 'Claude', 'claude_desktop_config.json') : null)
      : isMac
      ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
      : path.join(home, '.config', 'Claude', 'claude_desktop_config.json'),
    claudeCode: path.join(home, '.claude.json'),
    claudeCodeSettings: path.join(home, '.claude', 'settings.json'),
    cursor: path.join(home, '.cursor', 'mcp.json'),
    codexToml: path.join(home, '.codex', 'config.toml'),
    antigravityConfig: path.join(home, '.gemini', 'config')
  };
}

/**
 * Recursively copies a directory, skipping excluded filenames.
 * Used instead of Windows Junctions because Antigravity's Go plugin loader skips reparse points.
 */
export function copyDirRecursive(src, dest, excludeNames = new Set()) {
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    if (excludeNames.has(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath, excludeNames);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Safely merges a server entry into an existing agent JSON MCP configuration file.
 */
export function registerMcpInConfig(configPath, serverName = 'scriptdeck', serverConfig = getMcpServerConfig()) {
  if (!configPath) return false;
  try {
    const parentDir = path.dirname(configPath);
    if (!fs.existsSync(parentDir)) {
      return false; // Skip if application environment is not installed
    }

    let config = {};
    if (fs.existsSync(configPath)) {
      try {
        const raw = fs.readFileSync(configPath, 'utf8');
        config = JSON.parse(raw) || {};
      } catch {
        config = {};
      }
    }

    if (!config.mcpServers || typeof config.mcpServers !== 'object') {
      config.mcpServers = {};
    }

    config.mcpServers[serverName] = serverConfig;

    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.warn(`[scriptdeck setup] Could not update ${configPath}: ${err.message}`);
    return false;
  }
}

/**
 * Safely removes a server entry from an existing agent JSON MCP configuration file.
 */
export function unregisterMcpInConfig(configPath, serverName = 'scriptdeck') {
  if (!configPath || !fs.existsSync(configPath)) return false;
  try {
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (!config?.mcpServers || !(serverName in config.mcpServers)) return false;
    delete config.mcpServers[serverName];
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

function isScriptDeckHookEntry(entry) {
  if (!entry || !Array.isArray(entry.hooks)) return false;
  return entry.hooks.some((h) => {
    const cmd = typeof h?.command === 'string' ? h.command.toLowerCase() : '';
    return cmd.includes('scriptdeck') && /\bhook\b/.test(cmd);
  });
}

export function buildHookCommand(mcpServerConfig, clientName) {
  const quoteArg = (val) => `"${String(val).replace(/"/g, '\\"')}"`;
  return `${quoteArg(mcpServerConfig.command)} ${quoteArg(mcpServerConfig.args[0])} hook ${clientName}`;
}

/**
 * Non-destructively registers or updates a ScriptDeck PreToolUse/BeforeTool hook entry
 * inside Gemini CLI or Claude Code settings.json.
 */
export function registerHookInSettings(settingsPath, { eventName, matcher, command, timeout }) {
  if (!settingsPath) return false;
  try {
    const parentDir = path.dirname(settingsPath);
    if (!fs.existsSync(parentDir)) return false;

    let settings = {};
    if (fs.existsSync(settingsPath)) {
      try {
        settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) || {};
      } catch {
        settings = {};
      }
    }

    if (!settings.hooks || typeof settings.hooks !== 'object') {
      settings.hooks = {};
    }
    const existingList = Array.isArray(settings.hooks[eventName]) ? settings.hooks[eventName] : [];
    const newEntry = {
      matcher,
      hooks: [
        {
          type: 'command',
          command,
          ...(timeout !== undefined ? { timeout } : {})
        }
      ]
    };

    const filtered = existingList.filter(entry => !isScriptDeckHookEntry(entry));
    filtered.push(newEntry);
    settings.hooks[eventName] = filtered;

    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.warn(`[scriptdeck setup] Could not update hook in ${settingsPath}: ${err.message}`);
    return false;
  }
}

/**
 * Safely removes only ScriptDeck-managed hook entries from settings.json, preserving all other hooks.
 */
export function unregisterHookInSettings(settingsPath, eventName) {
  if (!settingsPath || !fs.existsSync(settingsPath)) return false;
  try {
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    if (!settings?.hooks || !Array.isArray(settings.hooks[eventName])) return false;

    const beforeLen = settings.hooks[eventName].length;
    const remaining = settings.hooks[eventName].filter(entry => !isScriptDeckHookEntry(entry));
    if (remaining.length === beforeLen) return false;

    if (remaining.length === 0) {
      delete settings.hooks[eventName];
    } else {
      settings.hooks[eventName] = remaining;
    }

    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

/**
 * Safely registers or updates an MCP server entry in OpenAI Codex config.toml.
 */
export function registerMcpInCodexToml(tomlPath, serverName = 'scriptdeck', serverConfig = getMcpServerConfig()) {
  if (!tomlPath) return false;
  try {
    const parentDir = path.dirname(tomlPath);
    if (!fs.existsSync(parentDir)) {
      return false;
    }

    const escapeTomlStr = (s) => JSON.stringify(String(s).replace(/\\/g, '/'));
    const startMarker = `# >>> ${serverName} MCP >>>`;
    const endMarker = `# <<< ${serverName} MCP <<<`;
    const argsToml = (serverConfig.args || []).map(escapeTomlStr).join(', ');
    const block = [
      startMarker,
      `[mcp_servers.${serverName}]`,
      `command = ${escapeTomlStr(serverConfig.command)}`,
      `args = [${argsToml}]`,
      endMarker
    ].join('\n');

    let content = fs.existsSync(tomlPath) ? fs.readFileSync(tomlPath, 'utf8') : '';
    const markerRegex = new RegExp(`${startMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${endMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm');

    if (markerRegex.test(content)) {
      content = content.replace(markerRegex, block);
    } else {
      const sectionRegex = new RegExp(`^\\[mcp_servers\\.${serverName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\][\\s\\S]*?(?=^\\[|\\z)`, 'm');
      if (sectionRegex.test(content)) {
        content = content.replace(sectionRegex, block + '\n');
      } else {
        content = content.trimEnd() ? `${content.trimEnd()}\n\n${block}\n` : `${block}\n`;
      }
    }

    fs.writeFileSync(tomlPath, content, 'utf8');
    return true;
  } catch (err) {
    console.warn(`[scriptdeck setup] Could not update ${tomlPath}: ${err.message}`);
    return false;
  }
}

/**
 * Removes the marker-scoped MCP server block from OpenAI Codex config.toml.
 */
export function unregisterMcpInCodexToml(tomlPath, serverName = 'scriptdeck') {
  if (!tomlPath || !fs.existsSync(tomlPath)) return false;
  try {
    const startMarker = `# >>> ${serverName} MCP >>>`;
    const endMarker = `# <<< ${serverName} MCP <<<`;
    let content = fs.readFileSync(tomlPath, 'utf8');
    const markerRegex = new RegExp(`\\n*${startMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${endMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n*`, 'm');
    if (!markerRegex.test(content)) return false;
    content = content.replace(markerRegex, '\n').trim();
    fs.writeFileSync(tomlPath, content ? `${content}\n` : '', 'utf8');
    return true;
  } catch {
    return false;
  }
}

/**
 * Installs SKILL.md into a target agent skills root if its parent environment directory exists.
 */
export function installSkillToRoot(sourceSkillPath, agentEnvDir, skillRelativeDir = path.join('skills', 'scriptdeck')) {
  if (!fs.existsSync(sourceSkillPath) || !fs.existsSync(agentEnvDir)) {
    return false;
  }
  const destDir = path.join(agentEnvDir, skillRelativeDir);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }
  fs.copyFileSync(sourceSkillPath, path.join(destDir, 'SKILL.md'));
  return true;
}

/**
 * Parses setup-agent CLI flags for global agent rule installation.
 */
export function parseSetupArgs(argv = []) {
  let sawYes = false;
  let sawNo = false;

  for (const arg of argv) {
    if (arg === '--') continue;
    if (arg === '--global-rule' || arg === '-y' || arg === '--yes') {
      sawYes = true;
    } else if (arg === '--no-global-rule' || arg === '-n' || arg === '--no') {
      sawNo = true;
    }
  }

  if (sawYes && sawNo) {
    throw new Error('Cannot combine --global-rule/-y/--yes with --no-global-rule/-n/--no.');
  }

  return {
    globalRule: sawYes ? true : (sawNo ? false : null)
  };
}

async function defaultPromptGlobalRule(question) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  try {
    const answer = await rl.question(question);
    const trimmed = answer.trim().toLowerCase();
    return trimmed === '' || trimmed === 'y' || trimmed === 'yes';
  } finally {
    rl.close();
  }
}

/**
 * Configures optional global agent rules according to CLI flags, persisted user
 * preference (~/.scriptdeck/config.json), or an interactive first-setup prompt.
 */
export async function configureGlobalAgentRules(options = {}) {
  const log = options.log || (() => {});
  const parsed = parseSetupArgs(options.argv || []);
  const explicitChoice =
    typeof options.globalRule === 'boolean' ? options.globalRule : parsed.globalRule;

  const ruleOpts = {
    homeDir: options.homeDir,
    appDataDir: options.appDataDir,
    configPath: options.configPath,
    platform: options.platform,
    dryRun: Boolean(options.dryRun)
  };

  if (explicitChoice !== null) {
    const res = applyRules({
      ...ruleOpts,
      scope: 'global',
      action: explicitChoice ? 'enable' : 'disable',
      persistConfig: true
    });
    log(
      explicitChoice
        ? `   ✅ Global agent rules enabled (${res.results.length} detected client(s)).`
        : '   ℹ️ Global agent rules disabled (saved preference).'
    );
    return {
      decision: explicitChoice ? 'enabled_by_flag' : 'disabled_by_flag',
      ...res
    };
  }

  const saved = readAgentRulesConfig(ruleOpts);
  if (saved.globalRulesEnabled === true) {
    const res = applyRules({
      ...ruleOpts,
      scope: 'global',
      action: 'enable',
      persistConfig: false
    });
    log(`   ✅ Global agent rules updated (${res.results.length} detected client(s), saved preference).`);
    return {
      decision: 'reapplied_saved_opt_in',
      ...res
    };
  }

  if (saved.globalRulesEnabled === false) {
    log('   ℹ️ Global agent rules skipped (saved opt-out in ~/.scriptdeck/config.json).');
    return {
      decision: 'skipped_saved_opt_out',
      globalRulesEnabled: false,
      configPath: saved.configPath,
      results: []
    };
  }

  const isTTY =
    options.isTTY !== undefined
      ? Boolean(options.isTTY)
      : Boolean(process.stdin.isTTY && process.stdout.isTTY);

  if (!isTTY) {
    log('   ℹ️ Non-interactive setup detected: skipping global agent rule installation.');
    log('      Enable globally anytime: scriptdeck rules enable --global (or pass --global-rule)');
    log('      Enable per-project:      scriptdeck rules enable');
    return {
      decision: 'skipped_non_tty',
      globalRulesEnabled: null,
      configPath: saved.configPath,
      results: []
    };
  }

  const promptFn = options.promptFn || defaultPromptGlobalRule;
  const accepted = await promptFn(
    '   Install global ScriptDeck agent rule so AI tools prefer ScriptDeck across all projects? [Y/n] '
  );
  const res = applyRules({
    ...ruleOpts,
    scope: 'global',
    action: accepted ? 'enable' : 'disable',
    persistConfig: true
  });
  log(
    accepted
      ? `   ✅ Global agent rules enabled (${res.results.length} detected client(s)).`
      : '   ℹ️ Global agent rules declined (enable later with `scriptdeck rules enable --global` or per-project with `scriptdeck rules enable`).'
  );
  return {
    decision: accepted ? 'enabled_by_prompt' : 'disabled_by_prompt',
    ...res
  };
}

/**
 * Syncs Antigravity plugin (real directory copy), sidecar manifest, MCP registrations,
 * and universal skills from either a staged runtime root or the monorepo checkout.
 */
export async function syncStagedIntegrations(options = {}) {
  const silent = Boolean(options.silent);
  const log = options.log || ((...args) => { if (!silent) console.log(...args); });
  const home = options.homeDir || os.homedir();
  const rootDir = options.stagedRoot || options.rootDir || monorepoRoot;
  const scriptdeckHome = getScriptDeckHome({ homeDir: home, scriptdeckHome: options.scriptdeckHome });
  const mode = options.mode || (options.stagedRoot
    ? 'staged'
    : getInstallMode({ fromDir: rootDir, homeDir: home, scriptdeckHome, ignoreEnv: Boolean(options.ignoreEnv) }));

  const effectiveAntigravityDir = path.join(rootDir, 'apps', 'antigravity');
  const effectiveCoreDir = path.join(rootDir, 'apps', 'core');
  const effectiveCliDir = path.join(rootDir, 'apps', 'cli');
  const nodePath = options.nodePath || process.execPath;

  let launcherPaths = null;
  if (mode === 'staged') {
    const version = options.version || getRuntimeVersion({ fromDir: rootDir, ignoreEnv: true });
    if (options.updateCurrentManifest !== false) {
      writeCurrentManifest(version, { homeDir: home, scriptdeckHome });
    }
    launcherPaths = ensureStagedLaunchers({ homeDir: home, scriptdeckHome, nodePath });
  }

  const mcpServerConfig = getMcpServerConfig({
    mode,
    stagedRoot: mode === 'staged' ? rootDir : null,
    cliDir: effectiveCliDir,
    homeDir: home,
    scriptdeckHome,
    nodePath,
    launchCliPath: launcherPaths?.launchCliPath
  });

  // Antigravity plugin (real directory copy for Go plugin loader compatibility) & sidecar
  const sourceSkillPath = path.join(effectiveAntigravityDir, 'skills', 'scriptdeck', 'SKILL.md');
  try {
    const configDir = path.join(home, '.gemini', 'config');
    const pluginsDir = path.join(configDir, 'plugins');
    const sidecarsDir = path.join(configDir, 'sidecars');

    if (!fs.existsSync(pluginsDir)) fs.mkdirSync(pluginsDir, { recursive: true });
    if (!fs.existsSync(sidecarsDir)) fs.mkdirSync(sidecarsDir, { recursive: true });

    const targetPluginDir = path.join(pluginsDir, 'scriptdeck');
    if (fs.existsSync(targetPluginDir)) {
      try {
        const stat = fs.lstatSync(targetPluginDir);
        if (stat.isSymbolicLink()) fs.unlinkSync(targetPluginDir);
        else fs.rmSync(targetPluginDir, { recursive: true, force: true });
      } catch {}
    }

    if (fs.existsSync(effectiveAntigravityDir)) {
      copyDirRecursive(
        effectiveAntigravityDir,
        targetPluginDir,
        new Set(['node_modules', '.turbo', 'tests', 'sidecars', 'mcp_config.json', '.mcp.json'])
      );
      for (const staleName of ['mcp_config.json', '.mcp.json', 'sidecars']) {
        const stalePath = path.join(targetPluginDir, staleName);
        if (fs.existsSync(stalePath)) {
          try { fs.rmSync(stalePath, { recursive: true, force: true }); } catch {}
        }
      }
      const pluginHooksDir = path.join(targetPluginDir, 'hooks');
      if (!fs.existsSync(pluginHooksDir)) {
        fs.mkdirSync(pluginHooksDir, { recursive: true });
      }
      fs.writeFileSync(
        path.join(pluginHooksDir, 'cli-path.json'),
        JSON.stringify({ cliEntry: mcpServerConfig.args[0] }, null, 2),
        'utf8'
      );
      log('2. ✅ Antigravity plugin installed at ~/.gemini/config/plugins/scriptdeck');
    }

    const legacyGlobalSkillDir = path.join(configDir, 'skills', 'scriptdeck');
    if (fs.existsSync(legacyGlobalSkillDir)) {
      try { fs.rmSync(legacyGlobalSkillDir, { recursive: true, force: true }); } catch {}
    }
    const stalePluginMcpCache = path.join(home, '.gemini', 'antigravity', 'mcp', 'scriptdeck_scriptdeck');
    if (fs.existsSync(stalePluginMcpCache)) {
      try { fs.rmSync(stalePluginMcpCache, { recursive: true, force: true }); } catch {}
    }

    const targetSidecarDir = path.join(sidecarsDir, 'scriptdeck');
    if (!fs.existsSync(targetSidecarDir)) fs.mkdirSync(targetSidecarDir, { recursive: true });
    const entryScript = mode === 'staged'
      ? (launcherPaths?.launchCorePath || path.join(scriptdeckHome, 'launch-core.mjs')).replace(/\\/g, '/')
      : path.join(effectiveCoreDir, 'src', 'index.js').replace(/\\/g, '/');

    const sidecarConfig = {
      command: mode === 'staged' ? nodePath : 'node',
      args: [entryScript],
      restart_policy: 'always',
      display_name: 'ScriptDeck Daemon',
      description: 'Background script runner, package watcher, and command deck for ScriptDeck.',
      has_web_ui: false
    };
    fs.writeFileSync(path.join(targetSidecarDir, 'sidecar.json'), JSON.stringify(sidecarConfig, null, 2), 'utf8');
    log('   ✅ Antigravity sidecar daemon manifest configured.');
  } catch (err) {
    log(`   ⚠️ Antigravity plugin configuration error: ${err.message}`);
  }

  // Register MCP server across Antigravity and installed AI Agent platforms
  log('\n3. Registering MCP server across AI Agent platforms...');
  const paths = getAgentConfigPaths({
    homeDir: home,
    appDataDir: options.appDataDir,
    platform: options.platform
  });

  if (registerMcpInConfig(paths.antigravityMcp, 'scriptdeck', mcpServerConfig)) {
    log(`   ✅ Antigravity MCP registered at: ${paths.antigravityMcp}`);
  }

  if (fs.existsSync(paths.geminiCliSettings) && registerMcpInConfig(paths.geminiCliSettings, 'scriptdeck', mcpServerConfig)) {
    log(`   ✅ Gemini CLI MCP registered at: ${paths.geminiCliSettings}`);
  }
  if (fs.existsSync(paths.geminiCliSettings) && registerHookInSettings(paths.geminiCliSettings, {
    eventName: 'BeforeTool',
    matcher: 'run_shell_command',
    command: buildHookCommand(mcpServerConfig, 'gemini'),
    timeout: 5000
  })) {
    log(`   ✅ Gemini CLI BeforeTool hook registered at: ${paths.geminiCliSettings}`);
  }

  if (paths.claudeDesktop && registerMcpInConfig(paths.claudeDesktop, 'scriptdeck', mcpServerConfig)) {
    log(`   ✅ Claude Desktop MCP registered at: ${paths.claudeDesktop}`);
  } else {
    log('   ℹ️ Claude Desktop skipped (not installed).');
  }

  const claudeDir = path.join(home, '.claude');
  if ((fs.existsSync(paths.claudeCode) || fs.existsSync(claudeDir)) && registerMcpInConfig(paths.claudeCode, 'scriptdeck', mcpServerConfig)) {
    log(`   ✅ Claude Code MCP registered at: ${paths.claudeCode}`);
  } else {
    log('   ℹ️ Claude Code skipped (not installed).');
  }
  if ((fs.existsSync(paths.claudeCodeSettings) || fs.existsSync(claudeDir)) && registerHookInSettings(paths.claudeCodeSettings, {
    eventName: 'PreToolUse',
    matcher: 'Bash',
    command: buildHookCommand(mcpServerConfig, 'claude'),
    timeout: 5
  })) {
    log(`   ✅ Claude Code PreToolUse hook registered at: ${paths.claudeCodeSettings}`);
  }

  if (paths.cursor && registerMcpInConfig(paths.cursor, 'scriptdeck', mcpServerConfig)) {
    log(`   ✅ Cursor IDE MCP registered at: ${paths.cursor}`);
  } else {
    log('   ℹ️ Cursor skipped (not installed).');
  }

  if (paths.codexToml && registerMcpInCodexToml(paths.codexToml, 'scriptdeck', mcpServerConfig)) {
    log(`   ✅ OpenAI Codex MCP registered at: ${paths.codexToml}`);
  } else {
    log('   ℹ️ OpenAI Codex skipped (not installed).');
  }

  // Install universal SKILL.md across detected agent skill directories
  log('\n4. Installing universal ScriptDeck Agent Skill...');
  const skillTargets = [
    { label: 'Gemini CLI', dir: path.join(home, '.gemini') },
    { label: 'Universal (.agents)', dir: path.join(home, '.agents') },
    { label: 'Claude Code', dir: path.join(home, '.claude') },
    { label: 'Cursor', dir: path.join(home, '.cursor') },
    { label: 'Codex', dir: path.join(home, '.codex') }
  ];
  for (const target of skillTargets) {
    if (installSkillToRoot(sourceSkillPath, target.dir)) {
      log(`   ✅ ${target.label} skill installed at: ${path.join(target.dir, 'skills', 'scriptdeck', 'SKILL.md')}`);
    }
  }

  return { mode, launcherPaths, mcpServerConfig };
}

/**
 * Executes full agent-first setup across CLI, Antigravity, and AI assistants.
 */
export async function setupAgent(options = {}) {
  const silent = Boolean(options.silent);
  const log = (...args) => { if (!silent) console.log(...args); };
  const argv = options.argv || process.argv.slice(2);
  parseSetupArgs(argv);

  const home = options.homeDir || os.homedir();
  const rootDir = options.stagedRoot || options.rootDir || monorepoRoot;
  const scriptdeckHome = getScriptDeckHome({ homeDir: home, scriptdeckHome: options.scriptdeckHome });
  const mode = options.mode || (options.stagedRoot
    ? 'staged'
    : getInstallMode({ fromDir: rootDir, homeDir: home, scriptdeckHome, ignoreEnv: Boolean(options.ignoreEnv) }));

  log('===========================================================');
  log('   🚀 ScriptDeck Universal Agent-First Platform Setup      ');
  log('===========================================================\n');

  // 1. CLI global PATH linkage
  if (mode === 'staged') {
    const version = options.version || getRuntimeVersion({ fromDir: rootDir, ignoreEnv: true });
    writeCurrentManifest(version, { homeDir: home, scriptdeckHome });
    const launchers = ensureStagedLaunchers({
      homeDir: home,
      scriptdeckHome,
      nodePath: options.nodePath || process.execPath
    });
    log(`1. ✅ Staged runtime v${version} launchers ready at ${launcherPathsLabel(launcherPathsOrBin(launchers))}`);
  } else if (!options.skipNpmLink) {
    try {
      log('1. Linking `scriptdeck` CLI into global PATH...');
      execSync('npm link', { cwd: path.join(rootDir, 'apps', 'cli'), stdio: 'pipe' });
      log('   ✅ `scriptdeck` CLI is globally linked and executable.');
    } catch (err) {
      log(`   ⚠️ Could not link CLI globally: ${err.message}`);
    }
  }

  // 2-4. Antigravity plugin, sidecar, MCP servers, and universal skills
  await syncStagedIntegrations({
    ...options,
    mode,
    stagedRoot: mode === 'staged' ? rootDir : undefined,
    rootDir,
    homeDir: home,
    scriptdeckHome,
    log
  });

  // 5. Configure optional global AI agent rules (ask once on first interactive setup)
  log('\n5. Configuring global ScriptDeck agent rules...');
  await configureGlobalAgentRules({
    argv,
    homeDir: home,
    appDataDir: options.appDataDir,
    platform: options.platform,
    configPath: options.configPath,
    globalRule: options.globalRule,
    isTTY: options.isTTY,
    promptFn: options.promptFn,
    dryRun: options.dryRun,
    log
  });

  // 6. Notify running Antigravity Language Server (if active)
  if (!options.skipSidecarNotify) {
    try {
      const daemonDir = path.join(home, '.gemini', 'antigravity', 'daemon');
      if (fs.existsSync(daemonDir)) {
        const hubFiles = fs.readdirSync(daemonDir).filter(f => f.startsWith('hub_') && f.endsWith('.json'));
        for (const file of hubFiles) {
          try {
            const hub = JSON.parse(fs.readFileSync(path.join(daemonDir, file), 'utf8'));
            if (hub.httpPort && hub.csrfToken) {
              const req = http.request({
                hostname: '127.0.0.1',
                port: hub.httpPort,
                path: '/exa.language_server_pb.LanguageServerService/ManageSidecar',
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Codeium-Csrf-Token': hub.csrfToken
                },
                timeout: 2000
              });
              req.on('error', () => {});
              req.write(JSON.stringify({
                sidecarId: 'scriptdeck',
                action: 'SIDECAR_ACTION_ENABLE',
                allProjects: true
              }));
              req.end();
            }
          } catch {}
        }
      }
    } catch {}
  }

  log('\n🎉 Setup complete! Antigravity and all detected AI agents now have ScriptDeck MCP & Skills.');
  log('   Manage rules anytime via `scriptdeck rules enable|disable [--global]`.\n');
  return true;
}

function launcherPathsOrBin(launchers) {
  return launchers?.binDir || '';
}

function launcherPathsLabel(binDir) {
  return binDir || '~/.scriptdeck/bin';
}

// Run directly if invoked from CLI
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  setupAgent().catch((err) => {
    console.error('❌ Setup failed:', err);
    process.exit(1);
  });
}
