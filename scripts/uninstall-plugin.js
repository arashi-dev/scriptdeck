import fs from 'fs';
import path from 'path';
import os from 'os';

const targetPluginDir = path.join(
  os.homedir(),
  '.gemini',
  'config',
  'plugins',
  'antigravity-script-menu'
);

console.log('--- Uninstalling Antigravity Script Menu Plugin ---');
try {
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
  console.error('❌ Failed to uninstall plugin:', err.message);
  process.exit(1);
}
