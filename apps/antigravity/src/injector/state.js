import { ProjectMatcher } from './project-matcher.js';

export class ScriptDeckState {
  constructor(matcher = new ProjectMatcher()) {
    this.matcher = matcher;
    this.projectTasksMap = new Map(); // canonicalKey -> Map<scriptName, taskInfo>
    this.projectScriptsCache = new Map(); // canonicalKey -> { scripts, packageManager, dir, projectLabel, updatedAt }
    this.projectScrollMap = new Map(); // canonicalKey -> scrollTop

    this.activeProject = null; // raw sidebar projectLabel or identifier for open popover
    this.activeProjectKey = null; // canonicalKey for open popover
    this.activeAnchorBtn = null;
    this.isMenuOpen = false;
    this.isCommandDeckOpen = false;
    this.searchFilter = '';
    this.commandDeckSearch = '';

    this.updateInfo = null;
    this.isUpdating = false;
    this.updateConfirmPending = false;
    this.updateError = null;
  }

  setUpdateInfo(info) {
    this.updateInfo = info || null;
    if (!this.updateInfo?.updateAvailable) {
      this.updateConfirmPending = false;
    }
  }

  setUpdateState({ isUpdating, updateConfirmPending, updateError } = {}) {
    if (typeof isUpdating === 'boolean') this.isUpdating = isUpdating;
    if (typeof updateConfirmPending === 'boolean') this.updateConfirmPending = updateConfirmPending;
    if (updateError !== undefined) this.updateError = updateError;
  }

  getUpdateBannerState() {
    return {
      updateInfo: this.updateInfo,
      isUpdating: this.isUpdating,
      updateConfirmPending: this.updateConfirmPending,
      updateError: this.updateError
    };
  }

  getCanonicalKey(projectLabelOrMeta) {
    if (!projectLabelOrMeta) return '__default__';
    if (typeof projectLabelOrMeta === 'string') {
      return this.matcher.resolveKeyForSidebarLabel(projectLabelOrMeta);
    }
    return this.matcher.resolveCanonicalKey(projectLabelOrMeta);
  }

  getTasksForSidebarLabel(sidebarLabel) {
    const key = this.matcher.resolveKeyForSidebarLabel(sidebarLabel);
    const map = this.projectTasksMap.get(key);
    return map ? Array.from(map.values()) : [];
  }

  getAllTasksFlat() {
    const all = [];
    for (const [key, map] of this.projectTasksMap.entries()) {
      const displayLabel = this.matcher.getDisplayLabel(key);
      for (const task of map.values()) {
        all.push({
          ...task,
          canonicalKey: key,
          displayProject: displayLabel
        });
      }
    }
    return all;
  }

  /**
   * Reconciles full state from WS `sync` or `/api/ps` + `/api/projects`.
   */
  applySyncSnapshot({ projects = null, statuses = [], updateInfo = undefined } = {}) {
    if (updateInfo !== undefined) {
      this.setUpdateInfo(updateInfo);
    }
    if (Array.isArray(projects)) {
      this.matcher.ingestProjects(projects);
    }

    // Reconcile active/tracked task map from daemon truth
    const nextTasksMap = new Map();
    const touchedKeys = new Set();

    for (const info of statuses || []) {
      if (!info || !info.name) continue;
      const key = this.matcher.resolveCanonicalKey({
        project: info.project,
        dir: info.dir,
        labels: info.labels
      });
      touchedKeys.add(key);
      if (!nextTasksMap.has(key)) {
        nextTasksMap.set(key, new Map());
      }
      nextTasksMap.get(key).set(info.name, {
        ...info,
        canonicalKey: key
      });
    }

    this.projectTasksMap.clear();
    for (const [k, m] of nextTasksMap.entries()) {
      this.projectTasksMap.set(k, m);
    }

    // Reconcile cached script lists so previously cached projects reflect daemon status
    for (const [cacheKey, cached] of this.projectScriptsCache.entries()) {
      const liveMap = this.projectTasksMap.get(cacheKey);
      for (const script of cached.scripts || []) {
        const live = liveMap?.get(script.name);
        if (live) {
          script.status = live.status;
          script.startedAt = live.startedAt ?? null;
          script.endedAt = live.endedAt ?? null;
          script.durationMs = live.durationMs ?? null;
          script.exitCode = live.exitCode ?? null;
          script.prompt = live.prompt ?? null;
          script.pid = live.pid ?? null;
        } else if (script.status !== 'idle') {
          script.status = 'idle';
          script.startedAt = null;
          script.endedAt = null;
          script.durationMs = null;
          script.exitCode = null;
          script.prompt = null;
          script.pid = null;
        }
      }
    }
  }

