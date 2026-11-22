import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';

const configDir = path.join(os.homedir(), '.gemini', 'config');
const targetPluginDir = path.join(configDir, 'plugins', 'scriptdeck');
const targetSidecarDir = path.join(configDir, 'sidecars', 'scriptdeck');
const legacyPluginDir = path.join(configDir, 'plugins', 'antigravity-script-menu');
const legacySidecarDir = path.join(configDir, 'sidecars', 'antigravity-script-menu');

console.log('--- Uninstalling ScriptDeck Plugin & Sidecar ---');
try {
  // 1. Notify running Language Server to stop sidecar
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
            action: 'SIDECAR_ACTION_DISABLE',
            allProjects: true
          }));
          req.end();
        }
      } catch {}
    }
  }

  // 2. Remove sidecar directories to notify Antigravity supervisor to stop daemon
  for (const dir of [targetSidecarDir, legacySidecarDir]) {
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
      console.log(`✅ Removed sidecar configuration: ${dir}`);
    }
  }

  // 3. Remove plugin links
  for (const dir of [targetPluginDir, legacyPluginDir]) {
    if (fs.existsSync(dir)) {
      const stat = fs.lstatSync(dir);
      if (stat.isSymbolicLink()) {
        fs.unlinkSync(dir);
      } else {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      console.log(`✅ Successfully uninstalled plugin: ${dir}`);
    }
  }
} catch (err) {
  console.error('❌ Failed to uninstall plugin & sidecar:', err.message);
  process.exit(1);
}
