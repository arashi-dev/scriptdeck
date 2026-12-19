import { isActiveScriptStatus } from '@scriptdeck/shared';
import {
  ScriptDeckState,
  getLogTabId,
  type FavoritesEventPayload,
  type LastActiveProjectMeta,
  type LogLineEntry,
  type ProjectScriptsApiResponse,
  type ScriptEntry,
  type StatusEventPayload,
  type SyncSnapshotPayload
} from './state.ts';
import type { ProjectMetaInput } from './project-matcher.ts';
import { deriveGlobalDeckSummary, deriveProjectStatusSummary, formatStatusBreakdown } from './status-summary.ts';
import { renderUpdateBannerHtml, type UpdateInfo } from './update-banner.ts';
import { escapeHtml, formatScriptDuration, stripAnsi } from './formatters.ts';
import { icons } from './icons.ts';
import {
  LogViewportUpdater,
  filterAndSortScripts,
  patchScriptList,
  renderScriptListHtml,
  updateDurationNodes
} from './dom-patch.ts';

export { renderScriptListHtml };

export interface DeckTransport {
  readonly kind: 'sidecar-sse' | 'mcp-app';
  listProjects(): Promise<ProjectMetaInput[]>;
  getProjectsPayload?(): Promise<{ projects: ProjectMetaInput[]; lastActiveProject?: LastActiveProjectMeta | null }>;
  getPs(): Promise<Array<ScriptEntry & { project?: string; dir?: string; labels?: string[] }>>;
  getScripts(project: string | null): Promise<ProjectScriptsApiResponse>;
  runScript(name: string, project: string | null): Promise<unknown>;
  stopScript(name: string, project: string | null): Promise<unknown>;
  restartScript(name: string, project: string | null): Promise<unknown>;
  stopAll(project: string | null): Promise<unknown>;
  clearLogs?(name: string, project: string | null): Promise<unknown>;
  resetScript?(name: string, project: string | null): Promise<unknown>;
  toggleFavorite(name: string, project: string | null): Promise<{ isFavorite?: boolean; favorites?: string[] }>;
  getLogs(name: string, project: string | null, lines?: number): Promise<{ logs?: Array<string | LogLineEntry>; text?: string }>;
  sendInput(name: string, input: string, project: string | null): Promise<unknown>;
  setViewState?(patch: { activeScript?: string | null; project?: string | null; isFocused?: boolean }): Promise<void>;
  getUpdateStatus?(refresh?: boolean): Promise<UpdateInfo | null>;
  applyUpdate?(force?: boolean): Promise<unknown>;
  openUrl?(url: string): Promise<void>;
}

/**
 * Normalizes log responses from REST or MCP into LogLineEntry items.
 */
export function normalizeLogEntries(res: { logs?: Array<string | LogLineEntry> | string; text?: string } | null | undefined): LogLineEntry[] {
  if (Array.isArray(res?.logs)) {
    return res.logs.map((item) =>
      typeof item === 'string'
        ? { text: item }
        : { text: String(item?.text ?? ''), ...(item?.stream ? { stream: item.stream } : {}), ...(item?.ts ? { ts: item.ts } : {}) }
    );
  }
  const str = typeof res?.logs === 'string' ? res.logs : typeof res?.text === 'string' ? res.text : '';
  if (str.length > 0) {
    return str.split(/\r?\n/).map((line) => ({ text: `${line}\n` }));
  }
  return [];
}

/**
 * Shared UI controller rendering the redesigned Antigravity Aux Pane ScriptDeck
 * across both Sidecar Web UI (SSE) and MCP App (tool polling) surfaces.
 */
export class ScriptDeckShell {
  readonly state = new ScriptDeckState();
  readonly transport: DeckTransport;
  readonly root: HTMLElement;
  private readonly doc: Document;
  private readonly logUpdater = new LogViewportUpdater();
  private durationTimer: ReturnType<typeof setInterval> | null = null;
  private lastReportedViewKey = '';
  private lastActiveTabIdRendered: string | null = null;
  private draggingSplit = false;

  constructor(root: HTMLElement, transport: DeckTransport, doc: Document = document) {
    this.root = root;
    this.transport = transport;
    this.doc = doc;
  }

  async mount(): Promise<void> {
    this.renderShellSkeleton();
    this.bindDomEvents();
    this.state.setStreamState({ status: 'reconnecting', isRecovering: true, message: 'Loading ScriptDeck workspace...' });
    this.renderAll();

    await this.bootstrap();

    this.durationTimer = setInterval(() => {
      if (this.state.getAllTasksFlat().some((t) => isActiveScriptStatus(t.status))) {
        this.tickDurationsOnly();
      }
    }, 1000);
  }

  destroy(): void {
    if (this.durationTimer) {
      clearInterval(this.durationTimer);
      this.durationTimer = null;
    }
  }

  tickDurationsOnly(): void {
    const cached = this.state.getCachedProjectScripts(this.state.activeProject);
    const listEl = this.doc.getElementById('sd-scripts-list');
    if (cached && listEl) {
      updateDurationNodes(listEl, cached.scripts);
    }
    if (this.state.activeTasksMenuOpen) {
      const popover = this.doc.getElementById('sd-tasks-popover');
      if (popover) {
        updateDurationNodes(popover, this.state.getAttentionTasks());
      }
    }
  }

  async bootstrap(): Promise<void> {
    try {
      const [projPayload, psList] = await Promise.all([
        this.transport.getProjectsPayload
          ? this.transport.getProjectsPayload()
          : this.transport.listProjects().then((projects) => ({ projects, lastActiveProject: undefined })),
        this.transport.getPs()
      ]);
      this.state.applySyncSnapshot({
        projects: projPayload.projects,
        ...(projPayload.lastActiveProject !== undefined ? { lastActiveProject: projPayload.lastActiveProject } : {}),
        statuses: psList
      });

      if (this.transport.getUpdateStatus) {
        this.transport.getUpdateStatus(false)
          .then((info) => {
            if (info) {
              this.state.setUpdateInfo(info);
              this.renderUpdateBanner();
            }
          })
          .catch(() => {});
      }

      this.resolveInitialProjectOnce();

      await this.loadActiveProjectScripts({ preserveScroll: false });
      this.state.setStreamState({ status: 'connected', isRecovering: false, message: null });
    } catch (err) {
      this.state.setStreamState({
        status: 'reconnecting',
        isRecovering: true,
        message: `Starting plugin daemon... (${(err as Error).message})`
      });
    }
    this.renderAll();
  }

  resolveInitialProjectOnce(): void {
    if (this.state.hasResolvedInitialProject) return;

    const hostRef = this.state.initialHostProjectRef;
    if (hostRef) {
      const key = this.state.matcher.resolveCanonicalKey(hostRef);
      const entry = this.state.matcher.getProjects().find((p) => p.key === key);
      this.state.activeProject = entry?.dir || entry?.displayLabel || hostRef;
      this.state.activeProjectKey = key;
      this.state.pinnedProjectKey = key;
      this.state.pinnedProjectSource = 'host';
      this.state.hasResolvedInitialProject = true;
      return;
    }

    const lastActive = this.state.lastActiveProject;
    if (lastActive?.dir) {
      const meta: ProjectMetaInput = { dir: lastActive.dir };
      if (Array.isArray(lastActive.labels)) meta.labels = lastActive.labels;
      const key =
        this.state.matcher.registerProjectMeta(meta) || this.state.matcher.resolveCanonicalKey(lastActive.dir);
      const entry = this.state.matcher.getProjects().find((p) => p.key === key);
      this.state.activeProject = entry?.dir || lastActive.dir;
      this.state.activeProjectKey = key;
      this.state.pinnedProjectKey = key;
      this.state.pinnedProjectSource = 'daemon';
      this.state.hasResolvedInitialProject = true;
      return;
    }

    const projects = this.state.matcher.getProjects();
    if (projects.length === 0) return;

    const activeProj = projects.find((p) =>
      (this.state.projectTasksMap.get(p.key) || []).some((t) => isActiveScriptStatus(t.status))
    );
    const fallback = activeProj || projects[0];
    if (fallback) {
      this.state.activeProject = fallback.dir || fallback.displayLabel;
      this.state.activeProjectKey = fallback.key;
      this.state.pinnedProjectKey = null;
      this.state.pinnedProjectSource = null;
      this.state.hasResolvedInitialProject = true;
    }
  }