  /**
   * Updates cached scripts and task map from a `GET /api/scripts` payload.
   */
  setProjectScripts(projectLabel, apiResponse) {
    const key = this.matcher.resolveCanonicalKey({
      project: projectLabel,
      dir: apiResponse?.dir || null,
      labels: apiResponse?.labels || null
    });
    if (projectLabel) {
      this.matcher.registerSidebarLabel(projectLabel);
    }

    const scripts = Array.isArray(apiResponse?.scripts) ? apiResponse.scripts : [];
    const pm = apiResponse?.packageManager?.name || apiResponse?.packageManager || 'npm';

    this.projectScriptsCache.set(key, {
      scripts,
      packageManager: pm,
      dir: apiResponse?.dir || null,
      projectLabel: projectLabel || this.matcher.getDisplayLabel(key),
      enabled: apiResponse?.enabled !== false,
      hasConfigFile: Boolean(apiResponse?.hasConfigFile),
      configPath: apiResponse?.configPath || null,
      defaults: apiResponse?.defaults || null,
      updatedAt: Date.now()
    });

    if (!this.projectTasksMap.has(key)) {
      this.projectTasksMap.set(key, new Map());
    }
    const taskMap = this.projectTasksMap.get(key);
    taskMap.clear();
    for (const s of scripts) {
      if (s && s.name && s.status && s.status !== 'idle') {
        taskMap.set(s.name, {
          name: s.name,
          project: projectLabel || apiResponse?.project || null,
          dir: apiResponse?.dir || null,
          labels: apiResponse?.labels || [],
          ...s
        });
      }
    }

    return key;
  }

  getCachedProjectScripts(projectLabel) {
    const key = this.matcher.resolveKeyForSidebarLabel(projectLabel);
    return this.projectScriptsCache.get(key) || null;
  }

  /**
   * Applies an incoming WS `status` broadcast across task map and cached script lists.
   */
  applyStatusEvent(data) {
    if (!data || !data.scriptName) return null;
    const key = this.matcher.resolveCanonicalKey({
      project: data.project,
      dir: data.dir || data.statusInfo?.dir,
      labels: data.labels || data.statusInfo?.labels
    });

    if (!this.projectTasksMap.has(key)) {
      this.projectTasksMap.set(key, new Map());
    }
    const taskMap = this.projectTasksMap.get(key);
    const info = data.statusInfo || {};

    if (info.status === 'idle') {
      taskMap.delete(data.scriptName);
    } else {
      taskMap.set(data.scriptName, {
        name: data.scriptName,
        project: data.project,
        dir: data.dir || info.dir || null,
        labels: data.labels || info.labels || [],
        ...info
      });
    }

    const cached = this.projectScriptsCache.get(key);
    if (cached && Array.isArray(cached.scripts)) {
      const item = cached.scripts.find((s) => s.name === data.scriptName);
      if (item) {
        item.status = info.status ?? item.status;
        item.startedAt = info.startedAt !== undefined ? info.startedAt : item.startedAt;
        item.endedAt = info.endedAt !== undefined ? info.endedAt : item.endedAt;
        item.durationMs = info.durationMs !== undefined ? info.durationMs : item.durationMs;
        item.exitCode = info.exitCode !== undefined ? info.exitCode : item.exitCode;
        item.prompt = info.prompt !== undefined ? info.prompt : (info.status === 'running' || info.status === 'idle' ? null : item.prompt);
      }
    }

    return key;
  }

  /**
   * Applies an incoming WS `favorites_changed` broadcast to cached scripts.
   */
  applyFavoritesEvent(data) {
    if (!data) return null;
    const key = this.matcher.resolveCanonicalKey({
      project: data.project,
      dir: data.dir,
      labels: data.labels
    });

    const cached = this.projectScriptsCache.get(key);
    if (cached && Array.isArray(cached.scripts)) {
      if (Array.isArray(data.favorites)) {
        const favSet = new Set(data.favorites);
        for (const s of cached.scripts) {
          s.isFavorite = favSet.has(s.name);
        }
      } else if (data.scriptName && typeof data.isFavorite === 'boolean') {
        const item = cached.scripts.find((s) => s.name === data.scriptName);
        if (item) item.isFavorite = data.isFavorite;
      }
    }
    return key;
  }
}
