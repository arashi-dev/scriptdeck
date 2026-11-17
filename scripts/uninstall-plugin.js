import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';

const configDir = path.join(os.homedir(), '.gemini', 'config');
const targetPluginDir = path.join(configDir, 'plugins', 'antigravity-script-menu');
const targetSidecarDir = path.join(configDir, 'sidecars', 'antigravity-script-menu');

console.log('--- Uninstalling Antigravity Script Menu Plugin & Sidecar ---');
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
            sidecarId: 'antigravity-script-menu',
            action: 'SIDECAR_ACTION_DISABLE',
            allProjects: true
          }));
          req.end();
        }
      } catch {}
    }
  }

  // 2. Remove sidecar directory to notify Antigravity supervisor to stop daemon
  if (fs.existsSync(targetSidecarDir)) {
    fs.rmSync(targetSidecarDir, { recursive: true, force: true });
    console.log('✅ Removed standalone sidecar configuration (daemon terminated).');
  }

  // 3. Remove plugin link
  if (fs.existsSync(targetPluginDir)) {
    const stat = fs.lstatSync(targetPluginDir);
    if (stat.isSymbolicLink()) {
      fs.unlinkSync(targetPluginDir);
    } else {
      fs.rmSync(targetPluginDir, { recursive: true, force: true });
    }
    console.log('✅ Successfully uninstalled plugin.');
  } else {
    console.log('Plugin was not installed.');
  }
} catch (err) {
  console.error('❌ Failed to uninstall plugin & sidecar:', err.message);
  process.exit(1);
}
