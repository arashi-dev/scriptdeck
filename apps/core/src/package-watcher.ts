import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { getGlobalConfigDir, PROJECT_CONFIG_FILENAMES, type ConfigOptions } from '@scriptdeck/shared';
import { detectPackageManager, type PackageJsonLike, type PackageManagerInfo } from './pm-detector.ts';
import { canonicalizeDiskPath } from './project-resolver.ts';

const WATCHED_CONFIG_FILES = new Set<string>(PROJECT_CONFIG_FILENAMES);
const WATCHED_MANIFEST_FILES = new Set<string>([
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
  'Pipfile',
  ...PROJECT_CONFIG_FILENAMES
]);

export interface PackageData {
  exists: boolean;
  name: string;
  scripts: Record<string, string>;
  packageManager: (PackageManagerInfo & { detectedBy?: string | undefined }) | null;
  rawPackageJson: PackageJsonLike | null;
}

interface DirWatchEntry {
  currentData: PackageData;
  watcher: fs.FSWatcher | null;
  debounceTimer: ReturnType<typeof setTimeout> | null;
}

export class PackageWatcher extends EventEmitter {
  workspaceDir: string;
  packageJsonPath: string;
  configOptions: ConfigOptions;
  globalConfigDir: string;
  globalWatcher: fs.FSWatcher | null;
  globalDebounceTimer: ReturnType<typeof setTimeout> | null;
  watcher: fs.FSWatcher | null;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  currentData: PackageData;
  dirCache: Map<string, DirWatchEntry>;

