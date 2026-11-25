import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import { detectPackageManager } from './pm-detector.js';
import { canonicalizeDiskPath } from './project-resolver.js';

const WATCHED_MANIFEST_FILES = new Set([
  'package.json',
  'Cargo.toml',
  'pyproject.toml',
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'uv.lock',
  'poetry.lock',
  'Pipfile'
]);

export class PackageWatcher extends EventEmitter {
  constructor(workspaceDir = process.cwd()) {
    super();
    this.workspaceDir = canonicalizeDiskPath(path.resolve(workspaceDir)) || path.resolve(workspaceDir);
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
    const dir = canonicalizeDiskPath(path.resolve(targetDir)) || path.resolve(targetDir);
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
    const dir = canonicalizeDiskPath(path.resolve(targetDir)) || path.resolve(targetDir);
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
    const entry = { currentData: data, watcher: null, debounceTimer: null };
    this.dirCache.set(dir, entry);

    try {
      const watchTarget = fs.existsSync(dir) ? dir : (fs.existsSync(path.join(dir, 'package.json')) ? path.join(dir, 'package.json') : null);
      if (watchTarget) {
        watcher = fs.watch(watchTarget, (_eventType, filename) => {
          const baseName = filename ? path.basename(String(filename)) : null;
          if (!baseName || WATCHED_MANIFEST_FILES.has(baseName) || watchTarget !== dir) {
            if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
            entry.debounceTimer = setTimeout(() => {
              const oldScripts = entry.currentData?.scripts || {};
              const updated = this.readPackageJson(dir);
              entry.currentData = updated;
              this.emit('change', updated, oldScripts, dir);
            }, 150);
          }
        });
        watcher.on('error', () => {});
        entry.watcher = watcher;
      }
    } catch {}

    return data;
  }

  /**
   * Ensures a project directory is actively watched for manifest changes.
   */
  watchProject(targetDir) {
    if (!targetDir) return null;
    const dir = canonicalizeDiskPath(path.resolve(targetDir)) || path.resolve(targetDir);
    if (dir === this.workspaceDir) {
      return this.watcher ? this.currentData : this.startWatching();
    }
    return this.getPackageDataForDir(dir);
  }

  /**
   * Proactively watches multiple project directories for manifest updates.
   */
  watchProjects(projectDirs = []) {
    if (!Array.isArray(projectDirs)) return;
    for (const dir of projectDirs) {
      if (!dir) continue;
      try {
        if (fs.existsSync(dir)) {
          this.watchProject(dir);
        }
      } catch {}
    }
  }

  /**
   * Starts watching manifests for file modifications in the primary workspace.
   */
  startWatching() {
    this.readPackageJson();

    try {
      const target = fs.existsSync(this.workspaceDir)
        ? this.workspaceDir
        : (fs.existsSync(this.packageJsonPath) ? this.packageJsonPath : null);
      if (target) {
        this.watcher = fs.watch(target, (_eventType, filename) => {
          const baseName = filename ? path.basename(String(filename)) : null;
          if (!baseName || WATCHED_MANIFEST_FILES.has(baseName) || target === this.packageJsonPath) {
            if (this.debounceTimer) clearTimeout(this.debounceTimer);
            this.debounceTimer = setTimeout(() => {
              const oldScripts = this.currentData.scripts;
              const updated = this.readPackageJson();
              this.emit('change', updated, oldScripts, this.workspaceDir);
            }, 150);
          }
        });
        this.watcher.on('error', () => {});
      }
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
