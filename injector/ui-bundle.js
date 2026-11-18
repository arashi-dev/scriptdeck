(function () {
  // Clean up previous observer and elements if hot-reloading
  if (window.__AGY_SCRIPTS_OBSERVER__) {
    try { window.__AGY_SCRIPTS_OBSERVER__.disconnect(); } catch {}
  }
  if (window.__AGY_SCRIPTS_WS__) {
    try { window.__AGY_SCRIPTS_WS__.close(); } catch {}
  }
  document.querySelectorAll('.agy-scripts-trigger-btn, #agy-scripts-trigger-btn').forEach(b => b.remove());
  document.getElementById('agy-scripts-popover')?.remove();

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
        max-height: 380px;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .agy-script-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 7px 10px;
        border-radius: 8px;
        background: var(--agy-card-bg, rgba(255, 255, 255, 0.03));
        border: 1px solid var(--agy-card-border, transparent);
        transition: all 0.12s ease;
      }
      .agy-script-item:hover {
        background: var(--agy-toolbar-btn-hover, rgba(255, 255, 255, 0.07));
        border-color: var(--agy-border, rgba(255, 255, 255, 0.08));
      }
      .agy-script-info {
        display: flex;
        flex-direction: column;
        overflow: hidden;
        margin-right: 8px;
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

      /* Slide-Out Terminal Log Drawer */
      #agy-log-drawer {
        position: fixed;
        top: 0;
        right: 0;
        width: 580px;
        height: 100vh;
        background: var(--content, var(--background, #090d16));
        border-left: 1px solid var(--agy-border, var(--border, rgba(255, 255, 255, 0.12)));
        box-shadow: -10px 0 35px rgba(0, 0, 0, 0.65);
        display: flex;
        flex-direction: column;
        z-index: 99995;
        transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
        transform: translateX(100%);
        font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace);
      }
      #agy-log-drawer.open {
        transform: translateX(0);
      }
      .agy-drawer-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 12px 16px;
        background: var(--shell, var(--sidebar, #111827));
        border-bottom: 1px solid var(--border, rgba(255, 255, 255, 0.1));
        font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
      }
      .agy-drawer-title-box {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 13px;
        font-weight: 600;
        color: var(--foreground, #f8fafc);
        overflow: hidden;
      }
      .agy-drawer-controls {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .agy-search-input {
        background: var(--muted, #1f2937);
        border: 1px solid var(--border, rgba(255, 255, 255, 0.12));
        border-radius: 5px;
        color: var(--foreground, #f3f4f6);
        padding: 3px 8px;
        font-size: 11px;
        width: 120px;
        outline: none;
      }
      .agy-search-input:focus {
        border-color: var(--color-primary, #3b82f6);
      }
      .agy-drawer-body {
        flex: 1;
        padding: 12px 14px;
        overflow-y: auto;
        color: var(--foreground, #e2e8f0);
        font-size: 12px;
        line-height: 1.5;
        white-space: pre-wrap;
        word-break: break-all;
        background: var(--content, var(--background, #090d16));
      }
      .agy-drawer-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 8px 14px;
        background: var(--shell, var(--sidebar, #111827));
        border-top: 1px solid var(--border, rgba(255, 255, 255, 0.08));
        font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, sans-serif);
        font-size: 11px;
        color: var(--muted-foreground, #94a3b8);
      }
      @keyframes agy-spin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
    `;
  }

  // 2. ANSI Parser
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
    const popoverWidth = 330;
    popover.style.top = `${rect.bottom + 6}px`;
    popover.style.left = `${Math.max(10, Math.min(rect.left, window.innerWidth - popoverWidth - 10))}px`;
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
      renderPopoverContent();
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
      itemsHtml = scriptsList.map(s => {
        const isRunning = s.status === 'running';
        const timerText = isRunning && s.durationMs ? ` (${Math.round(s.durationMs / 1000)}s)` : '';
        const projAttr = activeProject ? encodeURIComponent(activeProject) : '';
        return `
          <div class="agy-script-item" data-script="${s.name}">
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
              <button class="agy-btn-action" onclick="window.__AGY_SCRIPTS__.openLogDrawer('${s.name}', '${projAttr}')">Logs</button>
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

  // 5. Slide-Out Log Drawer
  function ensureDrawerExists() {
    let drawer = document.getElementById('agy-log-drawer');
    if (!drawer) {
      drawer = document.createElement('div');
      drawer.id = 'agy-log-drawer';
      drawer.innerHTML = `
        <div class="agy-drawer-header">
          <div class="agy-drawer-title-box">
            <span id="agy-drawer-status-dot" class="agy-status-dot idle"></span>
            <span id="agy-drawer-script-name" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:280px;">Script Logs</span>
          </div>
          <div class="agy-drawer-controls">
            <input type="text" id="agy-log-search" class="agy-search-input" placeholder="Search logs..." />
            <button class="agy-btn-action" id="agy-btn-clear-logs">Clear</button>
            <button class="agy-btn-action" id="agy-btn-copy-logs">Copy</button>
            <button class="agy-btn-action" id="agy-btn-close-drawer" style="padding: 3px 8px;">✕</button>
          </div>
        </div>
        <div class="agy-drawer-body" id="agy-drawer-body"></div>
        <div class="agy-drawer-footer">
          <label style="display:flex; align-items:center; gap:5px; cursor:pointer;">
            <input type="checkbox" id="agy-autoscroll-chk" checked /> Auto-scroll
          </label>
          <span id="agy-log-lines-count">0 lines</span>
        </div>
      `;
      document.body.appendChild(drawer);

      document.getElementById('agy-btn-close-drawer')?.addEventListener('click', closeLogDrawer);
      document.getElementById('agy-btn-clear-logs')?.addEventListener('click', clearCurrentLogs);
      document.getElementById('agy-btn-copy-logs')?.addEventListener('click', copyLogsToClipboard);
      document.getElementById('agy-autoscroll-chk')?.addEventListener('change', (e) => {
        autoScrollEnabled = e.target.checked;
      });
      document.getElementById('agy-log-search')?.addEventListener('input', (e) => {
        searchFilter = e.target.value.toLowerCase();
        renderActiveLogs();
      });
    }
    return drawer;
  }

  let cachedLogs = [];

  async function openLogDrawer(scriptName, project = null) {
    activeLogScript = scriptName;
    activeLogProject = project ? decodeURIComponent(project) : null;
    isDrawerOpen = true;
    const drawer = ensureDrawerExists();
    drawer.classList.add('open');

    const nameEl = document.getElementById('agy-drawer-script-name');
    if (nameEl) {
      nameEl.textContent = activeLogProject ? `Logs: [${activeLogProject}] ${scriptName}` : `Logs: ${scriptName}`;
      nameEl.title = nameEl.textContent;
    }

    // Report active view state
    notifyViewState(scriptName, activeLogProject, true);

    // Fetch initial logs
    try {
      const base = getApiBase();
      const url = activeLogProject
        ? `${base}/api/scripts/${encodeURIComponent(scriptName)}/logs?project=${encodeURIComponent(activeLogProject)}`
        : `${base}/api/scripts/${encodeURIComponent(scriptName)}/logs`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        cachedLogs = data.logs || [];
        renderActiveLogs();
      }
    } catch {}
  }

  function closeLogDrawer() {
    isDrawerOpen = false;
    const drawer = document.getElementById('agy-log-drawer');
    if (drawer) drawer.classList.remove('open');
    activeLogScript = null;
    activeLogProject = null;
    notifyViewState(null, null, document.hasFocus());
  }

  function renderActiveLogs() {
    const body = document.getElementById('agy-drawer-body');
    const countEl = document.getElementById('agy-log-lines-count');
    if (!body) return;

    let filtered = cachedLogs;
    if (searchFilter) {
      filtered = cachedLogs.filter(e => e.text.toLowerCase().includes(searchFilter));
    }

    body.innerHTML = filtered.map(e => ansiToHtml(e.text)).join('');
    if (countEl) countEl.textContent = `${cachedLogs.length} lines`;

    if (autoScrollEnabled) {
      body.scrollTop = body.scrollHeight;
    }
  }

  function clearCurrentLogs() {
    if (!activeLogScript) return;
    cachedLogs = [];
    renderActiveLogs();
    const base = getApiBase();
    const url = activeLogProject
      ? `${base}/api/scripts/${encodeURIComponent(activeLogScript)}/clear?project=${encodeURIComponent(activeLogProject)}`
      : `${base}/api/scripts/${encodeURIComponent(activeLogScript)}/clear`;
    fetch(url, { method: 'POST' }).catch(() => {});
  }

  function copyLogsToClipboard() {
    const text = cachedLogs.map(l => l.text).join('');
    navigator.clipboard?.writeText(text);
  }

  function notifyViewState(scriptName, project, isFocused) {
    const base = getApiBase();
    fetch(`${base}/api/view-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activeScript: scriptName, project, isFocused })
    }).catch(() => {});
  }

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
            const matchesScript = activeLogScript === data.scriptName;
            const matchesProject = !data.project || !activeLogProject || data.project === activeLogProject;
            if (matchesScript && matchesProject) {
              cachedLogs.push(data.entry);
              renderActiveLogs();
            }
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
            if (activeLogScript === data.scriptName && (!data.project || data.project === activeLogProject)) {
              const dot = document.getElementById('agy-drawer-status-dot');
              if (dot) dot.className = `agy-status-dot ${data.statusInfo.status}`;
            }
          } else if (data.type === 'scripts_changed') {
            if (isMenuOpen) fetchScriptsAndRender();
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
    openLogDrawer,
    closeLogDrawer,
    refresh: fetchScriptsAndRender,
    resolveOrStartDaemon,
    updateDaemonPort
  };

  // 8. Lifecycle & Observers
  injectStyles();
  mountTriggerButtons();
  connectWebSocket();

  // Watch for sidebar DOM updates to mount buttons as project list updates
  const observer = new MutationObserver(() => {
    mountTriggerButtons();
  });
  observer.observe(document.body, { childList: true, subtree: true });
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
      if (isDrawerOpen) closeLogDrawer();
    }
  });

  // Window focus listener
  window.addEventListener('focus', () => {
    notifyViewState(activeLogScript, activeLogProject, true);
  });
  window.addEventListener('blur', () => {
    notifyViewState(activeLogScript, activeLogProject, false);
  });

})();
