import { WS_EVENT_TYPES, isActiveScriptStatus } from '@scriptdeck/shared';
import { getInjectorStyles } from './styles.ts';
import {
  ScriptDeckState,
  type FavoritesEventPayload,
  type StatusEventPayload,
  type SyncSnapshotPayload
} from './state.ts';
import { AntigravityDaemonClient } from './daemon-client.ts';
import {
  toggleFavorite as toggleLocalFavorite,
  migrateAllLegacyFavorites
} from './favorites.ts';
import { mountTriggerButtons } from './button-mount.ts';
import {
  deriveProjectStatusSummary,
  mountProjectIndicators,
  getOrCreateStatusPopover
} from './project-indicator.ts';
import {
  computePopoverPlacement,
  renderPopover,
  renderPopoverStateMessage
} from './menu-popover.ts';
import {
  deriveGlobalDeckSummary,
  mountSidebarStatusPill,
  renderCommandDeckOverlay
} from './command-deck.ts';
import { TerminalLauncher } from './terminal-launcher.ts';
import type { ApiError } from './daemon-client.ts';
import type { UpdateInfo } from './update-banner.ts';

(function () {
  // Tear down any previous hot-reloaded injector instance cleanly
  if (typeof window.__AGY_SCRIPTS_CLEANUP__ === 'function') {
    try { window.__AGY_SCRIPTS_CLEANUP__(); } catch {}
  }
  if (window.__AGY_SCRIPTS_OBSERVER__) {
    try { window.__AGY_SCRIPTS_OBSERVER__.disconnect(); } catch {}
  }
  if (window.__AGY_SCRIPTS_WS__) {
    try { window.__AGY_SCRIPTS_WS__.close(); } catch {}
  }
  if (window.__AGY_SCRIPTS_TAB_MGR__) {
    try { window.__AGY_SCRIPTS_TAB_MGR__.destroy(); } catch {}
  }
  document.querySelectorAll('.agy-scripts-trigger-btn, #agy-scripts-trigger-btn').forEach((b) => b.remove());
  document.querySelectorAll('.agy-script-tab').forEach((t) => t.remove());
  document.getElementById('agy-sidepanel-logs-host')?.remove();
  document.getElementById('agy-log-drawer')?.remove();
  document.getElementById('agy-scripts-popover')?.remove();
  document.getElementById('agy-project-status-popover')?.remove();
  document.getElementById('agy-global-deck-pill')?.remove();
  document.getElementById('agy-command-deck-overlay')?.remove();
  document.getElementById('agy-scriptdeck-toast')?.remove();
  document.querySelectorAll('.agy-project-task-badge').forEach((b) => b.remove());

  window.__AGY_SCRIPTS_LOADED__ = true;

  const state = new ScriptDeckState();
  const daemonClient = new AntigravityDaemonClient();

  let popoverSelectedIndex = -1;
  let deckSelectedIndex = 0;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let mountRafHandle: number | null = null;
  let mountTimeoutHandle: ReturnType<typeof setTimeout> | null = null;
  let popoverRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
  let popoverRecoveryDelayMs = 1000;
  let legacyMigrated = false;
  const projectFetchSeq = new Map<string, number>();

  // 1. Inject Styles
  function injectStyles(): void {
    let style = document.getElementById('agy-script-menu-styles');
    if (!style) {
      style = document.createElement('style');
      style.id = 'agy-script-menu-styles';
      document.head.appendChild(style);
    }
    style.textContent = getInjectorStyles();
  }

  // 2. Non-blocking Toast Feedback
  function showToast(message: string, isError = false, durationMs = 4500): void {
    let toast = document.getElementById('agy-scriptdeck-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'agy-scriptdeck-toast';
      document.body.appendChild(toast);
    }
    toast.className = isError ? 'error' : '';
    toast.innerHTML = `
      <span style="flex:1; word-break:break-word;"></span>
      <button class="agy-btn-action" type="button" style="padding:2px 6px;">✕</button>
    `;
    const span = toast.querySelector('span');
    if (span) span.textContent = message;
    const btn = toast.querySelector('button');
    if (btn) {
      btn.onclick = () => {
        if (toast) toast.style.display = 'none';
      };
    }
    toast.style.display = 'flex';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toast) toast.style.display = 'none';
    }, durationMs);
  }

  // 3. Terminal Launcher
  const terminalLauncher = new TerminalLauncher({
    onError: ({ command, reason }) => {
      showToast(`${reason}. Run manually: ${command}`, true, 6500);
    }
  });
  window.__AGY_SCRIPTS_TERMINAL_LAUNCHER__ = terminalLauncher;

  // 4. DOM Surface Synchronizers
  function ensurePopoverExists(): HTMLElement {
    let popover = document.getElementById('agy-scripts-popover');
    if (!popover) {
      popover = document.createElement('div');
      popover.id = 'agy-scripts-popover';
      popover.style.display = 'none';
      document.body.appendChild(popover);
    }
    return popover;
  }

  function ensureCommandDeckOverlayExists(): HTMLElement {
    let overlay = document.getElementById('agy-command-deck-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'agy-command-deck-overlay';
      overlay.style.display = 'none';
      document.body.appendChild(overlay);
    }
    return overlay;
  }

  function saveCurrentPopoverScroll(): void {
    const popover = document.getElementById('agy-scripts-popover');
    const listEl = popover?.querySelector<HTMLElement>('.agy-script-list');
    if (listEl && state.activeProjectKey) {
      state.projectScrollMap.set(state.activeProjectKey, listEl.scrollTop);
    }
  }

  function clearPopoverRecoveryTimer(): void {
    if (popoverRecoveryTimer) {
      clearTimeout(popoverRecoveryTimer);
      popoverRecoveryTimer = null;
    }
  }

  function schedulePopoverRecovery(): void {
    if (!state.isMenuOpen || !state.activeProject) return;
    if (popoverRecoveryTimer) return;
    const targetProject = state.activeProject;
    const delay = popoverRecoveryDelayMs;
    popoverRecoveryDelayMs = Math.min(Math.round(popoverRecoveryDelayMs * 1.6), 10000);
    popoverRecoveryTimer = setTimeout(() => {
      popoverRecoveryTimer = null;
      if (!state.isMenuOpen || state.activeProject !== targetProject) return;
      daemonClient.forceReconnectOrProbe();
      const hasCached = Boolean(state.getCachedProjectScripts(targetProject));
      if (!hasCached || state.streamStatus !== 'connected' || state.isProjectCacheStale(targetProject)) {
        void fetchScriptsAndRender(targetProject, { silentIfCached: hasCached });
      }
    }, delay);
  }

  function closePopoverMenu(): void {
    clearPopoverRecoveryTimer();
    popoverRecoveryDelayMs = 1000;
    saveCurrentPopoverScroll();
    state.isMenuOpen = false;
    state.activeAnchorBtn = null;
    const popover = document.getElementById('agy-scripts-popover');
    if (popover) popover.style.display = 'none';
  }

  function renderActivePopover({ focusSearch = false, restoreScroll = false }: { focusSearch?: boolean; restoreScroll?: boolean } = {}): void {
    if (!state.isMenuOpen) return;
    const popover = ensurePopoverExists();
    const cached = state.getCachedProjectScripts(state.activeProject);
    if (!cached) return;

    renderPopover(popover, {
      scripts: cached.scripts,
      packageManager: cached.packageManager,
      project: state.activeProject,
      projectEnabled: cached.enabled !== false,
      searchQuery: state.searchFilter,
      selectedIndex: popoverSelectedIndex,
      focusSearch,
      onRun: (name, proj) => { void runScript(name, proj); },
      onStop: (name, proj) => { void stopScript(name, proj); },
      onRestart: (name, proj) => { void restartScript(name, proj); },
      onReset: (name, proj) => { void resetScript(name, proj); },
      onStopAll: (proj) => { void stopAllScripts(proj); },
      onSendInput: (name, input, proj) => { void sendScriptInput(name, input, proj); },
      onOpenLogs: (name, proj) => { void openTerminal(name, proj); },
      onToggleFavorite: (name, proj, evt) => { void toggleFavorite(name, proj, evt); },
      onSearchChange: (q) => {
        state.searchFilter = q;
        popoverSelectedIndex = 0;
        renderActivePopover();
      },
      onSelectionChange: (idx) => {
        popoverSelectedIndex = idx;
        renderActivePopover();
      },
      updateBannerState: state.getUpdateBannerState(),
      connectionState: state.getConnectionState(),
      globalActiveCount: state.getAllTasksFlat().filter((t) => isActiveScriptStatus(t.status)).length,
      onUpdateAction: (action) => handleUpdateAction(action),
      onClose: closePopoverMenu
    });

    const listEl = popover.querySelector<HTMLElement>('.agy-script-list');
    if (listEl) {
      if (!listEl.__scrollTrackBound__) {
        listEl.__scrollTrackBound__ = true;
        listEl.addEventListener('scroll', () => {
          if (state.activeProjectKey) {
            state.projectScrollMap.set(state.activeProjectKey, listEl.scrollTop);
          }
        }, { passive: true });
      }
      if (restoreScroll && state.activeProjectKey) {
        const saved = state.projectScrollMap.get(state.activeProjectKey) || 0;
        if (saved > 0) listEl.scrollTop = saved;
      }
    }
  }

  function renderCommandDeck({ focusSearch = false }: { focusSearch?: boolean } = {}): void {
    if (!state.isCommandDeckOpen) return;
    const overlay = ensureCommandDeckOverlayExists();
    renderCommandDeckOverlay(overlay, {
      state,
      searchQuery: state.commandDeckSearch,
      selectedIndex: deckSelectedIndex,
      focusSearch,
      onRun: (name, proj) => { void runScript(name, proj); },
      onStop: (name, proj) => { void stopScript(name, proj); },
      onRestart: (name, proj) => { void restartScript(name, proj); },
      onReset: (name, proj) => { void resetScript(name, proj); },
      onStopAll: () => { void stopAllScripts(null); },
      onOpenLogs: (name, proj) => { void openTerminal(name, proj); },
      onSearchChange: (q) => {
        state.commandDeckSearch = q;
        deckSelectedIndex = 0;
        renderCommandDeck();
      },
      onSelectionChange: (idx) => {
        deckSelectedIndex = idx;
        renderCommandDeck();
      },
      onUpdateAction: (action) => handleUpdateAction(action),
      onClose: closeCommandDeck
    });
  }

  function openCommandDeck(): void {
    closePopoverMenu();
    state.isCommandDeckOpen = true;
    state.commandDeckSearch = '';
    deckSelectedIndex = 0;
    const overlay = ensureCommandDeckOverlayExists();
    overlay.style.display = 'flex';
    renderCommandDeck({ focusSearch: true });
    void warmAllProjectCaches();
  }

  function closeCommandDeck(): void {
    state.isCommandDeckOpen = false;
    const overlay = document.getElementById('agy-command-deck-overlay');
    if (overlay) overlay.style.display = 'none';
  }

  function toggleCommandDeck(): void {
    if (state.isCommandDeckOpen) closeCommandDeck();
    else openCommandDeck();
  }

  function syncSidebarUi(): void {
    mountTriggerButtons((btn, projLabel) => { void togglePopoverMenu(btn, projLabel); });

    document.querySelectorAll('[data-testid="project-header"]').forEach((header) => {
      const label =
        header.getAttribute('data-project-label') ||
        header.querySelector('span.truncate')?.textContent?.trim() ||
        '';
      if (label) state.matcher.registerSidebarLabel(label);
    });

    getOrCreateStatusPopover(document, handleBadgeAction);
    mountProjectIndicators((label) => state.getTasksForSidebarLabel(label), {
      document,
      onBadgeClick: handleBadgeClick,
      onBadgeAction: handleBadgeAction
    });

    const summary = deriveGlobalDeckSummary(state.getAllTasksFlat());
    mountSidebarStatusPill(document, summary, toggleCommandDeck, state.getUpdateBannerState());
  }

  function scheduleSidebarMount(): void {
    if (mountRafHandle !== null || mountTimeoutHandle !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      mountRafHandle = requestAnimationFrame(() => {
        mountRafHandle = null;
        syncSidebarUi();
      });
    } else {
      mountTimeoutHandle = setTimeout(() => {
        mountTimeoutHandle = null;
        syncSidebarUi();
      }, 16);
    }
  }

  function handleBadgeClick(projectLabel: string, badgeEl: HTMLElement): void {
    const header = badgeEl?.closest?.('[data-testid="project-header"]');
    const root = header?.closest?.('.group\\/header') || header?.closest?.('[class*="group/header"]');
    const triggerBtn = root?.querySelector<HTMLElement>('.agy-scripts-trigger-btn') || badgeEl;
    void togglePopoverMenu(triggerBtn, projectLabel);
  }

  function handleBadgeAction(action: string, scriptName: string, projectLabel: string): void {
    if (!scriptName) return;
    if (action === 'stop') void stopScript(scriptName, projectLabel);
    else if (action === 'restart') void restartScript(scriptName, projectLabel);
    else if (action === 'reset') void resetScript(scriptName, projectLabel);
    else if (action === 'attach') void openTerminal(scriptName, projectLabel);
  }

  async function togglePopoverMenu(
    anchorBtn: HTMLElement,
    project: string,
    { forceOpen = false }: { forceOpen?: boolean } = {}
  ): Promise<void> {
    const popover = ensurePopoverExists();

    if (!forceOpen && state.isMenuOpen && state.activeAnchorBtn === anchorBtn) {
      closePopoverMenu();
      return;
    }

    if (state.isMenuOpen) {
      saveCurrentPopoverScroll();
    }

    closeCommandDeck();

    state.activeAnchorBtn = anchorBtn;
    state.activeProject = project;
    state.activeProjectKey = state.matcher.resolveKeyForSidebarLabel(project);
    state.isMenuOpen = true;
    state.searchFilter = '';
    popoverSelectedIndex = -1;

    const rect = anchorBtn.getBoundingClientRect();
    const placement = computePopoverPlacement(rect);
    popover.style.top = placement.top;
    popover.style.bottom = placement.bottom;
    popover.style.left = placement.left;
    popover.style.maxHeight = placement.maxHeight;
    popover.style.display = 'flex';

    const cached = state.getCachedProjectScripts(project);
    if (cached) {
      renderActivePopover({ focusSearch: true, restoreScroll: true });
      void fetchScriptsAndRender(project, { silentIfCached: true });
    } else {
      renderPopoverStateMessage(popover, {
        project,
        message: 'Loading scripts...',
        isLoading: true
      });
      void fetchScriptsAndRender(project, { focusSearch: true });
    }
  }

  async function fetchScriptsAndRender(
    targetProject: string | null = state.activeProject,
    { silentIfCached = false, focusSearch = false }: { silentIfCached?: boolean; focusSearch?: boolean } = {}
  ): Promise<void> {
    const popover = ensurePopoverExists();
    const seqKey = state.getCanonicalKey(targetProject) || targetProject || '__default__';
    const seq = (projectFetchSeq.get(seqKey) || 0) + 1;
    projectFetchSeq.set(seqKey, seq);

    try {
      const data = await daemonClient.getScripts(targetProject, {
        recoverDaemon: true,
        onStarting: (msg) => {
          if (projectFetchSeq.get(seqKey) !== seq) return;
          state.setStreamState({ isRecovering: true, message: msg });
          if (state.isMenuOpen && state.activeProject === targetProject) {
            if (state.getCachedProjectScripts(targetProject)) {
              renderActivePopover();
            } else if (!silentIfCached) {
              renderPopoverStateMessage(popover, {
                project: targetProject,
                message: msg,
                isLoading: true
              });
            }
          }
        }
      });

      if (projectFetchSeq.get(seqKey) !== seq) return;

      const wasMessageMode = popover.__mode__ === 'message';
      const resolvedKey = state.setProjectScripts(targetProject, data);
      if (state.activeProject === targetProject) {
        state.activeProjectKey = resolvedKey;
      }

      const streamConnected = daemonClient.getStreamStatus() === 'connected';
      state.setStreamState({
        isRecovering: false,
        message: streamConnected ? null : 'Reconnecting to daemon...'
      });
      popoverRecoveryDelayMs = 1000;
      clearPopoverRecoveryTimer();

      if (!legacyMigrated) {
        legacyMigrated = true;
        void migrateAllLegacyFavorites(daemonClient.getApiBase());
      }

      scheduleSidebarMount();
      if (state.isMenuOpen && state.activeProject === targetProject) {
        renderActivePopover({
          focusSearch: focusSearch || wasMessageMode,
          restoreScroll: !silentIfCached && !wasMessageMode
        });
        if (!streamConnected) {
          schedulePopoverRecovery();
        }
      }
      if (state.isCommandDeckOpen) {
        renderCommandDeck();
      }
    } catch (err) {
      if (projectFetchSeq.get(seqKey) !== seq) return;
      const apiErr = err as ApiError | undefined;
      const msg = apiErr?.status
        ? `Daemon unavailable (HTTP ${apiErr.status}) — retrying...`
        : 'Reconnecting to plugin daemon...';
      state.setStreamState({ isRecovering: true, message: msg });

      if (state.isMenuOpen && state.activeProject === targetProject) {
        if (state.getCachedProjectScripts(targetProject)) {
          renderActivePopover();
        } else {
          renderPopoverStateMessage(popover, {
            project: targetProject,
            message: msg,
            isLoading: true,
            isError: true
          });
        }
        schedulePopoverRecovery();
      }
    }
  }

  async function warmAllProjectCaches(): Promise<void> {
    try {
      const res = await daemonClient.getProjects();
      if (Array.isArray(res?.projects)) {
        state.matcher.ingestProjects(res.projects);
      }
      const entries = state.matcher.listAllProjectEntries();
      await Promise.all(
        entries.slice(0, 12).map(async (entry) => {
          if (state.projectScriptsCache.has(entry.key)) return;
          try {
            const target = entry.dir || entry.displayLabel;
            const data = await daemonClient.getScripts(target);
            state.setProjectScripts(entry.displayLabel, data);
          } catch {}
        })
      );
      if (state.isCommandDeckOpen) {
        renderCommandDeck();
      }
    } catch {}
  }

  async function hydrateFromDaemon(): Promise<void> {
    try {
      const [projRes, psRes, updRes] = await Promise.all([
        daemonClient.getProjects().catch(() => ({ projects: [] })),
        daemonClient.getPs().catch(() => ({ scripts: [] })),
        daemonClient.getUpdateStatus().catch(() => null)
      ]);
      const snapshot: SyncSnapshotPayload = {
        projects: projRes?.projects || [],
        statuses: (psRes?.scripts || []).filter((s) => s && s.status && s.status !== 'idle')
      };
      if (updRes) snapshot.updateInfo = updRes;
      state.applySyncSnapshot(snapshot);
      checkPendingUpdateToast();
      scheduleSidebarMount();
      if (state.isMenuOpen && state.activeProject) {
        void fetchScriptsAndRender(state.activeProject, { silentIfCached: true });
      }
      if (state.isCommandDeckOpen) {
        for (const [key, cached] of state.projectScriptsCache.entries()) {
          if (cached.stale) {
            const projLabel = cached.projectLabel || state.matcher.getDisplayLabel(key);
            if (projLabel && (!state.isMenuOpen || projLabel !== state.activeProject)) {
              void fetchScriptsAndRender(projLabel, { silentIfCached: true });
            }
          }
        }
        renderCommandDeck();
      }
    } catch {}
  }

  function renderUpdateSurfaces(): void {
    scheduleSidebarMount();
    if (state.isMenuOpen) renderActivePopover();
    if (state.isCommandDeckOpen) renderCommandDeck();
  }

  function checkPendingUpdateToast(): void {
    try {
      const pending = window.sessionStorage?.getItem('scriptdeck:just-updated-to');
      if (!pending) return;
      const activeVer = typeof window.__SCRIPTDECK_VERSION__ === 'string'
        ? window.__SCRIPTDECK_VERSION__.replace(/^v/i, '')
        : null;
      if (!activeVer || activeVer === pending || state.updateInfo?.currentVersion === pending) {
        window.sessionStorage.removeItem('scriptdeck:just-updated-to');
        showToast(`ScriptDeck updated to v${pending}!`, false, 6000);
      }
    } catch {}
  }

  async function executeSelfUpdate(): Promise<void> {
    if (state.isUpdating) return;
    const targetVer = state.updateInfo?.latestVersion || '';
    state.setUpdateState({ isUpdating: true, updateConfirmPending: false, updateError: null });
    renderUpdateSurfaces();

    try {
      if (targetVer) {
        try { window.sessionStorage?.setItem('scriptdeck:just-updated-to', targetVer); } catch {}
      }
      const res = await daemonClient.applyUpdate();
      if (!res?.ok) {
        try { window.sessionStorage?.removeItem('scriptdeck:just-updated-to'); } catch {}
        state.setUpdateState({ isUpdating: false, updateError: res?.message || 'Update failed' });
        renderUpdateSurfaces();
        return;
      }
      if (res.alreadyUpToDate) {
        try { window.sessionStorage?.removeItem('scriptdeck:just-updated-to'); } catch {}
        state.setUpdateInfo({ ...state.updateInfo, updateAvailable: false });
        state.setUpdateState({ isUpdating: false, updateConfirmPending: false, updateError: null });
        showToast(`ScriptDeck is up to date (v${res.currentVersion}).`);
        renderUpdateSurfaces();
        return;
      }
      showToast(`Updating to v${res.targetVersion || targetVer}... Restarting daemon...`, false, 8000);
    } catch (err) {
      try { window.sessionStorage?.removeItem('scriptdeck:just-updated-to'); } catch {}
      state.setUpdateState({ isUpdating: false, updateError: (err as Error).message });
      renderUpdateSurfaces();
    }
  }

  function handleUpdateAction(action: string): void {
    const activeCount = state.getAllTasksFlat().filter((t) => isActiveScriptStatus(t.status)).length;
    if (action === 'cancel-update') {
      state.setUpdateState({ updateConfirmPending: false, updateError: null });
      renderUpdateSurfaces();
      return;
    }
    if (action === 'confirm-update') {
      void executeSelfUpdate();
      return;
    }
    if (action === 'trigger-update') {
      if (activeCount > 0) {
        state.setUpdateState({ updateConfirmPending: true, updateError: null });
        renderUpdateSurfaces();
      } else {
        void executeSelfUpdate();
      }
    }
  }

  // 5. Script Execution & Favorite Actions
  async function runScript(name: string, project?: string | null): Promise<void> {
    const proj = project ? decodeURIComponentIfNeeded(project) : state.activeProject;
    try {
      await daemonClient.runScript(name, proj, { forceManual: true });
      void fetchScriptsAndRender(proj, { silentIfCached: true });
    } catch (err) {
      showToast(`Failed to start '${name}': ${(err as Error).message}`, true);
    }
  }

  async function stopScript(name: string, project?: string | null): Promise<void> {
    const proj = project ? decodeURIComponentIfNeeded(project) : state.activeProject;
    try {
      await daemonClient.stopScript(name, proj);
      void fetchScriptsAndRender(proj, { silentIfCached: true });
    } catch (err) {
      showToast(`Failed to stop '${name}': ${(err as Error).message}`, true);
    }
  }

  async function restartScript(name: string, project?: string | null): Promise<void> {
    const proj = project ? decodeURIComponentIfNeeded(project) : state.activeProject;
    try {
      await daemonClient.restartScript(name, proj, { forceManual: true });
      void fetchScriptsAndRender(proj, { silentIfCached: true });
    } catch (err) {
      showToast(`Failed to restart '${name}': ${(err as Error).message}`, true);
    }
  }

  async function resetScript(name: string, project?: string | null): Promise<void> {
    const proj = project ? decodeURIComponentIfNeeded(project) : state.activeProject;
    try {
      await daemonClient.resetScript(name, proj);
      const statusInfo: StatusEventPayload['statusInfo'] = {
        name,
        status: 'idle',
        exitCode: null,
        durationMs: null,
        prompt: null,
        ports: [],
        ...(proj ? { project: proj } : {})
      };
      state.applyStatusEvent({
        scriptName: name,
        ...(proj ? { project: proj } : {}),
        statusInfo
      });
      scheduleSidebarMount();
      if (state.isMenuOpen) renderActivePopover();
      if (state.isCommandDeckOpen) renderCommandDeck();
    } catch (err) {
      showToast(`Failed to reset '${name}': ${(err as Error).message}`, true);
    }
  }

  async function stopAllScripts(project: string | null = null): Promise<void> {
    try {
      await daemonClient.stopAll(project);
      if (project) void fetchScriptsAndRender(project, { silentIfCached: true });
      else void hydrateFromDaemon();
    } catch (err) {
      showToast(`Failed to stop all scripts: ${(err as Error).message}`, true);
    }
  }

  async function sendScriptInput(name: string, input: string, project?: string | null): Promise<void> {
    const proj = project ? decodeURIComponentIfNeeded(project) : state.activeProject;
    try {
      await daemonClient.sendInput(name, input, proj);
      void fetchScriptsAndRender(proj, { silentIfCached: true });
    } catch (err) {
      showToast(`Failed to send input to '${name}': ${(err as Error).message}`, true);
    }
  }

  function openTerminal(name: string, project?: string | null): Promise<unknown> {
    const proj = project ? decodeURIComponentIfNeeded(project) : state.activeProject;
    const tasks = state.getTasksForSidebarLabel(proj);
    const taskItem = tasks.find((t) => t.name === name);
    const cachedItem = state.getCachedProjectScripts(proj)?.scripts?.find((s) => s.name === name);
    const status = taskItem?.status || cachedItem?.status || 'idle';
    return terminalLauncher.openScriptTerminal(name, proj, isActiveScriptStatus(status));
  }

  async function toggleFavorite(name: string, project?: string | null, event?: Event): Promise<void> {
    if (event && typeof event.stopPropagation === 'function') {
      event.stopPropagation();
    }
    const proj = project ? decodeURIComponentIfNeeded(project) : state.activeProject;
    const cached = state.getCachedProjectScripts(proj);
    const item = cached?.scripts?.find((s) => s.name === name);
    const nextIsFav = item ? !item.isFavorite : true;
    if (item) item.isFavorite = nextIsFav;
    const localResult = toggleLocalFavorite(name, proj);
    renderActivePopover();

    try {
      const data = await daemonClient.toggleFavorite(name, proj, item ? Boolean(item.isFavorite) : localResult.isFavorite);
      if (item && typeof data?.isFavorite === 'boolean') {
        item.isFavorite = data.isFavorite;
        renderActivePopover();
      }
    } catch (err) {
      console.warn('[scriptdeck] Failed to persist favorite to daemon:', err);
    }
  }

  function decodeURIComponentIfNeeded(val: string): string {
    if (!val || typeof val !== 'string') return val;
    try {
      return val.includes('%') ? decodeURIComponent(val) : val;
    } catch {
      return val;
    }
  }

  // 6. WebSocket Live Stream
  function connectWebSocket(): void {
    daemonClient.connectWebSocket({
      onOpen: () => {
        void hydrateFromDaemon();
      },
      onStatusChange: (status) => {
        state.setStreamState({
          status,
          isRecovering: status === 'connected' ? false : state.isRecovering,
          message: status === 'connected' ? null : (status === 'reconnecting' ? 'Reconnecting to daemon...' : state.recoveryMessage)
        });
        if (state.isMenuOpen) {
          if (state.getCachedProjectScripts(state.activeProject)) {
            renderActivePopover();
          }
          if (status === 'reconnecting' || status === 'offline') {
            schedulePopoverRecovery();
          }
        }
      },
      onMessage: (data) => {
        if (!data || !data.type) return;

        if (data.type === WS_EVENT_TYPES.SYNC) {
          const syncSnapshot: SyncSnapshotPayload = {};
          if (Array.isArray(data.projects)) syncSnapshot.projects = data.projects as NonNullable<SyncSnapshotPayload['projects']>;
          if (Array.isArray(data.statuses)) syncSnapshot.statuses = data.statuses as NonNullable<SyncSnapshotPayload['statuses']>;
          if (data.updateInfo !== undefined) syncSnapshot.updateInfo = data.updateInfo as UpdateInfo;
          state.applySyncSnapshot(syncSnapshot);
          checkPendingUpdateToast();
          scheduleSidebarMount();
          if (state.isMenuOpen && state.activeProject) {
            if (!state.getCachedProjectScripts(state.activeProject) || state.isProjectCacheStale(state.activeProject)) {
              void fetchScriptsAndRender(state.activeProject, { silentIfCached: true });
            } else {
              renderActivePopover();
            }
          }
          if (state.isCommandDeckOpen) renderCommandDeck();
        } else if (data.type === WS_EVENT_TYPES.PROJECTS_CHANGED) {
          if (Array.isArray(data.projects)) {
            state.matcher.ingestProjects(data.projects as NonNullable<SyncSnapshotPayload['projects']>);
          }
          scheduleSidebarMount();
          if (state.isMenuOpen && state.activeProject) {
            void fetchScriptsAndRender(state.activeProject, { silentIfCached: true });
          }
          if (state.isCommandDeckOpen) {
            void warmAllProjectCaches();
          }
        } else if (data.type === WS_EVENT_TYPES.UPDATE_STATUS) {
          if (data.updateInfo !== undefined) {
            state.setUpdateInfo(data.updateInfo as UpdateInfo | null);
          }
          if (typeof data.upgrading === 'boolean') {
            state.setUpdateState({
              isUpdating: data.upgrading,
              updateError: typeof data.error === 'string' ? data.error : null
            });
          } else if (typeof data.error === 'string' && data.error) {
            state.setUpdateState({ isUpdating: false, updateError: data.error });
          }
          renderUpdateSurfaces();
        } else if (data.type === WS_EVENT_TYPES.STATUS) {
          state.applyStatusEvent(data as StatusEventPayload);
          scheduleSidebarMount();
          if (state.isMenuOpen && state.matcher.matchesProject(state.activeProject, data as StatusEventPayload)) {
            renderActivePopover();
          }
          if (state.isCommandDeckOpen) renderCommandDeck();
        } else if (data.type === WS_EVENT_TYPES.SCRIPTS_CHANGED || data.type === WS_EVENT_TYPES.CONFIG_CHANGED) {
          if (data.type === WS_EVENT_TYPES.CONFIG_CHANGED && (!data.dir || data.scope === 'global')) {
            if (state.isMenuOpen && state.activeProject) {
              void fetchScriptsAndRender(state.activeProject, { silentIfCached: true });
            }
            for (const [key, cached] of state.projectScriptsCache.entries()) {
              const projLabel = cached?.projectLabel || state.matcher.getDisplayLabel(key);
              if (projLabel && (!state.isMenuOpen || projLabel !== state.activeProject)) {
                void fetchScriptsAndRender(projLabel, { silentIfCached: true });
              }
            }
            return;
          }
          const metaInput: { dir?: string; labels?: string[] } = {};
          if (typeof data.dir === 'string') metaInput.dir = data.dir;
          if (Array.isArray(data.labels)) metaInput.labels = data.labels as string[];
          const eventKey = state.matcher.registerProjectMeta(metaInput);
          if (state.isMenuOpen && state.matcher.matchesProject(state.activeProject, metaInput)) {
            void fetchScriptsAndRender(state.activeProject, { silentIfCached: true });
          } else if (eventKey && state.projectScriptsCache.has(eventKey)) {
            const projLabel = state.matcher.getDisplayLabel(eventKey);
            void fetchScriptsAndRender(projLabel, { silentIfCached: true });
          }
        } else if (data.type === WS_EVENT_TYPES.FAVORITES_CHANGED) {
          state.applyFavoritesEvent(data as FavoritesEventPayload);
          if (state.isMenuOpen && state.matcher.matchesProject(state.activeProject, data as FavoritesEventPayload)) {
            renderActivePopover();
          }
          if (state.isCommandDeckOpen) renderCommandDeck();
        }
      }
    });
  }

  // 7. Global API Exposure
  window.__AGY_SCRIPTS__ = {
    runScript,
    stopScript,
    restartScript,
    resetScript,
    stopAll: stopAllScripts,
    sendInput: sendScriptInput,
    openTerminal,
    openTab: openTerminal,
    openLogDrawer: openTerminal,
    closeTab: () => {},
    closeLogDrawer: () => {},
    toggleFavorite,
    refresh: () => fetchScriptsAndRender(state.activeProject),
    getStreamStatus: () => daemonClient.getStreamStatus(),
    openCommandDeck,
    closeCommandDeck,
    toggleCommandDeck,
    resolveOrStartDaemon: () => daemonClient.resolveOrStartDaemon(),
    updateDaemonPort: (p) => daemonClient.updateDaemonPort(p),
    computePopoverPlacement,
    mountProjectIndicators: () => mountProjectIndicators((lbl) => state.getTasksForSidebarLabel(lbl), {
      document,
      onBadgeClick: handleBadgeClick,
      onBadgeAction: handleBadgeAction
    }),
    deriveProjectStatusSummary,
    projectTasksMap: state.projectTasksMap,
    state,
    terminalLauncher
  };

  // 8. Lifecycle, Observers, Timers & Shortcuts
  injectStyles();
  syncSidebarUi();
  connectWebSocket();

  const getSidebarTarget = (): Element =>
    document.querySelector('[data-testid="conversation-list-sidebar"]') ||
    document.querySelector('[data-testid="sidebar-split"]') ||
    document.body;

  let currentObservedTarget = getSidebarTarget();
  const observer = new MutationObserver(() => {
    if (currentObservedTarget === document.body) {
      const specificSidebar =
        document.querySelector('[data-testid="conversation-list-sidebar"]') ||
        document.querySelector('[data-testid="sidebar-split"]');
      if (specificSidebar) {
        observer.disconnect();
        currentObservedTarget = specificSidebar;
        observer.observe(currentObservedTarget, { childList: true, subtree: true });
      }
    }
    scheduleSidebarMount();
  });
  observer.observe(currentObservedTarget, { childList: true, subtree: true });
  window.__AGY_SCRIPTS_OBSERVER__ = observer;

  const durationTickTimer = setInterval(() => {
    const allTasks = state.getAllTasksFlat();
    const hasActive = allTasks.some((t) => isActiveScriptStatus(t.status));
    if (!hasActive) return;

    if (state.isMenuOpen) {
      renderActivePopover();
    }
    if (state.isCommandDeckOpen) {
      renderCommandDeck();
    }
    const hoverPop = document.getElementById('agy-project-status-popover');
    if (hoverPop && hoverPop.style.display === 'block') {
      mountProjectIndicators((lbl) => state.getTasksForSidebarLabel(lbl), {
        document,
        onBadgeClick: handleBadgeClick,
        onBadgeAction: handleBadgeAction
      });
    }
  }, 1000);

  const onDocClick = (e: MouseEvent): void => {
    if (!state.isMenuOpen) return;
    const popover = document.getElementById('agy-scripts-popover');
    const target = e.target as HTMLElement | null;
    if (
      popover &&
      target &&
      !popover.contains(target) &&
      !target.closest?.('.agy-scripts-trigger-btn') &&
      !target.closest?.('.agy-project-task-badge')
    ) {
      closePopoverMenu();
    }
  };
  document.addEventListener('click', onDocClick);

  const onWindowKeyDown = (e: KeyboardEvent): void => {
    const keyLower = (e.key || '').toLowerCase();
    const isCtrlShiftR = (e.ctrlKey || e.metaKey) && e.shiftKey && keyLower === 'r';
    const isAltShiftS = e.altKey && e.shiftKey && keyLower === 's';

    if (isCtrlShiftR || isAltShiftS) {
      e.preventDefault();
      e.stopPropagation();
      toggleCommandDeck();
      return;
    }

    if (e.key === 'Escape') {
      if (state.isCommandDeckOpen) {
        e.preventDefault();
        closeCommandDeck();
        return;
      }
      if (state.isMenuOpen) {
        e.preventDefault();
        closePopoverMenu();
      }
    }
  };
  window.addEventListener('keydown', onWindowKeyDown, true);

  const onWakeRecovery = (): void => {
    daemonClient.forceReconnectOrProbe();
    if (state.isMenuOpen && state.activeProject) {
      const hasCached = Boolean(state.getCachedProjectScripts(state.activeProject));
      if (!hasCached || state.isProjectCacheStale(state.activeProject) || daemonClient.getStreamStatus() !== 'connected') {
        void fetchScriptsAndRender(state.activeProject, { silentIfCached: hasCached });
      }
    }
  };
  const onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      onWakeRecovery();
    }
  };
  window.addEventListener('online', onWakeRecovery);
  window.addEventListener('focus', onWakeRecovery);
  document.addEventListener('visibilitychange', onVisibilityChange);

  window.__AGY_SCRIPTS_CLEANUP__ = () => {
    clearInterval(durationTickTimer);
    clearPopoverRecoveryTimer();
    if (mountRafHandle !== null) {
      try {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(mountRafHandle);
      } catch {}
    }
    if (mountTimeoutHandle !== null) {
      clearTimeout(mountTimeoutHandle);
    }
    if (toastTimer) clearTimeout(toastTimer);
    observer.disconnect();
    daemonClient.destroy();
    document.removeEventListener('click', onDocClick);
    window.removeEventListener('keydown', onWindowKeyDown, true);
    window.removeEventListener('online', onWakeRecovery);
    window.removeEventListener('focus', onWakeRecovery);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
})();