  constructor(workspaceDir: string = process.cwd(), options: ConfigOptions = {}) {
    super();
    this.workspaceDir = canonicalizeDiskPath(path.resolve(workspaceDir)) || path.resolve(workspaceDir);
    this.packageJsonPath = path.join(this.workspaceDir, 'package.json');
    this.configOptions = options;
    this.globalConfigDir = getGlobalConfigDir(options);
    this.globalWatcher = null;
    this.globalDebounceTimer = null;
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
  readPackageJson(targetDir: string = this.workspaceDir): PackageData {
    const dir = canonicalizeDiskPath(path.resolve(targetDir)) || path.resolve(targetDir);
    const pkgPath = path.join(dir, 'package.json');

    let result: PackageData = {
      exists: false,
      name: path.basename(dir),
      scripts: {},
      packageManager: detectPackageManager(dir, null),
      rawPackageJson: null
    };

    if (fs.existsSync(pkgPath)) {
      try {
        const raw = fs.readFileSync(pkgPath, 'utf8');
        const parsed = JSON.parse(raw) as PackageJsonLike;
        const scripts: Record<string, string> = {};
        if (typeof parsed.scripts === 'object' && parsed.scripts !== null) {
          for (const [k, v] of Object.entries(parsed.scripts)) {
            scripts[k] = String(v);
          }
        }
        const pm = detectPackageManager(dir, parsed);

        result = {
          exists: true,
          name: parsed.name || path.basename(dir),
          scripts,
          packageManager: pm,
          rawPackageJson: parsed
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[package-watcher] Error reading package.json at ${pkgPath}:`, msg);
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
  getPackageDataForDir(targetDir: string): PackageData {
    const dir = canonicalizeDiskPath(path.resolve(targetDir)) || path.resolve(targetDir);
    if (dir === this.workspaceDir) {
      if (!this.currentData.scripts || Object.keys(this.currentData.scripts).length === 0) {
        this.readPackageJson(dir);
      }
      return this.currentData;
    }

    const cached = this.dirCache.get(dir);
    if (cached) {
      return cached.currentData;
    }

    const data = this.readPackageJson(dir);
    const entry: DirWatchEntry = { currentData: data, watcher: null, debounceTimer: null };
    this.dirCache.set(dir, entry);

    const watchTarget = fs.existsSync(dir)
      ? dir
      : (fs.existsSync(path.join(dir, 'package.json')) ? path.join(dir, 'package.json') : null);
    entry.watcher = this._attachDirWatcher(watchTarget, dir, entry, () => {
      const oldScripts = entry.currentData?.scripts || {};
      const updated = this.readPackageJson(dir);
      entry.currentData = updated;
      return { updated, oldScripts };
    });

    return data;
  }

  _attachDirWatcher(
    watchTarget: string | null,
    dir: string,
    timerHolder: { debounceTimer: ReturnType<typeof setTimeout> | null },
    onReload: () => { updated: PackageData; oldScripts: Record<string, string> }
  ): fs.FSWatcher | null {
    if (!watchTarget) return null;
    try {
      const watcher = fs.watch(watchTarget, (_eventType, filename) => {
        const baseName = filename ? path.basename(String(filename)) : null;
        if (!baseName || WATCHED_MANIFEST_FILES.has(baseName) || watchTarget !== dir) {
          if (timerHolder.debounceTimer) clearTimeout(timerHolder.debounceTimer);
          timerHolder.debounceTimer = setTimeout(() => {
            const { updated, oldScripts } = onReload();
            this.emit('change', updated, oldScripts, dir);
            if (!baseName || WATCHED_CONFIG_FILES.has(baseName)) {
              this.emit('config_changed', { dir, file: baseName || '.scriptdeck.yaml' });
            }
          }, 150);
        }
      });
      watcher.on('error', () => {});
      return watcher;
    } catch {
      return null;
    }
  }

  _startGlobalConfigWatch(): void {
    if (this.globalWatcher || !this.globalConfigDir || !fs.existsSync(this.globalConfigDir)) return;
    try {
      this.globalWatcher = fs.watch(this.globalConfigDir, (_eventType, filename) => {
        const baseName = filename ? path.basename(String(filename)) : null;
        if (!baseName || baseName === 'config.yaml' || baseName === 'config.yml') {
          if (this.globalDebounceTimer) clearTimeout(this.globalDebounceTimer);
          this.globalDebounceTimer = setTimeout(() => {
            this.emit('config_changed', { dir: null, global: true, file: baseName || 'config.yaml' });
          }, 150);
        }
      });
      this.globalWatcher.on('error', () => {});
    } catch {}
  }

  /**
   * Ensures a project directory is actively watched for manifest changes.
   */
  watchProject(targetDir: string): PackageData | null {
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
  watchProjects(projectDirs: string[] = []): void {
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
  startWatching(): PackageData {
    this.readPackageJson();
    this._startGlobalConfigWatch();

    try {
      const target = fs.existsSync(this.workspaceDir)
        ? this.workspaceDir
        : (fs.existsSync(this.packageJsonPath) ? this.packageJsonPath : null);
      this.watcher = this._attachDirWatcher(target, this.workspaceDir, this, () => {
        const oldScripts = this.currentData.scripts;
        const updated = this.readPackageJson();
        return { updated, oldScripts };
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[package-watcher] Failed to start filesystem watcher:', msg);
    }

    return this.currentData;
  }

  /**
   * Stops watching the filesystem for all directories.
   */
  stopWatching(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.globalDebounceTimer) {
      clearTimeout(this.globalDebounceTimer);
      this.globalDebounceTimer = null;
    }
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
    if (this.globalWatcher) {
      this.globalWatcher.close();
      this.globalWatcher = null;
    }

    for (const entry of this.dirCache.values()) {
      if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
      if (entry.watcher) entry.watcher.close();
    }
    this.dirCache.clear();
  }

  getScripts(targetDir: string | null = null): Record<string, string> {
    if (targetDir) {
      return this.getPackageDataForDir(targetDir).scripts;
    }
    return this.currentData.scripts;
  }

  getPackageManager(targetDir: string | null = null): (PackageManagerInfo & { detectedBy?: string | undefined }) | null {
    if (targetDir) {
      return this.getPackageDataForDir(targetDir).packageManager;
    }
    return this.currentData.packageManager;
  }
}
