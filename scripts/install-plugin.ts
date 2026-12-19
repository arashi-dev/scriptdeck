import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const home = os.homedir();
const configDir = path.join(home, '.gemini', 'config');
const pluginsDir = path.join(configDir, 'plugins');
const sidecarsDir = path.join(configDir, 'sidecars');
const mcpConfigPath = path.join(configDir, 'mcp_config.json');

const monorepoRoot = path.resolve(__dirname, '..');
const sourcePluginDir = path.join(monorepoRoot, 'apps', 'antigravity');
const sourceCoreEntry = fs.existsSync(path.join(monorepoRoot, 'dist', 'apps', 'core', 'index.js'))
  ? path.join(monorepoRoot, 'dist', 'apps', 'core', 'index.js')
  : path.join(monorepoRoot, 'apps', 'core', 'src', 'index.ts');
const sourceCliEntry = fs.existsSync(path.join(monorepoRoot, 'dist', 'apps', 'cli', 'bin', 'scriptdeck.js'))
  ? path.join(monorepoRoot, 'dist', 'apps', 'cli', 'bin', 'scriptdeck.js')
  : path.join(monorepoRoot, 'apps', 'cli', 'bin', 'scriptdeck.ts');
const targetPluginDir = path.join(pluginsDir, 'scriptdeck');
const targetSidecarDir = path.join(sidecarsDir, 'scriptdeck');
const legacyPluginDir = path.join(pluginsDir, 'antigravity-script-menu');
const legacySidecarDir = path.join(sidecarsDir, 'antigravity-script-menu');

function copyDirRecursive(src: string, dest: string, excludeNames: Set<string> = new Set()): void {
  if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (excludeNames.has(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirRecursive(srcPath, destPath, excludeNames);
    else fs.copyFileSync(srcPath, destPath);
  }
}

try {
  if (!fs.existsSync(pluginsDir)) fs.mkdirSync(pluginsDir, { recursive: true });
  if (!fs.existsSync(sidecarsDir)) fs.mkdirSync(sidecarsDir, { recursive: true });

  for (const dir of [targetPluginDir, legacyPluginDir, legacySidecarDir]) {
    if (fs.existsSync(dir)) {
      const stat = fs.lstatSync(dir);
      if (stat.isSymbolicLink()) fs.unlinkSync(dir);
      else fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  copyDirRecursive(
    sourcePluginDir,
    targetPluginDir,
    new Set(['node_modules', '.turbo', 'tests', 'sidecars', 'hooks', 'hooks.json', 'mcp_config.json', '.mcp.json'])
  );
  console.log(`✅ Plugin directory installed: ${targetPluginDir}`);

  if (!fs.existsSync(targetSidecarDir)) fs.mkdirSync(targetSidecarDir, { recursive: true });
  const sidecarConfig = {
    command: sourceCoreEntry.endsWith('.ts') ? 'bun' : 'node',
    args: [sourceCoreEntry.replace(/\\/g, '/')],
    restart_policy: 'always',
    display_name: 'ScriptDeck Daemon',
    description: 'Background script runner, package watcher, and command deck for ScriptDeck.',
    has_web_ui: true,
    ui_config: {
      display_name: 'ScriptDeck',
      views: [
        {
          title: 'ScriptDeck',
          path: '/',
          entrypoint: 'SIDECAR_UI_ENTRYPOINT_AUX_PANE',
          show_in_toolbar: true,
          hide_floating_composer: true
        }
      ]
    }
  };
  fs.writeFileSync(path.join(targetSidecarDir, 'sidecar.json'), JSON.stringify(sidecarConfig, null, 2), 'utf8');
  console.log(`✅ Sidecar config written: ${path.join(targetSidecarDir, 'sidecar.json')}`);

  if (fs.existsSync(path.dirname(mcpConfigPath))) {
    let mcpConfig: { mcpServers?: Record<string, unknown> } = {};
    if (fs.existsSync(mcpConfigPath)) {
      try {
        mcpConfig = JSON.parse(fs.readFileSync(mcpConfigPath, 'utf8')) as { mcpServers?: Record<string, unknown> };
      } catch {}
    }
    if (!mcpConfig.mcpServers || typeof mcpConfig.mcpServers !== 'object') mcpConfig.mcpServers = {};
    mcpConfig.mcpServers.scriptdeck = {
      command: sourceCliEntry.endsWith('.ts') ? 'bun' : process.execPath,
      args: [sourceCliEntry, 'mcp']
    };
    fs.writeFileSync(mcpConfigPath, JSON.stringify(mcpConfig, null, 2), 'utf8');
    console.log(`✅ Registered ScriptDeck MCP server at: ${mcpConfigPath}`);
  }

  const daemonDir = path.join(home, '.gemini', 'antigravity', 'daemon');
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

  try {
    const cliDir = path.join(monorepoRoot, 'apps', 'cli');
    execSync('npm link', { cwd: cliDir, stdio: 'pipe' });
    console.log('✅ Linked `scriptdeck` CLI globally into PATH.');
  } catch (err) {
    console.warn('⚠️ Could not link CLI globally:', (err as Error).message);
  }

  console.log('\n🚀 Antigravity will now automatically launch and supervise ScriptDeck.');
} catch (err) {
  console.error('❌ Failed to install plugin & sidecar:', (err as Error).message);
  process.exit(1);
}
