import path from 'node:path';
import { NodeProvider, type DiscoveredScript, type DiscoveryProvider } from './providers/node-provider.ts';
import { CargoProvider } from './providers/cargo-provider.ts';
import { PythonProvider } from './providers/python-provider.ts';

export type { DiscoveredScript, DiscoveryProvider };

export class ScriptDiscoveryRegistry {
  providers: DiscoveryProvider[];

  constructor() {
    this.providers = [];
    // Register default built-in providers
    this.registerProvider(new NodeProvider());
    this.registerProvider(new CargoProvider());
    this.registerProvider(new PythonProvider());
  }

  registerProvider(provider: DiscoveryProvider): void {
    if (!provider || typeof provider.discover !== 'function') {
      throw new Error('Provider must implement discover() method');
    }
    this.providers.push(provider);
  }

  getProviders(): DiscoveryProvider[] {
    return [...this.providers];
  }

  /**
   * Discovers all scripts for a given target directory across matching providers.
   */
  discover(targetDir: string): DiscoveredScript[] {
    const dir = path.resolve(targetDir);
    const results: DiscoveredScript[] = [];
    const seenNames = new Set<string>();

    for (const provider of this.providers) {
      if (typeof provider.matches === 'function' && !provider.matches(dir)) {
        continue;
      }

      try {
        const found = provider.discover(dir) || [];
        for (const item of found) {
          // If name collision, later provider keeps distinct identifier or namespace if needed, but first registered wins or adds provider tag
          if (!seenNames.has(item.name)) {
            seenNames.add(item.name);
            results.push(item);
          } else {
            // Keep unique identifier if name already exists (e.g. cargo:run vs npm:run)
            results.push({
              ...item,
              name: `${item.runner}:${item.name}`
            });
          }
        }
      } catch (err) {
        console.warn(`[ScriptDiscoveryRegistry] Provider ${provider.name || 'anonymous'} error:`, (err as Error).message);
      }
    }

    return results;
  }

  /**
   * Finds a specific script by name in a directory.
   */
  findScript(targetDir: string, scriptName: string): DiscoveredScript | null {
    const scripts = this.discover(targetDir);
    return scripts.find((s) => s.name === scriptName) || null;
  }
}
