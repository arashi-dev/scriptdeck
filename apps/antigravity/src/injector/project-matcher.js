import { normalizeProjectKey } from '@scriptdeck/shared';

function extractBasename(normPathOrLabel) {
  if (!normPathOrLabel) return '';
  const idx = normPathOrLabel.lastIndexOf('/');
  return idx >= 0 ? normPathOrLabel.slice(idx + 1) : normPathOrLabel;
}

function isPathString(val) {
  return typeof val === 'string' && (val.includes('/') || val.includes('\\') || val.startsWith('file:'));
}

/**
 * Resolves canonical project identities across Antigravity sidebar display labels,
 * daemon filesystem paths, and CLI/MCP project parameters.
 */
export class ProjectMatcher {
  constructor() {
    this.projectsByDir = new Map(); // normDir -> { dir, label, labels: Set<string>, hasPackageJson }
    this.labelToDir = new Map(); // normLabel -> normDir
    this.basenameToDirs = new Map(); // basename -> Set<normDir>
    this.sidebarLabels = new Map(); // normLabel -> raw sidebar label
  }

  _linkLabel(normDir, rawLabel) {
    if (!normDir || !rawLabel || typeof rawLabel !== 'string') return;
    const trimmed = rawLabel.trim();
    if (!trimmed) return;
    const normLabel = normalizeProjectKey(trimmed);
    if (!normLabel || normLabel === '__default__') return;

    const record = this.projectsByDir.get(normDir);
    if (record) {
      record.labels.add(trimmed);
    }
    if (!isPathString(trimmed)) {
      this.labelToDir.set(normLabel, normDir);
    }
  }

  _registerDir(rawDir) {
    if (!rawDir || typeof rawDir !== 'string') return null;
    const normDir = normalizeProjectKey(rawDir);
    if (!normDir || normDir === '__default__') return null;

    if (!this.projectsByDir.has(normDir)) {
      const base = extractBasename(normDir);
      this.projectsByDir.set(normDir, {
        dir: rawDir,
        normDir,
        label: base || rawDir,
        labels: new Set(base ? [base] : []),
        hasPackageJson: true
      });
      if (base) {
        if (!this.basenameToDirs.has(base)) {
          this.basenameToDirs.set(base, new Set());
        }
        this.basenameToDirs.get(base).add(normDir);
      }
    }
    return normDir;
  }

  /**
   * Ingests `/api/projects` or WS `sync` project catalog entries.
   */
  ingestProjects(projects = []) {
    if (!Array.isArray(projects)) return;
    for (const proj of projects) {
      if (!proj) continue;
      const normDir = this._registerDir(proj.dir || proj.path);
      if (!normDir) continue;
      const record = this.projectsByDir.get(normDir);
      if (typeof proj.hasPackageJson === 'boolean') {
        record.hasPackageJson = proj.hasPackageJson;
      }
      if (proj.label) {
        record.label = proj.label;
        this._linkLabel(normDir, proj.label);
      }
      if (Array.isArray(proj.labels)) {
        for (const lbl of proj.labels) {
          this._linkLabel(normDir, lbl);
        }
      }
    }
  }

  /**
   * Registers canonical project metadata attached to a status, scripts_changed, or favorites event.
   */
  registerProjectMeta({ project = null, dir = null, labels = null } = {}) {
    let normDir = dir ? this._registerDir(dir) : null;
    if (!normDir && project && isPathString(project)) {
      normDir = this._registerDir(project);
    }
    if (!normDir && project) {
      normDir = this.labelToDir.get(normalizeProjectKey(project)) || null;
    }
    if (!normDir) return null;

    if (project && !isPathString(project)) {
      this._linkLabel(normDir, project);
    }
    if (Array.isArray(labels)) {
      for (const lbl of labels) {
        this._linkLabel(normDir, lbl);
      }
    }
    return normDir;
  }

  /**
   * Records an exact sidebar project label observed in the Antigravity DOM.
   */
  registerSidebarLabel(rawLabel) {
    if (!rawLabel || typeof rawLabel !== 'string') return;
    const trimmed = rawLabel.trim();
    if (!trimmed) return;
    this.sidebarLabels.set(normalizeProjectKey(trimmed), trimmed);
  }

