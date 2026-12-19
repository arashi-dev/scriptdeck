import {
  sortScriptsWithFavorites,
  isActiveScriptStatus,
  getEndpointBrowserUrl,
  formatExposedEndpoint,
  type ExposedEndpoint
} from '@scriptdeck/shared';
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
import { ansiToHtml, escapeHtml, formatScriptDuration } from './formatters.ts';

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
 * Renders the script list section HTML purely for testable rendering and DOM updates.
 */
export function renderScriptListHtml(
  scripts: ScriptEntry[],
  { searchFilter = '', projectEnabled = true }: { searchFilter?: string; projectEnabled?: boolean } = {}
): string {
  const q = searchFilter.trim().toLowerCase();
  const visible = sortScriptsWithFavorites(
    q
      ? scripts.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            String(s.command || '').toLowerCase().includes(q) ||
            String(s.description || '').toLowerCase().includes(q)
        )
      : scripts
  );

  if (visible.length === 0) {
    return `<div class="sd-empty">${q ? `No scripts matching "${escapeHtml(q)}"` : 'No scripts discovered for this workspace.'}</div>`;
  }

  return visible
    .map((s) => {
      const isAct = isActiveScriptStatus(s.status);
      const isFav = Boolean(s.isFavorite);
      const status = String(s.status || 'idle');
      const dur = formatScriptDuration(s);
      const cmd = s.rawCommand || s.command || '';
      const disallowedTag =
        s.allowed === false
          ? '<span class="sd-tag sd-tag-warn" title="Excluded from 1-at-a-time runner in .scriptdeck.yaml">disallowed</span>'
          : '';
      const disabledBanner = !projectEnabled && !isAct ? 'opacity:0.7;' : '';

      const portsHtml =
        Array.isArray(s.ports) && s.ports.length > 0
          ? `<div class="sd-ports-line">${s.ports
              .map((ep: ExposedEndpoint) => {
                const navUrl = getEndpointBrowserUrl(ep);
                const text = escapeHtml(ep.display || formatExposedEndpoint(ep));
                return navUrl
                  ? `<a class="sd-port-link" href="${escapeHtml(navUrl)}" data-open-url="${escapeHtml(navUrl)}" target="_blank" rel="noopener">${text}</a>`
                  : `<span class="sd-tag sd-tag-muted">${text}</span>`;
              })
              .join('')}</div>`
          : '';

      const actionButtons = isAct
        ? `
          <button class="sd-icon-btn" type="button" data-action="stop" data-script="${escapeHtml(s.name)}" title="Stop script" aria-label="Stop ${escapeHtml(s.name)}">⏹</button>
          <button class="sd-icon-btn" type="button" data-action="restart" data-script="${escapeHtml(s.name)}" title="Restart script" aria-label="Restart ${escapeHtml(s.name)}">↻</button>
          <button class="sd-icon-btn" type="button" data-action="logs" data-script="${escapeHtml(s.name)}" title="View logs" aria-label="View logs for ${escapeHtml(s.name)}">&gt;_</button>
        `
        : `
          <button class="sd-icon-btn" type="button" data-action="run" data-script="${escapeHtml(s.name)}" title="Run script" aria-label="Run ${escapeHtml(s.name)}">▶</button>
          <button class="sd-icon-btn" type="button" data-action="logs" data-script="${escapeHtml(s.name)}" title="View logs" aria-label="View logs for ${escapeHtml(s.name)}">&gt;_</button>
        `;

      return `
        <div class="sd-script-row" data-script-row="${escapeHtml(s.name)}" style="${disabledBanner}">
          <div class="sd-script-left">
            <button
              class="sd-star-btn ${isFav ? 'is-fav' : ''}"
              type="button"
              data-action="favorite"
              data-script="${escapeHtml(s.name)}"
              title="${isFav ? 'Unstar script' : 'Favorite script'}"
              aria-label="${isFav ? 'Unstar' : 'Favorite'} ${escapeHtml(s.name)}"
            >${isFav ? '★' : '☆'}</button>
            <div class="sd-script-info">
              <div class="sd-script-title-line">
                <span class="sd-dot ${escapeHtml(status)}" title="Status: ${escapeHtml(status)}"></span>
                <span class="sd-script-name">${escapeHtml(s.name)}</span>
                ${s.runner ? `<span class="sd-tag sd-tag-muted">${escapeHtml(s.runner)}</span>` : ''}
                ${disallowedTag}
                ${dur ? `<span class="sd-script-duration">${escapeHtml(dur)}</span>` : ''}
              </div>
              ${cmd ? `<div class="sd-script-cmd" title="${escapeHtml(cmd)}">${escapeHtml(cmd)}</div>` : ''}
              ${portsHtml}
            </div>
          </div>
          <div class="sd-script-actions">${actionButtons}</div>
        </div>
      `;
    })
    .join('');
}

