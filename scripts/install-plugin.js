import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sourceDir = path.resolve(__dirname, '..');
const targetPluginDir = path.join(
  os.homedir(),
  '.gemini',
  'config',
  'plugins',
  'antigravity-script-menu'
);

console.log('--- Installing Antigravity Script Menu Plugin ---');
console.log(`Source: ${sourceDir}`);
console.log(`Target: ${targetPluginDir}`);

try {
  // Ensure parent plugins directory exists
  const parentDir = path.dirname(targetPluginDir);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }

  // Remove existing link/directory if present
  if (fs.existsSync(targetPluginDir)) {
    const stat = fs.lstatSync(targetPluginDir);
    if (stat.isSymbolicLink()) {
      fs.unlinkSync(targetPluginDir);
    } else {
      fs.rmSync(targetPluginDir, { recursive: true, force: true });
    }
    console.log('Removed existing plugin installation.');
  }

  // Create junction / symlink
  const symlinkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(sourceDir, targetPluginDir, symlinkType);
  console.log('✅ Successfully linked plugin to Antigravity config directory!');
  console.log(`Plugin available at: ${targetPluginDir}`);
  console.log('\nRestart or refresh Antigravity 2.0 to activate.');
} catch (err) {
  console.error('❌ Failed to install plugin:', err.message);
  process.exit(1);
}
