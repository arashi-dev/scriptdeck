import {
  isActiveScriptStatus,
  formatExposedEndpoint,
  formatEndpointsCommaList,
  getEndpointBrowserUrl,
  type ExposedEndpoint
} from '@scriptdeck/shared';
import { loadFavorites, toggleFavorite, sortScriptsWithFavorites, type StorageLike } from './favorites.ts';
import { renderUpdateBannerHtml, syncUpdateBannerElement, type UpdateBannerState } from './update-banner.ts';
import type { ConnectionBannerState, ScriptEntry } from './state.ts';

export interface PopoverPlacement {
  isFlipped: boolean;
  top: string;
  bottom: string;
  left: string;
  maxHeight: string;
}

export interface PopoverOptions {
  scripts?: ScriptEntry[];
  packageManager?: string;
  project?: string | null;
  projectEnabled?: boolean;
  searchQuery?: string;
  selectedIndex?: number;
  focusSearch?: boolean;
  onRun?: (name: string, project: string | null) => void;
  onStop?: (name: string, project: string | null) => void;
  onRestart?: (name: string, project: string | null) => void;
  onReset?: (name: string, project: string | null) => void;
  onStopAll?: (project: string | null) => void;
  onSendInput?: (name: string, input: string, project: string | null) => void;
  onOpenLogs?: (name: string, project: string | null) => void;
  onToggleFavorite?: (name: string, project: string | null, evt?: Event) => void;
  onSearchChange?: (query: string) => void;
  onSelectionChange?: (index: number) => void;
  onUpdateAction?: (action: string) => void;
  updateBannerState?: UpdateBannerState | null;
  connectionState?: ConnectionBannerState | null;
  globalActiveCount?: number | null;
  onClose?: () => void;
  storage?: StorageLike | null;
}

interface PopoverRenderContext extends PopoverOptions {
  visibleScripts: ScriptEntry[];
  sortedScripts: ScriptEntry[];
  favorites: Set<string>;
}

export function computePopoverPlacement(
  anchorRect: { top: number; bottom: number; left: number; right: number },
  viewportWidth?: number,
  viewportHeight?: number,
  popoverWidth = 330
): PopoverPlacement {
  const vWidth = typeof viewportWidth === 'number' ? viewportWidth : (typeof window !== 'undefined' ? window.innerWidth : 1024);
  const vHeight = typeof viewportHeight === 'number' ? viewportHeight : (typeof window !== 'undefined' ? window.innerHeight : 768);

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
  }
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