  /**
   * Resolves the canonical key for any incoming event payload (`{ project, dir, labels }`).
   */
  resolveCanonicalKey({ project = null, dir = null, labels = null } = {}) {
    const linkedDir = this.registerProjectMeta({ project, dir, labels });
    if (linkedDir) return linkedDir;

    if (Array.isArray(labels)) {
      for (const lbl of labels) {
        const norm = normalizeProjectKey(lbl);
        if (this.labelToDir.has(norm)) {
          return this.labelToDir.get(norm);
        }
      }
    }

    if (project) {
      const normProj = normalizeProjectKey(project);
      if (this.labelToDir.has(normProj)) {
        return this.labelToDir.get(normProj);
      }
      const dirsByBase = this.basenameToDirs.get(normProj);
      if (dirsByBase && dirsByBase.size === 1) {
        return Array.from(dirsByBase)[0];
      }
      return normProj;
    }

    return '__default__';
  }

  /**
   * Resolves the canonical task/cache key corresponding to a sidebar project header label.
   */
  resolveKeyForSidebarLabel(sidebarLabel) {
    if (!sidebarLabel) return '__default__';
    this.registerSidebarLabel(sidebarLabel);
    const normLabel = normalizeProjectKey(sidebarLabel);
    if (this.labelToDir.has(normLabel)) {
      return this.labelToDir.get(normLabel);
    }
    const dirsByBase = this.basenameToDirs.get(normLabel);
    if (dirsByBase && dirsByBase.size >= 1) {
      return Array.from(dirsByBase)[0];
    }
    return normLabel;
  }

  /**
   * Checks whether an incoming event matches a target sidebar project label or active project key.
   */
  matchesProject(targetLabelOrKey, eventData = {}) {
    if (!targetLabelOrKey) return true;
    const targetKey = isPathString(targetLabelOrKey)
      ? normalizeProjectKey(targetLabelOrKey)
      : this.resolveKeyForSidebarLabel(targetLabelOrKey);
    const eventKey = this.resolveCanonicalKey(eventData);
    if (targetKey === eventKey) return true;

    const normTarget = normalizeProjectKey(targetLabelOrKey);
    if (eventData.project && normalizeProjectKey(eventData.project) === normTarget) return true;
    if (Array.isArray(eventData.labels)) {
      for (const lbl of eventData.labels) {
        if (normalizeProjectKey(lbl) === normTarget) return true;
      }
    }
    return false;
  }

  /**
   * Returns a human-friendly display label for a canonical project key.
   */
  getDisplayLabel(canonicalKey) {
    if (!canonicalKey || canonicalKey === '__default__') return 'Workspace';
    const record = this.projectsByDir.get(canonicalKey);
    if (record) {
      for (const lbl of record.labels) {
        const norm = normalizeProjectKey(lbl);
        if (this.sidebarLabels.has(norm)) {
          return this.sidebarLabels.get(norm);
        }
      }
      const base = extractBasename(canonicalKey);
      return base || record.label || canonicalKey;
    }
    if (this.sidebarLabels.has(canonicalKey)) {
      return this.sidebarLabels.get(canonicalKey);
    }
    return extractBasename(canonicalKey) || canonicalKey;
  }

  /**
   * Lists all known projects (combining daemon catalog and observed sidebar labels).
   */
  listAllProjectEntries() {
    const entries = new Map();
    for (const [normDir, record] of this.projectsByDir.entries()) {
      entries.set(normDir, {
        key: normDir,
        dir: record.dir,
        displayLabel: this.getDisplayLabel(normDir),
        labels: Array.from(record.labels),
        hasPackageJson: record.hasPackageJson
      });
    }
    for (const [normLabel, rawLabel] of this.sidebarLabels.entries()) {
      const key = this.resolveKeyForSidebarLabel(rawLabel);
      if (!entries.has(key)) {
        entries.set(key, {
          key,
          dir: null,
          displayLabel: rawLabel,
          labels: [rawLabel],
          hasPackageJson: true
        });
      }
    }
    return Array.from(entries.values());
  }
}
