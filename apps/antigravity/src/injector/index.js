import { WS_EVENT_TYPES, isActiveScriptStatus } from '@scriptdeck/shared';
import { getInjectorStyles } from './styles.js';
import { ScriptDeckState } from './state.js';
import { AntigravityDaemonClient } from './daemon-client.js';
import {
  toggleFavorite as toggleLocalFavorite,
  migrateAllLegacyFavorites
} from './favorites.js';
import { mountTriggerButtons } from './button-mount.js';
import {
  deriveProjectStatusSummary,
  mountProjectIndicators,
  getOrCreateStatusPopover
} from './project-indicator.js';
import {
  computePopoverPlacement,
  renderPopover,
  renderPopoverStateMessage
} from './menu-popover.js';
import {
  deriveGlobalDeckSummary,
  mountSidebarStatusPill,
  renderCommandDeckOverlay
} from './command-deck.js';
import { TerminalLauncher } from './terminal-launcher.js';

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
  let toastTimer = null;
  let mountRafId = null;
  let legacyMigrated = false;

  // 1. Inject Styles
  function injectStyles() {
    let style = document.getElementById('agy-script-menu-styles');
    if (!style) {
      style = document.createElement('style');
      style.id = 'agy-script-menu-styles';
      document.head.appendChild(style);
    }
    style.textContent = getInjectorStyles();
  }

  // 2. Non-blocking Toast Feedback
  function showToast(message, isError = false, durationMs = 4500) {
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
    toast.querySelector('span').textContent = message;
    toast.querySelector('button').onclick = () => {
      toast.style.display = 'none';
    };
    toast.style.display = 'flex';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.style.display = 'none';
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
  function ensurePopoverExists() {
    let popover = document.getElementById('agy-scripts-popover');
    if (!popover) {
      popover = document.createElement('div');
      popover.id = 'agy-scripts-popover';
      popover.style.display = 'none';
      document.body.appendChild(popover);
    }
    return popover;
  }

  function ensureCommandDeckOverlayExists() {
    let overlay = document.getElementById('agy-command-deck-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'agy-command-deck-overlay';
      overlay.style.display = 'none';
      document.body.appendChild(overlay);
    }
    return overlay;
  }

  function saveCurrentPopoverScroll() {
    const popover = document.getElementById('agy-scripts-popover');
    const listEl = popover?.querySelector('.agy-script-list');
    if (listEl && state.activeProjectKey) {
      state.projectScrollMap.set(state.activeProjectKey, listEl.scrollTop);
    }
  }

  function closePopoverMenu() {
    saveCurrentPopoverScroll();
    state.isMenuOpen = false;
    state.activeAnchorBtn = null;
    const popover = document.getElementById('agy-scripts-popover');
    if (popover) popover.style.display = 'none';
  }

  function renderActivePopover({ focusSearch = false, restoreScroll = false } = {}) {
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
      onRun: (name, proj) => runScript(name, proj),
      onStop: (name, proj) => stopScript(name, proj),
      onRestart: (name, proj) => restartScript(name, proj),
      onReset: (name, proj) => resetScript(name, proj),
      onStopAll: (proj) => stopAllScripts(proj),
      onSendInput: (name, input, proj) => sendScriptInput(name, input, proj),
      onOpenLogs: (name, proj) => openTerminal(name, proj),
      onRefresh: () => fetchScriptsAndRender(state.activeProject),
      onToggleFavorite: (name, proj, evt) => toggleFavorite(name, proj, evt),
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
      globalActiveCount: state.getAllTasksFlat().filter((t) => isActiveScriptStatus(t.status)).length,
      onUpdateAction: (action) => handleUpdateAction(action),
      onClose: closePopoverMenu
    });

    const listEl = popover.querySelector('.agy-script-list');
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

  function renderCommandDeck({ focusSearch = false } = {}) {
    if (!state.isCommandDeckOpen) return;
    const overlay = ensureCommandDeckOverlayExists();
    renderCommandDeckOverlay(overlay, {
      state,
      searchQuery: state.commandDeckSearch,
      selectedIndex: deckSelectedIndex,
      focusSearch,
      onRun: (name, proj) => runScript(name, proj),
      onStop: (name, proj) => stopScript(name, proj),
      onRestart: (name, proj) => restartScript(name, proj),
      onReset: (name, proj) => resetScript(name, proj),
      onStopAll: () => stopAllScripts(null),
      onOpenLogs: (name, proj) => openTerminal(name, proj),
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

  function openCommandDeck() {
    closePopoverMenu();
    state.isCommandDeckOpen = true;
    state.commandDeckSearch = '';
    deckSelectedIndex = 0;
    const overlay = ensureCommandDeckOverlayExists();
    overlay.style.display = 'flex';
    renderCommandDeck({ focusSearch: true });
    warmAllProjectCaches();
  }

  function closeCommandDeck() {
    state.isCommandDeckOpen = false;
    const overlay = document.getElementById('agy-command-deck-overlay');
    if (overlay) overlay.style.display = 'none';
  }

  function toggleCommandDeck() {
    if (state.isCommandDeckOpen) closeCommandDeck();
    else openCommandDeck();
  }

  function syncSidebarUi() {
    mountTriggerButtons((btn, projLabel) => togglePopoverMenu(btn, projLabel));

    // Register observed sidebar labels into ProjectMatcher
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

  function scheduleSidebarMount() {
    if (mountRafId !== null) return;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : ((fn) => setTimeout(fn, 16));
    mountRafId = raf(() => {
      mountRafId = null;
      syncSidebarUi();
    });
  }

  function handleBadgeClick(projectLabel, badgeEl) {
    const header = badgeEl?.closest?.('[data-testid="project-header"]');
    const root = header?.closest?.('.group\\/header') || header?.closest?.('[class*="group/header"]');
    const triggerBtn = root?.querySelector?.('.agy-scripts-trigger-btn') || badgeEl;
    togglePopoverMenu(triggerBtn, projectLabel);
  }

  function handleBadgeAction(action, scriptName, projectLabel) {
    if (!scriptName) return;
    if (action === 'stop') stopScript(scriptName, projectLabel);
    else if (action === 'restart') restartScript(scriptName, projectLabel);
    else if (action === 'reset') resetScript(scriptName, projectLabel);
    else if (action === 'attach') openTerminal(scriptName, projectLabel);
  }

  async function togglePopoverMenu(anchorBtn, project, { forceOpen = false } = {}) {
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
      fetchScriptsAndRender(project, { silentIfCached: true });
    } else {
      renderPopoverStateMessage(popover, {
        project,
        message: 'Loading scripts...',
        isLoading: true,
        onRefresh: () => fetchScriptsAndRender(project)
      });
      fetchScriptsAndRender(project, { focusSearch: true });
    }
  }

  async function fetchScriptsAndRender(targetProject = state.activeProject, { silentIfCached = false, focusSearch = false } = {}) {
    const popover = ensurePopoverExists();
    try {
      const data = await daemonClient.getScripts(targetProject, {
        recoverDaemon: true,
        onStarting: (msg) => {
          if (state.isMenuOpen && state.activeProject === targetProject && !silentIfCached) {
            renderPopoverStateMessage(popover, {
              project: targetProject,
              message: msg,
              isLoading: true,
              onRefresh: () => fetchScriptsAndRender(targetProject)
            });
          }
        }
      });

      const resolvedKey = state.setProjectScripts(targetProject, data);
      if (state.activeProject === targetProject) {
        state.activeProjectKey = resolvedKey;
      }

      if (!legacyMigrated) {
        legacyMigrated = true;
        migrateAllLegacyFavorites(daemonClient.getApiBase());
      }

      scheduleSidebarMount();
      if (state.isMenuOpen && state.activeProject === targetProject) {
        renderActivePopover({ focusSearch, restoreScroll: !silentIfCached });
      }
      if (state.isCommandDeckOpen) {
        renderCommandDeck();
      }
    } catch (err) {
      if (state.isMenuOpen && state.activeProject === targetProject && !state.getCachedProjectScripts(targetProject)) {
        const msg = err?.status ? `Failed to load (HTTP ${err.status})` : 'Plugin daemon not connected. Click retry.';
        renderPopoverStateMessage(popover, {
          project: targetProject,
          message: msg,
          isError: true,
          onRefresh: () => fetchScriptsAndRender(targetProject)
        });
      }
    }
  }

  async function warmAllProjectCaches() {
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

  async function hydrateFromDaemon() {
    try {
      const [projRes, psRes, updRes] = await Promise.all([
        daemonClient.getProjects().catch(() => ({ projects: [] })),
        daemonClient.getPs().catch(() => ({ scripts: [] })),
        daemonClient.getUpdateStatus().catch(() => null)
      ]);
      state.applySyncSnapshot({
        projects: projRes?.projects || [],
        statuses: (psRes?.scripts || []).filter((s) => s && s.status && s.status !== 'idle'),
        updateInfo: updRes || undefined
      });
      checkPendingUpdateToast();
      scheduleSidebarMount();
      if (state.isMenuOpen) renderActivePopover();
      if (state.isCommandDeckOpen) renderCommandDeck();
    } catch {}
  }

  function renderUpdateSurfaces() {
    scheduleSidebarMount();
    if (state.isMenuOpen) renderActivePopover();
    if (state.isCommandDeckOpen) renderCommandDeck();
  }

  function checkPendingUpdateToast() {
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

  async function executeSelfUpdate() {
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
        state.setUpdateInfo({ ...(state.updateInfo || {}), updateAvailable: false });
        state.setUpdateState({ isUpdating: false, updateConfirmPending: false, updateError: null });
        showToast(`ScriptDeck is up to date (v${res.currentVersion}).`);
        renderUpdateSurfaces();
        return;
      }
      showToast(`Updating to v${res.targetVersion || targetVer}... Restarting daemon...`, false, 8000);
    } catch (err) {
      try { window.sessionStorage?.removeItem('scriptdeck:just-updated-to'); } catch {}
      state.setUpdateState({ isUpdating: false, updateError: err.message });
      renderUpdateSurfaces();
    }
  }

  function handleUpdateAction(action) {
    const activeCount = state.getAllTasksFlat().filter((t) => isActiveScriptStatus(t.status)).length;
    if (action === 'cancel-update') {
      state.setUpdateState({ updateConfirmPending: false, updateError: null });
      renderUpdateSurfaces();
      return;
    }
    if (action === 'confirm-update') {
      executeSelfUpdate();
      return;
    }
    if (action === 'trigger-update') {
      if (activeCount > 0) {
        state.setUpdateState({ updateConfirmPending: true, updateError: null });
        renderUpdateSurfaces();
      } else {
        executeSelfUpdate();
      }
    }
  }

  // 5. Script Execution & Favorite Actions
  async function runScript(name, project) {
    const proj = project ? decodeURIComponentIfNeeded(project) : state.activeProject;
    try {
      await daemonClient.runScript(name, proj, { forceManual: true });
      fetchScriptsAndRender(proj, { silentIfCached: true });
    } catch (err) {
      showToast(`Failed to start '${name}': ${err.message}`, true);
    }
  }

  async function stopScript(name, project) {
    const proj = project ? decodeURIComponentIfNeeded(project) : state.activeProject;
    try {
      await daemonClient.stopScript(name, proj);
      fetchScriptsAndRender(proj, { silentIfCached: true });
    } catch (err) {
      showToast(`Failed to stop '${name}': ${err.message}`, true);
    }
  }

  async function restartScript(name, project) {
    const proj = project ? decodeURIComponentIfNeeded(project) : state.activeProject;
    try {
      await daemonClient.restartScript(name, proj, { forceManual: true });
      fetchScriptsAndRender(proj, { silentIfCached: true });
    } catch (err) {
      showToast(`Failed to restart '${name}': ${err.message}`, true);
    }
  }

  async function resetScript(name, project) {
    const proj = project ? decodeURIComponentIfNeeded(project) : state.activeProject;
    try {
      await daemonClient.resetScript(name, proj);
      // Optimistically reflect idle immediately
      state.applyStatusEvent({
        scriptName: name,
        project: proj,
        statusInfo: { name, project: proj, status: 'idle', exitCode: null, durationMs: null, prompt: null }
      });
      scheduleSidebarMount();
      if (state.isMenuOpen) renderActivePopover();
      if (state.isCommandDeckOpen) renderCommandDeck();
    } catch (err) {
      showToast(`Failed to reset '${name}': ${err.message}`, true);
    }
  }

  async function stopAllScripts(project = null) {
    try {
      await daemonClient.stopAll(project);
      if (project) fetchScriptsAndRender(project, { silentIfCached: true });
      else hydrateFromDaemon();
    } catch (err) {
      showToast(`Failed to stop all scripts: ${err.message}`, true);
    }
  }

  async function sendScriptInput(name, input, project) {
    const proj = project ? decodeURIComponentIfNeeded(project) : state.activeProject;
    try {
      await daemonClient.sendInput(name, input, proj);
      fetchScriptsAndRender(proj, { silentIfCached: true });
    } catch (err) {
      showToast(`Failed to send input to '${name}': ${err.message}`, true);
    }
  }

  function openTerminal(name, project) {
    const proj = project ? decodeURIComponentIfNeeded(project) : state.activeProject;
    const tasks = state.getTasksForSidebarLabel(proj);
    const taskItem = tasks.find((t) => t.name === name);
    const cachedItem = state.getCachedProjectScripts(proj)?.scripts?.find((s) => s.name === name);
    const status = taskItem?.status || cachedItem?.status || 'idle';
    return terminalLauncher.openScriptTerminal(name, proj, isActiveScriptStatus(status) ? status : false);
  }

  async function toggleFavorite(name, project, event) {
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
      const data = await daemonClient.toggleFavorite(name, proj, item ? item.isFavorite : localResult.isFavorite);
      if (item && typeof data?.isFavorite === 'boolean') {
        item.isFavorite = data.isFavorite;
        renderActivePopover();
      }
    } catch (err) {
      console.warn('[scriptdeck] Failed to persist favorite to daemon:', err);
    }
  }

  function decodeURIComponentIfNeeded(val) {
    if (!val || typeof val !== 'string') return val;
    try {
      return val.includes('%') ? decodeURIComponent(val) : val;
    } catch {
      return val;
    }
  }

  // 6. WebSocket Live Stream
  function connectWebSocket() {
    daemonClient.connectWebSocket({
      onOpen: () => {
        hydrateFromDaemon();
      },
      onMessage: (data) => {
        if (!data || !data.type) return;

        if (data.type === WS_EVENT_TYPES.SYNC) {
          state.applySyncSnapshot({
            projects: data.projects,
            statuses: data.statuses,
            updateInfo: data.updateInfo
          });
          checkPendingUpdateToast();
          scheduleSidebarMount();
          if (state.isMenuOpen) renderActivePopover();
          if (state.isCommandDeckOpen) renderCommandDeck();
        } else if (data.type === WS_EVENT_TYPES.UPDATE_STATUS) {
          if (data.updateInfo !== undefined) {
            state.setUpdateInfo(data.updateInfo);
          }
          if (typeof data.upgrading === 'boolean') {
            state.setUpdateState({
              isUpdating: data.upgrading,
              updateError: data.error || null
            });
          } else if (data.error) {
            state.setUpdateState({ isUpdating: false, updateError: data.error });
          }
          renderUpdateSurfaces();
        } else if (data.type === WS_EVENT_TYPES.STATUS) {
          state.applyStatusEvent(data);
          scheduleSidebarMount();
          if (state.isMenuOpen && state.matcher.matchesProject(state.activeProject, data)) {
            renderActivePopover();
          }
          if (state.isCommandDeckOpen) renderCommandDeck();
        } else if (data.type === WS_EVENT_TYPES.SCRIPTS_CHANGED || data.type === WS_EVENT_TYPES.CONFIG_CHANGED) {
          if (data.type === WS_EVENT_TYPES.CONFIG_CHANGED && (!data.dir || data.scope === 'global')) {
            if (state.isMenuOpen && state.activeProject) {
              fetchScriptsAndRender(state.activeProject, { silentIfCached: true });
            }
            for (const [key, cached] of state.projectScriptsCache.entries()) {
              const projLabel = cached?.projectLabel || state.matcher.getDisplayLabel(key);
              if (projLabel && (!state.isMenuOpen || projLabel !== state.activeProject)) {
                fetchScriptsAndRender(projLabel, { silentIfCached: true });
              }
            }
            return;
          }
          const eventKey = state.matcher.registerProjectMeta({ dir: data.dir, labels: data.labels });
          if (state.isMenuOpen && state.matcher.matchesProject(state.activeProject, data)) {
            fetchScriptsAndRender(state.activeProject, { silentIfCached: true });
          } else if (eventKey && state.projectScriptsCache.has(eventKey)) {
            const projLabel = state.matcher.getDisplayLabel(eventKey);
            fetchScriptsAndRender(projLabel, { silentIfCached: true });
          }
        } else if (data.type === WS_EVENT_TYPES.FAVORITES_CHANGED) {
          state.applyFavoritesEvent(data);
          if (state.isMenuOpen && state.matcher.matchesProject(state.activeProject, data)) {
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

  const getSidebarTarget = () =>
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

  // 1-second timer tick for live running durations across open UI surfaces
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

  const onDocClick = (e) => {
    if (!state.isMenuOpen) return;
    const popover = document.getElementById('agy-scripts-popover');
    if (
      popover &&
      !popover.contains(e.target) &&
      !e.target.closest?.('.agy-scripts-trigger-btn') &&
      !e.target.closest?.('.agy-project-task-badge')
    ) {
      closePopoverMenu();
    }
  };
  document.addEventListener('click', onDocClick);

  const onWindowKeyDown = (e) => {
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

  window.__AGY_SCRIPTS_CLEANUP__ = () => {
    clearInterval(durationTickTimer);
    if (mountRafId !== null) {
      try {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(mountRafId);
        else clearTimeout(mountRafId);
      } catch {}
    }
    if (toastTimer) clearTimeout(toastTimer);
    observer.disconnect();
    daemonClient.destroy();
    document.removeEventListener('click', onDocClick);
    window.removeEventListener('keydown', onWindowKeyDown, true);
  };
})();
