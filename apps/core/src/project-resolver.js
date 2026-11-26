import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

/**
 * Decodes a file:// URI or filesystem path and returns an OS-canonical path.
 * On Windows, restores canonical drive-letter and directory casing via realpathSync.native
 * (falling back to uppercasing the drive letter if the path does not exist on disk).
 */
export function canonicalizeDiskPath(uriOrPath) {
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
      clean = clean[0].toUpperCase() + clean.slice(1);
    }
  }

  return clean;
}

/**
 * Resolves project labels to absolute local filesystem directories
 * by inspecting Antigravity/Gemini configuration files.
 */
export class ProjectResolver {
  constructor(defaultCwd = process.cwd()) {
    this.defaultCwd = this.normalizeDiskPath(path.resolve(defaultCwd));
    this.geminiDir = path.join(
      process.env.USERPROFILE || process.env.HOME || os.homedir(),
      '.gemini'
    );
    this.configProjectsDir = path.join(this.geminiDir, 'config', 'projects');
    this.projectsJsonPath = path.join(this.geminiDir, 'projects.json');
    this.projectMap = new Map(); // normalized project label -> canonical directory path
    this.dirLabelsMap = new Map(); // normalized directory key -> Set of label strings
    this.manualAliases = []; // [{ label, diskPath }] preserved across refresh()
    this.refresh();
  }

  _dirDedupKey(dir) {
    if (!dir) return '';
    return (process.platform === 'win32' || process.platform === 'darwin') ? dir.toLowerCase() : dir;
  }

  _registerAlias(label, diskPath) {
    if (!diskPath) return;
    const dedupKey = this._dirDedupKey(diskPath);
    if (!this.dirLabelsMap.has(dedupKey)) {
      this.dirLabelsMap.set(dedupKey, new Set());
    }
    const labelSet = this.dirLabelsMap.get(dedupKey);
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

  _addProjectAlias(label, diskPath) {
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
  normalizeDiskPath(uriOrPath) {
    return canonicalizeDiskPath(uriOrPath);
  }

  /**
   * Refreshes the project mapping by reading config/projects/*.json and projects.json.
   */
  refresh() {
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
        const data = JSON.parse(raw);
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
        console.warn('[project-resolver] Error reading projects.json:', err.message);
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
            const data = JSON.parse(content);

            let diskPath = null;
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
        console.warn('[project-resolver] Error scanning config/projects:', err.message);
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
  resolveProject(projectIdentifier) {
    if (!projectIdentifier || typeof projectIdentifier !== 'string') {
      return this.defaultCwd;
    }

    const trimmed = projectIdentifier.trim();
    if (!trimmed) {
      return this.defaultCwd;
    }
    const lower = trimmed.toLowerCase();

    // Check directly in cache
    if (this.projectMap.has(lower)) {
      return this.projectMap.get(lower);
    }

    // Check if it's already an existing directory (including file:// URIs)
    const decoded = trimmed.startsWith('file://') ? this.normalizeDiskPath(trimmed) : trimmed;
    const normalized = decoded ? this.normalizeDiskPath(path.resolve(decoded)) : null;
    if (normalized && fs.existsSync(normalized) && fs.statSync(normalized).isDirectory()) {
      return normalized;
    }

    // Try a re-scan in case projects were recently added
    this.refresh();
    if (this.projectMap.has(lower)) {
      return this.projectMap.get(lower);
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
  resolveProjectMeta(projectIdentifier = null, explicitDir = null) {
    const resolvedDir = explicitDir
      ? (this.normalizeDiskPath(explicitDir) || this.resolveProject(projectIdentifier))
      : this.resolveProject(projectIdentifier);
    const dedupKey = this._dirDedupKey(resolvedDir);
    const labels = new Set();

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
  listProjects() {
    const list = [];
    const seenDirs = new Set();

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
}
