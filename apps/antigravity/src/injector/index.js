(function () {
  // Clean up previous observer and elements if hot-reloading
  if (window.__AGY_SCRIPTS_OBSERVER__) {
    try { window.__AGY_SCRIPTS_OBSERVER__.disconnect(); } catch {}
  }
  if (window.__AGY_SCRIPTS_WS__) {
    try { window.__AGY_SCRIPTS_WS__.close(); } catch {}
  }
  if (window.__AGY_SCRIPTS_TAB_MGR__) {
    try { window.__AGY_SCRIPTS_TAB_MGR__.destroy(); } catch {}
  }
  document.querySelectorAll('.agy-scripts-trigger-btn, #agy-scripts-trigger-btn').forEach(b => b.remove());
  document.querySelectorAll('.agy-script-tab').forEach(t => t.remove());
  document.getElementById('agy-sidepanel-logs-host')?.remove();
  document.getElementById('agy-log-drawer')?.remove();
  document.getElementById('agy-scripts-popover')?.remove();
  document.getElementById('agy-project-status-popover')?.remove();
  document.querySelectorAll('.agy-project-task-badge').forEach(b => b.remove());

  window.__AGY_SCRIPTS_LOADED__ = true;

  const getPort = () => window.__AGY_SCRIPTS_PORT__ || 54321;
  const getApiBase = () => `http://127.0.0.1:${getPort()}`;
  const getWsUrl = () => `ws://127.0.0.1:${getPort()}/api/stream`;

  let ws = null;
  let wsReconnectTimer = null;
  let isResolvingDaemon = false;
  let activeProject = null;
  let scriptsList = [];
  let packageManager = null;
  let activeLogScript = null;
  let activeLogProject = null;
  let isMenuOpen = false;
  let isDrawerOpen = false;
  let autoScrollEnabled = true;
  let searchFilter = '';
  let activeAnchorBtn = null;
  const projectScrollMap = new Map();
  const memoryFavoritesFallback = new Map();
  const FAVORITES_STORAGE_PREFIX = 'agy_favorite_scripts_';

  function getFavoritesStorageKey(project) {
    const projKey = project || '__default__';
    return `${FAVORITES_STORAGE_PREFIX}${projKey}`;
  }

  function loadFavorites(project) {
    const key = getFavoritesStorageKey(project);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(key);
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr)) {
            return new Set(arr);
          }
        }
        return new Set();
      }
    } catch {}
    return new Set(memoryFavoritesFallback.get(key) || []);
  }

  function saveFavorites(project, favoritesSet) {
    const key = getFavoritesStorageKey(project);
    const arr = Array.from(favoritesSet);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, JSON.stringify(arr));
        return;
      }
    } catch {}
    memoryFavoritesFallback.set(key, arr);
  }

  function toggleScriptFavorite(scriptName, project) {
    const favorites = loadFavorites(project);
    let isFavorite = false;
    if (favorites.has(scriptName)) {
      favorites.delete(scriptName);
      isFavorite = false;
    } else {
      favorites.add(scriptName);
      isFavorite = true;
    }
    saveFavorites(project, favorites);
    return { isFavorite, favorites };
  }

  function sortScriptsWithFavorites(scripts, favoritesSet) {
    if (!Array.isArray(scripts)) return [];
    const favs = favoritesSet instanceof Set ? favoritesSet : (favoritesSet ? new Set(favoritesSet) : null);
    return [...scripts].sort((a, b) => {
      const aFav = favs ? favs.has(a.name) : Boolean(a.isFavorite);
      const bFav = favs ? favs.has(b.name) : Boolean(b.isFavorite);
      if (aFav !== bFav) {
        return aFav ? -1 : 1;
      }
      return (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' });
    });
  }

  function updateDaemonPort(newPort) {
    if (!newPort || window.__AGY_SCRIPTS_PORT__ === newPort) return;
    window.__AGY_SCRIPTS_PORT__ = newPort;
    if (ws) {
      try {
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
      } catch {}
      ws = null;
    }
    if (wsReconnectTimer) {
      clearTimeout(wsReconnectTimer);
      wsReconnectTimer = null;
    }
    connectWebSocket();
  }

  // 1. Inject Styles
  function injectStyles() {
    let style = document.getElementById('agy-script-menu-styles');
    if (!style) {
      style = document.createElement('style');
      style.id = 'agy-script-menu-styles';
      document.head.appendChild(style);
    }
    style.textContent = `
      /* Trigger Button in Sidebar - Native Antigravity Action Button */
      .agy-scripts-trigger-btn, #agy-scripts-trigger-btn {
        cursor: pointer;
        user-select: none;
        flex-shrink: 0;
        border: none;
      }
      .agy-script-header-icon {
        color: var(--agy-info-pill-color, #60a5fa);
        width: 16px;
        height: 16px;
        flex-shrink: 0;
      }

      /* Popover Menu - Native Antigravity Styling */
      #agy-scripts-popover {
        position: fixed;
        width: 330px;
        max-height: 480px;
        background: var(--agy-bg, rgba(13, 14, 18, 0.9));
        backdrop-filter: blur(28px) saturate(190%);
        -webkit-backdrop-filter: blur(28px) saturate(190%);
        border: 1px solid var(--agy-border, rgba(255, 255, 255, 0.08));
        border-radius: 14px;
        box-shadow: var(--agy-specular, inset 0 1px 1px 0 rgba(255, 255, 255, 0.12)),
                    var(--agy-shadow, 0 24px 50px -10px rgba(0, 0, 0, 0.55));
        display: flex;
        flex-direction: column;
        z-index: 99990;
        overflow: hidden;
        font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
        color: var(--agy-text-main, #f3f4f6);
      }
      .agy-popover-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 14px;
        border-bottom: 1px solid var(--agy-header-border, var(--agy-border, rgba(255, 255, 255, 0.08)));
        background: var(--agy-header-bg, transparent);
      }
      .agy-popover-title {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 13px;
        font-weight: 600;
        color: var(--agy-text-main, #fafafa);
        overflow: hidden;
      }
      .agy-popover-title span.project-title {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 180px;
      }
      .agy-pm-badge {
        font-size: 10px;
        font-weight: 600;
        text-transform: uppercase;
        background: var(--agy-info-pill-bg, rgba(59, 130, 246, 0.18));
        color: var(--agy-info-pill-color, #60a5fa);
        padding: 1px 6px;
        border-radius: 4px;
        border: 1px solid var(--agy-info-pill-border, rgba(59, 130, 246, 0.3));
        flex-shrink: 0;
      }
      .agy-script-list {
        padding: 6px 8px;
        overflow-y: auto;
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .agy-script-item {
        display: flex;
        align-items: center;
        justify-content: flex-start;
        padding: 7px 10px;
        border-radius: 8px;
        background: var(--agy-card-bg, rgba(255, 255, 255, 0.03));
        border: 1px solid var(--agy-card-border, transparent);
        transition: all 0.12s ease;
        gap: 8px;
      }
      .agy-script-item:hover {
        background: var(--agy-toolbar-btn-hover, rgba(255, 255, 255, 0.07));
        border-color: var(--agy-border, rgba(255, 255, 255, 0.08));
      }
      .agy-star-btn {
        background: transparent;
        border: none;
        padding: 3px 2px;
        margin: 0;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--agy-text-muted, #94a3b8);
        opacity: 0.35;
        transition: opacity 0.15s ease, transform 0.12s ease, color 0.15s ease;
        flex-shrink: 0;
        border-radius: 4px;
        line-height: 1;
      }
      .agy-script-item:hover .agy-star-btn {
        opacity: 0.85;
      }
      .agy-star-btn:hover {
        opacity: 1 !important;
        transform: scale(1.15);
      }
      .agy-star-btn.favorited {
        opacity: 1 !important;
        color: #fbbf24;
      }
      .agy-star-icon {
        width: 13px;
        height: 13px;
        display: block;
      }
      .agy-star-btn:not(.favorited) .agy-star-icon {
        fill: none;
        stroke: currentColor;
        stroke-width: 2;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .agy-star-btn.favorited .agy-star-icon {
        fill: #fbbf24;
        stroke: #f59e0b;
        stroke-width: 1.5;
        stroke-linecap: round;
        stroke-linejoin: round;
        filter: drop-shadow(0 0 3px rgba(251, 191, 36, 0.45));
      }
      .agy-script-info {
        display: flex;
        flex-direction: column;
        overflow: hidden;
        margin-right: 4px;
        flex: 1;
        min-width: 0;
      }
      .agy-script-name {
        font-size: 12px;
        font-weight: 600;
        color: var(--agy-text-main, #f1f5f9);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .agy-script-cmd {
        font-size: 10px;
        color: var(--agy-text-muted, #94a3b8);
        font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 170px;
      }
      .agy-script-actions {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
        margin-left: auto;
      }
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
      }
      .agy-btn-action {
        background: var(--agy-toolbar-btn-bg, rgba(255, 255, 255, 0.08));
        border: 1px solid var(--agy-toolbar-btn-border, rgba(255, 255, 255, 0.12));
        color: var(--agy-toolbar-btn-text, #e2e8f0);
        padding: 3px 7px;
        border-radius: 6px;
        font-size: 11px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        transition: all 0.12s ease;
      }
      .agy-btn-action:hover {
        background: var(--agy-toolbar-btn-hover, rgba(255, 255, 255, 0.18));
        color: var(--foreground, #fff);
      }
      .agy-btn-action.run {
        color: #34d399;
        border-color: rgba(52, 211, 153, 0.3);
      }
      .agy-btn-action.run:hover {
        background: rgba(52, 211, 153, 0.15);
      }
      .agy-btn-action.stop {
        color: #f87171;
        border-color: rgba(248, 113, 113, 0.3);
      }
      .agy-btn-action.stop:hover {
        background: rgba(248, 113, 113, 0.15);
      }
      .agy-status-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        display: inline-block;
        flex-shrink: 0;
      }
      .agy-status-dot.running {
        background: #34d399;
        box-shadow: 0 0 8px #34d399;
        animation: agy-pulse 1.4s infinite;
      }
      .agy-status-dot.idle { background: #64748b; }
      .agy-status-dot.success { background: #10b981; }
      .agy-status-dot.failed { background: #ef4444; }

      @keyframes agy-pulse {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: 0.5; transform: scale(0.85); }
      }

      /* Native Side Panel Tab & Logs Styling */
      .agy-script-tab {
        cursor: pointer;
        user-select: none;
        position: relative;
      }
      .agy-script-tab.bg-secondary {
        border-bottom: 2px solid var(--color-primary, #3b82f6);
      }
      .agy-script-tab:hover {
        background: var(--muted, rgba(255, 255, 255, 0.05));
      }
      .agy-tab-close {
        opacity: 0.6;
        transition: opacity 0.15s;
      }
      .agy-tab-close:hover {
        opacity: 1;
        color: #f87171 !important;
      }
      .agy-sidepanel-logs-host {
        position: absolute;
        inset: 0;
        z-index: 20;
        background: var(--content, var(--background, #090d16));
      }
      .agy-terminal-body {
        font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace);
      }
      .agy-stdin-echo {
        color: #06b6d4;
        font-weight: bold;
      }
      .agy-btn-stdin-val:hover {
        filter: brightness(1.2);
      }
      .agy-btn-stdin-send:hover {
        background: rgba(255, 255, 255, 0.1) !important;
      }

      /* Project Icon Running Tasks Badge */
      .agy-project-task-badge {
        position: absolute;
        bottom: -3px;
        right: -4px;
        min-width: 14px;
        height: 14px;
        padding: 0 3px;
        border-radius: 9999px;
        font-size: 9px;
        font-weight: 700;
        line-height: 14px;
        text-align: center;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        pointer-events: auto;
        cursor: pointer;
        user-select: none;
        z-index: 10;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
        transition: transform 0.15s ease, background-color 0.2s ease;
        font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
      }
      .agy-project-task-badge:hover {
        transform: scale(1.15);
      }

      /* Dynamic AGY Theme Colors */
      .agy-badge-running {
        background-color: var(--agy-indicator-running-bg, var(--primary, #2F71E3));
        color: var(--agy-indicator-running-fg, var(--primary-foreground, #FFFFFF));
        border: 1px solid var(--agy-indicator-running-border, rgba(255, 255, 255, 0.2));
      }
      .agy-badge-interaction {
        background-color: var(--agy-indicator-warning-bg, var(--warning, #eab308));
        color: var(--agy-indicator-warning-fg, #000000);
        border: 1px solid var(--agy-indicator-warning-border, rgba(0, 0, 0, 0.2));
      }
      .agy-badge-error {
        background-color: var(--agy-indicator-error-bg, var(--destructive, #ef4444));
        color: var(--agy-indicator-error-fg, var(--destructive-foreground, #FFFFFF));
        border: 1px solid var(--agy-indicator-error-border, rgba(255, 255, 255, 0.2));
      }

      /* Hover Status Popover */
      #agy-project-status-popover {
        position: fixed;
        z-index: 99999;
        min-width: 200px;
        max-width: 280px;
        background: var(--agy-bg, rgba(13, 14, 18, 0.95));
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        border: 1px solid var(--agy-border, rgba(255, 255, 255, 0.1));
        border-radius: 8px;
        padding: 8px 10px;
        font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
        color: var(--agy-text-main, #f3f4f6);
        box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5), 0 0 1px 1px rgba(255, 255, 255, 0.05);
        pointer-events: auto;
        display: none;
      }
      .agy-popover-project-name {
        font-size: 11px;
        font-weight: 700;
        color: var(--foreground, #fafafa);
        margin-bottom: 2px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .agy-popover-running-header {
        font-size: 10px;
        font-weight: 600;
        color: var(--muted-foreground, #94a3b8);
        margin-bottom: 6px;
      }
      .agy-popover-breakdown-row {
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-size: 11px;
      }
      .agy-status-item {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .agy-dot-running {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: var(--primary, #2F71E3);
        flex-shrink: 0;
      }
      .agy-dot-warning {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: var(--warning, #eab308);
        flex-shrink: 0;
      }
      .agy-dot-error {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: var(--destructive, #ef4444);
        flex-shrink: 0;
      }
      .agy-dot-finished {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: #10b981;
        flex-shrink: 0;
      }

      @keyframes agy-spin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
    `;
  }

  // 2. HTML and ANSI Parsers
  function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function ansiToHtml(str) {
    if (!str) return '';
    let escaped = str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const ANSI_COLOR_MAP = {
      '30': '#4b5563', '31': '#ef4444', '32': '#10b981', '33': '#f59e0b',
      '34': '#3b82f6', '35': '#8b5cf6', '36': '#06b6d4', '37': '#f3f4f6',
      '90': '#6b7280', '91': '#f87171', '92': '#34d399', '93': '#fbbf24',
      '94': '#60a5fa', '95': '#a78bfa', '96': '#22d3ee', '97': '#ffffff'
    };
    return escaped.replace(/\x1b\[([0-9;]+)m/g, (match, codes) => {
      if (codes === '0' || codes === '') return '</span>';
      const parts = codes.split(';');
      let styles = [];
      for (const code of parts) {
        if (ANSI_COLOR_MAP[code]) styles.push(`color:${ANSI_COLOR_MAP[code]};`);
        else if (code === '1') styles.push('font-weight:bold;');
        else if (code === '4') styles.push('text-decoration:underline;');
      }
      return styles.length > 0 ? `<span style="${styles.join(' ')}">` : '';
    });
  }

  // 3. Mount Trigger Buttons on all project headers
  function mountTriggerButtons() {
    const headers = document.querySelectorAll('[data-testid="project-header"]');
    headers.forEach((header) => {
      const root = header.closest('.group\\/header') || header.closest('[class*="group/header"]');
      const actionContainer = root?.querySelector('.absolute.right-1') || root?.querySelector('[class*="absolute"][class*="right"]');

      const projectLabel =
        header.getAttribute('data-project-label') ||
        header.querySelector('span.truncate')?.textContent?.trim() ||
        '';

      // Clean up any stale or misplaced trigger buttons in this row
      const existingBtns = root
        ? root.querySelectorAll('.agy-scripts-trigger-btn, #agy-scripts-trigger-btn')
        : header.querySelectorAll('.agy-scripts-trigger-btn, #agy-scripts-trigger-btn');

      if (existingBtns.length > 1) {
        for (let i = 1; i < existingBtns.length; i++) existingBtns[i].remove();
      }
      if (existingBtns.length === 1) {
        const cur = existingBtns[0];
        const curProj = cur.getAttribute('data-project');
        const isProperlyPlaced = actionContainer && actionContainer.contains(cur);
        if (curProj === projectLabel && isProperlyPlaced) {
          return;
        } else {
          cur.remove();
        }
      }

      const btn = document.createElement('button');
      btn.className =
        'agy-button agy-button-icon inline-flex items-center font-medium transition-colors select-none outline-none cursor-pointer justify-center disabled:opacity-50 bg-transparent text-muted-foreground hover:text-foreground hover:bg-secondary focus-visible:text-foreground focus-visible:bg-secondary h-6 w-6 shrink-0 rounded-md hover:bg-sidebar-secondary agy-scripts-trigger-btn';
      btn.type = 'button';
      btn.title = projectLabel ? `Run ${projectLabel} scripts` : 'Run package scripts';
      btn.setAttribute('aria-label', btn.title);
      btn.setAttribute('data-project', projectLabel);
      btn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 -960 960 960" fill="currentColor">
          <path d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm0-80h640v-480H160v480Zm80-120h480v-80H240v80Zm0-120 120-120-120-120 56-56 176 176-176 176-56-56Z"></path>
        </svg>
      `;

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const p = btn.getAttribute('data-project') || projectLabel;
        togglePopoverMenu(btn, p);
      });

      if (actionContainer) {
        actionContainer.insertBefore(btn, actionContainer.firstChild);
        header.style.paddingRight = '88px';
      } else {
        const nameSpan = header.querySelector('span.truncate') || header;
        nameSpan.parentElement.appendChild(btn);
      }
    });
  }

  // 3.1 Project Running Tasks Indicators & Status Popover
  const projectTasksMap = new Map();

  function deriveProjectStatusSummary(tasks) {
    const taskList = Array.isArray(tasks)
      ? tasks
      : (tasks && typeof tasks === 'object' ? Object.values(tasks) : []);

    let healthyRunningCount = 0;
    let interactionCount = 0;
    let failedCount = 0;
    let finishedCount = 0;

    for (const t of taskList) {
      if (!t) continue;
      const status = t.status;
      const exitCode = t.exitCode;

      if (status === 'needs_interaction') {
        interactionCount++;
      } else if (status === 'running') {
        healthyRunningCount++;
      } else if (status === 'failed' || (exitCode !== null && exitCode !== undefined && exitCode !== 0)) {
        failedCount++;
      } else if (status === 'success' || exitCode === 0) {
        finishedCount++;
      }
    }

    const runningCount = healthyRunningCount + interactionCount;

    let colorType = 'running';
    if (failedCount > 0) {
      colorType = 'error';
    } else if (interactionCount > 0) {
      colorType = 'interaction';
    } else {
      colorType = 'running';
    }

    return {
      runningCount,
      healthyRunningCount,
      interactionCount,
      failedCount,
      finishedCount,
      colorType,
      isVisible: runningCount > 0
    };
  }

  function formatStatusBreakdown(projectLabel, summary) {
    const title = projectLabel || 'Project';
    const runningText = `${summary.runningCount} ${summary.runningCount === 1 ? 'task' : 'tasks'} running`;

    const items = [];
    if (summary.healthyRunningCount > 0) {
      items.push(`
        <div class="agy-status-item">
          <span class="agy-dot-running"></span>
          <span style="color:var(--agy-indicator-running-bg, var(--primary, #2F71E3));">${summary.healthyRunningCount} running</span>
        </div>
      `);
    }
    if (summary.interactionCount > 0) {
      items.push(`
        <div class="agy-status-item">
          <span class="agy-dot-warning"></span>
          <span style="color:var(--agy-indicator-warning-bg, var(--warning, #eab308));">${summary.interactionCount} need interaction</span>
        </div>
      `);
    }
    if (summary.finishedCount > 0) {
      items.push(`
        <div class="agy-status-item">
          <span class="agy-dot-finished"></span>
          <span style="color:#10b981;">${summary.finishedCount} finished</span>
        </div>
      `);
    }
    if (summary.failedCount > 0) {
      items.push(`
        <div class="agy-status-item">
          <span class="agy-dot-error"></span>
          <span style="color:var(--agy-indicator-error-bg, var(--destructive, #ef4444));">${summary.failedCount} failed</span>
        </div>
      `);
    }

    return `
      <div class="agy-popover-project-name">${escapeHtml(title)}</div>
      <div class="agy-popover-running-header">${runningText}</div>
      <div class="agy-popover-breakdown-row">
        ${items.join('')}
      </div>
    `;
  }

  let activeStatusPopoverEl = null;
  let statusPopoverHideTimer = null;

  function getOrCreateStatusPopover() {
    let pop = document.getElementById('agy-project-status-popover');
    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'agy-project-status-popover';
      document.body.appendChild(pop);

      pop.addEventListener('mouseenter', () => {
        if (statusPopoverHideTimer) {
          clearTimeout(statusPopoverHideTimer);
          statusPopoverHideTimer = null;
        }
      });

      pop.addEventListener('mouseleave', () => {
        hideStatusPopover(pop);
      });
    }
    return pop;
  }

  function showStatusPopover(popoverEl, anchorEl, projectLabel, summary) {
    if (!popoverEl || !anchorEl) return;
    if (statusPopoverHideTimer) {
      clearTimeout(statusPopoverHideTimer);
      statusPopoverHideTimer = null;
    }

    popoverEl.innerHTML = formatStatusBreakdown(projectLabel, summary);
    popoverEl.style.display = 'block';

    const anchorRect = anchorEl.getBoundingClientRect();
    const vWidth = window.innerWidth || 1024;
    const vHeight = window.innerHeight || 768;
    const popWidth = 220;
    const popHeight = 110;

    let left = anchorRect.right + 8;
    if (left + popWidth > vWidth - 10) {
      left = Math.max(10, anchorRect.left - popWidth - 8);
    }
    let top = anchorRect.top - 4;
    if (top + popHeight > vHeight - 10) {
      top = Math.max(10, vHeight - popHeight - 10);
    }

    popoverEl.style.top = `${Math.round(top)}px`;
    popoverEl.style.left = `${Math.round(left)}px`;
    activeStatusPopoverEl = popoverEl;
  }

  function hideStatusPopover(popoverEl, delayMs = 120) {
    if (!popoverEl) popoverEl = activeStatusPopoverEl;
    if (!popoverEl) return;

    if (delayMs > 0) {
      if (statusPopoverHideTimer) clearTimeout(statusPopoverHideTimer);
      statusPopoverHideTimer = setTimeout(() => {
        popoverEl.style.display = 'none';
        statusPopoverHideTimer = null;
      }, delayMs);
    } else {
      popoverEl.style.display = 'none';
    }
  }

  function createOrUpdateProjectBadge(headerElement, projectLabel, summary) {
    const iconContainer =
      headerElement.querySelector('.relative.inline-flex') ||
      headerElement.querySelector('[class*="relative"][class*="inline-flex"]') ||
      headerElement.querySelector('svg')?.parentElement;

    if (!iconContainer) return null;

    if (!iconContainer.style.position && window.getComputedStyle(iconContainer).position === 'static') {
      iconContainer.style.position = 'relative';
    }

    let badge = iconContainer.querySelector('.agy-project-task-badge');

    if (!summary || !summary.isVisible) {
      if (badge && badge.style.display !== 'none') {
        badge.style.display = 'none';
      }
      return null;
    }

    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'agy-project-task-badge';
      iconContainer.appendChild(badge);

      badge.addEventListener('mouseenter', (e) => {
        e.stopPropagation();
        const popover = getOrCreateStatusPopover();
        const curSummary = badge.__currentSummary__ || summary;
        showStatusPopover(popover, badge, projectLabel, curSummary);
      });

      badge.addEventListener('mouseleave', () => {
        const popover = getOrCreateStatusPopover();
        hideStatusPopover(popover);
      });
    }

    badge.__currentSummary__ = summary;

    const projAttr = projectLabel || '';
    if (badge.getAttribute('data-project') !== projAttr) {
      badge.setAttribute('data-project', projAttr);
    }

    const ariaLabel = `${summary.runningCount} tasks running`;
    if (badge.getAttribute('aria-label') !== ariaLabel) {
      badge.setAttribute('aria-label', ariaLabel);
    }

    const countStr = String(summary.runningCount);
    if (badge.textContent !== countStr) {
      badge.textContent = countStr;
    }

    if (badge.style.display !== 'inline-flex') {
      badge.style.display = 'inline-flex';
    }

    const nextClassName = `agy-project-task-badge agy-badge-${summary.colorType}`;
    if (badge.className !== nextClassName) {
      badge.className = nextClassName;
    }

    return badge;
  }

  function mountProjectIndicators() {
    const headers = document.querySelectorAll('[data-testid="project-header"]');
    headers.forEach((header) => {
      const projectLabel =
        header.getAttribute('data-project-label') ||
        header.querySelector('span.truncate')?.textContent?.trim() ||
        '';

      const tasksMap = projectTasksMap.get(projectLabel);
      const tasks = tasksMap ? Array.from(tasksMap.values()) : [];
      const summary = deriveProjectStatusSummary(tasks);
      createOrUpdateProjectBadge(header, projectLabel, summary);
    });
  }

  let mountRafId = null;
  function scheduleSidebarMount() {
    if (mountRafId !== null) return;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn => setTimeout(fn, 16));
    mountRafId = raf(() => {
      mountRafId = null;
      mountTriggerButtons();
      mountProjectIndicators();
    });
  }

  function updateProjectTaskStatus(scriptName, project, statusInfo) {
    const projKey = project || '__default__';
    if (!projectTasksMap.has(projKey)) {
      projectTasksMap.set(projKey, new Map());
    }
    const map = projectTasksMap.get(projKey);
    map.set(scriptName, {
      name: scriptName,
      project: projKey,
      ...statusInfo
    });
    scheduleSidebarMount();
  }

  // 4. Create and Render Popover Menu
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

  function computePopoverPlacement(anchorRect, viewportWidth, viewportHeight) {
    const vWidth = typeof viewportWidth === 'number' ? viewportWidth : (typeof window !== 'undefined' ? window.innerWidth : 1024);
    const vHeight = typeof viewportHeight === 'number' ? viewportHeight : (typeof window !== 'undefined' ? window.innerHeight : 768);
    const popoverWidth = 330;

    const spaceBelow = vHeight - anchorRect.bottom - 12;
    const spaceAbove = anchorRect.top - 12;
    const shouldFlipUp = spaceBelow < 320 && spaceAbove > spaceBelow;

    const left = Math.max(10, Math.min(anchorRect.left, vWidth - popoverWidth - 10));

    if (shouldFlipUp) {
      const maxHeight = Math.max(160, Math.min(480, spaceAbove));
      const bottom = vHeight - anchorRect.top + 6;
      return {
        isFlipped: true,
        top: 'auto',
        bottom: `${bottom}px`,
        left: `${left}px`,
        maxHeight: `${maxHeight}px`
      };
    } else {
      const maxHeight = Math.max(160, Math.min(480, spaceBelow));
      const top = anchorRect.bottom + 6;
      return {
        isFlipped: false,
        top: `${top}px`,
        bottom: 'auto',
        left: `${left}px`,
        maxHeight: `${maxHeight}px`
      };
    }
  }

  function togglePopoverMenu(anchorBtn, project) {
    const popover = ensurePopoverExists();

    if (isMenuOpen && activeAnchorBtn === anchorBtn) {
      const listEl = popover.querySelector('.agy-script-list');
      if (listEl) {
        projectScrollMap.set(activeProject || '__default__', listEl.scrollTop);
      }
      isMenuOpen = false;
      popover.style.display = 'none';
      activeAnchorBtn = null;
      return;
    }

    activeAnchorBtn = anchorBtn;
    activeProject = project;
    isMenuOpen = true;

    // Reset scriptsList to empty before fetching so previous project's scripts are never displayed
    scriptsList = [];
    packageManager = null;

    const rect = anchorBtn.getBoundingClientRect();
    const placement = computePopoverPlacement(rect);
    popover.style.top = placement.top;
    popover.style.bottom = placement.bottom;
    popover.style.left = placement.left;
    popover.style.maxHeight = placement.maxHeight;
    popover.style.display = 'flex';

    // Show immediate loading indicator with the correct project name
    renderPopoverLoading();

    fetchScriptsAndRender();
  }

  function renderPopoverLoading() {
    const popover = ensurePopoverExists();
    const projTitle = activeProject ? `Scripts (${activeProject})` : 'Package Scripts';
    popover.innerHTML = `
      <div class="agy-popover-header">
        <div class="agy-popover-title">
          <svg class="agy-script-header-icon" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 -960 960 960" fill="currentColor">
            <path d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm0-80h640v-480H160v480Zm80-120h480v-80H240v80Zm0-120 120-120-120-120 56-56 176 176-176 176-56-56Z"></path>
          </svg>
          <span class="project-title" title="${projTitle}">${projTitle}</span>
        </div>
      </div>
      <div class="agy-script-list">
        <div style="padding: 24px; text-align: center; color: #94a3b8; font-size: 12px;">Loading scripts...</div>
      </div>
    `;
  }

  function renderPopoverStarting(message) {
    const popover = ensurePopoverExists();
    const projTitle = activeProject ? `Scripts (${activeProject})` : 'Package Scripts';
    popover.innerHTML = `
      <div class="agy-popover-header">
        <div class="agy-popover-title">
          <svg class="agy-script-header-icon" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 -960 960 960" fill="currentColor">
            <path d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm0-80h640v-480H160v480Zm80-120h480v-80H240v80Zm0-120 120-120-120-120 56-56 176 176-176 176-56-56Z"></path>
          </svg>
          <span class="project-title" title="${projTitle}">${projTitle}</span>
        </div>
      </div>
      <div class="agy-script-list">
        <div style="padding: 24px; text-align: center; color: var(--agy-text-muted, #94a3b8); font-size: 12px; display: flex; flex-direction: column; align-items: center; gap: 10px;">
          <div style="width: 20px; height: 20px; border: 2px solid var(--agy-border, #334155); border-top-color: var(--agy-info-pill-color, #60a5fa); border-radius: 50%; animation: agy-spin 0.8s linear infinite;"></div>
          <span>${message || 'Starting plugin daemon...'}</span>
        </div>
      </div>
    `;
  }

  async function querySidecarInfo(csrfToken) {
    try {
      const res = await fetch('/exa.language_server_pb.LanguageServerService/GetSidecars', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Codeium-Csrf-Token': csrfToken
        },
        body: '{}'
      });
      if (!res.ok) return null;
      const data = await res.json();
      return (data.sidecars || []).find(s => s.sidecarId === 'antigravity-script-menu') || null;
    } catch {
      return null;
    }
  }

  async function manageSidecarAction(csrfToken, action) {
    try {
      const res = await fetch('/exa.language_server_pb.LanguageServerService/ManageSidecar', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Codeium-Csrf-Token': csrfToken
        },
        body: JSON.stringify({
          sidecarId: 'antigravity-script-menu',
          action,
          allProjects: true
        })
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function resolveOrStartDaemon() {
    if (isResolvingDaemon) return false;
    isResolvingDaemon = true;

    try {
      const csrfToken = window.__APP_CONFIG__?.csrfToken;
      if (!csrfToken) {
        return false;
      }

      // 1. Query current sidecar status
      let sidecar = await querySidecarInfo(csrfToken);
      if (!sidecar) {
        return false;
      }

      // 2. If running and has webPort, adopt port immediately
      if (sidecar.status === 'SIDECAR_STATUS_RUNNING' && sidecar.webPort) {
        updateDaemonPort(sidecar.webPort);
        return true;
      }

      // 3. If stopped or errored, trigger on-demand startup
      renderPopoverStarting('Starting plugin daemon...');
      const action = sidecar.status === 'SIDECAR_STATUS_ERRORED'
        ? 'SIDECAR_ACTION_RESTART'
        : 'SIDECAR_ACTION_ENABLE';

      await manageSidecarAction(csrfToken, action);

      // 4. Poll until running (500ms intervals, up to 3s max)
      const maxAttempts = 6;
      for (let i = 0; i < maxAttempts; i++) {
        await new Promise(r => setTimeout(r, 500));
        sidecar = await querySidecarInfo(csrfToken);
        if (sidecar?.status === 'SIDECAR_STATUS_RUNNING' && sidecar?.webPort) {
          updateDaemonPort(sidecar.webPort);
          return true;
        }
      }

      return false;
    } catch {
      return false;
    } finally {
      isResolvingDaemon = false;
    }
  }

  function renderPopoverError(message) {
    const popover = ensurePopoverExists();
    const projTitle = activeProject ? `Scripts (${activeProject})` : 'Package Scripts';
    popover.innerHTML = `
      <div class="agy-popover-header">
        <div class="agy-popover-title">
          <svg class="agy-script-header-icon" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 -960 960 960" fill="currentColor">
            <path d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm0-80h640v-480H160v480Zm80-120h480v-80H240v80Zm0-120 120-120-120-120 56-56 176 176-176 176-56-56Z"></path>
          </svg>
          <span class="project-title" title="${projTitle}">${projTitle}</span>
        </div>
        <button class="agy-btn-action" onclick="window.__AGY_SCRIPTS__.refresh()" title="Retry">↻</button>
      </div>
      <div class="agy-script-list">
        <div style="padding: 20px; text-align: center; color: #f87171; font-size: 12px;">
          ${message || 'Could not load scripts.'}
          <div style="margin-top: 8px;">
            <button class="agy-btn-action" onclick="window.__AGY_SCRIPTS__.refresh()">Retry</button>
          </div>
        </div>
      </div>
    `;
  }

  async function migrateLegacyLocalStorageFavorites() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      const base = getApiBase();
      const keysToMigrate = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(FAVORITES_STORAGE_PREFIX)) {
          keysToMigrate.push(k);
        }
      }

      for (const k of keysToMigrate) {
        const raw = window.localStorage.getItem(k);
        const projKey = k.slice(FAVORITES_STORAGE_PREFIX.length);
        const proj = projKey === '__default__' ? null : projKey;
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr) && arr.length > 0) {
            const projParam = proj ? `?project=${encodeURIComponent(proj)}` : '';
            await fetch(`${base}/api/favorites${projParam}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ favorites: arr })
            });
          }
        }
        window.localStorage.removeItem(k);
      }
    } catch {}
  }

  async function fetchScriptsAndRender(isRetryAfterResolve = false) {
    try {
      const base = getApiBase();
      const url = activeProject
        ? `${base}/api/scripts?project=${encodeURIComponent(activeProject)}`
        : `${base}/api/scripts`;
      const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) {
        renderPopoverError(`Failed to load (HTTP ${res.status})`);
        return;
      }
      const data = await res.json();
      scriptsList = data.scripts || [];
      packageManager = data.packageManager?.name || 'npm';
      if (Array.isArray(scriptsList)) {
        const projKey = activeProject || '__default__';
        if (!projectTasksMap.has(projKey)) {
          projectTasksMap.set(projKey, new Map());
        }
        const map = projectTasksMap.get(projKey);
        for (const s of scriptsList) {
          map.set(s.name, {
            name: s.name,
            project: projKey,
            ...s
          });
        }
        scheduleSidebarMount();
      }
      renderPopoverContent();
      migrateLegacyLocalStorageFavorites();
    } catch (err) {
      if (!isRetryAfterResolve) {
        const resolved = await resolveOrStartDaemon();
        if (resolved) {
          return fetchScriptsAndRender(true);
        }
      }
      renderPopoverError('Plugin daemon not connected. Click retry.');
    }
  }

  function renderPopoverContent() {
    const popover = ensurePopoverExists();
    const pm = packageManager || 'npm';
    const projTitle = activeProject ? `Scripts (${activeProject})` : 'Package Scripts';
    const key = activeProject || '__default__';

    // Capture current scroll before modifying innerHTML if currently displaying scripts
    const currentListEl = popover.querySelector('.agy-script-list');
    if (currentListEl && currentListEl.querySelector('.agy-script-item')) {
      projectScrollMap.set(key, currentListEl.scrollTop);
    }
    const savedScroll = projectScrollMap.get(key) || 0;

    let itemsHtml = '';
    if (scriptsList.length === 0) {
      itemsHtml = `<div style="padding: 18px; text-align: center; color: var(--agy-text-muted, #94a3b8); font-size: 12px;">No scripts found in package.json</div>`;
    } else {
      const favorites = loadFavorites(activeProject);
      for (const s of scriptsList) {
        if (s.isFavorite) favorites.add(s.name);
      }
      const sortedScripts = sortScriptsWithFavorites(scriptsList, favorites);
      itemsHtml = sortedScripts.map(s => {
        const isRunning = s.status === 'running';
        const isFav = favorites.has(s.name) || Boolean(s.isFavorite);
        const timerText = isRunning && s.durationMs ? ` (${Math.round(s.durationMs / 1000)}s)` : '';
        const projAttr = activeProject ? encodeURIComponent(activeProject) : '';
        return `
          <div class="agy-script-item" data-script="${s.name}">
            <button class="agy-star-btn ${isFav ? 'favorited' : ''}" onclick="window.__AGY_SCRIPTS__.toggleFavorite('${s.name}', '${projAttr}', event)" title="${isFav ? 'Remove from favorites' : 'Mark as favorite'}">
              <svg class="agy-star-icon" viewBox="0 0 24 24">
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
              </svg>
            </button>
            <div class="agy-script-info">
              <div style="display:flex; align-items:center; gap:6px;">
                <span class="agy-status-dot ${s.status}"></span>
                <span class="agy-script-name">${s.name}</span>
                <span style="font-size:10px; color:var(--agy-text-muted, #64748b);">${timerText}</span>
              </div>
              <span class="agy-script-cmd">${s.command || ''}</span>
            </div>
            <div class="agy-script-actions">
              ${isRunning
                ? `<button class="agy-btn-action stop" onclick="window.__AGY_SCRIPTS__.stopScript('${s.name}', '${projAttr}')">⏹ Stop</button>`
                : `<button class="agy-btn-action run" onclick="window.__AGY_SCRIPTS__.runScript('${s.name}', '${projAttr}')">▶ Run</button>`
              }
              <button class="agy-btn-action" onclick="window.__AGY_SCRIPTS__.openTab('${s.name}', '${projAttr}')">Logs</button>
            </div>
          </div>
        `;
      }).join('');
    }

    popover.innerHTML = `
      <div class="agy-popover-header">
        <div class="agy-popover-title">
          <svg class="agy-script-header-icon" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 -960 960 960" fill="currentColor">
            <path d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm0-80h640v-480H160v480Zm80-120h480v-80H240v80Zm0-120 120-120-120-120 56-56 176 176-176 176-56-56Z"></path>
          </svg>
          <span class="project-title" title="${projTitle}">${projTitle}</span>
          <span class="agy-pm-badge">${pm}</span>
        </div>
        <button class="agy-btn-action" onclick="window.__AGY_SCRIPTS__.refresh()" title="Refresh scripts">↻</button>
      </div>
      <div class="agy-script-list">${itemsHtml}</div>
    `;

    // Restore scroll position and attach scroll listener to persist position
    const newListEl = popover.querySelector('.agy-script-list');
    if (newListEl) {
      if (savedScroll > 0) {
        newListEl.scrollTop = savedScroll;
      }
      newListEl.addEventListener('scroll', () => {
        projectScrollMap.set(key, newListEl.scrollTop);
      }, { passive: true });
    }
  }

  // 5. Native Side Panel Tab & Logs Manager
  class SidePanelTabManager {
    constructor(options = {}) {
      this.apiBase = options.apiBase || getApiBase();
      this.sendWsMessage = options.sendWsMessage || (() => false);
      this.onViewStateChange = options.onViewStateChange || (() => {});
      this.openTabs = new Map();
      this.activeTabKey = null;
      this.observer = null;

      this.ensureHostMounted();
      this.setupNativeInterception();
    }

    getTabKey(scriptName, project = null) {
      return project ? `${project}::${scriptName}` : scriptName;
    }

    ensureHostMounted() {
      const bodyContainer = document.querySelector('div[data-side-panel-body]');
      if (!bodyContainer) return null;

      let host = document.getElementById('agy-sidepanel-logs-host');
      if (!host) {
        host = document.createElement('div');
        host.id = 'agy-sidepanel-logs-host';
        host.className = 'agy-sidepanel-logs-host';
        host.style.cssText = 'position:absolute; inset:0; z-index:20; display:none; flex-direction:column; background:var(--content, var(--background, #090d16)); overflow:hidden; font-family:var(--font-mono, monospace);';
        bodyContainer.style.position = 'relative';
        bodyContainer.appendChild(host);
      }
      return host;
    }

    ensureSidePanelExpanded() {
      const toggleBtn = document.querySelector('button[data-testid="toggle-aux-sidebar"]');
      if (toggleBtn && toggleBtn.getAttribute('aria-expanded') === 'false') {
        toggleBtn.click();
      }
    }

    getStripContainer() {
      return (
        document.querySelector('div[data-side-panel-strip] > .flex.items-center.overflow-x-auto') ||
        document.querySelector('div[data-side-panel-strip]')
      );
    }

    setupNativeInterception() {
      const strip = document.querySelector('div[data-side-panel-strip]');
      if (strip && !strip.__agy_intercepted__) {
        strip.__agy_intercepted__ = true;
        strip.addEventListener('click', (e) => {
          const scriptTab = e.target.closest('.agy-script-tab');
          if (scriptTab) return;
          const nativeTab = e.target.closest('button, [role="tab"], .agy-aux-tab:not(.agy-script-tab)');
          if (nativeTab) {
            this.deactivateAllScriptTabs();
          }
        });
      }

      const ObserverClass = (typeof window !== 'undefined' && window.MutationObserver) || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
      if (ObserverClass) {
        this.observer = new ObserverClass(() => {
          this.ensureHostMounted();
          this.reconcileTabsDom();
        });
        const panelRoot = document.querySelector('[data-testid="aux-sidebar"]') || document.body;
        this.observer.observe(panelRoot, { childList: true, subtree: true });
      }
    }

    reconcileTabsDom() {
      const strip = this.getStripContainer();
      if (!strip) return;

      for (const [key, tab] of this.openTabs.entries()) {
        if (!strip.contains(tab.tabEl)) {
          strip.appendChild(tab.tabEl);
        }
      }
    }

    openTab(scriptName, project = null, initialStatus = 'idle') {
      this.ensureSidePanelExpanded();
      const host = this.ensureHostMounted();
      const strip = this.getStripContainer();
      const key = this.getTabKey(scriptName, project);

      if (this.openTabs.has(key)) {
        this.activateTab(key);
        return;
      }

      // Create tab element
      const tabEl = document.createElement('div');
      tabEl.className = 'agy-aux-tab agy-script-tab flex items-center h-full px-2.5 py-1 text-xs border-r border-border cursor-pointer select-none transition-colors text-secondary-foreground hover:bg-muted/50';
      tabEl.dataset.script = scriptName;
      if (project) tabEl.dataset.project = project;

      const displayTitle = project ? `[${project}] ${scriptName}` : scriptName;
      tabEl.innerHTML = `
        <span class="agy-tab-status-dot agy-status-dot ${initialStatus}" style="width:7px; height:7px; border-radius:50%; margin-right:5px; flex-shrink:0;"></span>
        <span class="agy-tab-icon font-mono mr-1" style="color:var(--color-primary, #3b82f6); font-weight:bold;">⚡</span>
        <span class="agy-tab-title truncate" style="max-width:130px;" title="${displayTitle}">${displayTitle}</span>
        <button class="agy-tab-close ml-1.5 p-0.5 rounded text-muted-foreground hover:text-foreground" title="Close log tab" style="border:none; background:transparent; cursor:pointer; font-size:11px; line-height:1; padding:2px 4px;">✕</button>
      `;

      // Create view container
      const viewEl = document.createElement('div');
      viewEl.className = 'agy-script-log-view';
      viewEl.dataset.script = scriptName;
      if (project) viewEl.dataset.project = project;
      viewEl.style.cssText = 'display:none; flex-direction:column; height:100%; width:100%; overflow:hidden;';

      viewEl.innerHTML = `
        <div class="agy-sidepanel-view-header" style="display:flex; align-items:center; justify-content:space-between; padding:8px 12px; background:var(--shell, var(--sidebar, #111827)); border-bottom:1px solid var(--border, rgba(255,255,255,0.1)); font-family:var(--font-sans, sans-serif); font-size:12px;">
          <div style="display:flex; align-items:center; gap:6px; overflow:hidden;">
            <span class="agy-status-dot ${initialStatus}" style="width:7px; height:7px; border-radius:50%;"></span>
            <span style="font-weight:600; color:var(--foreground, #f8fafc); white-space:nowrap; text-overflow:ellipsis; overflow:hidden;">${displayTitle}</span>
          </div>
          <div style="display:flex; align-items:center; gap:6px;">
            <input type="text" class="agy-search-input" placeholder="Search..." style="background:var(--muted, #1f2937); border:1px solid var(--border, rgba(255,255,255,0.12)); border-radius:4px; color:var(--foreground, #f3f4f6); padding:2px 6px; font-size:11px; width:100px; outline:none;" />
            <button class="agy-btn-action agy-btn-clear" style="padding:2px 6px; font-size:11px; border:1px solid var(--border, rgba(255,255,255,0.15)); border-radius:4px; background:transparent; color:var(--foreground, #e2e8f0); cursor:pointer;">Clear</button>
            <button class="agy-btn-action agy-btn-copy" style="padding:2px 6px; font-size:11px; border:1px solid var(--border, rgba(255,255,255,0.15)); border-radius:4px; background:transparent; color:var(--foreground, #e2e8f0); cursor:pointer;">Copy</button>
          </div>
        </div>
        <div class="agy-terminal-body" style="flex:1; padding:10px 12px; overflow-y:auto; color:var(--foreground, #e2e8f0); font-size:12px; line-height:1.5; white-space:pre-wrap; word-break:break-all; background:var(--content, var(--background, #090d16));"></div>
        <div class="agy-sidepanel-stdin-dock" style="background:var(--shell, var(--sidebar, #111827)); border-top:1px solid var(--border, rgba(255,255,255,0.1)); padding:6px 10px; display:flex; flex-direction:column; gap:4px; font-family:var(--font-sans, sans-serif);">
          <div style="display:flex; align-items:center; gap:6px;">
            <span style="font-family:var(--font-mono, monospace); color:var(--color-primary, #3b82f6); font-weight:bold; font-size:13px;">❯</span>
            <input type="text" class="agy-stdin-input" placeholder="Type input or confirmation... (Press Enter)" style="flex:1; background:var(--muted, #1f2937); border:1px solid var(--border, rgba(255,255,255,0.15)); border-radius:4px; color:var(--foreground, #f3f4f6); padding:4px 8px; font-size:12px; font-family:var(--font-mono, monospace); outline:none;" />
            <button class="agy-btn-action agy-btn-stdin-val" data-val="y" style="padding:3px 8px; font-size:11px; font-weight:bold; border:1px solid rgba(52,211,153,0.3); border-radius:4px; background:rgba(52,211,153,0.1); color:#34d399; cursor:pointer;" title="Send 'y'">[y]</button>
            <button class="agy-btn-action agy-btn-stdin-val" data-val="n" style="padding:3px 8px; font-size:11px; font-weight:bold; border:1px solid rgba(248,113,113,0.3); border-radius:4px; background:rgba(248,113,113,0.1); color:#f87171; cursor:pointer;" title="Send 'n'">[n]</button>
            <button class="agy-btn-action agy-btn-stdin-send" style="padding:3px 10px; font-size:11px; font-weight:500; border:1px solid var(--border, rgba(255,255,255,0.15)); border-radius:4px; background:var(--muted, #1f2937); color:var(--foreground, #e2e8f0); cursor:pointer;">Send</button>
          </div>
          <div style="display:flex; align-items:center; justify-content:space-between; font-size:10px; color:var(--muted-foreground, #94a3b8); padding-top:2px;">
            <label style="display:flex; align-items:center; gap:4px; cursor:pointer;">
              <input type="checkbox" class="agy-autoscroll-chk" checked /> Auto-scroll
            </label>
            <span class="agy-log-lines-count">0 lines</span>
          </div>
        </div>
      `;

      const tabRecord = {
        key,
        scriptName,
        project,
        status: initialStatus,
        tabEl,
        viewEl,
        logs: [],
        autoScroll: true,
        filterText: ''
      };

      this.openTabs.set(key, tabRecord);
      this.bindTabEvents(tabRecord);

      if (strip) strip.appendChild(tabEl);
      if (host) host.appendChild(viewEl);

      this.fetchInitialLogs(tabRecord);
      this.activateTab(key);
    }

    bindTabEvents(tabRecord) {
      const { tabEl, viewEl, scriptName, project } = tabRecord;

      tabEl.addEventListener('click', (e) => {
        if (e.target.closest('.agy-tab-close')) {
          e.stopPropagation();
          this.closeTab(tabRecord.key);
          return;
        }
        this.activateTab(tabRecord.key);
      });

      viewEl.querySelector('.agy-btn-clear')?.addEventListener('click', () => {
        tabRecord.logs = [];
        this.renderViewLogs(tabRecord);
        const base = this.apiBase;
        const url = project
          ? `${base}/api/scripts/${encodeURIComponent(scriptName)}/clear?project=${encodeURIComponent(project)}`
          : `${base}/api/scripts/${encodeURIComponent(scriptName)}/clear`;
        fetch(url, { method: 'POST' }).catch(() => {});
      });

      viewEl.querySelector('.agy-btn-copy')?.addEventListener('click', () => {
        const text = tabRecord.logs.map(l => l.text).join('');
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(text);
        }
      });

      const searchInput = viewEl.querySelector('.agy-search-input');
      searchInput?.addEventListener('input', (e) => {
        tabRecord.filterText = e.target.value.toLowerCase();
        this.renderViewLogs(tabRecord);
      });

      viewEl.querySelector('.agy-autoscroll-chk')?.addEventListener('change', (e) => {
        tabRecord.autoScroll = e.target.checked;
      });

      const stdinInput = viewEl.querySelector('.agy-stdin-input');
      const sendBtn = viewEl.querySelector('.agy-btn-stdin-send');

      const doSend = (data) => {
        if (!data) return;
        this.sendStdinInput(scriptName, project, data);
        if (stdinInput) stdinInput.value = '';
      };

      stdinInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          doSend(stdinInput.value);
        }
      });

      sendBtn?.addEventListener('click', () => {
        if (stdinInput) doSend(stdinInput.value);
      });

      viewEl.querySelectorAll('.agy-btn-stdin-val').forEach(btn => {
        btn.addEventListener('click', () => {
          const val = btn.dataset.val;
          if (val) doSend(val);
        });
      });
    }

    sendStdinInput(scriptName, project, text) {
      this.sendWsMessage({
        type: 'input',
        action: 'input',
        scriptName,
        project,
        data: text
      });

      const base = this.apiBase;
      const url = `${base}/api/scripts/${encodeURIComponent(scriptName)}/input`;
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: text, project })
      }).catch(() => {});
    }

    async fetchInitialLogs(tabRecord) {
      try {
        const base = this.apiBase;
        const url = tabRecord.project
          ? `${base}/api/scripts/${encodeURIComponent(tabRecord.scriptName)}/logs?project=${encodeURIComponent(tabRecord.project)}`
          : `${base}/api/scripts/${encodeURIComponent(tabRecord.scriptName)}/logs`;
        const res = await fetch(url);
        if (res.ok) {
          const data = await res.json();
          const initial = data.logs || [];
          if (tabRecord.logs.length === 0) {
            tabRecord.logs = initial;
          } else {
            const existingTexts = new Set(tabRecord.logs.map(l => l.text));
            const newEntries = initial.filter(l => !existingTexts.has(l.text));
            tabRecord.logs = [...newEntries, ...tabRecord.logs];
          }
          this.renderViewLogs(tabRecord);
        }
      } catch {}
    }

    activateTab(key) {
      const tab = this.openTabs.get(key);
      if (!tab) return;

      this.activeTabKey = key;
      const host = this.ensureHostMounted();
      if (host) host.style.display = 'flex';

      const strip = this.getStripContainer();
      if (strip) {
        strip.querySelectorAll('.agy-aux-tab, [role="tab"], button').forEach(el => {
          if (!el.classList.contains('agy-script-tab')) {
            el.classList.remove('bg-secondary', 'text-foreground');
            el.classList.add('bg-transparent', 'text-secondary-foreground');
          }
        });
      }

      for (const [k, t] of this.openTabs.entries()) {
        if (k === key) {
          t.tabEl.classList.add('bg-secondary', 'text-foreground');
          t.tabEl.classList.remove('bg-transparent', 'text-secondary-foreground');
          t.viewEl.style.display = 'flex';
          this.renderViewLogs(t);
        } else {
          t.tabEl.classList.remove('bg-secondary', 'text-foreground');
          t.tabEl.classList.add('bg-transparent', 'text-secondary-foreground');
          t.viewEl.style.display = 'none';
        }
      }

      this.onViewStateChange(tab.scriptName, tab.project, true);
    }

    deactivateAllScriptTabs() {
      this.activeTabKey = null;
      const host = document.getElementById('agy-sidepanel-logs-host');
      if (host) host.style.display = 'none';

      for (const t of this.openTabs.values()) {
        t.tabEl.classList.remove('bg-secondary', 'text-foreground');
        t.tabEl.classList.add('bg-transparent', 'text-secondary-foreground');
        t.viewEl.style.display = 'none';
      }

      this.onViewStateChange(null, null, document.hasFocus ? document.hasFocus() : true);
    }

    closeTab(key) {
      const tab = this.openTabs.get(key);
      if (!tab) return;

      tab.tabEl.remove();
      tab.viewEl.remove();
      this.openTabs.delete(key);

      if (this.activeTabKey === key) {
        const remainingKeys = Array.from(this.openTabs.keys());
        if (remainingKeys.length > 0) {
          this.activateTab(remainingKeys[remainingKeys.length - 1]);
        } else {
          this.deactivateAllScriptTabs();
          const strip = this.getStripContainer();
          const firstNative = strip?.querySelector('button:not(.agy-script-tab), [role="tab"]:not(.agy-script-tab)');
          if (firstNative) firstNative.click();
        }
      }
    }

    appendLog(scriptName, project, entry) {
      const key = this.getTabKey(scriptName, project);
      const tab = this.openTabs.get(key);
      if (!tab) return;

      tab.logs.push(entry);
      if (tab.logs.length > 2000) {
        tab.logs = tab.logs.slice(-2000);
      }

      if (this.activeTabKey === key) {
        this.renderViewLogs(tab);
      }
    }

    updateStatus(scriptName, project, statusInfo) {
      const key = this.getTabKey(scriptName, project);
      const tab = this.openTabs.get(key);
      if (!tab) return;

      tab.status = statusInfo.status;
      const dot1 = tab.tabEl.querySelector('.agy-tab-status-dot');
      if (dot1) dot1.className = `agy-tab-status-dot agy-status-dot ${tab.status}`;

      const dot2 = tab.viewEl.querySelector('.agy-status-dot');
      if (dot2) dot2.className = `agy-status-dot ${tab.status}`;

      const isRunning = tab.status === 'running';
      const stdinInput = tab.viewEl.querySelector('.agy-stdin-input');
      const sendBtn = tab.viewEl.querySelector('.agy-btn-stdin-send');
      const actionBtns = tab.viewEl.querySelectorAll('.agy-btn-stdin-val');

      if (stdinInput) {
        stdinInput.disabled = !isRunning;
        stdinInput.placeholder = isRunning
          ? 'Type input or confirmation... (Press Enter)'
          : 'Process not running (input disabled)';
        stdinInput.style.opacity = isRunning ? '1' : '0.5';
      }
      if (sendBtn) {
        sendBtn.disabled = !isRunning;
        sendBtn.style.opacity = isRunning ? '1' : '0.5';
      }
      actionBtns.forEach(btn => {
        btn.disabled = !isRunning;
        btn.style.opacity = isRunning ? '1' : '0.5';
      });
    }

    renderViewLogs(tab) {
      const body = tab.viewEl.querySelector('.agy-terminal-body');
      const countEl = tab.viewEl.querySelector('.agy-log-lines-count');
      if (!body) return;

      let filtered = tab.logs;
      if (tab.filterText) {
        filtered = tab.logs.filter(e => e.text.toLowerCase().includes(tab.filterText));
      }

      body.innerHTML = filtered.map(e => {
        if (e.stream === 'stdin' || e.type === 'stdin') {
          return `<span class="agy-stdin-echo">${escapeHtml(e.text)}</span>`;
        }
        return ansiToHtml(e.text);
      }).join('');

      if (countEl) countEl.textContent = `${tab.logs.length} lines`;

      if (tab.autoScroll) {
        body.scrollTop = body.scrollHeight;
      }
    }

    destroy() {
      if (this.observer) {
        this.observer.disconnect();
        this.observer = null;
      }
      for (const key of Array.from(this.openTabs.keys())) {
        this.closeTab(key);
      }
      const host = document.getElementById('agy-sidepanel-logs-host');
      if (host) host.remove();
    }
  }

  function notifyViewState(scriptName, project, isFocused) {
    const base = getApiBase();
    fetch(`${base}/api/view-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activeScript: scriptName, project, isFocused })
    }).catch(() => {});
  }

  const tabManager = new SidePanelTabManager({
    apiBase: getApiBase(),
    sendWsMessage: (msg) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
        return true;
      }
      return false;
    },
    onViewStateChange: (script, project, isFocused) => {
      notifyViewState(script, project, isFocused);
    }
  });
  window.__AGY_SCRIPTS_TAB_MGR__ = tabManager;

  // 6. WebSocket Live Stream Connection
  function connectWebSocket() {
    if (wsReconnectTimer) {
      clearTimeout(wsReconnectTimer);
      wsReconnectTimer = null;
    }
    try {
      ws = new WebSocket(getWsUrl());
      window.__AGY_SCRIPTS_WS__ = ws;
      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'log') {
            tabManager.appendLog(data.scriptName, data.project, data.entry);
          } else if (data.type === 'status') {
            const matchesProject = !data.project || !activeProject || data.project === activeProject;
            if (matchesProject) {
              const item = scriptsList.find(s => s.name === data.scriptName);
              if (item) {
                item.status = data.statusInfo.status;
                item.durationMs = data.statusInfo.durationMs;
                item.exitCode = data.statusInfo.exitCode;
              }
              if (isMenuOpen) renderPopoverContent();
            }
            tabManager.updateStatus(data.scriptName, data.project, data.statusInfo);
            updateProjectTaskStatus(data.scriptName, data.project, data.statusInfo);
          } else if (data.type === 'scripts_changed') {
            if (isMenuOpen) fetchScriptsAndRender();
          } else if (data.type === 'favorites_changed') {
            const matchesProject = !data.project || !activeProject || data.project === activeProject;
            if (matchesProject) {
              if (data.favorites && Array.isArray(data.favorites)) {
                const favSet = new Set(data.favorites);
                for (const s of scriptsList) {
                  s.isFavorite = favSet.has(s.name);
                }
              } else if (data.scriptName && typeof data.isFavorite === 'boolean') {
                const item = scriptsList.find(s => s.name === data.scriptName);
                if (item) item.isFavorite = data.isFavorite;
              }
              if (isMenuOpen) renderPopoverContent();
            }
          }
        } catch {}
      };
      ws.onclose = () => {
        if (!wsReconnectTimer) {
          wsReconnectTimer = setTimeout(connectWebSocket, 3000);
        }
      };
      ws.onerror = () => {
        try { ws.close(); } catch {}
      };
    } catch {
      if (!wsReconnectTimer) {
        wsReconnectTimer = setTimeout(connectWebSocket, 3000);
      }
    }
  }

  // 7. Global Actions exposed to window
  window.__AGY_SCRIPTS__ = {
    runScript: async (name, project) => {
      const base = getApiBase();
      const proj = project ? decodeURIComponent(project) : null;
      const url = proj
        ? `${base}/api/scripts/${encodeURIComponent(name)}/run?project=${encodeURIComponent(proj)}`
        : `${base}/api/scripts/${encodeURIComponent(name)}/run`;
      await fetch(url, { method: 'POST' });
      fetchScriptsAndRender();
    },
    stopScript: async (name, project) => {
      const base = getApiBase();
      const proj = project ? decodeURIComponent(project) : null;
      const url = proj
        ? `${base}/api/scripts/${encodeURIComponent(name)}/stop?project=${encodeURIComponent(proj)}`
        : `${base}/api/scripts/${encodeURIComponent(name)}/stop`;
      await fetch(url, { method: 'POST' });
      fetchScriptsAndRender();
    },
    openTab: (name, project) => {
      const proj = project ? decodeURIComponent(project) : null;
      const item = scriptsList.find(s => s.name === name);
      tabManager.openTab(name, proj, item?.status || 'idle');
    },
    openLogDrawer: (name, project) => {
      const proj = project ? decodeURIComponent(project) : null;
      const item = scriptsList.find(s => s.name === name);
      tabManager.openTab(name, proj, item?.status || 'idle');
    },
    closeTab: (name, project) => {
      const proj = project ? decodeURIComponent(project) : null;
      tabManager.closeTab(tabManager.getTabKey(name, proj));
    },
    closeLogDrawer: () => {
      if (tabManager.activeTabKey) {
        tabManager.closeTab(tabManager.activeTabKey);
      }
    },
    toggleFavorite: async (name, project, event) => {
      if (event && typeof event.stopPropagation === 'function') {
        event.stopPropagation();
      }
      const proj = project ? decodeURIComponent(project) : activeProject;

      // 1. Optimistic local update
      const item = scriptsList.find(s => s.name === name);
      const nextIsFav = item ? !item.isFavorite : true;
      if (item) {
        item.isFavorite = nextIsFav;
      }
      const localResult = toggleScriptFavorite(name, proj);
      renderPopoverContent();

      // 2. Dispatch to daemon REST API
      try {
        const base = getApiBase();
        const projParam = proj ? `?project=${encodeURIComponent(proj)}` : '';
        const url = `${base}/api/scripts/${encodeURIComponent(name)}/favorite${projParam}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isFavorite: item ? item.isFavorite : localResult.isFavorite })
        });
        if (res.ok) {
          const data = await res.json();
          if (item && typeof data.isFavorite === 'boolean') {
            item.isFavorite = data.isFavorite;
          }
        }
      } catch (err) {
        console.warn('[antigravity-script-menu] Failed to persist favorite to daemon:', err);
      }
    },
    refresh: fetchScriptsAndRender,
    resolveOrStartDaemon,
    updateDaemonPort,
    computePopoverPlacement,
    mountProjectIndicators,
    deriveProjectStatusSummary,
    projectTasksMap
  };

  // 8. Lifecycle & Observers
  injectStyles();
  mountTriggerButtons();
  mountProjectIndicators();
  connectWebSocket();

  // Watch for sidebar DOM updates to mount buttons and indicators as project list updates
  const getSidebarTarget = () =>
    document.querySelector('[data-testid="conversation-list-sidebar"]') ||
    document.querySelector('[data-testid="sidebar-split"]') ||
    document.body;

  let currentObservedTarget = getSidebarTarget();
  const observer = new MutationObserver(() => {
    // If initially observing document.body, migrate to specific sidebar container when available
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

  // Global document click listener to close popover when clicking outside
  document.addEventListener('click', (e) => {
    if (!isMenuOpen) return;
    const popover = document.getElementById('agy-scripts-popover');
    if (popover && !popover.contains(e.target) && !e.target.closest('.agy-scripts-trigger-btn')) {
      const listEl = popover.querySelector('.agy-script-list');
      if (listEl) {
        projectScrollMap.set(activeProject || '__default__', listEl.scrollTop);
      }
      isMenuOpen = false;
      popover.style.display = 'none';
      activeAnchorBtn = null;
    }
  });

  // Escape listener
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (isMenuOpen) {
        const popover = document.getElementById('agy-scripts-popover');
        const listEl = popover?.querySelector('.agy-script-list');
        if (listEl) {
          projectScrollMap.set(activeProject || '__default__', listEl.scrollTop);
        }
        isMenuOpen = false;
        if (popover) popover.style.display = 'none';
        activeAnchorBtn = null;
      }
      if (tabManager.activeTabKey) {
        tabManager.deactivateAllScriptTabs();
      }
    }
  });

  // Window focus listener
  window.addEventListener('focus', () => {
    if (tabManager.activeTabKey) {
      const tab = tabManager.openTabs.get(tabManager.activeTabKey);
      if (tab) notifyViewState(tab.scriptName, tab.project, true);
    }
  });
  window.addEventListener('blur', () => {
    if (tabManager.activeTabKey) {
      const tab = tabManager.openTabs.get(tabManager.activeTabKey);
      if (tab) notifyViewState(tab.scriptName, tab.project, false);
    }
  });

})();
