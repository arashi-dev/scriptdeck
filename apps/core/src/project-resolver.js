import fs from 'fs';
import path from 'path';
import os from 'os';

/**
 * Resolves project labels to absolute local filesystem directories
 * by inspecting Antigravity/Gemini configuration files.
 */
export class ProjectResolver {
  constructor(defaultCwd = process.cwd()) {
    this.defaultCwd = this.normalizeDiskPath(defaultCwd);
    this.geminiDir = path.join(
      process.env.USERPROFILE || process.env.HOME || os.homedir(),
      '.gemini'
    );
    this.configProjectsDir = path.join(this.geminiDir, 'config', 'projects');
    this.projectsJsonPath = path.join(this.geminiDir, 'projects.json');
    this.projectMap = new Map(); // normalized project label -> absolute directory path
    this.refresh();
  }

  /**
   * Normalizes a file URI or path into a standard Windows/POSIX path.
   */
  normalizeDiskPath(uriOrPath) {
    if (!uriOrPath) return null;
    let clean = uriOrPath;

    if (clean.startsWith('file:///')) {
      clean = decodeURIComponent(clean.replace(/^file:\/\/\/?/, ''));
    }

    clean = path.normalize(clean);
    // Standardize drive letter on Windows to lowercase
    if (/^[a-zA-Z]:[/\\]/.test(clean)) {
      clean = clean[0].toLowerCase() + clean.slice(1);
    }
    return clean;
  }

  /**
   * Refreshes the project mapping by reading config/projects/*.json and projects.json.
   */
  refresh() {
    this.projectMap.clear();

    // 1. Add default workspace
    if (this.defaultCwd) {
      const baseName = path.basename(this.defaultCwd).toLowerCase();
      this.projectMap.set(baseName, this.defaultCwd);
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
              if (label) this.projectMap.set(label.toLowerCase().trim(), diskPath);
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
                this.projectMap.set(data.name.toLowerCase().trim(), diskPath);
              }
              if (data.id) {
                this.projectMap.set(data.id.toLowerCase().trim(), diskPath);
              }
              const folderName = path.basename(diskPath).toLowerCase().trim();
              if (!this.projectMap.has(folderName)) {
                this.projectMap.set(folderName, diskPath);
              }
            }
          } catch {}
        }
      } catch (err) {
        console.warn('[project-resolver] Error scanning config/projects:', err.message);
      }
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
    const lower = trimmed.toLowerCase();

    // Check directly in cache
    if (this.projectMap.has(lower)) {
      return this.projectMap.get(lower);
    }

    // Check if it's already an existing directory
    const normalized = this.normalizeDiskPath(path.resolve(trimmed));
    if (fs.existsSync(normalized) && fs.statSync(normalized).isDirectory()) {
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
   * Returns list of all known projects.
   */
  listProjects() {
    const list = [];
    const seenDirs = new Set();

    for (const [label, dir] of this.projectMap.entries()) {
      if (seenDirs.has(dir)) continue;
      seenDirs.add(dir);
      const pkgPath = path.join(dir, 'package.json');
      list.push({
        label,
        dir,
        hasPackageJson: fs.existsSync(pkgPath)
      });
    }

    return list;
  }
}
