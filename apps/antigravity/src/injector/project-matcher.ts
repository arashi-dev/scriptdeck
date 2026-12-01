import { normalizeProjectKey } from '@scriptdeck/shared';

function normalizeProjectPathKey(uriOrPath?: string | null): string {
  return normalizeProjectKey(uriOrPath);
}

export interface ProjectMetaInput {
  label?: string;
  dir?: string;
  labels?: string[];
  packageManager?: string;
  hasPackageJson?: boolean;
}

export interface ProjectEventRef {
  project?: string;
  dir?: string;
  labels?: string[];
  displayProject?: string;
  statusInfo?: {
    project?: string;
    dir?: string;
    labels?: string[];
  };
}

export interface ProjectRegistryEntry {
  key: string;
  dir: string | null;
  labels: Set<string>;
  displayLabel: string;
  packageManager: string | null;
  hasPackageJson: boolean;
}

/**
 * Normalizes and bridges project identities across Antigravity sidebar labels,
 * CLI filesystem paths, and daemon canonical project keys.
 */
export class ProjectMatcher {
  private readonly aliasToKey = new Map<string, string>();
  private readonly keyToEntry = new Map<string, ProjectRegistryEntry>();

  private registerAlias(alias: string | null | undefined, canonicalKey: string): void {
    const norm = normalizeProjectKey(alias);
    if (norm) {
      this.aliasToKey.set(norm, canonicalKey);
    }
  }

  ingestProjects(projects: ProjectMetaInput[] = []): void {
    if (!Array.isArray(projects)) return;
    for (const p of projects) {
      this.registerProjectMeta(p);
    }
  }

  registerProjectMeta(proj: ProjectMetaInput | null | undefined): string | null {
    if (!proj || typeof proj !== 'object') return null;

    const dirKey = proj.dir ? normalizeProjectPathKey(proj.dir) : '';
    const labels: string[] = Array.isArray(proj.labels) ? [...proj.labels] : [];
    if (proj.label && !labels.includes(proj.label)) {
      labels.unshift(proj.label);
    }
    if (proj.dir) {
      const normalized = proj.dir.replace(/\\/g, '/').replace(/\/+$/, '');
      const base = normalized.split('/').pop();
      if (base && !labels.includes(base)) labels.push(base);
    }

    let key: string | null = dirKey || null;
    if (!key) {
      for (const lbl of labels) {
        const existing = this.aliasToKey.get(normalizeProjectKey(lbl));
        if (existing) {
          key = existing;
          break;
        }
      }
    }
    if (!key && labels[0]) {
      key = normalizeProjectKey(labels[0]);
    }
    if (!key) return null;

    let entry = this.keyToEntry.get(key);
    if (!entry) {
      entry = {
        key,
        dir: proj.dir || null,
        labels: new Set(),
        displayLabel: labels[0] || proj.label || key,
        packageManager: proj.packageManager || null,
        hasPackageJson: Boolean(proj.hasPackageJson)
      };
      this.keyToEntry.set(key, entry);
    } else {
      if (proj.dir && !entry.dir) entry.dir = proj.dir;
      if (proj.packageManager) entry.packageManager = proj.packageManager;
      if (proj.hasPackageJson) entry.hasPackageJson = true;
    }

    if (proj.dir) {
      this.registerAlias(proj.dir, key);
      this.registerAlias(dirKey, key);
    }
    for (const lbl of labels) {
      if (lbl) {
        entry.labels.add(lbl);
        this.registerAlias(lbl, key);
      }
    }

    return key;
  }

