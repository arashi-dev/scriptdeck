import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';
import { fileURLToPath } from 'url';
import { copyDirRecursive, getAgentConfigPaths, getMcpServerConfig, registerMcpInConfig } from './setup-agent.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const monorepoRoot = path.resolve(__dirname, '..');
const pluginDir = path.join(monorepoRoot, 'apps', 'antigravity');
const coreDir = path.join(monorepoRoot, 'apps', 'core');

const configDir = path.join(os.homedir(), '.gemini', 'config');
const pluginsDir = path.join(configDir, 'plugins');
const sidecarsDir = path.join(configDir, 'sidecars');

const targetPluginDir = path.join(pluginsDir, 'scriptdeck');
const targetSidecarDir = path.join(sidecarsDir, 'scriptdeck');
const legacyPluginDir = path.join(pluginsDir, 'antigravity-script-menu');
const legacySidecarDir = path.join(sidecarsDir, 'antigravity-script-menu');

console.log('--- Installing ScriptDeck Plugin & Daemon ---');
console.log(`Monorepo: ${monorepoRoot}`);
console.log(`Plugin:   ${targetPluginDir}`);
console.log(`Sidecar:  ${targetSidecarDir}`);

try {
  // 1. Ensure parent directories exist
  if (!fs.existsSync(pluginsDir)) fs.mkdirSync(pluginsDir, { recursive: true });
  if (!fs.existsSync(sidecarsDir)) fs.mkdirSync(sidecarsDir, { recursive: true });

  // 1b. Clean up legacy links if present
  if (fs.existsSync(legacyPluginDir)) {
    fs.rmSync(legacyPluginDir, { recursive: true, force: true });
    console.log('Cleaned up legacy antigravity-script-menu plugin directory.');
  }
  if (fs.existsSync(legacySidecarDir)) {
    try {
      fs.rmSync(legacySidecarDir, { recursive: true, force: true });
      console.log('Cleaned up legacy antigravity-script-menu sidecar directory.');
    } catch {
      console.log('Legacy sidecar directory locked; skipping cleanup.');
    }
  }

  // 2. Manage plugin link in ~/.gemini/config/plugins
  if (fs.existsSync(targetPluginDir)) {
    const stat = fs.lstatSync(targetPluginDir);
    if (stat.isSymbolicLink()) {
      fs.unlinkSync(targetPluginDir);
    } else {
      fs.rmSync(targetPluginDir, { recursive: true, force: true });
    }
    console.log('Cleaned up previous plugin directory.');
  }

  copyDirRecursive(pluginDir, targetPluginDir, new Set(['node_modules', '.turbo', 'tests', 'sidecars']));
  console.log('✅ Installed plugin into Antigravity plugins directory.');

  const { antigravityMcp } = getAgentConfigPaths();
  if (registerMcpInConfig(antigravityMcp, 'scriptdeck', getMcpServerConfig())) {
    console.log('✅ Registered ScriptDeck MCP server in Antigravity mcp_config.json.');
  }

  // 3. Provision standalone sidecar in ~/.gemini/config/sidecars
  if (!fs.existsSync(targetSidecarDir)) {
    fs.mkdirSync(targetSidecarDir, { recursive: true });
  }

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

  const sidecarJsonPath = path.join(targetSidecarDir, 'sidecar.json');
  fs.writeFileSync(sidecarJsonPath, JSON.stringify(sidecarConfig, null, 2), 'utf8');
  console.log('✅ Generated standalone sidecar manifest at:', sidecarJsonPath);

  // 4. Notify active Language Server (if running) to enable the sidecar immediately
  const daemonDir = path.join(os.homedir(), '.gemini', 'antigravity', 'daemon');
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

  // 5. Link CLI globally into system PATH
  try {
    const cliDir = path.join(monorepoRoot, 'apps', 'cli');
    const { execSync } = await import('child_process');
    execSync('npm link', { cwd: cliDir, stdio: 'pipe' });
    console.log('✅ Linked `scriptdeck` CLI globally into PATH.');
  } catch (err) {
    console.warn('⚠️ Could not link CLI globally:', err.message);
  }

  console.log('\n🚀 Antigravity will now automatically launch and supervise ScriptDeck.');
} catch (err) {
  console.error('❌ Failed to install plugin & sidecar:', err.message);
  process.exit(1);
}
