import fs from 'node:fs';
import path from 'node:path';
import { detectPackageManager, type PackageManagerInfo } from '../../pm-detector.ts';

export interface DiscoveredScript {
  name: string;
  command: string;
  rawCommand: string;
  runner: string;
  source: string;
  cwd: string;
  metadata?: {
    packageManager?: PackageManagerInfo | undefined;
    description?: string | undefined;
    isAlias?: boolean | undefined;
    target?: string | undefined;
    entrypoint?: string | undefined;
    section?: string | undefined;
  } | undefined;
}

export interface DiscoveryProvider {
  name: string;
  matches(dir: string): boolean;
  discover(dir: string): DiscoveredScript[];
}

export class NodeProvider implements DiscoveryProvider {
  name: string;

  constructor() {
    this.name = 'node';
  }

  matches(dir: string): boolean {
    return fs.existsSync(path.join(dir, 'package.json'));
  }

  discover(dir: string): DiscoveredScript[] {
    const pkgPath = path.join(dir, 'package.json');
    if (!fs.existsSync(pkgPath)) return [];

    try {
      const raw = fs.readFileSync(pkgPath, 'utf8');
      const parsed = JSON.parse(raw) as { scripts?: Record<string, unknown> | null; packageManager?: string | undefined };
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
      console.warn(`[NodeProvider] Error reading ${pkgPath}:`, (err as Error).message);
      return [];
    }
  }
}