function escapeHtml(str: string | number | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatScriptDuration(script: Pick<ScriptEntry, 'status' | 'startedAt' | 'durationMs'> | null | undefined): string {
  const isAct = isActiveScriptStatus(script?.status);
  const ms = isAct && script?.startedAt
    ? Math.max(0, Date.now() - script.startedAt)
    : script?.durationMs;
  if (ms === null || ms === undefined) return '';
  if (ms < 1000 && !isAct) return `${ms}ms`;
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  return `${min}m ${sec % 60}s`;
}

export function renderDisallowedBadgeHtml(script: Pick<ScriptEntry, 'allowed'> | null | undefined): string {
  return script?.allowed === false
    ? '<span class="agy-disallowed-badge" title="Excluded from ScriptDeck 1-at-a-time runner in .scriptdeck.yaml (manual UI run still works)">disallowed</span>'
    : '';
}

export function renderProjectDisabledBadgeHtml(enabled: boolean): string {
  return enabled === false
    ? '<span class="agy-disabled-project-badge" title="ScriptDeck AI execution disabled in .scriptdeck.yaml">Disabled</span>'
    : '';
}

const expandedPortRows = new Set<string>();

export function buildPortRowKey(project: string | null | undefined, scriptName: string): string {
  return `${project || '__default__'}::${scriptName}`;
}

export function renderExposedPortsHtml(
  ports: readonly ExposedEndpoint[] | null | undefined,
  {
    portKey,
    expanded = false,
    actionAttr = 'data-action'
  }: {
    portKey: string;
    expanded?: boolean;
    actionAttr?: string;
  }
): string {
  if (!Array.isArray(ports) || ports.length === 0) return '';
  const fullList = formatEndpointsCommaList(ports);
  if (!fullList) return '';

  const parts = ports.map((ep) => {
    const label = ep.display || formatExposedEndpoint(ep);
    const safeLabel = escapeHtml(label);
    const browserUrl = getEndpointBrowserUrl(ep);
    if (browserUrl) {
      return `<button type="button" class="agy-port-link is-http" ${actionAttr}="open-port" data-url="${escapeHtml(browserUrl)}" data-display="${safeLabel}" title="Open ${escapeHtml(browserUrl)}">${safeLabel}</button>`;
    }
    return `<button type="button" class="agy-port-link" ${actionAttr}="copy-port" data-display="${safeLabel}" title="Click to copy: ${safeLabel}">${safeLabel}</button>`;
  });

  const canOverflow = ports.length > 2 || fullList.length > 36;
  const toggleBtn = canOverflow
    ? `<button type="button" class="agy-ports-toggle" ${actionAttr}="toggle-ports-expand" data-port-key="${escapeHtml(portKey)}" title="${expanded ? 'Collapse ports' : 'Show all ports'}">${expanded ? 'less' : '...'}</button>`
    : '';

  return `
    <div class="agy-script-ports${expanded ? ' expanded' : ''}" title="${escapeHtml(fullList)}">
      <span class="agy-script-ports-list">${parts.join(', ')}</span>
      ${toggleBtn}
    </div>
  `;
}

export function copyTextWithTitleFeedback(el: Element, text: string): void {
  if (!text || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
  navigator.clipboard.writeText(text).catch(() => {});
  const prevTitle = el.getAttribute('title');
  el.setAttribute('title', 'Copied!');
  setTimeout(() => el.setAttribute('title', prevTitle || ''), 1200);
}

function isYesNoPrompt(promptText: string | null | undefined): boolean {
  return /\([yY]\/[nN]\)|\[[yY]\/[nN]\]/.test(promptText || '');
}

const TERMINAL_ICON_HEADER_SVG = `
  <svg class="agy-script-header-icon" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 -960 960 960" fill="currentColor">
    <path d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm0-80h640v-480H160v480Zm80-120h480v-80H240v80Zm0-120 120-120-120-120 56-56 176 176-176 176-56-56Z"></path>
  </svg>
`;

function buildActionButtonsHtml(s: ScriptEntry, showRunnerPill = false): { runnerBadge: string; actionsHtml: string } {
  const isRunning = isActiveScriptStatus(s.status);
  const isFailed = s.status === 'failed';
  const isNonIdle = Boolean(s.status && s.status !== 'idle');
  const safeName = escapeHtml(s.name);
  const runnerBadge = showRunnerPill && s.runner
    ? `<span class="agy-runner-pill">${escapeHtml(s.runner)}</span>`
    : '';

  const playOrStop = isRunning
    ? `<button class="agy-btn-action stop icon-btn" data-action="stop" data-name="${safeName}" title="Stop script" aria-label="Stop ${safeName}">
         <svg class="agy-action-icon" viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
           <rect x="5" y="5" width="14" height="14" rx="2"></rect>
         </svg>
       </button>`
    : `<button class="agy-btn-action run icon-btn" data-action="run" data-name="${safeName}" title="${s.allowed === false ? 'Run manually (excluded from 1-at-a-time runner)' : 'Run script'}" aria-label="Run ${safeName}">
         <svg class="agy-action-icon" viewBox="0 0 24 24" width="12" height="12" fill="currentColor">
           <polygon points="6 4 20 12 6 20 6 4"></polygon>
         </svg>
       </button>`;

  const restartBtn = (isRunning || isFailed)
    ? `<button class="agy-btn-action restart-btn icon-btn" data-action="restart" data-name="${safeName}" title="Restart script" aria-label="Restart ${safeName}">
         <svg class="agy-action-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
           <polyline points="23 4 23 10 17 10"></polyline>
           <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
         </svg>
       </button>`
    : '';

  const dismissBtn = (!isRunning && isNonIdle)
    ? `<button class="agy-btn-action dismiss-btn icon-btn" data-action="reset" data-name="${safeName}" title="Dismiss status" aria-label="Dismiss ${safeName} status">×</button>`
    : '';

  const termBtn = `
    <button class="agy-btn-action terminal-btn icon-btn" data-action="logs" data-name="${safeName}" title="${isRunning ? 'Attach in terminal' : 'View logs in terminal'}" aria-label="Terminal logs for ${safeName}">
      <svg class="agy-action-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="4 17 10 11 4 5"></polyline>
        <line x1="12" y1="19" x2="20" y2="19"></line>
      </svg>
    </button>
  `;

  return { runnerBadge, actionsHtml: `${playOrStop}${restartBtn}${dismissBtn}${termBtn}` };
}

function buildRowInnerHtml(
  s: ScriptEntry,
  isFav: boolean,
  showRunnerPill: boolean,
  project: string | null = null
): string {
  const safeName = escapeHtml(s.name);
  const safeCmd = escapeHtml(s.command || '');
  const status = s.status || 'idle';
  const durStr = formatScriptDuration(s);
  const metaText = status === 'failed'
    ? `exit ${s.exitCode ?? 1}${durStr ? ` · ${durStr}` : ''}`
    : (status === 'needs_interaction' ? 'input needed' : (durStr ? `(${durStr})` : ''));
  const metaClass = status === 'failed' ? 'agy-script-meta error' : 'agy-script-meta';
  const { runnerBadge, actionsHtml } = buildActionButtonsHtml(s, showRunnerPill);
  const portKey = buildPortRowKey(project, s.name);
  const portsHtml = isActiveScriptStatus(status)
    ? renderExposedPortsHtml(s.ports, {
        portKey,
        expanded: expandedPortRows.has(portKey),
        actionAttr: 'data-action'
      })
    : '';

  let promptHtml = '';
  if (status === 'needs_interaction') {
    const promptLine = escapeHtml(s.prompt || 'Waiting for interactive input...');
    const ynChips = isYesNoPrompt(s.prompt)
      ? `<button class="agy-prompt-chip" data-action="send-input" data-name="${safeName}" data-value="y" type="button">Yes</button>
         <button class="agy-prompt-chip" data-action="send-input" data-name="${safeName}" data-value="n" type="button">No</button>`
      : '';
    promptHtml = `
      <div class="agy-prompt-bar">
        <div class="agy-prompt-text" title="${promptLine}">${promptLine}</div>
        <div class="agy-prompt-controls">
          ${ynChips}
          <input class="agy-prompt-input" data-prompt-input="${safeName}" type="text" placeholder="Reply stdin..." />
          <button class="agy-prompt-chip" data-action="send-input-field" data-name="${safeName}" type="button">Send</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="agy-script-row-main">
      <button class="agy-star-btn ${isFav ? 'favorited' : ''}" data-action="toggle-fav" data-name="${safeName}" title="${isFav ? 'Remove from favorites' : 'Mark as favorite'}">
        <svg class="agy-star-icon" viewBox="0 0 24 24">
          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
        </svg>
      </button>
      <div class="agy-script-info">
        <div class="agy-script-title-line">
          <span class="agy-status-dot ${escapeHtml(status)}"></span>
          <span class="agy-script-name">${safeName}</span>
          ${renderDisallowedBadgeHtml(s)}
          ${runnerBadge}
          ${metaText ? `<span class="${metaClass}">${escapeHtml(metaText)}</span>` : ''}
        </div>
        <span class="agy-script-cmd" data-action="copy-cmd" data-cmd="${safeCmd}" title="Click to copy: ${safeCmd}">${safeCmd}</span>
        ${portsHtml}
      </div>
      <div class="agy-script-actions">${actionsHtml}</div>
    </div>
    ${promptHtml}
  `;
}

export function renderConnectionBannerHtml(connectionState: ConnectionBannerState | null | undefined): string {
  if (!connectionState) return '';
  const shouldShow =
    connectionState.isRecovering ||
    connectionState.status === 'reconnecting' ||
    connectionState.status === 'offline';
  if (!shouldShow) return '';
  const text = connectionState.message || (
    connectionState.isRecovering ? 'Starting plugin daemon...' : 'Reconnecting to daemon...'
  );
  return `
    <div class="agy-connection-banner" role="status" aria-live="polite">
      <span class="agy-connection-spinner" aria-hidden="true"></span>
      <span class="agy-connection-text">${escapeHtml(text)}</span>
    </div>
  `;
}

function syncConnectionBannerElement(slotEl: HTMLElement | null, connectionState: ConnectionBannerState | null | undefined): void {
  if (!slotEl) return;
  const html = renderConnectionBannerHtml(connectionState);
  if (slotEl.__connectionHtml__ !== html) {
    slotEl.__connectionHtml__ = html;
    slotEl.innerHTML = html;
    slotEl.style.display = html ? 'block' : 'none';
  }
}

export function renderPopoverStateMessage(
  popoverEl: HTMLElement | null,
  {
    project,
    message,
    isError = false,
    isLoading = false
  }: {
    project?: string | null;
    message: string;
    isError?: boolean;
    isLoading?: boolean;
  }
): void {
  if (!popoverEl) return;
  const projTitle = project ? `Scripts (${project})` : 'Package Scripts';
  popoverEl.__mode__ = 'message';
  popoverEl.innerHTML = `
    <div class="agy-popover-header">
      <div class="agy-popover-title">
        ${TERMINAL_ICON_HEADER_SVG}
        <span class="project-title" title="${escapeHtml(projTitle)}">${escapeHtml(projTitle)}</span>
      </div>
      <div class="agy-popover-header-actions"></div>
    </div>
    <div class="agy-script-list">
      <div style="padding: 22px; text-align: center; color: ${isError ? '#f87171' : 'var(--agy-text-muted, #94a3b8)'}; font-size: 12px; display: flex; flex-direction: column; align-items: center; gap: 10px;">
        ${isLoading ? '<div style="width: 20px; height: 20px; border: 2px solid var(--agy-border, #334155); border-top-color: var(--agy-info-pill-color, #60a5fa); border-radius: 50%; animation: agy-spin 0.8s linear infinite;"></div>' : ''}
        <span>${escapeHtml(message)}</span>
      </div>
    </div>
  `;
}

/**
 * Renders or incrementally patches the scripts popover.
 */
export function renderPopover(popoverEl: HTMLElement, options: PopoverOptions = {}): void {
  const {
    scripts = [],
    packageManager,
    project = null,
    projectEnabled = true,
    searchQuery = '',
    selectedIndex = -1,
    focusSearch = false,
    onRun,
    onStop,
    onRestart,
    onReset,
    onStopAll,
    onOpenLogs,
    onToggleFavorite,
    updateBannerState = null,
    connectionState = null,
    globalActiveCount = null,
    storage = null
  } = options;

  const pm = packageManager || 'npm';
  const displayTitle = project ? `Scripts (${project})` : 'Package Scripts';

  const favorites = loadFavorites(project, storage);
  if (Array.isArray(scripts)) {
    for (const s of scripts) {
      if (s.isFavorite) favorites.add(s.name);
    }
  }

  const sortedScripts = sortScriptsWithFavorites(scripts || [], favorites);
  const query = (searchQuery || '').trim().toLowerCase();
  const visibleScripts = query
    ? sortedScripts.filter((s) =>
        (s.name || '').toLowerCase().includes(query) ||
        (s.command || '').toLowerCase().includes(query) ||
        (s.runner || '').toLowerCase().includes(query)
      )
    : sortedScripts;

  const activeCount = (scripts || []).filter((s) => isActiveScriptStatus(s.status)).length;
  const effectiveActiveCount = typeof globalActiveCount === 'number' ? globalActiveCount : activeCount;
  const distinctRunners = new Set((scripts || []).map((s) => s.runner).filter(Boolean));
  const showRunnerPill = distinctRunners.size > 1;

  const supportsRealDom = Boolean(popoverEl?.ownerDocument && typeof popoverEl.ownerDocument.createElement === 'function');
  if (!supportsRealDom) {
    let itemsHtml = '';
    if (visibleScripts.length === 0) {
      itemsHtml = `<div style="padding: 18px; text-align: center; color: #94a3b8; font-size: 12px;">${query ? 'No matching scripts' : 'No scripts found in package.json'}</div>`;
    } else {
      itemsHtml = visibleScripts.map((s, idx) => {
        const isFav = favorites.has(s.name);
        const isSelected = idx === selectedIndex;
        const disallowedCls = s.allowed === false ? ' disallowed' : '';
        return `<div class="agy-script-item${isSelected ? ' selected' : ''}${disallowedCls}" data-script="${escapeHtml(s.name)}">${buildRowInnerHtml(s, isFav, showRunnerPill, project)}</div>`;
      }).join('');
    }

    const listEl = popoverEl.querySelector?.('.agy-script-list') as HTMLElement | null;
    const prevScroll = listEl ? listEl.scrollTop : 0;
    const bannerHtml = updateBannerState
      ? renderUpdateBannerHtml({ ...updateBannerState, activeCount: effectiveActiveCount })
      : '';
    const connectionHtml = renderConnectionBannerHtml(connectionState);
    const disabledBannerHtml = projectEnabled === false
      ? '<div class="agy-project-disabled-banner">ScriptDeck disabled for AI in .scriptdeck.yaml (manual UI runs allowed)</div>'
      : '';

    popoverEl.innerHTML = `
      <div class="agy-popover-header">
        <div class="agy-popover-title">
          ${TERMINAL_ICON_HEADER_SVG}
          <span class="project-title truncate" style="max-width: 190px;" title="${escapeHtml(displayTitle)}">${escapeHtml(displayTitle)}</span>
          <span class="agy-pm-badge">${escapeHtml(pm)}</span>
          ${renderProjectDisabledBadgeHtml(projectEnabled)}
        </div>
        <div class="agy-popover-header-actions">
          ${activeCount > 0 ? `<button class="agy-btn-action stop-all-btn" id="agy-btn-popover-stop-all" title="Stop all running scripts">Stop All (${activeCount})</button>` : ''}
        </div>
      </div>
      ${bannerHtml}
      ${connectionHtml}
      ${disabledBannerHtml}
      <div class="agy-script-list">${itemsHtml}</div>
    `;

    const newListEl = popoverEl.querySelector?.('.agy-script-list') as HTMLElement | null;
    if (newListEl) newListEl.scrollTop = prevScroll;

    popoverEl.querySelector?.('#agy-btn-popover-stop-all')?.addEventListener('click', () => onStopAll?.(project));

    popoverEl.querySelectorAll?.('[data-action]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const action = btn.getAttribute('data-action');
        const name = btn.getAttribute('data-name') || '';
        if (action === 'toggle-fav') {
          if (onToggleFavorite) {
            onToggleFavorite(name, project);
          } else {
            toggleFavorite(name, project, storage);
            renderPopover(popoverEl, options);
          }
        }
        if (action === 'run') onRun?.(name, project);
        if (action === 'stop') onStop?.(name, project);
        if (action === 'restart') onRestart?.(name, project);
        if (action === 'reset') onReset?.(name, project);
        if (action === 'logs') onOpenLogs?.(name, project);
      });
    });
    return;
  }

  const doc = popoverEl.ownerDocument;
  const renderCtx: PopoverRenderContext = {
    ...options,
    visibleScripts,
    sortedScripts,
    favorites
  };
  popoverEl.__currentOptions__ = renderCtx;

  if (popoverEl.__mode__ !== 'list' || !popoverEl.querySelector('.agy-script-list')) {
    popoverEl.__mode__ = 'list';
    popoverEl.innerHTML = `
      <div class="agy-popover-header">
        <div class="agy-popover-title">
          ${TERMINAL_ICON_HEADER_SVG}
          <span class="project-title" title=""></span>
          <span class="agy-pm-badge"></span>
          <span class="agy-disabled-project-badge" id="agy-popover-disabled-badge" style="display:none;" title="ScriptDeck AI execution disabled in .scriptdeck.yaml">Disabled</span>
        </div>
        <div class="agy-popover-header-actions">
          <button class="agy-btn-action stop-all-btn" id="agy-btn-popover-stop-all" style="display:none;" title="Stop all running scripts">Stop All</button>
        </div>
      </div>
      <div class="agy-update-slot" id="agy-popover-update-slot"></div>
      <div class="agy-connection-slot" id="agy-popover-connection-slot"></div>
      <div class="agy-project-disabled-banner" id="agy-popover-disabled-banner" style="display:none;">ScriptDeck disabled for AI in .scriptdeck.yaml (manual UI runs allowed)</div>
      <div class="agy-search-wrap">
        <input class="agy-search-input" type="text" placeholder="Filter scripts... (↑↓ Enter Esc)" aria-label="Filter scripts" />
      </div>
      <div class="agy-script-list"></div>
      <div class="agy-popover-footer">
        <span>↑↓ select · Enter run/attach · Shift+Enter restart</span>
        <span class="agy-popover-count"></span>
      </div>
    `;
  }

  if (!popoverEl.__delegatedBound__) {
    popoverEl.__delegatedBound__ = true;

    popoverEl.addEventListener('click', (e) => {
      const ctx = popoverEl.__currentOptions__ as PopoverRenderContext | undefined;
      if (!ctx) return;

      const target = e.target as HTMLElement | null;
      const updBtn = target?.closest?.('[data-update-action]');
      if (updBtn) {
        e.stopPropagation();
        const updAction = updBtn.getAttribute('data-update-action');
        if (updAction) ctx.onUpdateAction?.(updAction);
        return;
      }

      if (target?.closest?.('#agy-btn-popover-stop-all')) {
        e.stopPropagation();
        ctx.onStopAll?.(ctx.project ?? null);
        return;
      }

      const actionEl = target?.closest?.('[data-action]');
      if (!actionEl) return;
      e.stopPropagation();

      const action = actionEl.getAttribute('data-action');
      const name = actionEl.getAttribute('data-name') || '';
      const ctxProj = ctx.project ?? null;

      if (action === 'copy-cmd') {
        const cmd = actionEl.getAttribute('data-cmd') || '';
        copyTextWithTitleFeedback(actionEl, cmd);
        return;
      }
      if (action === 'open-port') {
        const url = actionEl.getAttribute('data-url') || '';
        if (url && typeof window !== 'undefined') {
          window.open?.(url, '_blank', 'noopener');
        }
        return;
      }
      if (action === 'copy-port') {
        const disp = actionEl.getAttribute('data-display') || '';
        copyTextWithTitleFeedback(actionEl, disp);
        return;
      }
      if (action === 'toggle-ports-expand') {
        const portKey = actionEl.getAttribute('data-port-key') || '';
        if (portKey) {
          if (expandedPortRows.has(portKey)) expandedPortRows.delete(portKey);
          else expandedPortRows.add(portKey);
          renderPopover(popoverEl, ctx);
        }
        return;
      }
      if (action === 'toggle-fav') {
        ctx.onToggleFavorite?.(name, ctxProj);
      } else if (action === 'run') {
        ctx.onRun?.(name, ctxProj);
      } else if (action === 'stop') {
        ctx.onStop?.(name, ctxProj);
      } else if (action === 'restart') {
        ctx.onRestart?.(name, ctxProj);
      } else if (action === 'reset') {
        ctx.onReset?.(name, ctxProj);
      } else if (action === 'logs') {
        ctx.onOpenLogs?.(name, ctxProj);
      } else if (action === 'send-input') {
        const val = actionEl.getAttribute('data-value') ?? '';
        ctx.onSendInput?.(name, val, ctxProj);
      } else if (action === 'send-input-field') {
        const row = actionEl.closest('.agy-script-item');
        const input = row?.querySelector<HTMLInputElement>('.agy-prompt-input');
        if (input) {
          ctx.onSendInput?.(name, input.value, ctxProj);
          input.value = '';
        }
      }
    });

    popoverEl.addEventListener('input', (e) => {
      const ctx = popoverEl.__currentOptions__ as PopoverRenderContext | undefined;
      if (!ctx) return;
      const target = e.target as HTMLInputElement | null;
      if (target?.classList?.contains('agy-search-input')) {
        ctx.onSearchChange?.(target.value);
      }
    });

    popoverEl.addEventListener('keydown', (e) => {
      const ctx = popoverEl.__currentOptions__ as PopoverRenderContext | undefined;
      if (!ctx) return;
      const targetEl = e.target as HTMLInputElement | null;
      const ctxProj = ctx.project ?? null;

      if (targetEl?.classList?.contains('agy-prompt-input')) {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          const name = targetEl.getAttribute('data-prompt-input') || '';
          ctx.onSendInput?.(name, targetEl.value, ctxProj);
          targetEl.value = '';
        }
        return;
      }

      const list = ctx.visibleScripts || [];
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (list.length === 0) return;
        const nextIdx = (ctx.selectedIndex ?? -1) + 1;
        ctx.onSelectionChange?.(nextIdx >= list.length ? 0 : nextIdx);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (list.length === 0) return;
        const prevIdx = (ctx.selectedIndex ?? 0) - 1;
        ctx.onSelectionChange?.(prevIdx < 0 ? list.length - 1 : prevIdx);
      } else if (e.key === 'Enter') {
        if (list.length === 0) return;
        e.preventDefault();
        const idx = ctx.selectedIndex !== undefined && ctx.selectedIndex >= 0 && ctx.selectedIndex < list.length
          ? ctx.selectedIndex
          : 0;
        const targetItem = list[idx];
        if (!targetItem) return;
        if (e.shiftKey) {
          ctx.onRestart?.(targetItem.name, ctxProj);
        } else if (isActiveScriptStatus(targetItem.status)) {
          ctx.onOpenLogs?.(targetItem.name, ctxProj);
        } else {
          ctx.onRun?.(targetItem.name, ctxProj);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        ctx.onClose?.();
      }
    });
  }

  const titleSpan = popoverEl.querySelector('.project-title');
  if (titleSpan) {
    if (titleSpan.textContent !== displayTitle) titleSpan.textContent = displayTitle;
    if (titleSpan.getAttribute('title') !== displayTitle) titleSpan.setAttribute('title', displayTitle);
  }
  const pmBadge = popoverEl.querySelector('.agy-pm-badge');
  if (pmBadge && pmBadge.textContent !== pm) {
    pmBadge.textContent = pm;
  }
  const disabledBadge = popoverEl.querySelector<HTMLElement>('#agy-popover-disabled-badge');
  if (disabledBadge) {
    disabledBadge.style.display = projectEnabled === false ? 'inline-flex' : 'none';
  }
  const disabledBanner = popoverEl.querySelector<HTMLElement>('#agy-popover-disabled-banner');
  if (disabledBanner) {
    disabledBanner.style.display = projectEnabled === false ? 'block' : 'none';
  }
  const stopAllBtn = popoverEl.querySelector<HTMLElement>('#agy-btn-popover-stop-all');
  if (stopAllBtn) {
    stopAllBtn.style.display = activeCount > 0 ? 'inline-flex' : 'none';
    stopAllBtn.textContent = `Stop All (${activeCount})`;
  }

  syncUpdateBannerElement(popoverEl.querySelector<HTMLElement>('#agy-popover-update-slot'), {
    ...updateBannerState,
    activeCount: effectiveActiveCount
  });
  syncConnectionBannerElement(popoverEl.querySelector<HTMLElement>('#agy-popover-connection-slot'), connectionState);

  const searchInput = popoverEl.querySelector<HTMLInputElement>('.agy-search-input');
  if (searchInput) {
    if (searchInput.value !== (searchQuery || '')) {
      searchInput.value = searchQuery || '';
    }
    if (focusSearch && doc.activeElement !== searchInput) {
      try { searchInput.focus(); } catch {}
    }
  }

  const countEl = popoverEl.querySelector('.agy-popover-count');
  if (countEl) {
    countEl.textContent = query
      ? `${visibleScripts.length}/${sortedScripts.length}`
      : `${sortedScripts.length} scripts`;
  }

  const listEl = popoverEl.querySelector<HTMLElement>('.agy-script-list');
  if (!listEl) return;
  const prevScroll = listEl.scrollTop;

  if (visibleScripts.length === 0) {
    const emptyMsg = query ? 'No matching scripts' : 'No scripts found in package.json';
    listEl.innerHTML = `<div class="agy-empty-state" style="padding: 18px; text-align: center; color: var(--agy-text-muted, #94a3b8); font-size: 12px;">${escapeHtml(emptyMsg)}</div>`;
    return;
  }

  listEl.querySelector('.agy-empty-state')?.remove();

  const existingRows = new Map<string, HTMLElement>();
  for (const child of Array.from(listEl.children)) {
    const name = child.getAttribute?.('data-script');
    if (name) existingRows.set(name, child as HTMLElement);
  }

  const visibleNames = new Set(visibleScripts.map((s) => s.name));
  for (const [name, node] of existingRows.entries()) {
    if (!visibleNames.has(name)) {
      node.remove();
      existingRows.delete(name);
    }
  }

  visibleScripts.forEach((s, idx) => {
    const isFav = favorites.has(s.name);
    const isSelected = idx === selectedIndex;
    let row = existingRows.get(s.name);
    if (!row) {
      row = doc.createElement('div');
      row.setAttribute('data-script', s.name);
      row.className = 'agy-script-item';
    }

    const nextClass = [
      'agy-script-item',
      isSelected ? 'selected' : '',
      s.allowed === false ? 'disallowed' : ''
    ].filter(Boolean).join(' ');
    if (row.className !== nextClass) {
      row.className = nextClass;
    }

    const activePromptInput = row.querySelector?.<HTMLInputElement>('.agy-prompt-input');
    const isTypingInPrompt = Boolean(activePromptInput && doc.activeElement === activePromptInput);
    const prevPromptVal = activePromptInput ? activePromptInput.value : '';

    const portKey = buildPortRowKey(project, s.name);
    const isPortsExpanded = expandedPortRows.has(portKey);
    const portsSig = isActiveScriptStatus(s.status) && Array.isArray(s.ports)
      ? s.ports.map((p) => p.display).join(',')
      : '';

    const nextSignature = JSON.stringify([
      s.status || 'idle',
      isFav,
      s.allowed !== false,
      s.command || '',
      s.runner || '',
      s.exitCode ?? null,
      s.prompt || '',
      formatScriptDuration(s),
      showRunnerPill,
      portsSig,
      isPortsExpanded
    ]);

    if (row.__renderSignature__ !== nextSignature) {
      row.__renderSignature__ = nextSignature;
      if (isTypingInPrompt && s.status === 'needs_interaction') {
        const metaEl = row.querySelector('.agy-script-meta');
        const durStr = formatScriptDuration(s);
        if (metaEl && durStr) metaEl.textContent = durStr;
      } else {
        row.innerHTML = buildRowInnerHtml(s, isFav, showRunnerPill, project);
        if (prevPromptVal && s.status === 'needs_interaction') {
          const newInput = row.querySelector<HTMLInputElement>('.agy-prompt-input');
          if (newInput) newInput.value = prevPromptVal;
        }
      }
    }

    const currentAtIndex = listEl.children[idx] || null;
    if (currentAtIndex !== row) {
      listEl.insertBefore(row, currentAtIndex);
    }
  });

  if (isSelectedValid(selectedIndex, visibleScripts.length)) {
    const selRow = listEl.children[selectedIndex];
    selRow?.scrollIntoView?.({ block: 'nearest' });
  }
  listEl.scrollTop = prevScroll;
}

function isSelectedValid(idx: number, len: number): boolean {
  return typeof idx === 'number' && idx >= 0 && idx < len;
}