  registerSidebarLabel(sidebarLabel: string | null | undefined): string | null {
    const norm = normalizeProjectKey(sidebarLabel);
    if (!norm) return null;
    const existing = this.aliasToKey.get(norm);
    if (existing) {
      const entry = this.keyToEntry.get(existing);
      if (entry && sidebarLabel) {
        entry.labels.add(sidebarLabel);
        entry.displayLabel = sidebarLabel;
      }
      return existing;
    }

    const entry: ProjectRegistryEntry = {
      key: norm,
      dir: null,
      labels: new Set(sidebarLabel ? [sidebarLabel] : []),
      displayLabel: sidebarLabel || norm,
      packageManager: null,
      hasPackageJson: false
    };
    this.keyToEntry.set(norm, entry);
    this.aliasToKey.set(norm, norm);
    return norm;
  }

  resolveCanonicalKey(ref: string | ProjectEventRef | null | undefined): string {
    if (!ref) return '';
    if (typeof ref === 'string') {
      const norm = normalizeProjectKey(ref);
      const pathNorm = normalizeProjectPathKey(ref);
      const found = this.aliasToKey.get(norm) || this.aliasToKey.get(pathNorm);
      if (found) return found;

      if (ref.includes('/') || ref.includes('\\')) {
        const base = ref.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop();
        const baseFound = this.aliasToKey.get(normalizeProjectKey(base));
        if (baseFound) return baseFound;
        return pathNorm || normalizeProjectKey(base);
      }
      return norm;
    }

    if (typeof ref === 'object') {
      const dir = ref.dir || ref.statusInfo?.dir;
      const project = ref.project || ref.statusInfo?.project;
      const labels = ref.labels || ref.statusInfo?.labels;

      if (dir) {
        const pathNorm = normalizeProjectPathKey(dir);
        const byDir = this.aliasToKey.get(pathNorm);
        if (byDir) return byDir;
      }
      if (Array.isArray(labels)) {
        for (const lbl of labels) {
          const byLbl = this.aliasToKey.get(normalizeProjectKey(lbl));
          if (byLbl) return byLbl;
        }
      }
      if (project) {
        const byProj = this.aliasToKey.get(normalizeProjectKey(project));
        if (byProj) return byProj;
      }

      if (dir) {
        return this.registerProjectMeta({ dir, ...(labels ? { labels } : {}), ...(project ? { label: project } : {}) })
          || normalizeProjectPathKey(dir);
      }
      if (project) {
        return this.resolveCanonicalKey(project);
      }
    }
    return '';
  }

  resolveKeyForSidebarLabel(sidebarLabel: string | null | undefined): string {
    if (!sidebarLabel) return '';
    const norm = normalizeProjectKey(sidebarLabel);
    return this.aliasToKey.get(norm) || norm;
  }

  matchesProject(sidebarLabel: string | null | undefined, eventRef: string | ProjectEventRef | null | undefined): boolean {
    if (!sidebarLabel || !eventRef) return false;
    const targetKey = this.resolveKeyForSidebarLabel(sidebarLabel);
    const eventKey = this.resolveCanonicalKey(eventRef);
    if (targetKey && eventKey && targetKey === eventKey) return true;

    const targetNorm = normalizeProjectKey(sidebarLabel);
    if (typeof eventRef === 'string') {
      return normalizeProjectKey(eventRef) === targetNorm;
    }

    const candidates = [
      eventRef.project,
      eventRef.displayProject,
      ...(Array.isArray(eventRef.labels) ? eventRef.labels : []),
      ...(Array.isArray(eventRef.statusInfo?.labels) ? eventRef.statusInfo.labels : [])
    ];
    return candidates.some((c) => c && normalizeProjectKey(c) === targetNorm);
  }

  getDisplayLabel(canonicalKey: string): string {
    const entry = this.keyToEntry.get(canonicalKey);
    if (entry) return entry.displayLabel;
    if (canonicalKey && (canonicalKey.includes('/') || canonicalKey.includes('\\'))) {
      return canonicalKey.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() || canonicalKey;
    }
    return canonicalKey || 'Workspace';
  }

  listAllProjectEntries(): ProjectRegistryEntry[] {
    return Array.from(this.keyToEntry.values());
  }
}
