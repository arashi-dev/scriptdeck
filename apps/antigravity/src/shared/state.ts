import type { ExposedEndpoint } from '@scriptdeck/shared';
import { ProjectMatcher, type ProjectMetaInput } from './project-matcher.ts';
import type { UpdateBannerState, UpdateInfo } from './update-banner.ts';
import { readPref, writePref } from './storage.ts';

export type StreamStatus = 'connected' | 'reconnecting' | 'offline';
export type DrawerMode = 'split' | 'collapsed' | 'maximized';

export const SPLIT_RATIO_MIN = 0.22;
export const SPLIT_RATIO_MAX = 0.78;
export const DEFAULT_SPLIT_RATIO = 0.44;
export const PREF_SPLIT_RATIO_KEY = 'scriptdeck.splitRatio';
export const PREF_LOG_WRAP_KEY = 'scriptdeck.logWrap';

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_SPLIT_RATIO;
  return Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, ratio));
}

export interface ScriptEntry {
  name: string;
  command?: string;
  rawCommand?: string;
  runner?: string;
  status?: string;
  allowed?: boolean;
  isFavorite?: boolean;
  pid?: number | null;
  startedAt?: number | null;
  durationMs?: number | null;
  exitCode?: number | null;
  prompt?: string | null;
  description?: string | null;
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

export interface LastActiveProjectMeta {
  dir: string;
  labels?: string[];
  updatedAt?: number;
}

export type PinnedProjectSource = 'host' | 'daemon' | null;

export interface SyncSnapshotPayload {
  projects?: ProjectMetaInput[];
  lastActiveProject?: LastActiveProjectMeta | null;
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

export interface LogLineEntry {
  stream?: 'stdout' | 'stderr' | 'stdin' | 'system';
  text: string;
  ts?: number;
}

export interface LogTabState {
  id: string;
  scriptName: string;
  project: string;
  canonicalKey: string;
  lines: LogLineEntry[];
  followScroll: boolean;
  version: number;
}

const MAX_LOG_LINES_PER_TAB = 1500;

export function getLogTabId(scriptName: string, canonicalKey: string): string {
  return `${canonicalKey}::${scriptName}`;
}

/**
 * Shared reactive UI state across Antigravity Sidecar Web UI and MCP App views.
 */
export class ScriptDeckState {
  activeProject: string | null = null;
  activeProjectKey: string | null = null;
  pinnedProjectKey: string | null = null;
  pinnedProjectSource: PinnedProjectSource = null;
  hasResolvedInitialProject = false;
  initialHostProjectRef: string | null = null;
  lastActiveProject: LastActiveProjectMeta | null = null;
  searchFilter = '';
  isLoadingScripts = false;

  drawerMode: DrawerMode = 'split';
  splitRatio = clampSplitRatio(parseFloat(readPref(PREF_SPLIT_RATIO_KEY, String(DEFAULT_SPLIT_RATIO))));
  logWrap = readPref(PREF_LOG_WRAP_KEY, '1') !== '0';
  logSearch = '';
  workspaceMenuOpen = false;
  workspaceSearch = '';
  activeTasksMenuOpen = false;
  selectedScriptName: string | null = null;
  readonly pendingActions = new Set<string>();

  readonly matcher = new ProjectMatcher();
  readonly projectTasksMap = new Map<string, TaskEntry[]>();
  readonly projectScriptsCache = new Map<string, CachedProjectScripts>();
  readonly projectScrollMap = new Map<string, number>();

  readonly logTabs = new Map<string, LogTabState>();
  activeLogTabId: string | null = null;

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

  getOrderedProjects(): ReturnType<ProjectMatcher['getProjects']> {
    const projects = this.matcher.getProjects();
    if (!this.pinnedProjectKey) return projects;
    const pinnedIdx = projects.findIndex((p) => p.key === this.pinnedProjectKey);
    if (pinnedIdx <= 0) return projects;
    const pinned = projects[pinnedIdx];
    if (!pinned) return projects;
    return [pinned, ...projects.slice(0, pinnedIdx), ...projects.slice(pinnedIdx + 1)];
  }

  getCanonicalKey(
    ref:
      | string
      | { project?: string; dir?: string; labels?: string[]; statusInfo?: { project?: string; dir?: string; labels?: string[] } }
      | null
      | undefined
  ): string {
    return this.matcher.resolveCanonicalKey(ref);
  }