  async loadActiveProjectScripts({ preserveScroll = true }: { preserveScroll?: boolean } = {}): Promise<void> {
    const projectRef = this.state.activeProject;
    this.state.isLoadingScripts = true;
    this.renderScriptsSection({ preserveScroll });
    try {
      const res = await this.transport.getScripts(projectRef);
      const key = this.state.setProjectScripts(projectRef, res);
      if (key) {
        this.state.activeProjectKey = key;
      }
      this.state.setStreamState({ status: 'connected', isRecovering: false, message: null });
    } finally {
      this.state.isLoadingScripts = false;
      this.renderAll({ preserveScroll });
    }
  }

  applyServerEvent(eventData: Record<string, unknown>): void {
    const type = eventData.type;
    if (type === 'sync') {
      this.state.applySyncSnapshot(eventData as unknown as SyncSnapshotPayload);
      this.state.setStreamState({ status: 'connected', isRecovering: false, message: null });
      const prevActive = this.state.activeProject;
      this.resolveInitialProjectOnce();
      if (!prevActive && this.state.activeProject) {
        void this.loadActiveProjectScripts({ preserveScroll: false });
      }
      this.renderAll();
      return;
    }

    if (type === 'projects_changed') {
      if (Array.isArray(eventData.projects)) {
        this.state.matcher.ingestProjects(eventData.projects as ProjectMetaInput[]);
      }
      this.renderWorkspaceControl();
      return;
    }

    if (type === 'update_status') {
      if (eventData.updateInfo !== undefined) {
        this.state.setUpdateInfo(eventData.updateInfo as UpdateInfo);
      }
      if (typeof eventData.upgrading === 'boolean') {
        this.state.setUpdateState({
          isUpdating: eventData.upgrading,
          updateError: typeof eventData.error === 'string' ? eventData.error : null
        });
      }
      this.renderUpdateBanner();
      return;
    }

    if (type === 'status') {
      this.state.applyStatusEvent(eventData as unknown as StatusEventPayload);
      this.renderHeaderSummary();
      this.renderWorkspaceControl();
      if (this.state.activeTasksMenuOpen) this.renderActiveTasksPopover();
      this.renderScriptsSection({ preserveScroll: true });
      this.renderLogsMetaAndTabs();
      return;
    }

    if (type === 'favorites_changed') {
      this.state.applyFavoritesEvent(eventData as unknown as FavoritesEventPayload);
      this.renderScriptsSection({ preserveScroll: true });
      return;
    }

    if (type === 'scripts_changed' || type === 'config_changed') {
      if (
        !eventData.dir ||
        (this.state.activeProject &&
          this.state.matcher.matchesProject(this.state.activeProject, eventData as { dir?: string; labels?: string[] }))
      ) {
        void this.loadActiveProjectScripts({ preserveScroll: true });
      }
      return;
    }

    if (type === 'log' || type === 'input_echo') {
      const scriptName = typeof eventData.scriptName === 'string' ? eventData.scriptName : '';
      if (!scriptName) return;
      const entry: LogLineEntry =
        type === 'input_echo'
          ? { stream: 'stdin', text: `> ${typeof eventData.data === 'string' ? eventData.data : ''}\n` }
          : (eventData.entry as LogLineEntry) || { text: '' };
      const appended = this.state.appendLogEntry(
        scriptName,
        eventData as { project?: string; dir?: string; labels?: string[] },
        entry
      );
      if (appended) {
        const activeTab = this.state.getActiveLogTab();
        if (activeTab && activeTab.scriptName === scriptName && this.state.drawerMode !== 'collapsed') {
          this.logUpdater.schedule(() => this.renderLogsPaneOutputOnly());
        }
      }
    }
  }

  private renderShellSkeleton(): void {
    this.root.innerHTML = `
      <div class="sd-root">
        <header class="sd-header">
          <div class="sd-brand">
            ${icons.brandLogo(18)}
            <span class="sd-brand-title">ScriptDeck</span>
            <button id="sd-global-pill" class="sd-global-pill" type="button" aria-expanded="false" aria-controls="sd-tasks-popover" title="View active & failed tasks across all workspaces"></button>
          </div>
          <div class="sd-header-actions">
            <button id="sd-refresh-btn" class="sd-icon-btn" type="button" title="Refresh workspaces & scripts" aria-label="Refresh">${icons.refresh(13)}</button>
            <button id="sd-stop-all-btn" class="sd-btn-small sd-btn-danger" type="button" title="Stop all running scripts across workspaces" style="display:none;">Stop All</button>
          </div>
          <div id="sd-tasks-popover" class="sd-popover sd-tasks-popover" role="region" aria-label="Active tasks across workspaces" style="display:none;"></div>
        </header>
        <div id="sd-connection-banner" class="sd-banner" style="display:none;"></div>
        <div id="sd-update-slot" style="display:none;"></div>
        <section class="sd-toolbar">
          <button id="sd-ws-trigger" class="sd-ws-trigger" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="sd-ws-popover" title="Switch workspace">
            <span id="sd-ws-trigger-content" class="sd-ws-trigger-label">Workspace</span>
          </button>
          <div class="sd-search-wrap">
            <span class="sd-search-icon">${icons.search(12)}</span>
            <input id="sd-search-input" class="sd-input" type="search" placeholder="Filter scripts..." value="${escapeHtml(this.state.searchFilter)}" aria-label="Filter scripts" />
            <span class="sd-kbd-hint" aria-hidden="true">/</span>
          </div>
          <div id="sd-ws-popover" class="sd-popover sd-ws-popover" role="dialog" aria-label="Workspaces" style="display:none;"></div>
        </section>
        <main id="sd-main" class="sd-main">
          <div id="sd-scripts-scroll" class="sd-scripts-scroll" role="listbox" aria-label="Workspace scripts">
            <div id="sd-context-bar" class="sd-context-bar" style="display:none;">
              <div class="sd-context-left">
                <span id="sd-pm-badge" class="sd-pm-pill" style="display:none;"></span>
                <span id="sd-proj-disabled-badge" class="sd-tag sd-tag-warn" style="display:none;">AI Disabled</span>
                <span id="sd-context-path" class="sd-context-path"></span>
              </div>
            </div>
            <div id="sd-scripts-list"></div>
          </div>
          <div id="sd-split-handle" class="sd-split-handle" role="separator" aria-orientation="horizontal" aria-label="Resize log console" style="display:none;"></div>
          <section id="sd-logs-pane" class="sd-logs-pane" style="display:none;">
            <div class="sd-tabs-bar">
              <div id="sd-tabs-list" class="sd-tabs-list" role="tablist" aria-label="Open log tabs"></div>
              <div class="sd-tabs-controls">
                <button id="sd-log-collapse-btn" class="sd-icon-btn" type="button" title="Collapse logs" aria-label="Collapse logs">${icons.collapseDown(13)}</button>
                <button id="sd-log-maximize-btn" class="sd-icon-btn" type="button" title="Maximize logs" aria-label="Maximize logs">${icons.maximize(12)}</button>
              </div>
            </div>
            <div id="sd-logs-toolbar" class="sd-logs-toolbar">
              <div class="sd-log-search-wrap">
                <span class="sd-search-icon">${icons.search(11)}</span>
                <input id="sd-log-search-input" class="sd-input" type="search" placeholder="Search logs..." aria-label="Search logs" />
                <span id="sd-log-match-count" class="sd-log-match-count"></span>
              </div>
              <button id="sd-log-wrap-btn" class="sd-icon-btn" type="button" title="Toggle line wrap" aria-label="Toggle line wrap">${icons.wrap(13)}</button>
              <button id="sd-log-copy-btn" class="sd-icon-btn" type="button" title="Copy logs" aria-label="Copy logs">${icons.copy(13)}</button>
              <button id="sd-log-clear-btn" class="sd-icon-btn" type="button" title="Clear logs" aria-label="Clear logs">${icons.clear(13)}</button>
              <button id="sd-copy-attach-btn" class="sd-btn-small" type="button" title="Copy CLI attach/logs command">CLI</button>
            </div>
            <div id="sd-logs-body" class="sd-logs-body">
              <pre id="sd-logs-output" class="sd-logs-output"></pre>
              <button id="sd-jump-latest-btn" class="sd-jump-latest" type="button" style="display:none;">${icons.arrowDown(11)}<span>Jump to latest</span></button>
            </div>
            <form id="sd-stdin-form" class="sd-stdin-bar" style="display:none;">
              <input id="sd-stdin-input" class="sd-input" type="text" placeholder="Send stdin line..." autocomplete="off" aria-label="Send stdin" />
              <button class="sd-btn sd-btn-primary" type="submit" title="Send line">${icons.send(12)}</button>
            </form>
          </section>
        </main>
        <footer class="sd-footer" aria-hidden="true">
          <div class="sd-footer-hints">
            <span><kbd>/</kbd> filter</span>
            <span><kbd>↑↓</kbd> select</span>
            <span><kbd>↵</kbd> run/logs</span>
            <span><kbd>⇧↵</kbd> restart</span>
          </div>
          <span id="sd-footer-count"></span>
        </footer>
      </div>
    `;
  }

