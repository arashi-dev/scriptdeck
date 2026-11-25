import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const monorepoRoot = path.resolve(__dirname, '..');
export const cliDir = path.join(monorepoRoot, 'apps', 'cli');
export const coreDir = path.join(monorepoRoot, 'apps', 'core');
export const antigravityDir = path.join(monorepoRoot, 'apps', 'antigravity');

/**
 * Returns the canonical MCP server command configuration using absolute Node and CLI paths
 * so GUI apps and cross-platform launchers start cleanly without shell shim issues.
 */
export function getMcpServerConfig() {
  const cliEntry = path.join(cliDir, 'bin', 'scriptdeck.js');
  return {
    command: process.execPath,
    args: [cliEntry, 'mcp']
  };
}

/**
 * Returns candidate configuration paths for Antigravity and third-party AI agents
 */
export function getAgentConfigPaths() {
  const home = os.homedir();
  const isWin = process.platform === 'win32';
  const isMac = process.platform === 'darwin';
  const appData = process.env.APPDATA || (isWin ? path.join(home, 'AppData', 'Roaming') : '');

  return {
    antigravityMcp: path.join(home, '.gemini', 'config', 'mcp_config.json'),
    geminiCliSettings: path.join(home, '.gemini', 'settings.json'),
    claudeDesktop: isWin
      ? (appData ? path.join(appData, 'Claude', 'claude_desktop_config.json') : null)
      : isMac
      ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
      : path.join(home, '.config', 'Claude', 'claude_desktop_config.json'),
    claudeCode: path.join(home, '.claude.json'),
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
 * Safely merges a server entry into an existing agent JSON MCP configuration file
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
 * Safely registers or updates an MCP server entry in OpenAI Codex config.toml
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
 * Installs SKILL.md into a target agent skills root if its parent environment directory exists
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
 * Executes full agent-first setup across CLI, Antigravity, and AI assistants
 */
export async function setupAgent(options = {}) {
  const silent = Boolean(options.silent);
  const log = (...args) => { if (!silent) console.log(...args); };
  const mcpServerConfig = getMcpServerConfig();
  const home = os.homedir();

  log('===========================================================');
  log('   🚀 ScriptDeck Universal Agent-First Platform Setup      ');
  log('===========================================================\n');

  // 1. Link CLI globally into system PATH
  try {
    log('1. Linking `scriptdeck` CLI into global PATH...');
    execSync('npm link', { cwd: cliDir, stdio: 'pipe' });
    log('   ✅ `scriptdeck` CLI is globally linked and executable.');
  } catch (err) {
    log(`   ⚠️ Could not link CLI globally: ${err.message}`);
  }

  // 2. Set up Antigravity plugin (real directory copy for GetAllPlugins compatibility) & sidecar
  const sourceSkillPath = path.join(antigravityDir, 'skills', 'scriptdeck', 'SKILL.md');
  try {
    const configDir = path.join(home, '.gemini', 'config');
    const pluginsDir = path.join(configDir, 'plugins');
    const sidecarsDir = path.join(configDir, 'sidecars');

    if (!fs.existsSync(pluginsDir)) fs.mkdirSync(pluginsDir, { recursive: true });
    if (!fs.existsSync(sidecarsDir)) fs.mkdirSync(sidecarsDir, { recursive: true });

    // Remove previous symlink/junction or stale directory, then copy cleanly
    const targetPluginDir = path.join(pluginsDir, 'scriptdeck');
    if (fs.existsSync(targetPluginDir)) {
      try {
        const stat = fs.lstatSync(targetPluginDir);
        if (stat.isSymbolicLink()) fs.unlinkSync(targetPluginDir);
        else fs.rmSync(targetPluginDir, { recursive: true, force: true });
      } catch {}
    }
    // Exclude sidecars (managed standalone) and mcp_config.json (managed via global mcp_config.json to avoid duplicate servers)
    copyDirRecursive(antigravityDir, targetPluginDir, new Set(['node_modules', '.turbo', 'tests', 'sidecars', 'mcp_config.json', '.mcp.json']));
    for (const staleName of ['mcp_config.json', '.mcp.json', 'sidecars']) {
      const stalePath = path.join(targetPluginDir, staleName);
      if (fs.existsSync(stalePath)) {
        try { fs.rmSync(stalePath, { recursive: true, force: true }); } catch {}
      }
    }
    log('2. ✅ Antigravity plugin installed at ~/.gemini/config/plugins/scriptdeck');

    // Remove legacy duplicate global skill dir or duplicate plugin-namespaced MCP schema cache
    const legacyGlobalSkillDir = path.join(configDir, 'skills', 'scriptdeck');
    if (fs.existsSync(legacyGlobalSkillDir)) {
      try { fs.rmSync(legacyGlobalSkillDir, { recursive: true, force: true }); } catch {}
    }
    const stalePluginMcpCache = path.join(home, '.gemini', 'antigravity', 'mcp', 'scriptdeck_scriptdeck');
    if (fs.existsSync(stalePluginMcpCache)) {
      try { fs.rmSync(stalePluginMcpCache, { recursive: true, force: true }); } catch {}
    }

    // Register sidecar
    const targetSidecarDir = path.join(sidecarsDir, 'scriptdeck');
    if (!fs.existsSync(targetSidecarDir)) fs.mkdirSync(targetSidecarDir, { recursive: true });
    const entryScript = path.join(coreDir, 'src', 'index.js').replace(/\\/g, '/');
    const sidecarConfig = {
      command: 'node',
      args: [entryScript],
      restart_policy: 'always',
      display_name: 'ScriptDeck Daemon',
      description: 'Background script runner, package watcher, and command deck for ScriptDeck.',
      has_web_ui: true,
      ui_config: {
        display_name: 'ScriptDeck Logs',
        views: [
          {
            path: '/',
            entrypoint: 'SIDECAR_UI_ENTRYPOINT_AUX_PANE',
            title: 'ScriptDeck Logs'
          }
        ]
      }
    };
    fs.writeFileSync(path.join(targetSidecarDir, 'sidecar.json'), JSON.stringify(sidecarConfig, null, 2), 'utf8');
    log('   ✅ Antigravity sidecar daemon manifest configured.');
  } catch (err) {
    log(`   ⚠️ Antigravity plugin configuration error: ${err.message}`);
  }

  // 3. Register MCP server across Antigravity and all installed AI Agent platforms
  log('\n3. Registering MCP server across AI Agent platforms...');
  const paths = getAgentConfigPaths();

  if (registerMcpInConfig(paths.antigravityMcp, 'scriptdeck', mcpServerConfig)) {
    log(`   ✅ Antigravity MCP registered at: ${paths.antigravityMcp}`);
  }

  if (fs.existsSync(paths.geminiCliSettings) && registerMcpInConfig(paths.geminiCliSettings, 'scriptdeck', mcpServerConfig)) {
    log(`   ✅ Gemini CLI MCP registered at: ${paths.geminiCliSettings}`);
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

  // 4. Install universal SKILL.md across detected agent skill directories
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

  // 5. Notify running Antigravity Language Server (if active)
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

  log('\n🎉 Setup complete! Antigravity and all detected AI agents now have ScriptDeck MCP & Skills.');
  log('   Target repositories require ZERO config files (no AGENTS.md needed).\n');
  return true;
}

// Run directly if invoked from CLI
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  setupAgent().catch((err) => {
    console.error('❌ Setup failed:', err);
    process.exit(1);
  });
}
