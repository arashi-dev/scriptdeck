import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  findEnclosingWorkspaceRoot,
  getGlobalConfigDir,
  PROJECT_CONFIG_FILENAMES,
  type ConfigOptions
} from '@scriptdeck/shared';
import { detectPackageManager, type PackageJsonLike, type PackageManagerInfo } from './pm-detector.ts';
import { canonicalizeDiskPath } from './project-resolver.ts';

const WATCHED_CONFIG_FILES = new Set<string>(PROJECT_CONFIG_FILENAMES);
const WATCHED_CARGO_FILES = new Set<string>(['config.toml', 'config']);
const WATCHED_MANIFEST_FILES = new Set<string>([
  'package.json',
  'Cargo.toml',
  'pyproject.toml',
  'requirements.txt',
  'setup.py',
  'manage.py',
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

interface CargoWatchHolder {
  cargoWatcher: fs.FSWatcher | null;
  cargoDebounceTimer: ReturnType<typeof setTimeout> | null;
  cargoRetryTimer: ReturnType<typeof setTimeout> | null;
}

interface DirWatchEntry extends CargoWatchHolder {
  currentData: PackageData;
  watcher: fs.FSWatcher | null;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  enclosingRoot: string | null;
}

interface EnclosingRootWatchEntry {
  watcher: fs.FSWatcher | null;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  childDirs: Set<string>;
}

export class PackageWatcher extends EventEmitter {
  workspaceDir: string;
  packageJsonPath: string;
  configOptions: ConfigOptions;
  globalConfigDir: string;
  globalWatcher: fs.FSWatcher | null;
  globalDebounceTimer: ReturnType<typeof setTimeout> | null;
  globalRetryTimer: ReturnType<typeof setTimeout> | null;
  globalPollTimer: ReturnType<typeof setInterval> | null;
  watcher: fs.FSWatcher | null;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  workspaceCargoState: CargoWatchHolder;
  currentData: PackageData;
  dirCache: Map<string, DirWatchEntry>;
  enclosingRootWatchers: Map<string, EnclosingRootWatchEntry>;
  private stopped: boolean;

  constructor(workspaceDir: string = process.cwd(), options: ConfigOptions = {}) {
    super();
    this.workspaceDir = canonicalizeDiskPath(path.resolve(workspaceDir)) || path.resolve(workspaceDir);
    this.packageJsonPath = path.join(this.workspaceDir, 'package.json');
    this.configOptions = options;
    this.globalConfigDir = getGlobalConfigDir(options);
    this.globalWatcher = null;
    this.globalDebounceTimer = null;
    this.globalRetryTimer = null;
    this.globalPollTimer = null;
    this.watcher = null;
    this.debounceTimer = null;
    this.retryTimer = null;
    this.workspaceCargoState = {
      cargoWatcher: null,
      cargoDebounceTimer: null,
      cargoRetryTimer: null
    };
    this.currentData = {
      exists: false,
      name: '',
      scripts: {},
      packageManager: null,
      rawPackageJson: null
    };
    this.dirCache = new Map();
    this.enclosingRootWatchers = new Map();
    this.stopped = false;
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
    const enclosingRaw = findEnclosingWorkspaceRoot(dir);
    const enclosingRoot = enclosingRaw
      ? (canonicalizeDiskPath(path.resolve(enclosingRaw)) || path.resolve(enclosingRaw))
      : null;
    const entry: DirWatchEntry = {
      currentData: data,
      watcher: null,
      debounceTimer: null,
      retryTimer: null,
      cargoWatcher: null,
      cargoDebounceTimer: null,
      cargoRetryTimer: null,
      enclosingRoot: enclosingRoot && enclosingRoot !== dir ? enclosingRoot : null
    };
    this.dirCache.set(dir, entry);

    const watchTarget = fs.existsSync(dir)
      ? dir
      : (fs.existsSync(path.join(dir, 'package.json')) ? path.join(dir, 'package.json') : null);
    const reloadFn = () => {
      const oldScripts = entry.currentData?.scripts || {};
      const updated = this.readPackageJson(dir);
      entry.currentData = updated;
      return { updated, oldScripts };
    };
    entry.watcher = this._attachDirWatcher(watchTarget, dir, entry, reloadFn, () => {
      this._ensureCargoWatcher(dir, entry, reloadFn);
    });
    this._ensureCargoWatcher(dir, entry, reloadFn);
    if (entry.enclosingRoot) {
      this._ensureEnclosingRootWatcher(entry.enclosingRoot, dir);
    }

    return data;
  }

  private _attachResilientWatcher(
    watchTarget: string | null,
    stateHolder: { watcher: fs.FSWatcher | null; retryTimer: ReturnType<typeof setTimeout> | null },
    onEvent: (eventType: string, filename: string | Buffer | null) => void,
    reattachTarget: () => string | null
  ): fs.FSWatcher | null {
    if (!watchTarget || this.stopped) return null;
    try {
      const watcher = fs.watch(watchTarget, (eventType, filename) => {
        onEvent(eventType, filename);
      });
      watcher.on('error', () => {
        try { watcher.close(); } catch {}
        if (stateHolder.watcher === watcher) {
          stateHolder.watcher = null;
        }
        if (this.stopped || stateHolder.retryTimer) return;
        stateHolder.retryTimer = setTimeout(() => {
          stateHolder.retryTimer = null;
          if (this.stopped || stateHolder.watcher) return;
          const nextTarget = reattachTarget();
          if (nextTarget) {
            stateHolder.watcher = this._attachResilientWatcher(nextTarget, stateHolder, onEvent, reattachTarget);
          }
        }, 500);
        if (typeof stateHolder.retryTimer.unref === 'function') {
          stateHolder.retryTimer.unref();
        }
      });
      return watcher;
    } catch {
      return null;
    }
  }

  _attachDirWatcher(
    watchTarget: string | null,
    dir: string,
    timerHolder: {
      watcher: fs.FSWatcher | null;
      debounceTimer: ReturnType<typeof setTimeout> | null;
      retryTimer: ReturnType<typeof setTimeout> | null;
    },
    onReload: () => { updated: PackageData; oldScripts: Record<string, string> },
    onDirActivity?: () => void
  ): fs.FSWatcher | null {
    if (!watchTarget) return null;
    return this._attachResilientWatcher(
      watchTarget,
      timerHolder,
      (_eventType, filename) => {
        const baseName = filename ? path.basename(String(filename)) : null;
        if (!baseName || baseName === '.cargo') {
          onDirActivity?.();
        }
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
      },
      () => (fs.existsSync(dir) ? dir : (fs.existsSync(path.join(dir, 'package.json')) ? path.join(dir, 'package.json') : null))
    );
  }

  private _ensureCargoWatcher(
    dir: string,
    holder: {
      cargoWatcher: fs.FSWatcher | null;
      cargoDebounceTimer: ReturnType<typeof setTimeout> | null;
      cargoRetryTimer: ReturnType<typeof setTimeout> | null;
    },
    onReload: () => { updated: PackageData; oldScripts: Record<string, string> }
  ): void {
    if (this.stopped || holder.cargoWatcher) return;
    const cargoDir = path.join(dir, '.cargo');
    if (!fs.existsSync(cargoDir)) return;

    const cargoStateAdapter = {
      get watcher() {
        return holder.cargoWatcher;
      },
      set watcher(w: fs.FSWatcher | null) {
        holder.cargoWatcher = w;
      },
      get retryTimer() {
        return holder.cargoRetryTimer;
      },
      set retryTimer(t: ReturnType<typeof setTimeout> | null) {
        holder.cargoRetryTimer = t;
      }
    };

    holder.cargoWatcher = this._attachResilientWatcher(
      cargoDir,
      cargoStateAdapter,
      (_eventType, filename) => {
        const baseName = filename ? path.basename(String(filename)) : null;
        if (!baseName || WATCHED_CARGO_FILES.has(baseName)) {
          if (holder.cargoDebounceTimer) clearTimeout(holder.cargoDebounceTimer);
          holder.cargoDebounceTimer = setTimeout(() => {
            const { updated, oldScripts } = onReload();
            this.emit('change', updated, oldScripts, dir);
          }, 150);
        }
      },
      () => (fs.existsSync(cargoDir) ? cargoDir : null)
    );
  }

  private _ensureEnclosingRootWatcher(enclosingRoot: string, childDir: string): void {
    if (this.stopped || !enclosingRoot || !fs.existsSync(enclosingRoot)) return;
    let rootEntry = this.enclosingRootWatchers.get(enclosingRoot);
    if (!rootEntry) {
      rootEntry = {
        watcher: null,
        debounceTimer: null,
        retryTimer: null,
        childDirs: new Set()
      };
      this.enclosingRootWatchers.set(enclosingRoot, rootEntry);
    }
    rootEntry.childDirs.add(childDir);
    if (rootEntry.watcher) return;

    const capturedEntry = rootEntry;
    capturedEntry.watcher = this._attachResilientWatcher(
      enclosingRoot,
      capturedEntry,
      (_eventType, filename) => {
        const baseName = filename ? path.basename(String(filename)) : null;
        if (!baseName || WATCHED_CONFIG_FILES.has(baseName)) {
          if (capturedEntry.debounceTimer) clearTimeout(capturedEntry.debounceTimer);
          capturedEntry.debounceTimer = setTimeout(() => {
            const fileLabel = baseName || '.scriptdeck.yaml';
            for (const targetChild of capturedEntry.childDirs) {
              this.emit('config_changed', {
                dir: targetChild,
                rootDir: enclosingRoot,
                file: fileLabel
              });
            }
          }, 150);
        }
      },
      () => (fs.existsSync(enclosingRoot) ? enclosingRoot : null)
    );
  }

  _startGlobalConfigWatch(): void {
    if (this.stopped || this.globalWatcher || !this.globalConfigDir) return;
    if (!fs.existsSync(this.globalConfigDir)) {
      if (!this.globalPollTimer) {
        this.globalPollTimer = setInterval(() => {
          if (this.stopped || this.globalWatcher) {
            if (this.globalPollTimer) {
              clearInterval(this.globalPollTimer);
              this.globalPollTimer = null;
            }
            return;
          }
          if (fs.existsSync(this.globalConfigDir)) {
            if (this.globalPollTimer) {
              clearInterval(this.globalPollTimer);
              this.globalPollTimer = null;
            }
            this._startGlobalConfigWatch();
            const hasCfg = fs.existsSync(path.join(this.globalConfigDir, 'config.yaml')) ||
              fs.existsSync(path.join(this.globalConfigDir, 'config.yml'));
            if (hasCfg) {
              this.emit('config_changed', { dir: null, global: true, file: 'config.yaml' });
            }
          }
        }, 500);
        if (typeof this.globalPollTimer.unref === 'function') {
          this.globalPollTimer.unref();
        }
      }
      return;
    }

    const globalAdapter = {
      get watcher() {
        return this.self.globalWatcher;
      },
      set watcher(w: fs.FSWatcher | null) {
        this.self.globalWatcher = w;
      },
      get retryTimer() {
        return this.self.globalRetryTimer;
      },
      set retryTimer(t: ReturnType<typeof setTimeout> | null) {
        this.self.globalRetryTimer = t;
      },
      self: this
    };

    this.globalWatcher = this._attachResilientWatcher(
      this.globalConfigDir,
      globalAdapter,
      (_eventType, filename) => {
        const baseName = filename ? path.basename(String(filename)) : null;
        if (!baseName || baseName === 'config.yaml' || baseName === 'config.yml') {
          if (this.globalDebounceTimer) clearTimeout(this.globalDebounceTimer);
          this.globalDebounceTimer = setTimeout(() => {
            this.emit('config_changed', { dir: null, global: true, file: baseName || 'config.yaml' });
          }, 150);
        }
      },
      () => (fs.existsSync(this.globalConfigDir) ? this.globalConfigDir : null)
    );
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
    this.stopped = false;
    this.readPackageJson();
    this._startGlobalConfigWatch();

    try {
      const target = fs.existsSync(this.workspaceDir)
        ? this.workspaceDir
        : (fs.existsSync(this.packageJsonPath) ? this.packageJsonPath : null);
      const reloadWorkspace = () => {
        const oldScripts = this.currentData.scripts;
        const updated = this.readPackageJson();
        return { updated, oldScripts };
      };
      this.watcher = this._attachDirWatcher(target, this.workspaceDir, this, reloadWorkspace, () => {
        this._ensureCargoWatcher(this.workspaceDir, this.workspaceCargoState, reloadWorkspace);
      });
      this._ensureCargoWatcher(this.workspaceDir, this.workspaceCargoState, reloadWorkspace);
      const enclosingRaw = findEnclosingWorkspaceRoot(this.workspaceDir);
      const enclosingRoot = enclosingRaw
        ? (canonicalizeDiskPath(path.resolve(enclosingRaw)) || path.resolve(enclosingRaw))
        : null;
      if (enclosingRoot && enclosingRoot !== this.workspaceDir) {
        this._ensureEnclosingRootWatcher(enclosingRoot, this.workspaceDir);
      }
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
    this.stopped = true;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.workspaceCargoState.cargoDebounceTimer) {
      clearTimeout(this.workspaceCargoState.cargoDebounceTimer);
      this.workspaceCargoState.cargoDebounceTimer = null;
    }
    if (this.workspaceCargoState.cargoRetryTimer) {
      clearTimeout(this.workspaceCargoState.cargoRetryTimer);
      this.workspaceCargoState.cargoRetryTimer = null;
    }
    if (this.globalDebounceTimer) {
      clearTimeout(this.globalDebounceTimer);
      this.globalDebounceTimer = null;
    }
    if (this.globalRetryTimer) {
      clearTimeout(this.globalRetryTimer);
      this.globalRetryTimer = null;
    }
    if (this.globalPollTimer) {
      clearInterval(this.globalPollTimer);
      this.globalPollTimer = null;
    }
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
    if (this.workspaceCargoState.cargoWatcher) {
      this.workspaceCargoState.cargoWatcher.close();
      this.workspaceCargoState.cargoWatcher = null;
    }
    if (this.globalWatcher) {
      this.globalWatcher.close();
      this.globalWatcher = null;
    }

    for (const entry of this.dirCache.values()) {
      if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
      if (entry.retryTimer) clearTimeout(entry.retryTimer);
      if (entry.cargoDebounceTimer) clearTimeout(entry.cargoDebounceTimer);
      if (entry.cargoRetryTimer) clearTimeout(entry.cargoRetryTimer);
      if (entry.watcher) entry.watcher.close();
      if (entry.cargoWatcher) entry.cargoWatcher.close();
    }
    this.dirCache.clear();

    for (const rootEntry of this.enclosingRootWatchers.values()) {
      if (rootEntry.debounceTimer) clearTimeout(rootEntry.debounceTimer);
      if (rootEntry.retryTimer) clearTimeout(rootEntry.retryTimer);
      if (rootEntry.watcher) rootEntry.watcher.close();
    }
    this.enclosingRootWatchers.clear();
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
