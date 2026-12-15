import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

export interface ProjectInfo {
  label: string;
  dir: string;
  labels: string[];
  hasPackageJson: boolean;
}

/**
 * Decodes a file:// URI or filesystem path and returns an OS-canonical path.
 * On Windows, restores canonical drive-letter and directory casing via realpathSync.native
 * (falling back to uppercasing the drive letter if the path does not exist on disk).
 */
export function canonicalizeDiskPath(uriOrPath?: string | null): string | null {
  if (!uriOrPath || typeof uriOrPath !== 'string') return null;
  let clean = uriOrPath.trim();
  if (!clean) return null;

  if (clean.startsWith('file://')) {
    try {
      clean = fileURLToPath(clean);
    } catch {
      clean = decodeURIComponent(clean.replace(/^file:\/\//i, ''));
      if (/^\/[a-zA-Z]:/.test(clean)) {
        clean = clean.slice(1);
      }
    }
  }

  clean = path.normalize(clean);

  if (process.platform === 'win32' || process.platform === 'darwin') {
    if (fs.existsSync(clean)) {
      try {
        return fs.realpathSync.native(clean);
      } catch {}
    }
    if (process.platform === 'win32' && /^[a-zA-Z]:/.test(clean)) {
      clean = clean.charAt(0).toUpperCase() + clean.slice(1);
    }
  }

  return clean;
}

export interface ProjectResolverOptions {
  geminiDir?: string | undefined;
}

/**
 * Resolves project labels to absolute local filesystem directories
 * by inspecting Antigravity/Gemini configuration files.
 */
export class ProjectResolver extends EventEmitter {
  defaultCwd: string;
  geminiDir: string;
  configProjectsDir: string;
  projectsJsonPath: string;
  projectMap: Map<string, string>;
  dirLabelsMap: Map<string, Set<string>>;
  manualAliases: Array<{ label: string; diskPath: string }>;
  private geminiWatcher: fs.FSWatcher | null;
  private configProjectsWatcher: fs.FSWatcher | null;
  private watchDebounceTimer: ReturnType<typeof setTimeout> | null;
  private watchPollTimer: ReturnType<typeof setInterval> | null;
  private watchStopped: boolean;

  constructor(defaultCwd: string = process.cwd(), options: ProjectResolverOptions = {}) {
    super();
    this.defaultCwd = this.normalizeDiskPath(path.resolve(defaultCwd)) || path.resolve(defaultCwd);
    this.geminiDir = options.geminiDir
      ? path.resolve(options.geminiDir)
      : path.join(
          process.env.USERPROFILE || process.env.HOME || os.homedir(),
          '.gemini'
        );
    this.configProjectsDir = path.join(this.geminiDir, 'config', 'projects');
    this.projectsJsonPath = path.join(this.geminiDir, 'projects.json');
    this.projectMap = new Map(); // normalized project label -> canonical directory path
    this.dirLabelsMap = new Map(); // normalized directory key -> Set of label strings
    this.manualAliases = []; // [{ label, diskPath }] preserved across refresh()
    this.geminiWatcher = null;
    this.configProjectsWatcher = null;
    this.watchDebounceTimer = null;
    this.watchPollTimer = null;
    this.watchStopped = false;
    this.refresh();
  }

  _dirDedupKey(dir?: string | null): string {
    if (!dir) return '';
    return (process.platform === 'win32' || process.platform === 'darwin') ? dir.toLowerCase() : dir;
  }

  _registerAlias(label: string | null | undefined, diskPath?: string | null): void {
    if (!diskPath) return;
    const dedupKey = this._dirDedupKey(diskPath);
    let labelSet = this.dirLabelsMap.get(dedupKey);
    if (!labelSet) {
      labelSet = new Set();
      this.dirLabelsMap.set(dedupKey, labelSet);
    }
    const baseName = path.basename(diskPath);
    if (baseName) {
      labelSet.add(baseName);
    }
    if (label && typeof label === 'string' && label.trim()) {
      const trimmed = label.trim();
      labelSet.add(trimmed);
      this.projectMap.set(trimmed.toLowerCase(), diskPath);
    }
  }

  _addProjectAlias(label: string, diskPath: string): void {
    const canonical = this.normalizeDiskPath(diskPath) || diskPath;
    if (!canonical) return;
    const exists = this.manualAliases.some(
      (entry) => entry.label === label && this._dirDedupKey(entry.diskPath) === this._dirDedupKey(canonical)
    );
    if (!exists) {
      this.manualAliases.push({ label, diskPath: canonical });
    }
    this._registerAlias(label, canonical);
  }

  /**
   * Normalizes a file URI or path into a canonical local filesystem path.
   */
  normalizeDiskPath(uriOrPath?: string | null): string | null {
    return canonicalizeDiskPath(uriOrPath);
  }

  /**
   * Refreshes the project mapping by reading config/projects/*.json and projects.json.
   */
  refresh(): Map<string, string> {
    this.projectMap.clear();
    this.dirLabelsMap.clear();

    // 1. Add default workspace
    if (this.defaultCwd) {
      const baseName = path.basename(this.defaultCwd).toLowerCase();
      this.projectMap.set(baseName, this.defaultCwd);
      this._registerAlias(path.basename(this.defaultCwd), this.defaultCwd);
    }

    // 2. Read ~/.gemini/projects.json
    if (fs.existsSync(this.projectsJsonPath)) {
      try {
        const raw = fs.readFileSync(this.projectsJsonPath, 'utf8');
        const data = JSON.parse(raw) as { projects?: Record<string, string> };
        if (data.projects && typeof data.projects === 'object') {
          for (const [projPath, label] of Object.entries(data.projects)) {
            const diskPath = this.normalizeDiskPath(projPath);
            if (diskPath && fs.existsSync(diskPath)) {
              this._registerAlias(label, diskPath);
              const folderName = path.basename(diskPath).toLowerCase().trim();
              if (!this.projectMap.has(folderName)) {
                this.projectMap.set(folderName, diskPath);
              }
            }
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn('[project-resolver] Error reading projects.json:', msg);
      }
    }

    // 3. Read ~/.gemini/config/projects/*.json
    if (fs.existsSync(this.configProjectsDir)) {
      try {
        const files = fs.readdirSync(this.configProjectsDir);
        for (const file of files) {
          if (!file.endsWith('.json')) continue;
          try {
            const filePath = path.join(this.configProjectsDir, file);
            const content = fs.readFileSync(filePath, 'utf8');
            const data = JSON.parse(content) as {
              name?: string;
              id?: string;
              projectResources?: {
                resources?: Array<{ folderUri?: string; gitFolder?: { folderUri?: string } }>;
              };
            };

            let diskPath: string | null = null;
            if (data.projectResources && Array.isArray(data.projectResources.resources)) {
              for (const res of data.projectResources.resources) {
                const uri = res.folderUri || res.gitFolder?.folderUri;
                if (uri) {
                  diskPath = this.normalizeDiskPath(uri);
                  break;
                }
              }
            }

            if (diskPath && fs.existsSync(diskPath)) {
              if (data.name) {
                this._registerAlias(data.name, diskPath);
              }
              if (data.id) {
                this._registerAlias(data.id, diskPath);
              }
              const folderName = path.basename(diskPath).toLowerCase().trim();
              if (!this.projectMap.has(folderName)) {
                this.projectMap.set(folderName, diskPath);
              }
              this._registerAlias(null, diskPath);
            }
          } catch {}
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn('[project-resolver] Error scanning config/projects:', msg);
      }
    }

    // 4. Re-apply manually registered aliases
    for (const entry of this.manualAliases) {
      this._registerAlias(entry.label, entry.diskPath);
    }

    return this.projectMap;
  }

  /**
   * Resolves a project identifier (label, name, or path) to its absolute folder path.
   */
  resolveProject(projectIdentifier?: string | null): string {
    if (!projectIdentifier || typeof projectIdentifier !== 'string') {
      return this.defaultCwd;
    }

    const trimmed = projectIdentifier.trim();
    if (!trimmed) {
      return this.defaultCwd;
    }
    const lower = trimmed.toLowerCase();

    // Check directly in cache
    const cached = this.projectMap.get(lower);
    if (cached) {
      return cached;
    }

    // Check if it's already an existing directory (including file:// URIs)
    const decoded = trimmed.startsWith('file://') ? this.normalizeDiskPath(trimmed) : trimmed;
    const normalized = decoded ? this.normalizeDiskPath(path.resolve(decoded)) : null;
    if (normalized && fs.existsSync(normalized) && fs.statSync(normalized).isDirectory()) {
      return normalized;
    }

    // Try a re-scan in case projects were recently added
    this.refresh();
    const refreshed = this.projectMap.get(lower);
    if (refreshed) {
      return refreshed;
    }

    // Substring / partial match on known projects
    for (const [key, dir] of this.projectMap.entries()) {
      if (key.includes(lower) || lower.includes(key)) {
        return dir;
      }
    }

    // Fallback to default workspace
    return this.defaultCwd;
  }

  /**
   * Resolves canonical directory path and all known alias labels for a project identifier or directory.
   */
  resolveProjectMeta(
    projectIdentifier: string | null = null,
    explicitDir: string | null = null
  ): { dir: string; labels: string[] } {
    const resolvedDir = explicitDir
      ? (this.normalizeDiskPath(explicitDir) || this.resolveProject(projectIdentifier))
      : this.resolveProject(projectIdentifier);
    const dedupKey = this._dirDedupKey(resolvedDir);
    const labels = new Set<string>();

    if (resolvedDir) {
      const base = path.basename(resolvedDir);
      if (base) labels.add(base);
    }

    const mappedLabels = this.dirLabelsMap.get(dedupKey);
    if (mappedLabels) {
      for (const lbl of mappedLabels) {
        labels.add(lbl);
      }
    }

    // Include any label entries in projectMap manually registered for this dir
    for (const [key, mappedDir] of this.projectMap.entries()) {
      if (this._dirDedupKey(mappedDir) === dedupKey && key) {
        labels.add(key);
      }
    }

    if (projectIdentifier && typeof projectIdentifier === 'string') {
      const trimmed = projectIdentifier.trim();
      const isPath = trimmed.includes('/') || trimmed.includes('\\') || trimmed.startsWith('file:');
      if (trimmed && !isPath) {
        labels.add(trimmed);
      }
    }

    return {
      dir: resolvedDir,
      labels: Array.from(labels)
    };
  }

  /**
   * Returns list of all known projects.
   */
  listProjects(): ProjectInfo[] {
    const list: ProjectInfo[] = [];
    const seenDirs = new Set<string>();

    for (const [label, dir] of this.projectMap.entries()) {
      const dedupKey = this._dirDedupKey(dir);
      if (seenDirs.has(dedupKey)) continue;
      seenDirs.add(dedupKey);
      const pkgPath = path.join(dir, 'package.json');
      const meta = this.resolveProjectMeta(label, dir);
      list.push({
        label,
        dir,
        labels: meta.labels,
        hasPackageJson: fs.existsSync(pkgPath)
      });
    }

    return list;
  }

  private _scheduleRegistryRefresh(): void {
    if (this.watchStopped) return;
    if (this.watchDebounceTimer) clearTimeout(this.watchDebounceTimer);
    this.watchDebounceTimer = setTimeout(() => {
      this.watchDebounceTimer = null;
      if (this.watchStopped) return;
      this.refresh();
      this.emit('projects_changed', this.listProjects());
    }, 150);
  }

  private _attachRegistryWatchers(): void {
    if (this.watchStopped) return;
    if (!this.geminiWatcher && fs.existsSync(this.geminiDir)) {
      try {
        const w = fs.watch(this.geminiDir, (_evt, filename) => {
          const base = filename ? path.basename(String(filename)) : null;
          if (!base || base === 'projects.json') {
            this._scheduleRegistryRefresh();
          }
          if (!base || base === 'config') {
            this._attachRegistryWatchers();
          }
        });
        w.on('error', () => {
          try { w.close(); } catch {}
          if (this.geminiWatcher === w) this.geminiWatcher = null;
        });
        this.geminiWatcher = w;
      } catch {}
    }

    if (!this.configProjectsWatcher && fs.existsSync(this.configProjectsDir)) {
      try {
        const w = fs.watch(this.configProjectsDir, (_evt, filename) => {
          const base = filename ? path.basename(String(filename)) : null;
          if (!base || base.endsWith('.json')) {
            this._scheduleRegistryRefresh();
          }
        });
        w.on('error', () => {
          try { w.close(); } catch {}
          if (this.configProjectsWatcher === w) this.configProjectsWatcher = null;
        });
        this.configProjectsWatcher = w;
      } catch {}
    }
  }

  startWatching(): void {
    this.watchStopped = false;
    this._attachRegistryWatchers();
    if (!this.watchPollTimer) {
      this.watchPollTimer = setInterval(() => {
        if (this.watchStopped) return;
        const hadConfigWatcher = Boolean(this.configProjectsWatcher);
        this._attachRegistryWatchers();
        if (!hadConfigWatcher && this.configProjectsWatcher) {
          this._scheduleRegistryRefresh();
        }
      }, 2000);
      if (typeof this.watchPollTimer.unref === 'function') {
        this.watchPollTimer.unref();
      }
    }
  }

  stopWatching(): void {
    this.watchStopped = true;
    if (this.watchDebounceTimer) {
      clearTimeout(this.watchDebounceTimer);
      this.watchDebounceTimer = null;
    }
    if (this.watchPollTimer) {
      clearInterval(this.watchPollTimer);
      this.watchPollTimer = null;
    }
    if (this.geminiWatcher) {
      try { this.geminiWatcher.close(); } catch {}
      this.geminiWatcher = null;
    }
    if (this.configProjectsWatcher) {
      try { this.configProjectsWatcher.close(); } catch {}
      this.configProjectsWatcher = null;
    }
  }
}