  getTasksForProject(projectRef: string | null | undefined): TaskEntry[] {
    if (!projectRef) return [];
    const key = this.matcher.resolveKeyForProjectLabel(projectRef);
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
    if (payload.lastActiveProject !== undefined) {
      this.lastActiveProject = payload.lastActiveProject;
      if (payload.lastActiveProject?.dir) {
        const meta: ProjectMetaInput = { dir: payload.lastActiveProject.dir };
        if (Array.isArray(payload.lastActiveProject.labels)) {
          meta.labels = payload.lastActiveProject.labels;
        }
        this.matcher.registerProjectMeta(meta);
      }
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

    const pkgManager =
      typeof data?.packageManager === 'string'
        ? data.packageManager
        : data?.packageManager?.name || 'npm';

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

  setDrawerMode(mode: DrawerMode): void {
    this.drawerMode = mode;
  }

  setSplitRatio(ratio: number): number {
    this.splitRatio = clampSplitRatio(ratio);
    writePref(PREF_SPLIT_RATIO_KEY, String(Number(this.splitRatio.toFixed(3))));
    return this.splitRatio;
  }

  toggleLogWrap(): boolean {
    this.logWrap = !this.logWrap;
    writePref(PREF_LOG_WRAP_KEY, this.logWrap ? '1' : '0');
    return this.logWrap;
  }

  setPendingAction(canonicalKey: string, scriptName: string, action: string, pending: boolean): void {
    const key = `${canonicalKey}::${scriptName}::${action}`;
    if (pending) this.pendingActions.add(key);
    else this.pendingActions.delete(key);
  }

  isActionPending(canonicalKey: string, scriptName: string, action: string): boolean {
    return this.pendingActions.has(`${canonicalKey}::${scriptName}::${action}`);
  }

  isScriptBusy(canonicalKey: string, scriptName: string): boolean {
    const prefix = `${canonicalKey}::${scriptName}::`;
    for (const k of this.pendingActions) {
      if (k.startsWith(prefix)) return true;
    }
    return false;
  }

  getAttentionTasks(): TaskEntry[] {
    const rank = (status?: string): number => {
      if (status === 'failed') return 0;
      if (status === 'needs_interaction') return 1;
      if (status === 'running') return 2;
      return 3;
    };
    return this.getAllTasksFlat()
      .filter((t) => t.status === 'failed' || t.status === 'needs_interaction' || t.status === 'running')
      .sort((a, b) => {
        const ra = rank(a.status);
        const rb = rank(b.status);
        if (ra !== rb) return ra - rb;
        const projCmp = (a.displayProject || '').localeCompare(b.displayProject || '', undefined, { sensitivity: 'base' });
        if (projCmp !== 0) return projCmp;
        return (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' });
      });
  }

  getBackgroundAttentionSeverity(activeCanonicalKey: string | null | undefined): 'error' | 'interaction' | null {
    let hasInteraction = false;
    for (const [key, tasks] of this.projectTasksMap.entries()) {
      if (activeCanonicalKey && key === activeCanonicalKey) continue;
      for (const t of tasks) {
        if (t.status === 'failed') return 'error';
        if (t.status === 'needs_interaction') hasInteraction = true;
      }
    }
    return hasInteraction ? 'interaction' : null;
  }

  openOrFocusLogTab(scriptName: string, project: string, initialLines?: LogLineEntry[]): LogTabState {
    const canonicalKey = this.getCanonicalKey(project);
    const id = getLogTabId(scriptName, canonicalKey);
    let tab = this.logTabs.get(id);
    if (!tab) {
      tab = {
        id,
        scriptName,
        project,
        canonicalKey,
        lines: [],
        followScroll: true,
        version: 1
      };
      this.logTabs.set(id, tab);
    }
    if (Array.isArray(initialLines)) {
      tab.lines = initialLines.slice(-MAX_LOG_LINES_PER_TAB);
      tab.version += 1;
    }
    this.activeLogTabId = id;
    if (this.drawerMode === 'collapsed') {
      this.drawerMode = 'split';
    }
    return tab;
  }

  clearLogTab(id: string): void {
    const tab = this.logTabs.get(id);
    if (!tab) return;
    tab.lines = [];
    tab.version += 1;
    tab.followScroll = true;
  }

  appendLogEntry(
    scriptName: string,
    projectRef: { project?: string; dir?: string; labels?: string[] } | string | null | undefined,
    entry: LogLineEntry
  ): boolean {
    const canonicalKey = this.getCanonicalKey(projectRef);
    const id = getLogTabId(scriptName, canonicalKey);
    const tab = this.logTabs.get(id);
    if (!tab) return false;
    tab.lines.push(entry);
    if (tab.lines.length > MAX_LOG_LINES_PER_TAB) {
      tab.lines.splice(0, tab.lines.length - MAX_LOG_LINES_PER_TAB);
      tab.version += 1;
    }
    return true;
  }

  closeLogTab(id: string): void {
    this.logTabs.delete(id);
    if (this.activeLogTabId === id) {
      const remaining = Array.from(this.logTabs.keys());
      this.activeLogTabId = remaining.length > 0 ? remaining[remaining.length - 1] || null : null;
    }
  }

  getActiveLogTab(): LogTabState | null {
    return this.activeLogTabId ? this.logTabs.get(this.activeLogTabId) || null : null;
  }

  findScriptInProject(canonicalKey: string, scriptName: string): ScriptEntry | null {
    const cached = this.projectScriptsCache.get(canonicalKey);
    const fromCache = cached?.scripts.find((s) => s.name === scriptName);
    if (fromCache) return fromCache;
    const tasks = this.projectTasksMap.get(canonicalKey) || [];
    return tasks.find((t) => t.name === scriptName) || null;
  }
}