/**
 * Shared UI controller rendering ScriptDeck inside both Sidecar Web UI and MCP App frames.
 */
export class ScriptDeckShell {
  readonly state = new ScriptDeckState();
  readonly transport: DeckTransport;
  readonly root: HTMLElement;
  private readonly doc: Document;
  private hoveredProjectKey: string | null = null;
  private durationTimer: ReturnType<typeof setInterval> | null = null;
  private lastReportedViewKey = '';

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
        this.renderScriptsSection();
      }
    }, 1000);
  }

  destroy(): void {
    if (this.durationTimer) {
      clearInterval(this.durationTimer);
      this.durationTimer = null;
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
    this.renderScriptsSection();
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
      this.renderProjectsBar();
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
      this.renderAll();
      return;
    }

    if (type === 'favorites_changed') {
      this.state.applyFavoritesEvent(eventData as unknown as FavoritesEventPayload);
      this.renderScriptsSection();
      return;
    }

    if (type === 'scripts_changed' || type === 'config_changed') {
      if (
        !eventData.dir ||
        (this.state.activeProject && this.state.matcher.matchesProject(this.state.activeProject, eventData as { dir?: string; labels?: string[] }))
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
      const appended = this.state.appendLogEntry(scriptName, eventData as { project?: string; dir?: string; labels?: string[] }, entry);
      if (appended) {
        const activeTab = this.state.getActiveLogTab();
        if (activeTab && activeTab.scriptName === scriptName) {
          this.renderLogsPaneOutputOnly();
        }
      }
    }
  }

  private renderShellSkeleton(): void {
    this.root.innerHTML = `
      <div class="sd-root">
        <header class="sd-header">
          <div class="sd-brand">
            <span class="sd-brand-title">ScriptDeck</span>
            <span id="sd-global-pill" class="sd-global-pill">0 active</span>
          </div>
          <div class="sd-header-actions">
            <button id="sd-refresh-btn" class="sd-btn-small" type="button" title="Refresh projects & scripts">Refresh</button>
            <button id="sd-stop-all-btn" class="sd-btn-small sd-btn-danger" type="button" title="Stop all running scripts across workspaces" style="display:none;">Stop All</button>
          </div>
        </header>
        <div id="sd-connection-banner" class="sd-banner" style="display:none;"></div>
        <div id="sd-update-slot" style="display:none;"></div>
        <section class="sd-toolbar">
          <div id="sd-projects-strip" class="sd-projects-strip" role="tablist" aria-label="Workspaces"></div>
          <div id="sd-search-row" class="sd-search-row">
            <input id="sd-search-input" class="sd-input" type="search" placeholder="Filter scripts..." value="${escapeHtml(this.state.searchFilter)}" aria-label="Filter scripts" />
            <span id="sd-pm-badge" class="sd-pm-pill" style="display:none;"></span>
            <span id="sd-proj-disabled-badge" class="sd-tag sd-tag-warn" style="display:none;">AI Disabled</span>
          </div>
        </section>
        <div id="sd-breakdown-bar" class="sd-tooltip-bar" style="display:none;"></div>
        <main class="sd-main">
          <div id="sd-scripts-scroll" class="sd-scripts-scroll"></div>
          <section id="sd-logs-pane" class="sd-logs-pane" style="display:none;"></section>
        </main>
      </div>
    `;
  }

  private bindDomEvents(): void {
    const searchInput = this.doc.getElementById('sd-search-input') as HTMLInputElement | null;
    searchInput?.addEventListener('input', () => {
      this.state.searchFilter = searchInput.value;
      this.renderScriptsSection();
    });

    this.doc.getElementById('sd-refresh-btn')?.addEventListener('click', () => {
      void this.bootstrap();
    });

    this.doc.getElementById('sd-stop-all-btn')?.addEventListener('click', () => {
      void this.handleStopAll();
    });

    this.root.addEventListener('click', (ev) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;

      const openUrlEl = target.closest('[data-open-url]') as HTMLElement | null;
      if (openUrlEl && this.transport.openUrl) {
        const url = openUrlEl.getAttribute('data-open-url');
        if (url) {
          ev.preventDefault();
          void this.transport.openUrl(url);
          return;
        }
      }

      const updateBtn = target.closest('[data-update-action]') as HTMLElement | null;
      if (updateBtn) {
        const action = updateBtn.getAttribute('data-update-action');
        if (action) void this.handleUpdateAction(action);
        return;
      }

      const projBtn = target.closest('[data-select-project]') as HTMLElement | null;
      if (projBtn) {
        const projRef = projBtn.getAttribute('data-select-project');
        if (projRef) void this.selectProject(projRef);
        return;
      }

      const tabClose = target.closest('[data-close-tab]') as HTMLElement | null;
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

      const tabBtn = target.closest('[data-select-tab]') as HTMLElement | null;
      if (tabBtn) {
        const tabId = tabBtn.getAttribute('data-select-tab');
        if (tabId && this.state.logTabs.has(tabId)) {
          this.state.activeLogTabId = tabId;
          this.renderLogsPane();
          void this.reportViewState();
        }
        return;
      }

      const actionBtn = target.closest('[data-action]') as HTMLElement | null;
      if (actionBtn) {
        const action = actionBtn.getAttribute('data-action');
        const scriptName = actionBtn.getAttribute('data-script');
        if (action && scriptName) {
          void this.handleScriptAction(action, scriptName);
        }
        return;
      }

      const copyAttachBtn = target.closest('[data-copy-attach]') as HTMLElement | null;
      if (copyAttachBtn) {
        const cmd = copyAttachBtn.getAttribute('data-copy-attach') || '';
        if (cmd && navigator.clipboard?.writeText) {
          void navigator.clipboard.writeText(cmd).then(() => {
            copyAttachBtn.textContent = 'Copied!';
            setTimeout(() => { copyAttachBtn.textContent = `Copy: ${cmd}`; }, 1500);
          }).catch(() => {});
        }
      }
    });

    this.root.addEventListener('submit', (ev) => {
      const form = ev.target as HTMLFormElement | null;
      if (!form || form.id !== 'sd-stdin-form') return;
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
    });

    const scriptsScroll = this.doc.getElementById('sd-scripts-scroll');
    scriptsScroll?.addEventListener('scroll', () => {
      const key = this.state.activeProjectKey || this.state.getCanonicalKey(this.state.activeProject);
      if (key) {
        this.state.projectScrollMap.set(key, scriptsScroll.scrollTop);
      }
    });

    this.doc.getElementById('sd-projects-strip')?.addEventListener('mouseover', (ev) => {
      const badge = (ev.target as HTMLElement | null)?.closest('[data-proj-breakdown]') as HTMLElement | null;
      this.hoveredProjectKey = badge ? badge.getAttribute('data-proj-breakdown') : null;
      this.renderBreakdownBar();
    });
    this.doc.getElementById('sd-projects-strip')?.addEventListener('mouseout', (ev) => {
      const rel = (ev as MouseEvent).relatedTarget as HTMLElement | null;
      if (!rel || !rel.closest?.('[data-proj-breakdown]')) {
        this.hoveredProjectKey = null;
        this.renderBreakdownBar();
      }
    });
    this.doc.getElementById('sd-projects-strip')?.addEventListener('focusin', (ev) => {
      const badge = (ev.target as HTMLElement | null)?.closest('[data-proj-breakdown]') as HTMLElement | null;
      this.hoveredProjectKey = badge ? badge.getAttribute('data-proj-breakdown') : null;
      this.renderBreakdownBar();
    });
    this.doc.getElementById('sd-projects-strip')?.addEventListener('focusout', () => {
      this.hoveredProjectKey = null;
      this.renderBreakdownBar();
    });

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

  async selectProject(projectRef: string): Promise<void> {
    const prevKey = this.state.activeProjectKey || this.state.getCanonicalKey(this.state.activeProject);
    const scriptsScroll = this.doc.getElementById('sd-scripts-scroll');
    if (prevKey && scriptsScroll) {
      this.state.projectScrollMap.set(prevKey, scriptsScroll.scrollTop);
    }

    this.state.activeProject = projectRef;
    this.state.activeProjectKey = this.state.getCanonicalKey(projectRef);
    const cached = this.state.getCachedProjectScripts(projectRef);
    if (cached && !cached.stale) {
      this.renderAll({ preserveScroll: true });
      return;
    }
    await this.loadActiveProjectScripts({ preserveScroll: true });
  }

  async handleScriptAction(action: string, scriptName: string): Promise<void> {
    const proj = this.state.activeProject;
    const key = this.state.activeProjectKey || this.state.getCanonicalKey(proj);
    if (action === 'favorite') {
      const cached = this.state.getCachedProjectScripts(proj);
      const target = cached?.scripts.find((s) => s.name === scriptName);
      if (target) {
        target.isFavorite = !target.isFavorite;
        this.renderScriptsSection();
      }
      try {
        const res = await this.transport.toggleFavorite(scriptName, proj);
        if (Array.isArray(res?.favorites)) {
          this.state.applyFavoritesEvent({
          ...(cached?.dir ? { dir: cached.dir } : {}),
          ...(proj ? { project: proj } : {}),
          favorites: res.favorites
        });
          this.renderScriptsSection();
        }
      } catch {
        // Retain optimistic UI until next reconnect/refresh
      }
      return;
    }

    if (action === 'logs') {
      await this.openLogs(scriptName, proj || key);
      return;
    }

    if (action === 'run') {
      await this.transport.runScript(scriptName, proj);
    } else if (action === 'stop') {
      await this.transport.stopScript(scriptName, proj);
    } else if (action === 'restart') {
      await this.transport.restartScript(scriptName, proj);
    }

    if (this.transport.kind === 'mcp-app') {
      await this.loadActiveProjectScripts({ preserveScroll: true });
    }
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
      if (this.state.activeLogTabId === id) {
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
    this.renderProjectsBar();
    this.renderBreakdownBar();
    this.renderScriptsSection({ preserveScroll });
    this.renderLogsPane();
  }

  private renderHeaderSummary(): void {
    const summary = deriveGlobalDeckSummary(this.state.getAllTasksFlat());
    const pill = this.doc.getElementById('sd-global-pill');
    const stopAllBtn = this.doc.getElementById('sd-stop-all-btn') as HTMLElement | null;
    if (pill) {
      pill.className = `sd-global-pill ${summary.colorType !== 'idle' ? `is-${summary.colorType}` : ''}`;
      const label =
        summary.attentionCount > 0
          ? `${summary.activeCount} running${summary.failedCount > 0 ? `, ${summary.failedCount} failed` : ''}`
          : '0 active';
      pill.innerHTML = `<span class="sd-dot ${summary.colorType === 'error' ? 'failed' : summary.colorType === 'interaction' ? 'needs_interaction' : summary.colorType === 'running' ? 'running' : ''}"></span><span>${escapeHtml(label)}</span>`;
    }
    if (stopAllBtn) {
      stopAllBtn.style.display = summary.activeCount > 0 ? 'inline-flex' : 'none';
    }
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

  private renderProjectsBar(): void {
    const strip = this.doc.getElementById('sd-projects-strip');
    if (!strip) return;
    const projects = this.state.getOrderedProjects();
    const activeKey = this.state.activeProjectKey || this.state.getCanonicalKey(this.state.activeProject);

    if (projects.length === 0) {
      strip.innerHTML = '<span class="sd-tag sd-tag-muted">Current workspace</span>';
      return;
    }

    const pinIconSvg =
      '<svg class="sd-pin-icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M9.828.722a.5.5 0 0 1 .354.146l4.95 4.95a.5.5 0 0 1-.707.707l-.71-.71-3.18 3.18a5.5 5.5 0 0 1-.61 2.26.5.5 0 0 1-.78.12L6.68 8.91 2.495 13.1a.5.5 0 0 1-.707-.708L5.97 8.207 3.51 5.747a.5.5 0 0 1 .12-.78 5.5 5.5 0 0 1 2.26-.61l3.18-3.18-.71-.71a.5.5 0 0 1 .354-.853z"/></svg>';

    strip.innerHTML = projects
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
        const badgeHtml = summary.isVisible
          ? `<span class="sd-proj-badge ${badgeClass}" data-proj-breakdown="${escapeHtml(p.key)}" tabindex="0" aria-label="${escapeHtml(formatStatusBreakdown(summary))}">${summary.badgeCount}</span>`
          : '';
        const pinLabel =
          this.state.pinnedProjectSource === 'host'
            ? 'Active chat project (pinned)'
            : 'Last active project (pinned)';
        const chipTitle = isPinned
          ? `${p.dir || p.displayLabel} — ${pinLabel}`
          : p.dir || p.displayLabel;
        return `
          <span class="sd-project-chip-wrap ${isPinned ? 'is-pinned' : ''}"${isPinned ? ' data-pinned="true"' : ''}>
            <button
              type="button"
              role="tab"
              aria-selected="${isActive ? 'true' : 'false'}"
              ${isPinned ? `aria-label="${escapeHtml(`${p.displayLabel} — ${pinLabel}`)}"` : ''}
              class="sd-project-chip ${isActive ? 'is-active' : ''}${isPinned ? ' is-pinned' : ''}"
              data-select-project="${escapeHtml(ref)}"
              title="${escapeHtml(chipTitle)}"
            >
              ${isPinned ? pinIconSvg : ''}
              <span class="sd-project-chip-label">${escapeHtml(p.displayLabel)}</span>
              ${badgeHtml}
            </button>
          </span>
        `;
      })
      .join('');
  }

  private renderBreakdownBar(): void {
    const bar = this.doc.getElementById('sd-breakdown-bar');
    if (!bar) return;
    if (!this.hoveredProjectKey) {
      bar.style.display = 'none';
      return;
    }
    const tasks = this.state.projectTasksMap.get(this.hoveredProjectKey) || [];
    const summary = deriveProjectStatusSummary(tasks);
    if (!summary.isVisible) {
      bar.style.display = 'none';
      return;
    }
    const label = this.state.matcher.getDisplayLabel(this.hoveredProjectKey);
    bar.textContent = `${label}: ${formatStatusBreakdown(summary)}`;
    bar.style.display = 'block';
  }

  private renderScriptsSection({ preserveScroll = true }: { preserveScroll?: boolean } = {}): void {
    const scrollEl = this.doc.getElementById('sd-scripts-scroll');
    if (!scrollEl) return;
    const activeKey = this.state.activeProjectKey || this.state.getCanonicalKey(this.state.activeProject);
    const savedOffset = this.state.projectScrollMap.get(activeKey) ?? 0;

    const cached = this.state.getCachedProjectScripts(this.state.activeProject);
    const pmBadge = this.doc.getElementById('sd-pm-badge');
    const disabledBadge = this.doc.getElementById('sd-proj-disabled-badge');
    if (pmBadge) {
      if (cached?.packageManager) {
        pmBadge.textContent = cached.packageManager;
        pmBadge.style.display = 'inline-block';
      } else {
        pmBadge.style.display = 'none';
      }
    }
    if (disabledBadge) {
      disabledBadge.style.display = cached && !cached.enabled ? 'inline-block' : 'none';
    }

    if (this.state.isLoadingScripts && !cached) {
      scrollEl.innerHTML = '<div class="sd-empty">Loading workspace scripts...</div>';
      return;
    }

    const scripts = cached?.scripts || [];
    scrollEl.innerHTML = renderScriptListHtml(scripts, {
      searchFilter: this.state.searchFilter,
      projectEnabled: cached?.enabled ?? true
    });

    if (preserveScroll) {
      scrollEl.scrollTop = savedOffset;
    } else {
      scrollEl.scrollTop = 0;
    }
  }

  private renderLogsPane(): void {
    const pane = this.doc.getElementById('sd-logs-pane');
    if (!pane) return;
    if (this.state.logTabs.size === 0) {
      pane.style.display = 'none';
      pane.innerHTML = '';
      return;
    }

    pane.style.display = 'flex';
    const activeTab = this.state.getActiveLogTab() || Array.from(this.state.logTabs.values())[0] || null;
    if (activeTab && this.state.activeLogTabId !== activeTab.id) {
      this.state.activeLogTabId = activeTab.id;
    }

    const tabsHtml = Array.from(this.state.logTabs.values())
      .map((tab) => {
        const script = this.state.findScriptInProject(tab.canonicalKey, tab.scriptName);
        const status = String(script?.status || 'idle');
        const isActive = activeTab?.id === tab.id;
        return `
          <button type="button" class="sd-tab ${isActive ? 'is-active' : ''}" data-select-tab="${escapeHtml(tab.id)}">
            <span class="sd-dot ${escapeHtml(status)}"></span>
            <span>${escapeHtml(tab.scriptName)}</span>
            <span class="sd-tab-close" data-close-tab="${escapeHtml(tab.id)}" title="Close tab" aria-label="Close ${escapeHtml(tab.scriptName)} logs">×</span>
          </button>
        `;
      })
      .join('');

    const activeScriptObj = activeTab ? this.state.findScriptInProject(activeTab.canonicalKey, activeTab.scriptName) : null;
    const isRunning = isActiveScriptStatus(activeScriptObj?.status);
    const attachCmd = activeTab ? `scriptdeck ${isRunning ? 'attach' : 'logs'} ${activeTab.scriptName}` : '';

    pane.innerHTML = `
      <div class="sd-tabs-bar">${tabsHtml}</div>
      <div class="sd-logs-toolbar">
        <span>${activeTab ? escapeHtml(`${this.state.matcher.getDisplayLabel(activeTab.canonicalKey)} / ${activeTab.scriptName}`) : ''}</span>
        ${attachCmd ? `<button class="sd-btn-small" type="button" data-copy-attach="${escapeHtml(attachCmd)}">Copy: ${escapeHtml(attachCmd)}</button>` : ''}
      </div>
      <pre id="sd-logs-output" class="sd-logs-output"></pre>
      ${
        isRunning && activeTab
          ? `<form id="sd-stdin-form" class="sd-stdin-bar">
               <input id="sd-stdin-input" class="sd-input" type="text" placeholder="Send stdin line to ${escapeHtml(activeTab.scriptName)}..." autocomplete="off" />
               <button class="sd-btn sd-btn-primary" type="submit">Send</button>
             </form>`
          : ''
      }
    `;

    this.renderLogsPaneOutputOnly();
  }

  private renderLogsPaneOutputOnly(): void {
    const outEl = this.doc.getElementById('sd-logs-output');
    const activeTab = this.state.getActiveLogTab();
    if (!outEl || !activeTab) return;
    if (activeTab.lines.length === 0) {
      outEl.innerHTML = '<span style="color:var(--sd-text-faint)">No output recorded yet.</span>';
      return;
    }
    outEl.innerHTML = activeTab.lines
      .map((line) => {
        const cls = line.stream === 'stdin' ? 'sd-log-line is-stdin' : line.stream === 'stderr' ? 'sd-log-line is-stderr' : 'sd-log-line';
        return `<span class="${cls}">${ansiToHtml(line.text)}</span>`;
      })
      .join('');
    if (activeTab.followScroll) {
      outEl.scrollTop = outEl.scrollHeight;
    }
  }
}