  private bindDomEvents(): void {
    const searchInput = this.doc.getElementById('sd-search-input') as HTMLInputElement | null;
    searchInput?.addEventListener('input', () => {
      this.state.searchFilter = searchInput.value;
      this.renderScriptsSection({ preserveScroll: false });
    });

    const logSearchInput = this.doc.getElementById('sd-log-search-input') as HTMLInputElement | null;
    logSearchInput?.addEventListener('input', () => {
      this.state.logSearch = logSearchInput.value;
      this.renderLogsPaneOutputOnly();
    });

    this.doc.getElementById('sd-refresh-btn')?.addEventListener('click', () => {
      void this.bootstrap();
    });

    this.doc.getElementById('sd-stop-all-btn')?.addEventListener('click', () => {
      void this.handleStopAll();
    });

    this.doc.getElementById('sd-global-pill')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.state.activeTasksMenuOpen = !this.state.activeTasksMenuOpen;
      if (this.state.activeTasksMenuOpen) this.state.workspaceMenuOpen = false;
      this.renderHeaderSummary();
      this.renderWorkspaceControl();
      this.renderActiveTasksPopover();
    });

    this.doc.getElementById('sd-ws-trigger')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.state.workspaceMenuOpen = !this.state.workspaceMenuOpen;
      if (this.state.workspaceMenuOpen) {
        this.state.activeTasksMenuOpen = false;
        this.state.workspaceSearch = '';
      }
      this.renderHeaderSummary();
      this.renderWorkspaceControl();
      this.renderActiveTasksPopover();
      if (this.state.workspaceMenuOpen) {
        const wsSearch = this.doc.getElementById('sd-ws-search-input') as HTMLInputElement | null;
        wsSearch?.focus?.();
      }
    });

    this.doc.getElementById('sd-log-collapse-btn')?.addEventListener('click', () => {
      const next = this.state.drawerMode === 'collapsed' ? 'split' : 'collapsed';
      this.state.setDrawerMode(next);
      this.renderLogsPane();
    });

    this.doc.getElementById('sd-log-maximize-btn')?.addEventListener('click', () => {
      const next = this.state.drawerMode === 'maximized' ? 'split' : 'maximized';
      this.state.setDrawerMode(next);
      this.renderLogsPane();
    });

    this.doc.getElementById('sd-log-wrap-btn')?.addEventListener('click', () => {
      this.state.toggleLogWrap();
      this.renderLogsMetaAndTabs();
    });

    this.doc.getElementById('sd-log-copy-btn')?.addEventListener('click', () => {
      void this.handleCopyLogs();
    });

    this.doc.getElementById('sd-log-clear-btn')?.addEventListener('click', () => {
      void this.handleClearActiveLogs();
    });

    this.doc.getElementById('sd-copy-attach-btn')?.addEventListener('click', () => {
      const tab = this.state.getActiveLogTab();
      if (!tab) return;
      const script = this.state.findScriptInProject(tab.canonicalKey, tab.scriptName);
      const cmd = `scriptdeck ${isActiveScriptStatus(script?.status) ? 'attach' : 'logs'} ${tab.scriptName}`;
      this.copyText(cmd, this.doc.getElementById('sd-copy-attach-btn'), 'CLI');
    });

    this.doc.getElementById('sd-jump-latest-btn')?.addEventListener('click', () => {
      const tab = this.state.getActiveLogTab();
      const outEl = this.doc.getElementById('sd-logs-output');
      if (tab && outEl) {
        tab.followScroll = true;
        outEl.scrollTop = outEl.scrollHeight;
        this.updateJumpLatestButton();
      }
    });

    const outEl = this.doc.getElementById('sd-logs-output');
    outEl?.addEventListener('scroll', () => {
      const tab = this.state.getActiveLogTab();
      if (!tab) return;
      const clientH = typeof outEl.clientHeight === 'number' ? outEl.clientHeight : 0;
      const distanceFromBottom = outEl.scrollHeight - outEl.scrollTop - clientH;
      tab.followScroll = distanceFromBottom <= 24;
      this.updateJumpLatestButton();
    });

    const scriptsScroll = this.doc.getElementById('sd-scripts-scroll');
    scriptsScroll?.addEventListener('scroll', () => {
      const key = this.state.activeProjectKey || this.state.getCanonicalKey(this.state.activeProject);
      if (key) {
        this.state.projectScrollMap.set(key, scriptsScroll.scrollTop);
      }
    });

    this.bindSplitHandleEvents();

    this.root.addEventListener('input', (ev) => {
      const target = ev.target as HTMLInputElement | null;
      if (target?.id === 'sd-ws-search-input') {
        this.state.workspaceSearch = target.value;
        this.renderWorkspaceDropdownList();
      }
    });

    this.root.addEventListener('click', (ev) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;

      // Close open popovers when clicking outside them
      if (this.state.workspaceMenuOpen && !target.closest?.('#sd-ws-popover') && !target.closest?.('#sd-ws-trigger')) {
        this.state.workspaceMenuOpen = false;
        this.renderWorkspaceControl();
      }
      if (this.state.activeTasksMenuOpen && !target.closest?.('#sd-tasks-popover') && !target.closest?.('#sd-global-pill')) {
        this.state.activeTasksMenuOpen = false;
        this.renderHeaderSummary();
        this.renderActiveTasksPopover();
      }

      const openUrlEl = target.closest?.('[data-open-url]') as HTMLElement | null;
      if (openUrlEl && this.transport.openUrl) {
        const url = openUrlEl.getAttribute('data-open-url');
        if (url) {
          ev.preventDefault();
          void this.transport.openUrl(url);
          return;
        }
      }

      const updateBtn = target.closest?.('[data-update-action]') as HTMLElement | null;
      if (updateBtn) {
        const action = updateBtn.getAttribute('data-update-action');
        if (action) void this.handleUpdateAction(action);
        return;
      }

      const projBtn = target.closest?.('[data-select-project]') as HTMLElement | null;
      if (projBtn) {
        const projRef = projBtn.getAttribute('data-select-project');
        this.state.workspaceMenuOpen = false;
        this.state.activeTasksMenuOpen = false;
        if (projRef) void this.selectProject(projRef);
        return;
      }

      const taskJump = target.closest?.('[data-task-jump]') as HTMLElement | null;
      if (taskJump) {
        const projRef = taskJump.getAttribute('data-task-project');
        const scriptName = taskJump.getAttribute('data-task-script');
        this.state.activeTasksMenuOpen = false;
        this.renderHeaderSummary();
        this.renderActiveTasksPopover();
        if (projRef) {
          void this.selectProject(projRef).then(() => {
            if (scriptName) {
              this.state.selectedScriptName = scriptName;
              void this.openLogs(scriptName, projRef);
            }
          });
        }
        return;
      }

      const taskAction = target.closest?.('[data-task-action]') as HTMLElement | null;
      if (taskAction) {
        const action = taskAction.getAttribute('data-task-action');
        const scriptName = taskAction.getAttribute('data-task-script');
        const projRef = taskAction.getAttribute('data-task-project');
        if (action && scriptName) {
          void this.handleScriptAction(action, scriptName, projRef || this.state.activeProject);
        }
        return;
      }

      const promptReply = target.closest?.('[data-prompt-reply]') as HTMLElement | null;
      if (promptReply) {
        const choice = promptReply.getAttribute('data-prompt-reply');
        const scriptName = promptReply.getAttribute('data-script');
        if (scriptName && (choice === 'yes' || choice === 'no')) {
          const payload = choice === 'yes' ? 'y\n' : 'n\n';
          void this.transport.sendInput(scriptName, payload, this.state.activeProject);
        }
        return;
      }

      const tabClose = target.closest?.('[data-close-tab]') as HTMLElement | null;
      if (tabClose) {
        ev.stopPropagation();
        const tabId = tabClose.getAttribute('data-close-tab');
        if (tabId) {
          this.state.closeLogTab(tabId);
          this.renderLogsPane();
          void this.reportViewState();
        }
        return;
      }

      const tabBtn = target.closest?.('[data-select-tab]') as HTMLElement | null;
      if (tabBtn) {
        const tabId = tabBtn.getAttribute('data-select-tab');
        if (tabId && this.state.logTabs.has(tabId)) {
          this.state.activeLogTabId = tabId;
          if (this.state.drawerMode === 'collapsed') this.state.setDrawerMode('split');
          this.renderLogsPane();
          void this.reportViewState();
        }
        return;
      }

      const actionBtn = target.closest?.('[data-action]') as HTMLElement | null;
      if (actionBtn) {
        const action = actionBtn.getAttribute('data-action');
        const scriptName = actionBtn.getAttribute('data-script');
        if (action && scriptName) {
          void this.handleScriptAction(action, scriptName);
        }
        return;
      }

      const rowEl = target.closest?.('[data-script-row]') as HTMLElement | null;
      if (rowEl && !target.closest?.('input, button, a, form')) {
        const name = rowEl.getAttribute('data-script-row');
        if (name) {
          this.state.selectedScriptName = name;
          this.renderScriptsSection({ preserveScroll: true });
        }
      }
    });

    this.root.addEventListener('submit', (ev) => {
      const form = ev.target as HTMLFormElement | null;
      if (!form) return;

      if (form.id === 'sd-stdin-form') {
        ev.preventDefault();
        const inputEl = this.doc.getElementById('sd-stdin-input') as HTMLInputElement | null;
        const tab = this.state.getActiveLogTab();
        if (!inputEl || !tab) return;
        const val = inputEl.value;
        inputEl.value = '';
        void this.transport.sendInput(tab.scriptName, `${val}\n`, tab.project).then(() => {
          if (this.transport.kind === 'mcp-app') {
            void this.refreshLogTab(tab.scriptName, tab.project);
          }
        });
        return;
      }

      const promptScript = form.getAttribute?.('data-prompt-form');
      if (promptScript) {
        ev.preventDefault();
        const inputEl = form.querySelector?.('[data-prompt-input]') as HTMLInputElement | null;
        if (!inputEl) return;
        const val = inputEl.value;
        inputEl.value = '';
        void this.transport.sendInput(promptScript, `${val}\n`, this.state.activeProject).then(() => {
          if (this.transport.kind === 'mcp-app') {
            void this.refreshLogTab(promptScript, this.state.activeProject || '');
          }
        });
      }
    });

    if (typeof this.doc.addEventListener === 'function') {
      this.doc.addEventListener('keydown', (ev: KeyboardEvent) => this.handleKeydown(ev));
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('focus', () => {
        void this.reportViewState(true);
      });
      window.addEventListener('blur', () => {
        void this.reportViewState(false);
      });
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        void this.reportViewState(document.visibilityState === 'visible');
      });
    }
  }

  private bindSplitHandleEvents(): void {
    const handle = this.doc.getElementById('sd-split-handle');
    const main = this.doc.getElementById('sd-main');
    if (!handle || !main || typeof handle.addEventListener !== 'function') return;

    const onMove = (ev: PointerEvent) => {
      if (!this.draggingSplit) return;
      const rect = main.getBoundingClientRect();
      if (!rect || rect.height <= 0) return;
      const fromBottom = rect.bottom - ev.clientY;
      const ratio = fromBottom / rect.height;
      this.state.setSplitRatio(ratio);
      this.applyDrawerGeometry();
    };

    const onUp = (ev: PointerEvent) => {
      if (!this.draggingSplit) return;
      this.draggingSplit = false;
      handle.classList?.remove?.('is-dragging');
      try { handle.releasePointerCapture?.(ev.pointerId); } catch {}
      handle.removeEventListener?.('pointermove', onMove as EventListener);
      handle.removeEventListener?.('pointerup', onUp as EventListener);
      handle.removeEventListener?.('pointercancel', onUp as EventListener);
    };

    handle.addEventListener('pointerdown', (ev: PointerEvent) => {
      if (this.state.drawerMode === 'collapsed' || this.state.drawerMode === 'maximized') {
        this.state.setDrawerMode('split');
      }
      this.draggingSplit = true;
      handle.classList?.add?.('is-dragging');
      try { handle.setPointerCapture?.(ev.pointerId); } catch {}
      handle.addEventListener('pointermove', onMove as EventListener);
      handle.addEventListener('pointerup', onUp as EventListener);
      handle.addEventListener('pointercancel', onUp as EventListener);
    });
  }

  handleKeydown(ev: KeyboardEvent): void {
    const target = ev.target as HTMLElement | null;
    const tag = (target?.tagName || '').toUpperCase();
    const isTextInput = tag === 'INPUT' || tag === 'TEXTAREA' || Boolean(target?.isContentEditable);

    // Ctrl/Cmd+K always focuses script search
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      this.state.workspaceMenuOpen = false;
      this.state.activeTasksMenuOpen = false;
      this.renderHeaderSummary();
      this.renderWorkspaceControl();
      this.renderActiveTasksPopover();
      const input = this.doc.getElementById('sd-search-input') as HTMLInputElement | null;
      input?.focus?.();
      input?.select?.();
      return;
    }

    if (ev.key === 'Escape') {
      if (this.state.workspaceMenuOpen || this.state.activeTasksMenuOpen) {
        ev.preventDefault();
        this.state.workspaceMenuOpen = false;
        this.state.activeTasksMenuOpen = false;
        this.renderHeaderSummary();
        this.renderWorkspaceControl();
        this.renderActiveTasksPopover();
        return;
      }
      if (target?.id === 'sd-log-search-input' && this.state.logSearch) {
        ev.preventDefault();
        this.state.logSearch = '';
        (target as HTMLInputElement).value = '';
        this.renderLogsPaneOutputOnly();
        return;
      }
      if (this.state.searchFilter) {
        ev.preventDefault();
        this.state.searchFilter = '';
        const input = this.doc.getElementById('sd-search-input') as HTMLInputElement | null;
        if (input) input.value = '';
        this.renderScriptsSection({ preserveScroll: false });
        return;
      }
      if (this.state.drawerMode === 'maximized') {
        ev.preventDefault();
        this.state.setDrawerMode('split');
        this.renderLogsPane();
      }
      return;
    }

    if (isTextInput) return;

    if (ev.key === '/') {
      ev.preventDefault();
      const input = this.doc.getElementById('sd-search-input') as HTMLInputElement | null;
      input?.focus?.();
      input?.select?.();
      return;
    }

    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      const cached = this.state.getCachedProjectScripts(this.state.activeProject);
      const visible = filterAndSortScripts(cached?.scripts || [], this.state.searchFilter);
      if (visible.length === 0) return;
      ev.preventDefault();
      const curIdx = visible.findIndex((s) => s.name === this.state.selectedScriptName);
      const nextIdx =
        ev.key === 'ArrowDown'
          ? (curIdx + 1) % visible.length
          : curIdx <= 0
            ? visible.length - 1
            : curIdx - 1;
      const picked = visible[nextIdx];
      if (!picked) return;
      this.state.selectedScriptName = picked.name;
      this.renderScriptsSection({ preserveScroll: true });
      const row = this.doc.getElementById('sd-scripts-list')?.querySelector?.(
        `[data-script-row="${picked.name.replace(/"/g, '\\"')}"]`
      ) as HTMLElement | null;
      row?.scrollIntoView?.({ block: 'nearest' });
      return;
    }

    if (ev.key === 'Enter' && this.state.selectedScriptName) {
      const cached = this.state.getCachedProjectScripts(this.state.activeProject);
      const script = cached?.scripts.find((s) => s.name === this.state.selectedScriptName);
      if (!script) return;
      ev.preventDefault();
      if (ev.shiftKey) {
        void this.handleScriptAction('restart', script.name);
      } else if (isActiveScriptStatus(script.status)) {
        void this.openLogs(script.name, this.state.activeProject || this.state.activeProjectKey || '');
      } else {
        void this.handleScriptAction('run', script.name);
      }
    }
  }

  async selectProject(projectRef: string): Promise<void> {
    const prevKey = this.state.activeProjectKey || this.state.getCanonicalKey(this.state.activeProject);
    const scriptsScroll = this.doc.getElementById('sd-scripts-scroll');
    if (prevKey && scriptsScroll) {
      this.state.projectScrollMap.set(prevKey, scriptsScroll.scrollTop);
    }

    this.state.activeProject = projectRef;
    this.state.activeProjectKey = this.state.getCanonicalKey(projectRef);
    this.state.selectedScriptName = null;
    const cached = this.state.getCachedProjectScripts(projectRef);
    if (cached && !cached.stale) {
      this.renderAll({ preserveScroll: true });
      return;
    }
    await this.loadActiveProjectScripts({ preserveScroll: true });
  }

  async handleScriptAction(action: string, scriptName: string, projectOverride?: string | null): Promise<void> {
    const proj = projectOverride ?? this.state.activeProject;
    const key = this.state.getCanonicalKey(proj);

    if (action === 'favorite') {
      const cached = this.state.getCachedProjectScripts(proj);
      const target = cached?.scripts.find((s) => s.name === scriptName);
      if (target) {
        target.isFavorite = !target.isFavorite;
        this.renderScriptsSection({ preserveScroll: true });
      }
      try {
        const res = await this.transport.toggleFavorite(scriptName, proj);
        if (Array.isArray(res?.favorites)) {
          this.state.applyFavoritesEvent({
            ...(cached?.dir ? { dir: cached.dir } : {}),
            ...(proj ? { project: proj } : {}),
            favorites: res.favorites
          });
          this.renderScriptsSection({ preserveScroll: true });
        }
      } catch {}
      return;
    }

    if (action === 'logs') {
      await this.openLogs(scriptName, proj || key);
      return;
    }

    if (this.state.isScriptBusy(key, scriptName)) return;

    this.state.setPendingAction(key, scriptName, action, true);
    this.renderScriptsSection({ preserveScroll: true });
    if (this.state.activeTasksMenuOpen) this.renderActiveTasksPopover();

    try {
      if (action === 'run') {
        await this.transport.runScript(scriptName, proj);
      } else if (action === 'stop') {
        await this.transport.stopScript(scriptName, proj);
      } else if (action === 'restart') {
        await this.transport.restartScript(scriptName, proj);
      } else if (action === 'reset') {
        if (this.transport.resetScript) {
          await this.transport.resetScript(scriptName, proj);
        }
        this.state.applyStatusEvent({
          scriptName,
          ...(proj ? { project: proj } : {}),
          statusInfo: { name: scriptName, status: 'idle', exitCode: null, durationMs: null, pid: null }
        });
      }
    } finally {
      this.state.setPendingAction(key, scriptName, action, false);
      this.renderHeaderSummary();
      this.renderWorkspaceControl();
      if (this.state.activeTasksMenuOpen) this.renderActiveTasksPopover();
      this.renderScriptsSection({ preserveScroll: true });
      this.renderLogsMetaAndTabs();
    }

    if (this.transport.kind === 'mcp-app') {
      await this.loadActiveProjectScripts({ preserveScroll: true });
    }
  }

  async handleClearActiveLogs(): Promise<void> {
    const tab = this.state.getActiveLogTab();
    if (!tab) return;
    this.state.clearLogTab(tab.id);
    this.renderLogsPaneOutputOnly();
    if (this.transport.clearLogs) {
      try {
        await this.transport.clearLogs(tab.scriptName, tab.project);
      } catch {}
    }
  }

  private async handleCopyLogs(): Promise<void> {
    const tab = this.state.getActiveLogTab();
    if (!tab) return;
    const text = tab.lines.map((l) => stripAnsi(l.text)).join('');
    this.copyText(text, this.doc.getElementById('sd-log-copy-btn'), icons.copy(13), icons.check(13));
  }

  private copyText(text: string, btn: HTMLElement | null, restoreHtml: string, copiedHtml = 'Copied'): void {
    if (!text || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(text).then(() => {
      if (!btn) return;
      btn.innerHTML = copiedHtml;
      setTimeout(() => {
        btn.innerHTML = restoreHtml;
      }, 1400);
    }).catch(() => {});
  }

  async openLogs(scriptName: string, projectRef: string): Promise<void> {
    const res = await this.transport.getLogs(scriptName, projectRef, 200).catch(() => ({ logs: [] }));
    const entries = normalizeLogEntries(res);
    this.state.openOrFocusLogTab(scriptName, projectRef, entries);
    this.renderLogsPane();
    await this.reportViewState();
  }

  async refreshLogTab(scriptName: string, projectRef: string): Promise<void> {
    const res = await this.transport.getLogs(scriptName, projectRef, 200).catch(() => null);
    if (!res) return;
    const canonicalKey = this.state.getCanonicalKey(projectRef);
    const id = getLogTabId(scriptName, canonicalKey);
    const tab = this.state.logTabs.get(id);
    if (tab) {
      tab.lines = normalizeLogEntries(res);
      tab.version += 1;
      if (this.state.activeLogTabId === id && this.state.drawerMode !== 'collapsed') {
        this.renderLogsPaneOutputOnly();
      }
    }
  }

  async handleStopAll(): Promise<void> {
    await this.transport.stopAll(null);
    if (this.transport.kind === 'mcp-app') {
      await this.bootstrap();
    }
  }

  async handleUpdateAction(action: string): Promise<void> {
    if (!this.transport.applyUpdate) return;
    if (action === 'trigger-update') {
      const summary = deriveGlobalDeckSummary(this.state.getAllTasksFlat());
      if (summary.activeCount > 0) {
        this.state.setUpdateState({ updateConfirmPending: true });
        this.renderUpdateBanner();
        return;
      }
      this.state.setUpdateState({ isUpdating: true, updateError: null });
      this.renderUpdateBanner();
      await this.transport.applyUpdate(false).catch((err) => {
        this.state.setUpdateState({ isUpdating: false, updateError: (err as Error).message });
      });
      this.renderUpdateBanner();
      return;
    }
    if (action === 'confirm-update') {
      this.state.setUpdateState({ updateConfirmPending: false, isUpdating: true, updateError: null });
      this.renderUpdateBanner();
      await this.transport.applyUpdate(true).catch((err) => {
        this.state.setUpdateState({ isUpdating: false, updateError: (err as Error).message });
      });
      this.renderUpdateBanner();
      return;
    }
    if (action === 'cancel-update') {
      this.state.setUpdateState({ updateConfirmPending: false });
      this.renderUpdateBanner();
    }
  }

  async reportViewState(isFocusedOverride?: boolean): Promise<void> {
    if (!this.transport.setViewState) return;
    const activeTab = this.state.getActiveLogTab();
    const isFocused =
      isFocusedOverride !== undefined
        ? isFocusedOverride
        : typeof document !== 'undefined'
          ? document.visibilityState === 'visible' && (typeof document.hasFocus === 'function' ? document.hasFocus() : true)
          : true;
    const activeScript = activeTab && isFocused ? activeTab.scriptName : null;
    const project = activeTab && isFocused ? activeTab.project : null;
    const cacheKey = `${activeScript || ''}::${project || ''}::${String(isFocused)}`;
    if (cacheKey === this.lastReportedViewKey) return;
    this.lastReportedViewKey = cacheKey;
    try {
      await this.transport.setViewState({ activeScript, project, isFocused });
    } catch {}
  }

  renderAll({ preserveScroll = true }: { preserveScroll?: boolean } = {}): void {
    this.renderHeaderSummary();
    this.renderConnectionBanner();
    this.renderUpdateBanner();
    this.renderWorkspaceControl();
    if (this.state.activeTasksMenuOpen) this.renderActiveTasksPopover();
    this.renderScriptsSection({ preserveScroll });
    this.renderLogsPane();
  }

  private renderHeaderSummary(): void {
    const summary = deriveGlobalDeckSummary(this.state.getAllTasksFlat());
    const pill = this.doc.getElementById('sd-global-pill');
    const stopAllBtn = this.doc.getElementById('sd-stop-all-btn') as HTMLElement | null;
    if (pill) {
      const classes = ['sd-global-pill'];
      if (summary.colorType !== 'idle') classes.push(`is-${summary.colorType}`);
      if (this.state.activeTasksMenuOpen) classes.push('is-open');
      pill.className = classes.join(' ');
      pill.setAttribute('aria-expanded', this.state.activeTasksMenuOpen ? 'true' : 'false');
      const parts: string[] = [];
      if (summary.activeCount > 0) parts.push(`${summary.activeCount} run`);
      if (summary.interactionCount > 0) parts.push(`${summary.interactionCount} input`);
      if (summary.failedCount > 0) parts.push(`${summary.failedCount} err`);
      const label = parts.length > 0 ? parts.join(' · ') : '0 active';
      const dotCls =
        summary.colorType === 'error'
          ? 'failed'
          : summary.colorType === 'interaction'
            ? 'needs_interaction'
            : summary.colorType === 'running'
              ? 'running'
              : '';
      pill.innerHTML = `<span class="sd-dot ${dotCls}"></span><span>${escapeHtml(label)}</span>`;
    }
    if (stopAllBtn) {
      stopAllBtn.style.display = summary.activeCount > 0 ? 'inline-flex' : 'none';
    }
  }

  private renderActiveTasksPopover(): void {
    const pop = this.doc.getElementById('sd-tasks-popover');
    if (!pop) return;
    if (!this.state.activeTasksMenuOpen) {
      pop.style.display = 'none';
      return;
    }
    const tasks = this.state.getAttentionTasks();
    const rowsHtml =
      tasks.length === 0
        ? '<div class="sd-empty" style="padding:14px 10px;">No running, prompting, or failed scripts across workspaces.</div>'
        : tasks
            .map((t) => {
              const status = String(t.status || 'idle');
              const isAct = isActiveScriptStatus(status);
              const projRef = t.dir || t.project || t.canonicalKey;
              const dur = formatScriptDuration(t);
              const exitBadge =
                !isAct && t.exitCode !== null && t.exitCode !== undefined
                  ? `exit ${t.exitCode}`
                  : '';
              const metaSub = [t.displayProject, exitBadge || (status === 'needs_interaction' ? 'waiting for input' : '')]
                .filter(Boolean)
                .join(' · ');
              const busy = this.state.isScriptBusy(t.canonicalKey, t.name);
              return `
                <div class="sd-task-item" data-attention-row="${escapeHtml(t.canonicalKey)}::${escapeHtml(t.name)}">
                  <div class="sd-task-main" data-task-jump="true" data-task-project="${escapeHtml(projRef)}" data-task-script="${escapeHtml(t.name)}" title="Open logs & jump to ${escapeHtml(t.displayProject)}">
                    <span class="sd-dot ${escapeHtml(status)}"></span>
                    <div class="sd-task-text">
                      <div class="sd-task-title">
                        <span>${escapeHtml(t.name)}</span>
                        <span class="sd-script-duration" data-duration="${escapeHtml(t.name)}">${escapeHtml(dur)}</span>
                      </div>
                      <div class="sd-task-sub">${escapeHtml(metaSub)}</div>
                    </div>
                  </div>
                  <div class="sd-task-actions">
                    ${
                      isAct
                        ? `<button class="sd-icon-btn is-stop" type="button" data-task-action="stop" data-task-project="${escapeHtml(projRef)}" data-task-script="${escapeHtml(t.name)}" title="Stop" aria-label="Stop ${escapeHtml(t.name)}"${busy ? ' disabled' : ''}>${icons.stop(11)}</button>
                           <button class="sd-icon-btn is-restart" type="button" data-task-action="restart" data-task-project="${escapeHtml(projRef)}" data-task-script="${escapeHtml(t.name)}" title="Restart" aria-label="Restart ${escapeHtml(t.name)}"${busy ? ' disabled' : ''}>${icons.restart(12)}</button>`
                        : `<button class="sd-icon-btn" type="button" data-task-action="reset" data-task-project="${escapeHtml(projRef)}" data-task-script="${escapeHtml(t.name)}" title="Reset status" aria-label="Reset ${escapeHtml(t.name)}"${busy ? ' disabled' : ''}>${icons.close(11)}</button>`
                    }
                    <button class="sd-icon-btn" type="button" data-task-jump="true" data-task-project="${escapeHtml(projRef)}" data-task-script="${escapeHtml(t.name)}" title="View logs" aria-label="View logs for ${escapeHtml(t.name)}">${icons.logs(12)}</button>
                  </div>
                </div>
              `;
            })
            .join('');

    pop.innerHTML = `
      <div class="sd-popover-head">
        <span>Active &amp; Attention (${tasks.length})</span>
      </div>
      <div class="sd-popover-list">${rowsHtml}</div>
    `;
    pop.style.display = 'flex';
  }

  private renderConnectionBanner(): void {
    const el = this.doc.getElementById('sd-connection-banner');
    if (!el) return;
    const conn = this.state.getConnectionState();
    if (conn.status === 'connected' && !conn.message) {
      el.style.display = 'none';
      return;
    }
    el.style.display = 'flex';
    el.className = `sd-banner ${conn.status === 'offline' ? 'is-error' : 'is-warn'}`;
    el.innerHTML = `<span>${escapeHtml(conn.message || 'Connecting to ScriptDeck daemon...')}</span>`;
  }

  private renderUpdateBanner(): void {
    const slot = this.doc.getElementById('sd-update-slot');
    if (!slot) return;
    const summary = deriveGlobalDeckSummary(this.state.getAllTasksFlat());
    const html = renderUpdateBannerHtml({
      ...this.state.getUpdateBannerState(),
      activeCount: summary.activeCount
    });
    slot.innerHTML = html;
    slot.style.display = html ? 'block' : 'none';
  }

  private renderWorkspaceControl(): void {
    const trigger = this.doc.getElementById('sd-ws-trigger');
    const pop = this.doc.getElementById('sd-ws-popover');
    if (!trigger) return;

    const projects = this.state.getOrderedProjects();
    const activeKey = this.state.activeProjectKey || this.state.getCanonicalKey(this.state.activeProject);
    const activeEntry = projects.find((p) => p.key === activeKey);
    const isPinned = Boolean(this.state.pinnedProjectKey && activeKey === this.state.pinnedProjectKey);
    const displayLabel = activeEntry?.displayLabel || this.state.activeProject || 'Workspace';
    const bgSeverity = this.state.getBackgroundAttentionSeverity(activeKey);

    trigger.className = `sd-ws-trigger${this.state.workspaceMenuOpen ? ' is-open' : ''}`;
    trigger.setAttribute('aria-expanded', this.state.workspaceMenuOpen ? 'true' : 'false');
    trigger.setAttribute('title', activeEntry?.dir || displayLabel);

    const attnDot =
      bgSeverity === 'error'
        ? '<span class="sd-ws-attn-dot is-error" title="Another workspace has failed scripts"></span>'
        : bgSeverity === 'interaction'
          ? '<span class="sd-ws-attn-dot is-interaction" title="Another workspace needs input"></span>'
          : '';

    trigger.innerHTML = `
      ${isPinned ? icons.pin(11) : icons.folder(12)}
      <span class="sd-ws-trigger-label">${escapeHtml(displayLabel)}</span>
      ${attnDot}
      ${icons.chevronDown(12)}
    `;

    if (!pop) return;
    if (!this.state.workspaceMenuOpen) {
      pop.style.display = 'none';
      return;
    }

    const showSearch = projects.length > 4;
    const searchHtml = showSearch
      ? `<div class="sd-popover-search"><input id="sd-ws-search-input" class="sd-input" type="search" placeholder="Search workspaces..." value="${escapeHtml(this.state.workspaceSearch)}" aria-label="Search workspaces" /></div>`
      : '';

    pop.innerHTML = `
      <div class="sd-popover-head"><span>Workspaces (${projects.length})</span></div>
      ${searchHtml}
      <div id="sd-ws-list" class="sd-popover-list" role="listbox" aria-label="Workspaces"></div>
    `;
    pop.style.display = 'flex';
    this.renderWorkspaceDropdownList();
  }

  private renderWorkspaceDropdownList(): void {
    const listEl = this.doc.getElementById('sd-ws-list');
    if (!listEl) return;
    const projects = this.state.getOrderedProjects();
    const activeKey = this.state.activeProjectKey || this.state.getCanonicalKey(this.state.activeProject);
    const q = this.state.workspaceSearch.trim().toLowerCase();

    const filtered = q
      ? projects.filter(
          (p) => p.displayLabel.toLowerCase().includes(q) || (p.dir || '').toLowerCase().includes(q)
        )
      : projects;

    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="sd-empty" style="padding:12px;">No matching workspaces.</div>';
      return;
    }

    listEl.innerHTML = filtered
      .map((p) => {
        const isActive = p.key === activeKey;
        const isPinned = Boolean(this.state.pinnedProjectKey && p.key === this.state.pinnedProjectKey);
        const tasks = this.state.projectTasksMap.get(p.key) || [];
        const summary = deriveProjectStatusSummary(tasks);
        const ref = p.dir || p.displayLabel || p.key;
        const badgeClass =
          summary.colorType === 'error'
            ? 'badge-error'
            : summary.colorType === 'interaction'
              ? 'badge-interaction'
              : '';
        const pinLabel =
          this.state.pinnedProjectSource === 'host'
            ? 'Active chat project (pinned)'
            : 'Last active project (pinned)';
        const cached = this.state.projectScriptsCache.get(p.key);
        const pm = p.packageManager || cached?.packageManager || '';
        return `
          <button
            type="button"
            role="option"
            aria-selected="${isActive ? 'true' : 'false'}"
            class="sd-ws-item${isActive ? ' is-active' : ''}${isPinned ? ' is-pinned' : ''}"
            data-select-project="${escapeHtml(ref)}"
            ${isPinned ? 'data-pinned="true"' : ''}
            title="${escapeHtml(isPinned ? `${p.dir || p.displayLabel} — ${pinLabel}` : p.dir || p.displayLabel)}"
          >
            <span class="sd-ws-item-left">
              ${isPinned ? icons.pin(11) : icons.folder(12)}
              <span class="sd-ws-item-name">${escapeHtml(p.displayLabel)}</span>
            </span>
            <span class="sd-ws-item-right">
              ${pm ? `<span class="sd-tag sd-tag-muted">${escapeHtml(pm)}</span>` : ''}
              ${summary.isVisible ? `<span class="sd-proj-badge ${badgeClass}" title="${escapeHtml(formatStatusBreakdown(summary))}">${summary.badgeCount}</span>` : ''}
            </span>
          </button>
        `;
      })
      .join('');
  }

  private renderScriptsSection({ preserveScroll = true }: { preserveScroll?: boolean } = {}): void {
    const scrollEl = this.doc.getElementById('sd-scripts-scroll');
    const listEl = this.doc.getElementById('sd-scripts-list') || scrollEl;
    if (!scrollEl || !listEl) return;

    const activeKey = this.state.activeProjectKey || this.state.getCanonicalKey(this.state.activeProject);
    const savedOffset = this.state.projectScrollMap.get(activeKey) ?? 0;

    const cached = this.state.getCachedProjectScripts(this.state.activeProject);
    const contextBar = this.doc.getElementById('sd-context-bar');
    const pmBadge = this.doc.getElementById('sd-pm-badge');
    const disabledBadge = this.doc.getElementById('sd-proj-disabled-badge');
    const contextPath = this.doc.getElementById('sd-context-path');

    if (pmBadge) {
      if (cached?.packageManager) {
        pmBadge.textContent = cached.packageManager;
        pmBadge.style.display = 'inline-flex';
      } else {
        pmBadge.style.display = 'none';
      }
    }
    if (disabledBadge) {
      disabledBadge.style.display = cached && !cached.enabled ? 'inline-flex' : 'none';
    }
    if (contextPath) {
      contextPath.textContent = cached?.dir || '';
      if (cached?.dir) contextPath.setAttribute('title', cached.dir);
    }
    if (contextBar) {
      contextBar.style.display = cached?.packageManager || (cached && !cached.enabled) ? 'flex' : 'none';
    }

    const scripts = cached?.scripts || [];
    const visible = filterAndSortScripts(scripts, this.state.searchFilter);
    const footerCount = this.doc.getElementById('sd-footer-count');
    if (footerCount) {
      footerCount.textContent = `${visible.length} ${visible.length === 1 ? 'script' : 'scripts'}`;
    }

    if (this.state.isLoadingScripts && !cached) {
      listEl.innerHTML = '<div class="sd-empty" data-empty="true">Loading workspace scripts...</div>';
      return;
    }

    patchScriptList(listEl, this.doc, scripts, {
      searchFilter: this.state.searchFilter,
      projectEnabled: cached?.enabled ?? true,
      selectedScriptName: this.state.selectedScriptName,
      canonicalKey: activeKey,
      isActionPending: (name, act) => this.state.isActionPending(activeKey, name, act)
    });

    if (preserveScroll) {
      scrollEl.scrollTop = savedOffset;
    } else {
      scrollEl.scrollTop = 0;
    }
  }

  private applyDrawerGeometry(): void {
    const pane = this.doc.getElementById('sd-logs-pane');
    const handle = this.doc.getElementById('sd-split-handle');
    const scriptsScroll = this.doc.getElementById('sd-scripts-scroll');
    if (!pane || !handle || !scriptsScroll) return;

    if (this.state.logTabs.size === 0) {
      pane.style.display = 'none';
      handle.style.display = 'none';
      scriptsScroll.style.display = 'block';
      pane.style.height = '';
      return;
    }

    pane.style.display = 'flex';
    const isCollapsed = this.state.drawerMode === 'collapsed';
    const isMaximized = this.state.drawerMode === 'maximized';

    pane.className = `sd-logs-pane${isCollapsed ? ' is-collapsed' : ''}${isMaximized ? ' is-maximized' : ''}`;
    handle.style.display = isCollapsed || isMaximized ? 'none' : 'flex';
    scriptsScroll.style.display = isMaximized ? 'none' : 'block';

    if (isCollapsed || isMaximized) {
      pane.style.height = '';
    } else {
      pane.style.height = `${Math.round(this.state.splitRatio * 100)}%`;
    }
  }

  private renderLogsMetaAndTabs(): void {
    const pane = this.doc.getElementById('sd-logs-pane');
    if (!pane || this.state.logTabs.size === 0) return;

    const tabsList = this.doc.getElementById('sd-tabs-list');
    const activeTab = this.state.getActiveLogTab() || Array.from(this.state.logTabs.values())[0] || null;
    if (activeTab && this.state.activeLogTabId !== activeTab.id) {
      this.state.activeLogTabId = activeTab.id;
    }

    if (tabsList) {
      tabsList.innerHTML = Array.from(this.state.logTabs.values())
        .map((tab) => {
          const script = this.state.findScriptInProject(tab.canonicalKey, tab.scriptName);
          const status = String(script?.status || 'idle');
          const isActive = activeTab?.id === tab.id;
          return `
            <button type="button" role="tab" aria-selected="${isActive ? 'true' : 'false'}" class="sd-tab${isActive ? ' is-active' : ''}" data-select-tab="${escapeHtml(tab.id)}" title="${escapeHtml(`${this.state.matcher.getDisplayLabel(tab.canonicalKey)} / ${tab.scriptName}`)}">
              <span class="sd-dot ${escapeHtml(status)}"></span>
              <span>${escapeHtml(tab.scriptName)}</span>
              <span class="sd-tab-close" data-close-tab="${escapeHtml(tab.id)}" role="button" title="Close tab" aria-label="Close ${escapeHtml(tab.scriptName)} logs">${icons.close(10)}</span>
            </button>
          `;
        })
        .join('');
    }

    const collapseBtn = this.doc.getElementById('sd-log-collapse-btn');
    if (collapseBtn) {
      const isCol = this.state.drawerMode === 'collapsed';
      collapseBtn.innerHTML = isCol ? icons.collapse(13) : icons.collapseDown(13);
      collapseBtn.setAttribute('title', isCol ? 'Expand logs' : 'Collapse logs');
    }

    const maxBtn = this.doc.getElementById('sd-log-maximize-btn');
    if (maxBtn) {
      const isMax = this.state.drawerMode === 'maximized';
      maxBtn.innerHTML = isMax ? icons.minimize(12) : icons.maximize(12);
      maxBtn.setAttribute('title', isMax ? 'Restore split view' : 'Maximize logs');
    }

    const wrapBtn = this.doc.getElementById('sd-log-wrap-btn');
    if (wrapBtn) {
      wrapBtn.className = `sd-icon-btn${this.state.logWrap ? ' is-active' : ''}`;
    }

    const outEl = this.doc.getElementById('sd-logs-output');
    if (outEl) {
      outEl.className = `sd-logs-output${this.state.logWrap ? ' is-wrap' : ''}`;
    }

    const toolbar = this.doc.getElementById('sd-logs-toolbar');
    const body = this.doc.getElementById('sd-logs-body');
    const isCollapsed = this.state.drawerMode === 'collapsed';
    if (toolbar) toolbar.style.display = isCollapsed ? 'none' : 'flex';
    if (body) body.style.display = isCollapsed ? 'none' : 'flex';

    // Show/hide persistent stdin bar WITHOUT destroying input value or focus
    const activeScriptObj = activeTab ? this.state.findScriptInProject(activeTab.canonicalKey, activeTab.scriptName) : null;
    const isRunning = isActiveScriptStatus(activeScriptObj?.status);
    const stdinForm = this.doc.getElementById('sd-stdin-form');
    const stdinInput = this.doc.getElementById('sd-stdin-input') as HTMLInputElement | null;
    if (stdinForm) {
      stdinForm.style.display = !isCollapsed && isRunning && activeTab ? 'flex' : 'none';
    }
    if (stdinInput && activeTab && this.lastActiveTabIdRendered !== activeTab.id) {
      stdinInput.setAttribute('placeholder', `Send stdin line to ${activeTab.scriptName}...`);
      this.lastActiveTabIdRendered = activeTab.id;
    }

    const attachBtn = this.doc.getElementById('sd-copy-attach-btn');
    if (attachBtn && activeTab) {
      attachBtn.setAttribute(
        'title',
        `Copy: scriptdeck ${isRunning ? 'attach' : 'logs'} ${activeTab.scriptName}`
      );
    }
  }

  private renderLogsPane(): void {
    this.applyDrawerGeometry();
    if (this.state.logTabs.size === 0) {
      this.logUpdater.reset();
      this.lastActiveTabIdRendered = null;
      return;
    }
    this.renderLogsMetaAndTabs();
    if (this.state.drawerMode !== 'collapsed') {
      this.renderLogsPaneOutputOnly();
    }
  }

  private renderLogsPaneOutputOnly(): void {
    const outEl = this.doc.getElementById('sd-logs-output');
    const activeTab = this.state.getActiveLogTab();
    if (!outEl || !activeTab) return;

    const result = this.logUpdater.render(outEl, this.doc, activeTab, this.state.logSearch);
    const matchCountEl = this.doc.getElementById('sd-log-match-count');
    if (matchCountEl) {
      matchCountEl.textContent = this.state.logSearch.trim()
        ? `${result.matchedCount}/${result.totalCount}`
        : '';
    }
    this.updateJumpLatestButton();
  }

  private updateJumpLatestButton(): void {
    const btn = this.doc.getElementById('sd-jump-latest-btn');
    const tab = this.state.getActiveLogTab();
    if (!btn) return;
    btn.style.display = tab && !tab.followScroll && tab.lines.length > 0 ? 'inline-flex' : 'none';
  }
}
