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
 * Normalizes and bridges project identities across Antigravity labels,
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
      if (proj.hasPackageJson !== undefined) entry.hasPackageJson = Boolean(proj.hasPackageJson);
    }

    if (proj.dir) {
      this.registerAlias(proj.dir, key);
      this.registerAlias(dirKey, key);
    }
    if (proj.label) {
      entry.labels.add(proj.label);
      this.registerAlias(proj.label, key);
    }
    for (const lbl of labels) {
      if (lbl && typeof lbl === 'string') {
        entry.labels.add(lbl);
        this.registerAlias(lbl, key);
      }
    }

    this.registerAlias(key, key);
    return key;
  }

  registerProjectLabel(label: string | null | undefined): string | null {
    if (!label) return null;
    const norm = normalizeProjectKey(label);
    if (!norm) return null;

    const existingKey = this.aliasToKey.get(norm);
    if (existingKey) {
      const entry = this.keyToEntry.get(existingKey);
      if (entry) {
        entry.labels.add(label);
        entry.displayLabel = label;
      }
      return existingKey;
    }

    for (const [k, entry] of this.keyToEntry.entries()) {
      for (const knownLabel of entry.labels) {
        if (normalizeProjectKey(knownLabel) === norm) {
          this.aliasToKey.set(norm, k);
          entry.displayLabel = label;
          return k;
        }
      }
    }

    const created: ProjectRegistryEntry = {
      key: norm,
      dir: null,
      labels: new Set([label]),
      displayLabel: label,
      packageManager: null,
      hasPackageJson: false
    };
    this.keyToEntry.set(norm, created);
    this.aliasToKey.set(norm, norm);
    return norm;
  }

  resolveCanonicalKey(input: string | ProjectEventRef | null | undefined): string {
    if (!input) return '__default__';
    if (typeof input === 'string') {
      const norm = normalizeProjectKey(input);
      if (this.aliasToKey.has(norm)) return this.aliasToKey.get(norm)!;
      for (const [k, entry] of this.keyToEntry.entries()) {
        for (const lbl of entry.labels) {
          if (normalizeProjectKey(lbl) === norm) {
            this.aliasToKey.set(norm, k);
            return k;
          }
        }
      }
      return norm || '__default__';
    }

    const candidates: Array<string | undefined> = [
      input.dir,
      input.project,
      input.statusInfo?.dir,
      input.statusInfo?.project
    ];
    if (Array.isArray(input.labels)) candidates.push(...input.labels);
    if (Array.isArray(input.statusInfo?.labels)) candidates.push(...input.statusInfo.labels);

    for (const c of candidates) {
      if (!c) continue;
      const norm = normalizeProjectKey(c);
      if (this.aliasToKey.has(norm)) return this.aliasToKey.get(norm)!;
    }

    if (input.dir || input.project || (Array.isArray(input.labels) && input.labels.length > 0)) {
      const meta: ProjectMetaInput = {};
      if (input.dir) meta.dir = input.dir;
      if (input.labels) meta.labels = input.labels;
      if (input.project) meta.label = input.project;
      const reg = this.registerProjectMeta(meta);
      if (reg) return reg;
    }

    return '__default__';
  }

  resolveKeyForProjectLabel(projectLabel: string | null | undefined): string {
    if (!projectLabel) return '__default__';
    const norm = normalizeProjectKey(projectLabel);
    if (this.aliasToKey.has(norm)) return this.aliasToKey.get(norm)!;
    for (const [k, entry] of this.keyToEntry.entries()) {
      for (const lbl of entry.labels) {
        if (normalizeProjectKey(lbl) === norm) return k;
      }
    }
    return norm;
  }

  matchesProject(
    targetProject: string | null | undefined,
    eventData: ProjectEventRef | null | undefined
  ): boolean {
    if (!targetProject || !eventData) return false;
    const targetKey = this.resolveKeyForProjectLabel(targetProject);
    const eventKey = this.resolveCanonicalKey(eventData);
    return Boolean(targetKey && eventKey && targetKey === eventKey);
  }

  getDisplayLabel(canonicalKey: string | null | undefined): string {
    if (!canonicalKey) return '';
    return this.keyToEntry.get(canonicalKey)?.displayLabel || canonicalKey;
  }

  getProjects(): ProjectRegistryEntry[] {
    return Array.from(this.keyToEntry.values());
  }
}
