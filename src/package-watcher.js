import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import { detectPackageManager } from './pm-detector.js';

export class PackageWatcher extends EventEmitter {
  constructor(workspaceDir = process.cwd()) {
    super();
    this.workspaceDir = path.resolve(workspaceDir);
    this.packageJsonPath = path.join(this.workspaceDir, 'package.json');
    this.watcher = null;
    this.debounceTimer = null;
    this.currentData = {
      exists: false,
      name: '',
      scripts: {},
      packageManager: null,
      rawPackageJson: null
    };
    this.dirCache = new Map(); // dir -> { currentData, watcher, debounceTimer }
  }

  /**
   * Reads and parses package.json, detecting the package manager for a specific dir or workspaceDir.
   */
  readPackageJson(targetDir = this.workspaceDir) {
    const dir = path.resolve(targetDir);
    const pkgPath = path.join(dir, 'package.json');

    let result = {
      exists: false,
      name: path.basename(dir),
      scripts: {},
      packageManager: detectPackageManager(dir, null),
      rawPackageJson: null
    };

    if (fs.existsSync(pkgPath)) {
      try {
        const raw = fs.readFileSync(pkgPath, 'utf8');
        const parsed = JSON.parse(raw);
        const scripts = typeof parsed.scripts === 'object' && parsed.scripts !== null ? parsed.scripts : {};
        const pm = detectPackageManager(dir, parsed);

        result = {
          exists: true,
          name: parsed.name || path.basename(dir),
          scripts,
          packageManager: pm,
          rawPackageJson: parsed
        };
      } catch (err) {
        console.warn(`[package-watcher] Error reading package.json at ${pkgPath}:`, err.message);
      }
    }

    if (dir === this.workspaceDir) {
      this.currentData = result;
    }

    return result;
  }

  /**
   * Retrieves or watches package data for an arbitrary project directory.
   */
  getPackageDataForDir(targetDir) {
    const dir = path.resolve(targetDir);
    if (dir === this.workspaceDir) {
      if (!this.currentData.scripts || Object.keys(this.currentData.scripts).length === 0) {
        this.readPackageJson(dir);
      }
      return this.currentData;
    }

    if (this.dirCache.has(dir)) {
      return this.dirCache.get(dir).currentData;
    }

    const data = this.readPackageJson(dir);
    let watcher = null;
    let debounceTimer = null;

    try {
      const pkgPath = path.join(dir, 'package.json');
      const watchTarget = fs.existsSync(pkgPath) ? pkgPath : dir;
      watcher = fs.watch(watchTarget, (eventType, filename) => {
        if (!filename || filename === 'package.json' || watchTarget === pkgPath) {
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            const entry = this.dirCache.get(dir);
            const oldScripts = entry?.currentData?.scripts || {};
            const updated = this.readPackageJson(dir);
            if (entry) entry.currentData = updated;
            this.emit('change', updated, oldScripts, dir);
          }, 150);
        }
      });
      watcher.on('error', () => {});
    } catch {}

    this.dirCache.set(dir, { currentData: data, watcher, debounceTimer });
    return data;
  }

  /**
   * Starts watching package.json for file modifications in the primary workspace.
   */
  startWatching() {
    this.readPackageJson();

    try {
      const target = fs.existsSync(this.packageJsonPath) ? this.packageJsonPath : this.workspaceDir;
      this.watcher = fs.watch(target, (eventType, filename) => {
        if (!filename || filename === 'package.json' || target === this.packageJsonPath) {
          if (this.debounceTimer) clearTimeout(this.debounceTimer);
          this.debounceTimer = setTimeout(() => {
            const oldScripts = this.currentData.scripts;
            const updated = this.readPackageJson();
            this.emit('change', updated, oldScripts, this.workspaceDir);
          }, 150);
        }
      });
      this.watcher.on('error', () => {});
    } catch (err) {
      console.warn(`[package-watcher] Failed to start filesystem watcher:`, err.message);
    }

    return this.currentData;
  }

  /**
   * Stops watching the filesystem for all directories.
   */
  stopWatching() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }

    for (const entry of this.dirCache.values()) {
      if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
      if (entry.watcher) entry.watcher.close();
    }
    this.dirCache.clear();
  }

  getScripts(targetDir = null) {
    if (targetDir) {
      return this.getPackageDataForDir(targetDir).scripts;
    }
    return this.currentData.scripts;
  }

  getPackageManager(targetDir = null) {
    if (targetDir) {
      return this.getPackageDataForDir(targetDir).packageManager;
    }
    return this.currentData.packageManager;
  }
}
