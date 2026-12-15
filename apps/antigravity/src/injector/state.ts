import type { ExposedEndpoint } from '@scriptdeck/shared';
import type { StreamStatus } from './daemon-client.ts';
import { ProjectMatcher, type ProjectMetaInput } from './project-matcher.ts';
import type { UpdateBannerState, UpdateInfo } from './update-banner.ts';

export interface ScriptEntry {
  name: string;
  command?: string;
  runner?: string;
  status?: string;
  allowed?: boolean;
  isFavorite?: boolean;
  pid?: number | null;
  startedAt?: number | null;
  durationMs?: number | null;
  exitCode?: number | null;
  prompt?: string | null;
  ports?: ExposedEndpoint[] | undefined;
  [key: string]: unknown;
}

export interface TaskEntry extends ScriptEntry {
  canonicalKey: string;
  displayProject: string;
  project?: string;
  dir?: string;
  labels?: string[];
}

export interface CachedProjectScripts {
  projectLabel: string;
  dir?: string;
  labels?: string[];
  enabled: boolean;
  hasConfigFile: boolean;
  configPath: string | null;
  defaults: Record<string, unknown> | null;
  packageManager: string;
  scripts: ScriptEntry[];
  updatedAt: number;
  stale?: boolean;
}

export interface ConnectionBannerState {
  status: StreamStatus;
  isRecovering: boolean;
  message: string | null;
}

export interface SyncSnapshotPayload {
  projects?: ProjectMetaInput[];
  statuses?: Array<ScriptEntry & { project?: string; dir?: string; labels?: string[] }>;
  updateInfo?: UpdateInfo;
}

export interface StatusEventPayload {
  scriptName?: string;
  project?: string;
  dir?: string;
  labels?: string[];
  statusInfo?: ScriptEntry & { project?: string; dir?: string; labels?: string[] };
}

export interface FavoritesEventPayload {
  project?: string;
  dir?: string;
  labels?: string[];
  favorites?: string[];
}

export interface ProjectScriptsApiResponse {
  dir?: string;
  labels?: string[];
  enabled?: boolean;
  hasConfigFile?: boolean;
  configPath?: string | null;
  defaults?: Record<string, unknown> | null;
  packageManager?: string | { name?: string } | null;
  scripts?: ScriptEntry[];
}

/**
 * Central reactive UI state store for Antigravity ScriptDeck injector.
 */
export class ScriptDeckState {
  activeProject: string | null = null;
  activeProjectKey: string | null = null;
  activeAnchorBtn: HTMLElement | null = null;
  isMenuOpen = false;
  isCommandDeckOpen = false;
  searchFilter = '';
  commandDeckSearch = '';

  readonly matcher = new ProjectMatcher();
  readonly projectTasksMap = new Map<string, TaskEntry[]>();
  readonly projectScriptsCache = new Map<string, CachedProjectScripts>();
  readonly projectScrollMap = new Map<string, number>();

  updateInfo: UpdateInfo | null = null;
  isUpdating = false;
  updateConfirmPending = false;
  updateError: string | null = null;

  streamStatus: StreamStatus = 'offline';
  isRecovering = false;
  recoveryMessage: string | null = null;

  setStreamState(patch: Partial<ConnectionBannerState> = {}): void {
    if (patch.status !== undefined) {
      this.streamStatus = patch.status;
      if (patch.status === 'reconnecting' || patch.status === 'offline') {
        this.markAllCachesStale();
      }
    }
    if (typeof patch.isRecovering === 'boolean') {
      this.isRecovering = patch.isRecovering;
    }
    if (patch.message !== undefined) {
      this.recoveryMessage = patch.message;
    }
  }

  getConnectionState(): ConnectionBannerState {
    return {
      status: this.streamStatus,
      isRecovering: this.isRecovering,
      message: this.recoveryMessage
    };
  }

  markAllCachesStale(): void {
    for (const cached of this.projectScriptsCache.values()) {
      cached.stale = true;
    }
  }

  isProjectCacheStale(projectRef: string | null | undefined): boolean {
    const cached = this.getCachedProjectScripts(projectRef);
    return Boolean(cached?.stale);
  }

  setUpdateInfo(info: UpdateInfo | null | undefined): void {
    this.updateInfo = info || null;
  }

  setUpdateState(patch: Partial<Pick<UpdateBannerState, 'isUpdating' | 'updateConfirmPending' | 'updateError'>> = {}): void {
    if (typeof patch.isUpdating === 'boolean') this.isUpdating = patch.isUpdating;
    if (typeof patch.updateConfirmPending === 'boolean') this.updateConfirmPending = patch.updateConfirmPending;
    if (patch.updateError !== undefined) this.updateError = patch.updateError;
  }

  getUpdateBannerState(): UpdateBannerState {
    return {
      updateInfo: this.updateInfo,
      isUpdating: this.isUpdating,
      updateConfirmPending: this.updateConfirmPending,
      updateError: this.updateError
    };
  }

  getCanonicalKey(ref: string | { project?: string; dir?: string; labels?: string[]; statusInfo?: { project?: string; dir?: string; labels?: string[] } } | null | undefined): string {
    return this.matcher.resolveCanonicalKey(ref);
  }

  getTasksForSidebarLabel(sidebarLabel: string | null | undefined): TaskEntry[] {
    if (!sidebarLabel) return [];
    this.matcher.registerSidebarLabel(sidebarLabel);
    const key = this.matcher.resolveKeyForSidebarLabel(sidebarLabel);
    return (key ? this.projectTasksMap.get(key) : undefined) || [];
  }

  getAllTasksFlat(): TaskEntry[] {
    const out: TaskEntry[] = [];
    for (const tasks of this.projectTasksMap.values()) {
      for (const t of tasks) out.push(t);
    }
    return out;
  }

