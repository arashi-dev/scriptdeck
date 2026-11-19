import { ansiToHtml } from './ansi.js';

/**
 * SidePanelTabManager manages first-class script log tabs inside
 * Antigravity 2.0's native auxiliary side panel ([data-side-panel-strip] & [data-side-panel-body]).
 */
export class SidePanelTabManager {
  constructor(options = {}) {
    this.apiBase = options.apiBase || 'http://127.0.0.1:54321';
    this.sendWsMessage = options.sendWsMessage || (() => false);
    this.onViewStateChange = options.onViewStateChange || (() => {});
    
    // Map of tabKey -> TabState
    // tabKey = project ? `${project}::${scriptName}` : scriptName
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
    if (typeof document === 'undefined') return null;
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
    if (typeof document === 'undefined') return;
    const toggleBtn = document.querySelector('button[data-testid="toggle-aux-sidebar"]');
    if (toggleBtn && toggleBtn.getAttribute('aria-expanded') === 'false') {
      toggleBtn.click();
    }
  }

  getStripContainer() {
    if (typeof document === 'undefined') return null;
    return (
      document.querySelector('div[data-side-panel-strip] > .flex.items-center.overflow-x-auto') ||
      document.querySelector('div[data-side-panel-strip]')
    );
  }

  setupNativeInterception() {
    if (typeof document === 'undefined') return;
    const strip = document.querySelector('div[data-side-panel-strip]');
    if (!strip || strip.__agy_intercepted__) return;

    strip.__agy_intercepted__ = true;
    strip.addEventListener('click', (e) => {
      const scriptTab = e.target.closest('.agy-script-tab');
      if (scriptTab) {
        // Handled by tab click listener
        return;
      }
      // User clicked a native tab or strip blank area
      const nativeTab = e.target.closest('button, [role="tab"], .agy-aux-tab:not(.agy-script-tab)');
      if (nativeTab) {
        this.deactivateAllScriptTabs();
      }
    });

    // Observer to re-mount tabs & host if Antigravity re-renders strip or body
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

    // Create tab DOM element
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

    // Fetch initial logs from server
    this.fetchInitialLogs(tabRecord);

    // Activate this tab
    this.activateTab(key);
  }

  bindTabEvents(tabRecord) {
    const { tabEl, viewEl, scriptName, project } = tabRecord;

    // Tab click
    tabEl.addEventListener('click', (e) => {
      if (e.target.closest('.agy-tab-close')) {
        e.stopPropagation();
        this.closeTab(tabRecord.key);
        return;
      }
      this.activateTab(tabRecord.key);
    });

    // Clear logs
    viewEl.querySelector('.agy-btn-clear')?.addEventListener('click', () => {
      tabRecord.logs = [];
      this.renderViewLogs(tabRecord);
      const base = this.apiBase;
      const url = project
        ? `${base}/api/scripts/${encodeURIComponent(scriptName)}/clear?project=${encodeURIComponent(project)}`
        : `${base}/api/scripts/${encodeURIComponent(scriptName)}/clear`;
      fetch(url, { method: 'POST' }).catch(() => {});
    });

    // Copy logs
    viewEl.querySelector('.agy-btn-copy')?.addEventListener('click', () => {
      const text = tabRecord.logs.map(l => l.text).join('');
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text);
      }
    });

    // Search filter
    const searchInput = viewEl.querySelector('.agy-search-input');
    searchInput?.addEventListener('input', (e) => {
      tabRecord.filterText = e.target.value.toLowerCase();
      this.renderViewLogs(tabRecord);
    });

    // Auto-scroll toggle
    viewEl.querySelector('.agy-autoscroll-chk')?.addEventListener('change', (e) => {
      tabRecord.autoScroll = e.target.checked;
    });

    // Stdin Input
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

    // Quick action buttons [y] / [n]
    viewEl.querySelectorAll('.agy-btn-stdin-val').forEach(btn => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.val;
        if (val) doSend(val);
      });
    });
  }

  sendStdinInput(scriptName, project, text) {
    // 1. Try WebSocket
    const wsDispatched = this.sendWsMessage({
      type: 'input',
      action: 'input',
      scriptName,
      project,
      data: text
    });

    // 2. Also send REST fallback for reliability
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

    // Update native strip styling: mark native tabs inactive
    const strip = this.getStripContainer();
    if (strip) {
      strip.querySelectorAll('.agy-aux-tab, [role="tab"], button').forEach(el => {
        if (!el.classList.contains('agy-script-tab')) {
          el.classList.remove('bg-secondary', 'text-foreground');
          el.classList.add('bg-transparent', 'text-secondary-foreground');
        }
      });
    }

    // Update script tabs styling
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
      // Pick another open tab or return to native
      const remainingKeys = Array.from(this.openTabs.keys());
      if (remainingKeys.length > 0) {
        this.activateTab(remainingKeys[remainingKeys.length - 1]);
      } else {
        this.deactivateAllScriptTabs();
        // Click the first native tab if present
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
    // Limit buffer to 2,000 lines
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

    // Enable/disable stdin prompt bar based on running state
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
        return `<span style="color:#06b6d4; font-weight:bold;">${escapeHtml(e.text)}</span>`;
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

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
