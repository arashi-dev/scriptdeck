import fs from 'fs';
import path from 'path';
import { detectPackageManager } from '../../pm-detector.js';

export class NodeProvider {
  constructor() {
    this.name = 'node';
  }

  matches(dir) {
    return fs.existsSync(path.join(dir, 'package.json'));
  }

  discover(dir) {
    const pkgPath = path.join(dir, 'package.json');
    if (!fs.existsSync(pkgPath)) return [];

    try {
      const raw = fs.readFileSync(pkgPath, 'utf8');
      const parsed = JSON.parse(raw);
      const scripts = typeof parsed.scripts === 'object' && parsed.scripts !== null ? parsed.scripts : {};
      const pm = detectPackageManager(dir, parsed);

      return Object.entries(scripts).map(([name, rawCmd]) => {
        const fullArgs = [...pm.runArgs, name];
        const commandStr = `${pm.command} ${fullArgs.join(' ')}`.trim();
        return {
          name,
          command: commandStr,
          rawCommand: String(rawCmd),
          runner: pm.name,
          source: 'package.json',
          cwd: dir,
          metadata: {
            packageManager: pm
          }
        };
      });
    } catch (err) {
      console.warn(`[NodeProvider] Error reading ${pkgPath}:`, err.message);
      return [];
    }
  }
}