  applySyncSnapshot(payload: SyncSnapshotPayload | null | undefined): void {
    if (!payload) return;
    if (Array.isArray(payload.projects)) {
      this.matcher.ingestProjects(payload.projects);
    }
    if (payload.updateInfo !== undefined) {
      this.updateInfo = payload.updateInfo;
    }

    const nextMap = new Map<string, TaskEntry[]>();
    const activeByKeyAndName = new Map<string, ScriptEntry & { project?: string; dir?: string; labels?: string[] }>();

    if (Array.isArray(payload.statuses)) {
      for (const s of payload.statuses) {
        if (!s || !s.name) continue;
        const key = this.matcher.resolveCanonicalKey(s);
        if (!key) continue;
        if (!nextMap.has(key)) nextMap.set(key, []);
        const displayProject = this.matcher.getDisplayLabel(key);
        const task: TaskEntry = { ...s, canonicalKey: key, displayProject };
        nextMap.get(key)?.push(task);
        activeByKeyAndName.set(`${key}::${s.name}`, s);
      }
    }

    this.projectTasksMap.clear();
    for (const [k, v] of nextMap.entries()) {
      this.projectTasksMap.set(k, v);
    }

    for (const [key, cached] of this.projectScriptsCache.entries()) {
      if (!Array.isArray(cached.scripts)) continue;
      for (const item of cached.scripts) {
        const live = activeByKeyAndName.get(`${key}::${item.name}`);
        if (live) {
          item.status = live.status || 'idle';
          item.pid = live.pid ?? null;
          item.startedAt = live.startedAt ?? null;
          item.durationMs = live.durationMs ?? null;
          item.exitCode = live.exitCode ?? null;
          item.prompt = live.prompt ?? null;
          item.ports = Array.isArray(live.ports) ? live.ports : [];
        } else {
          item.status = 'idle';
          item.pid = null;
          item.startedAt = null;
          item.durationMs = null;
          item.exitCode = null;
          item.prompt = null;
          item.ports = [];
        }
      }
    }
  }

  setProjectScripts(projectRef: string | null | undefined, data: ProjectScriptsApiResponse | null | undefined): string {
    const meta: ProjectMetaInput = {};
    if (data?.dir) meta.dir = data.dir;
    if (data?.labels) meta.labels = data.labels;
    if (projectRef) meta.label = projectRef;
    const key =
      this.matcher.registerProjectMeta(meta) ||
      this.matcher.resolveCanonicalKey(projectRef);

    if (!key) return '';

    const pkgManager = typeof data?.packageManager === 'string'
      ? data.packageManager
      : (data?.packageManager?.name || 'npm');

    const cachedEntry: CachedProjectScripts = {
      projectLabel: projectRef || this.matcher.getDisplayLabel(key),
      enabled: data?.enabled !== false,
      hasConfigFile: Boolean(data?.hasConfigFile),
      configPath: data?.configPath || null,
      defaults: data?.defaults || null,
      packageManager: pkgManager,
      scripts: Array.isArray(data?.scripts) ? data.scripts : [],
      updatedAt: Date.now(),
      stale: false
    };
    if (data?.dir) cachedEntry.dir = data.dir;
    if (data?.labels) cachedEntry.labels = data.labels;

    this.projectScriptsCache.set(key, cachedEntry);

    const activeTasks: TaskEntry[] = [];
    for (const s of cachedEntry.scripts) {
      if (s.status && s.status !== 'idle') {
        activeTasks.push({
          ...s,
          canonicalKey: key,
          displayProject: this.matcher.getDisplayLabel(key)
        });
      }
    }
    this.projectTasksMap.set(key, activeTasks);
    return key;
  }

  getCachedProjectScripts(projectRef: string | null | undefined): CachedProjectScripts | null {
    const key = this.matcher.resolveCanonicalKey(projectRef);
    return (key ? this.projectScriptsCache.get(key) : undefined) || null;
  }

  applyStatusEvent(data: StatusEventPayload | null | undefined): void {
    const info = data?.statusInfo;
    const scriptName = data?.scriptName || info?.name;
    const key = this.matcher.resolveCanonicalKey(data);
    if (!key || !scriptName) return;

    const existingList = this.projectTasksMap.get(key) || [];
    const displayProject = this.matcher.getDisplayLabel(key);
    const nextList = existingList.filter((t) => t.name !== scriptName);

    if (info && info.status && info.status !== 'idle') {
      nextList.push({
        ...info,
        name: scriptName,
        canonicalKey: key,
        displayProject
      });
    }
    this.projectTasksMap.set(key, nextList);

    const cached = this.projectScriptsCache.get(key);
    if (cached && Array.isArray(cached.scripts)) {
      const target = cached.scripts.find((s) => s.name === scriptName);
      if (target) {
        target.status = info?.status || 'idle';
        target.pid = info?.pid ?? null;
        target.startedAt = info?.startedAt ?? null;
        target.durationMs = info?.durationMs ?? null;
        target.exitCode = info?.exitCode ?? null;
        target.prompt = info?.prompt ?? null;
        target.ports = Array.isArray(info?.ports) ? info.ports : [];
      }
    }
  }

  applyFavoritesEvent(data: FavoritesEventPayload | null | undefined): void {
    const key = this.matcher.resolveCanonicalKey(data);
    if (!key || !Array.isArray(data?.favorites)) return;
    const cached = this.projectScriptsCache.get(key);
    if (!cached || !Array.isArray(cached.scripts)) return;

    const favSet = new Set(data.favorites);
    for (const s of cached.scripts) {
      s.isFavorite = favSet.has(s.name);
    }
  }
}
