import fs from 'node:fs';
import path from 'node:path';
import type { DiscoveredScript, DiscoveryProvider } from './node-provider.ts';

/**
 * Parses simple TOML [alias] section from Cargo config files.
 * Handles both:
 * alias = "build --release"
 * alias = ["test", "--all"]
 */
export function parseCargoAliases(content: string | null | undefined): Record<string, string> {
  const aliases: Record<string, string> = {};
  if (!content) return aliases;

  const lines = content.split('\n');
  let inAliasSection = false;

  for (let line of lines) {
    line = line.trim();
    if (!line || line.startsWith('#')) continue;

    if (line.startsWith('[')) {
      inAliasSection = line.toLowerCase() === '[alias]';
      continue;
    }

    if (inAliasSection) {
      const eqIdx = line.indexOf('=');
      if (eqIdx !== -1) {
        const key = line.slice(0, eqIdx).trim();
        const val = line.slice(eqIdx + 1).trim();

        if (val.startsWith('"') && val.endsWith('"')) {
          aliases[key] = val.slice(1, -1);
        } else if (val.startsWith("'") && val.endsWith("'")) {
          aliases[key] = val.slice(1, -1);
        } else if (val.startsWith('[') && val.endsWith(']')) {
          try {
            // Replace single quotes with double quotes for valid JSON array
            const jsonStr = val.replace(/'/g, '"');
            const arr: unknown = JSON.parse(jsonStr);
            if (Array.isArray(arr)) {
              aliases[key] = arr.join(' ');
            }
          } catch {
            aliases[key] = val.slice(1, -1).trim();
          }
        } else {
          aliases[key] = val;
        }
      }
    }
  }

  return aliases;
}

export class CargoProvider implements DiscoveryProvider {
  name: string;

  constructor() {
    this.name = 'cargo';
  }

  matches(dir: string): boolean {
    return fs.existsSync(path.join(dir, 'Cargo.toml'));
  }

  discover(dir: string): DiscoveredScript[] {
    const cargoTomlPath = path.join(dir, 'Cargo.toml');
    if (!fs.existsSync(cargoTomlPath)) return [];

    const scripts: DiscoveredScript[] = [];

    // 1. Standard Cargo targets
    const standardTargets = [
      { name: 'run', cmd: 'cargo run', desc: 'Build and execute binary' },
      { name: 'test', cmd: 'cargo test', desc: 'Execute project tests' },
      { name: 'build', cmd: 'cargo build', desc: 'Compile project' },
      { name: 'check', cmd: 'cargo check', desc: 'Check code for errors without compiling' }
    ];

    for (const target of standardTargets) {
      scripts.push({
        name: target.name,
        command: target.cmd,
        rawCommand: target.cmd,
        runner: 'cargo',
        source: 'Cargo.toml',
        cwd: dir,
        metadata: {
          description: target.desc
        }
      });
    }

    // 2. Discover aliases from .cargo/config.toml or .cargo/config
    const configCandidates = [
      path.join(dir, '.cargo', 'config.toml'),
      path.join(dir, '.cargo', 'config')
    ];

    for (const cfgPath of configCandidates) {
      if (fs.existsSync(cfgPath)) {
        try {
          const content = fs.readFileSync(cfgPath, 'utf8');
          const aliases = parseCargoAliases(content);
          for (const [aliasName, aliasVal] of Object.entries(aliases)) {
            // Skip if collides with standard unless overriding
            const existingIdx = scripts.findIndex((s) => s.name === aliasName);
            const scriptItem: DiscoveredScript = {
              name: aliasName,
              command: `cargo ${aliasName}`,
              rawCommand: `cargo ${aliasVal}`,
              runner: 'cargo',
              source: path.relative(dir, cfgPath).replace(/\\/g, '/'),
              cwd: dir,
              metadata: {
                isAlias: true,
                target: aliasVal
              }
            };
            if (existingIdx !== -1) {
              scripts[existingIdx] = scriptItem;
            } else {
              scripts.push(scriptItem);
            }
          }
        } catch (err) {
          console.warn(`[CargoProvider] Error reading config at ${cfgPath}:`, (err as Error).message);
        }
      }
    }

    return scripts;
  }
}
