import path from 'path';
import { NodeProvider } from './providers/node-provider.js';
import { CargoProvider } from './providers/cargo-provider.js';
import { PythonProvider } from './providers/python-provider.js';

export class ScriptDiscoveryRegistry {
  constructor() {
    this.providers = [];
    // Register default built-in providers
    this.registerProvider(new NodeProvider());
    this.registerProvider(new CargoProvider());
    this.registerProvider(new PythonProvider());
  }

  registerProvider(provider) {
    if (!provider || typeof provider.discover !== 'function') {
      throw new Error('Provider must implement discover() method');
    }
    this.providers.push(provider);
  }

  getProviders() {
    return [...this.providers];
  }

  /**
   * Discovers all scripts for a given target directory across matching providers.
   * @param {string} targetDir
   * @returns {Array<{ name: string, command: string, rawCommand?: string, runner: string, source: string, cwd: string, metadata?: any }>}
   */
  discover(targetDir) {
    const dir = path.resolve(targetDir);
    const results = [];
    const seenNames = new Set();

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
        console.warn(`[ScriptDiscoveryRegistry] Provider ${provider.name || 'anonymous'} error:`, err.message);
      }
    }

    return results;
  }

  /**
   * Finds a specific script by name in a directory.
   */
  findScript(targetDir, scriptName) {
    const scripts = this.discover(targetDir);
    return scripts.find(s => s.name === scriptName) || null;
  }
}
