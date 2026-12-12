import { isActiveScriptStatus } from '@scriptdeck/shared';
import {
  buildPortRowKey,
  copyTextWithTitleFeedback,
  formatScriptDuration,
  renderDisallowedBadgeHtml,
  renderExposedPortsHtml,
  renderProjectDisabledBadgeHtml
} from './menu-popover.ts';
import { sortScriptsWithFavorites } from './favorites.ts';
import { renderUpdateBannerHtml, syncUpdateBannerElement, type UpdateBannerState } from './update-banner.ts';
import type { ScriptDeckState, ScriptEntry } from './state.ts';

function escapeHtml(str: string | number | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface GlobalDeckSummary {
  runningCount: number;
  interactionCount: number;
  failedCount: number;
  activeCount: number;
  attentionCount: number;
  colorType: 'idle' | 'running' | 'interaction' | 'error';
}

export interface CommandDeckItem extends ScriptEntry {
  canonicalKey: string;
  projectEnabled: boolean;
  projectLabel: string;
  section: 'attention' | 'catalog';
}

export interface CommandDeckOverlayOptions {
  state: ScriptDeckState;
  searchQuery?: string;
  selectedIndex?: number;
  focusSearch?: boolean;
  onRun?: (name: string, project: string | null) => void;
  onStop?: (name: string, project: string | null) => void;
  onRestart?: (name: string, project: string | null) => void;
  onReset?: (name: string, project: string | null) => void;
  onStopAll?: () => void;
  onOpenLogs?: (name: string, project: string | null) => void;
  onSearchChange?: (query: string) => void;
  onSelectionChange?: (index: number) => void;
  onUpdateAction?: (action: string) => void;
  onClose?: () => void;
}

interface DeckRenderContext extends CommandDeckOverlayOptions {
  flatItems: CommandDeckItem[];
}

export function deriveGlobalDeckSummary(tasks: Array<Pick<ScriptEntry, 'status'> | null | undefined> = []): GlobalDeckSummary {
  let runningCount = 0;
  let interactionCount = 0;
  let failedCount = 0;

  for (const t of tasks) {
    if (!t) continue;
    if (t.status === 'running') runningCount++;
    else if (t.status === 'needs_interaction') interactionCount++;
    else if (t.status === 'failed') failedCount++;
  }

  const activeCount = runningCount + interactionCount;
  const attentionCount = activeCount + failedCount;
  let colorType: GlobalDeckSummary['colorType'] = 'idle';
  if (failedCount > 0) colorType = 'error';
  else if (interactionCount > 0) colorType = 'interaction';
  else if (activeCount > 0) colorType = 'running';

  return {
    runningCount,
    interactionCount,
    failedCount,
    activeCount,
    attentionCount,
    colorType
  };
}

export function mountSidebarStatusPill(
  doc: Document | null,
  summary: Pick<GlobalDeckSummary, 'runningCount' | 'interactionCount' | 'failedCount' | 'colorType'>,
  onToggleDeck: () => void,
  updateState: UpdateBannerState | null = null
): HTMLButtonElement | null {
  if (!doc || typeof doc.querySelector !== 'function') return null;

  const sidebarTarget =
    doc.querySelector('[data-testid="conversation-list-sidebar"]') ||
    doc.querySelector('[data-testid="sidebar-split"]');

  let pill = doc.getElementById('agy-global-deck-pill') as HTMLButtonElement | null;
  if (!pill) {
    pill = doc.createElement('button');
    pill.id = 'agy-global-deck-pill';
    pill.type = 'button';
    pill.title = 'Open ScriptDeck Command Deck (Ctrl+Shift+R / Alt+Shift+S)';
    pill.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      pill?.__onToggleDeck__?.();
    });
  }
  pill.__onToggleDeck__ = onToggleDeck;

  if (sidebarTarget && pill.parentElement !== sidebarTarget) {
    sidebarTarget.appendChild(pill);
  } else if (!sidebarTarget && doc.body && pill.parentElement !== doc.body) {
    pill.style.position = 'fixed';
    pill.style.bottom = '12px';
    pill.style.left = '12px';
    pill.style.zIndex = '99985';
    doc.body.appendChild(pill);
  }

  const hasUpdate = Boolean(updateState?.updateInfo?.updateAvailable || updateState?.isUpdating);
  const latestVer = updateState?.updateInfo?.latestVersion
    ? String(updateState.updateInfo.latestVersion).replace(/^v/i, '')
    : '';

  const baseClass = summary.colorType === 'error'
    ? 'has-error'
    : (summary.colorType === 'interaction'
      ? 'has-interaction'
      : (summary.colorType === 'running' ? 'has-running' : ''));
  const nextClass = [baseClass, hasUpdate ? 'has-update' : ''].filter(Boolean).join(' ');

  if (pill.className !== nextClass) {
    pill.className = nextClass;
  }

  const parts: string[] = [];
  if (summary.runningCount > 0) {
    parts.push(`<span class="agy-status-item"><span class="agy-dot-running"></span>${summary.runningCount}</span>`);
  }
  if (summary.interactionCount > 0) {
    parts.push(`<span class="agy-status-item"><span class="agy-dot-warning"></span>${summary.interactionCount}</span>`);
  }
  if (summary.failedCount > 0) {
    parts.push(`<span class="agy-status-item"><span class="agy-dot-error"></span>${summary.failedCount}</span>`);
  }
  if (hasUpdate) {
    parts.push(`<span class="agy-pill-update-badge" title="Update available">${updateState?.isUpdating ? 'Updating...' : `↑ v${escapeHtml(latestVer)}`}</span>`);
  }
  const countsHtml = parts.length > 0 ? parts.join('') : '<span>Ctrl+Shift+R</span>';

  const sig = `${summary.runningCount}|${summary.interactionCount}|${summary.failedCount}|${hasUpdate}|${latestVer}|${Boolean(updateState?.isUpdating)}`;
  if (pill.__sig__ !== sig) {
    pill.__sig__ = sig;
    pill.innerHTML = `
      <span style="display:inline-flex; align-items:center; gap:6px;">
        <svg class="agy-script-header-icon" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 -960 960 960" fill="currentColor">
          <path d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm0-80h640v-480H160v480Zm80-120h480v-80H240v80Zm0-120 120-120-120-120 56-56 176 176-176 176-56-56Z"></path>
        </svg>
        <span>ScriptDeck</span>
      </span>
      <span class="agy-pill-counts">${countsHtml}</span>
    `;
  }

  return pill;
}

export function buildCommandDeckItems({
  state,
  searchQuery = ''
}: {
  state: ScriptDeckState;
  searchQuery?: string;
}): {
  attentionItems: CommandDeckItem[];
  catalogItems: CommandDeckItem[];
  flatItems: CommandDeckItem[];
} {
  const query = (searchQuery || '').trim().toLowerCase();
  const seen = new Set<string>();
  const attentionItems: CommandDeckItem[] = [];
  const catalogItems: CommandDeckItem[] = [];

  for (const task of state.getAllTasksFlat()) {
    const key = `${task.canonicalKey}::${task.name}`;
    const isAttention = isActiveScriptStatus(task.status) || task.status === 'failed';
    if (isAttention) {
      seen.add(key);
      const cachedProj = state.projectScriptsCache.get(task.canonicalKey);
      const cachedScript = cachedProj?.scripts?.find((s) => s.name === task.name);
      const allowedVal = task.allowed ?? cachedScript?.allowed;
      const item: CommandDeckItem = {
        ...task,
        projectEnabled: cachedProj ? cachedProj.enabled !== false : true,
        projectLabel: task.displayProject || task.project || 'Workspace',
        section: 'attention'
      };
      if (allowedVal !== undefined) item.allowed = allowedVal;
      attentionItems.push(item);
    }
  }

  const projectEntries = state.matcher.listAllProjectEntries();
  for (const proj of projectEntries) {
    const cached = state.projectScriptsCache.get(proj.key);
    if (!cached || !Array.isArray(cached.scripts)) continue;
    const sorted = sortScriptsWithFavorites(cached.scripts);
    for (const s of sorted) {
      const k = `${proj.key}::${s.name}`;
      if (seen.has(k)) continue;
      seen.add(k);
      catalogItems.push({
        ...s,
        canonicalKey: proj.key,
        projectEnabled: cached.enabled !== false,
        projectLabel: proj.displayLabel,
        section: 'catalog'
      });
    }
  }

  const filterItem = (item: CommandDeckItem): boolean => {
    if (!query) return true;
    return (
      (item.name || '').toLowerCase().includes(query) ||
      (item.projectLabel || '').toLowerCase().includes(query) ||
      (item.command || '').toLowerCase().includes(query) ||
      (item.runner || '').toLowerCase().includes(query)
    );
  };

  const filteredAttention = attentionItems
    .filter(filterItem)
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' }));

  const orderedCatalog = [
    ...catalogItems.filter((item) => item.allowed !== false),
    ...catalogItems.filter((item) => item.allowed === false)
  ];
  const filteredCatalog = orderedCatalog.filter(filterItem);

  return {
    attentionItems: filteredAttention,
    catalogItems: filteredCatalog,
    flatItems: [...filteredAttention, ...filteredCatalog]
  };
}

const expandedDeckPortRows = new Set<string>();

function renderDeckRowHtml(item: CommandDeckItem, isSelected: boolean): string {
  const isAct = isActiveScriptStatus(item.status);
  const isFailed = item.status === 'failed';
  const safeName = escapeHtml(item.name);
  const safeProj = escapeHtml(item.projectLabel);
  const encodedProj = encodeURIComponent(item.projectLabel || '');
  const dur = formatScriptDuration(item);
  const metaText = isFailed ? `exit ${item.exitCode ?? 1}` : (item.status === 'needs_interaction' ? 'input' : dur);
  const portKey = buildPortRowKey(item.canonicalKey || item.projectLabel, item.name);
  const portsHtml = isAct
    ? renderExposedPortsHtml(item.ports, {
        portKey,
        expanded: expandedDeckPortRows.has(portKey),
        actionAttr: 'data-deck-action'
      })
    : '';

  return `
    <div class="agy-script-item${isSelected ? ' selected' : ''}${item.allowed === false ? ' disallowed' : ''}" data-deck-item="${safeName}" data-project="${encodedProj}">
      <div class="agy-script-row-main">
        <span class="agy-status-dot ${escapeHtml(item.status || 'idle')}"></span>
        <span class="agy-project-tag" title="${safeProj}">${safeProj}</span>
        ${renderProjectDisabledBadgeHtml(item.projectEnabled)}
        <div class="agy-script-info">
          <div class="agy-script-title-line">
            <span class="agy-script-name">${safeName}</span>
            ${renderDisallowedBadgeHtml(item)}
            ${item.runner ? `<span class="agy-runner-pill">${escapeHtml(item.runner)}</span>` : ''}
            ${metaText ? `<span class="agy-script-meta ${isFailed ? 'error' : ''}">${escapeHtml(metaText)}</span>` : ''}
          </div>
          ${item.command ? `<span class="agy-script-cmd">${escapeHtml(item.command)}</span>` : ''}
          ${portsHtml}
        </div>
        <div class="agy-script-actions">
          ${isAct
            ? `<button class="agy-btn-action stop icon-btn" data-deck-action="stop" data-name="${safeName}" data-project="${encodedProj}" title="Stop script">■</button>`
            : `<button class="agy-btn-action run icon-btn" data-deck-action="run" data-name="${safeName}" data-project="${encodedProj}" title="${item.allowed === false ? 'Run manually (excluded from 1-at-a-time runner)' : 'Run script'}">▶</button>`
          }
          ${(isAct || isFailed)
            ? `<button class="agy-btn-action restart-btn icon-btn" data-deck-action="restart" data-name="${safeName}" data-project="${encodedProj}" title="Restart script">↻</button>`
            : ''
          }
          ${(!isAct && item.status && item.status !== 'idle')
            ? `<button class="agy-btn-action dismiss-btn icon-btn" data-deck-action="reset" data-name="${safeName}" data-project="${encodedProj}" title="Dismiss status">×</button>`
            : ''
          }
          <button class="agy-btn-action terminal-btn icon-btn" data-deck-action="logs" data-name="${safeName}" data-project="${encodedProj}" title="${isAct ? 'Attach in terminal' : 'View logs in terminal'}">&gt;_</button>
        </div>
      </div>
    </div>
  `;
}

export function renderCommandDeckOverlay(overlayEl: HTMLElement | null, options: CommandDeckOverlayOptions): void {
  if (!overlayEl) return;

  const {
    state,
    searchQuery = '',
    selectedIndex = 0,
    focusSearch = false
  } = options;

  const { attentionItems, catalogItems, flatItems } = buildCommandDeckItems({ state, searchQuery });
  const summary = deriveGlobalDeckSummary(state.getAllTasksFlat());
  const updateBannerState = typeof state.getUpdateBannerState === 'function'
    ? state.getUpdateBannerState()
    : { updateInfo: state.updateInfo || null, isUpdating: Boolean(state.isUpdating), updateConfirmPending: Boolean(state.updateConfirmPending), updateError: state.updateError || null };

  const supportsRealDom = Boolean(overlayEl.ownerDocument && typeof overlayEl.ownerDocument.createElement === 'function');
  if (!supportsRealDom) {
    const bannerHtml = renderUpdateBannerHtml({ ...updateBannerState, activeCount: summary.activeCount });
    overlayEl.innerHTML = `<div class="agy-command-deck-panel">${bannerHtml}${flatItems.map((it, idx) => renderDeckRowHtml(it, idx === selectedIndex)).join('')}</div>`;
    return;
  }

  const deckCtx: DeckRenderContext = {
    ...options,
    flatItems,
    selectedIndex
  };
  overlayEl.__deckCtx__ = deckCtx;

  if (!overlayEl.querySelector('.agy-command-deck-panel')) {
    overlayEl.innerHTML = `
      <div class="agy-command-deck-panel" role="dialog" aria-label="ScriptDeck Global Command Deck">
        <div class="agy-popover-header">
          <div class="agy-popover-title">
            <svg class="agy-script-header-icon" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 -960 960 960" fill="currentColor">
              <path d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm0-80h640v-480H160v480Zm80-120h480v-80H240v80Zm0-120 120-120-120-120 56-56 176 176-176 176-56-56Z"></path>
            </svg>
            <span>ScriptDeck Command Deck</span>
            <span class="agy-pm-badge" id="agy-deck-summary-badge"></span>
          </div>
          <div class="agy-popover-header-actions">
            <button class="agy-btn-action stop-all-btn" id="agy-deck-stop-all" style="display:none;">Stop All</button>
            <button class="agy-btn-action" id="agy-deck-close" title="Close (Esc)">✕</button>
          </div>
        </div>
        <div class="agy-update-slot" id="agy-deck-update-slot"></div>
        <div class="agy-search-wrap">
          <input class="agy-search-input" id="agy-deck-search-input" type="text" placeholder="Search projects and scripts... (↑↓ Enter Esc)" aria-label="Search all projects and scripts" />
        </div>
        <div class="agy-script-list" id="agy-deck-list"></div>
        <div class="agy-popover-footer">
          <span>↑↓ select · Enter run/attach · Shift+Enter restart · Esc close</span>
          <span id="agy-deck-footer-count"></span>
        </div>
      </div>
    `;
  }

  if (!overlayEl.__deckListenersBound__) {
    overlayEl.__deckListenersBound__ = true;

    overlayEl.addEventListener('click', (e) => {
      const ctx = overlayEl.__deckCtx__ as DeckRenderContext | undefined;
      if (!ctx) return;

      const target = e.target as HTMLElement | null;
      const updBtn = target?.closest?.('[data-update-action]');
      if (updBtn) {
        e.stopPropagation();
        const updAction = updBtn.getAttribute('data-update-action');
        if (updAction) ctx.onUpdateAction?.(updAction);
        return;
      }

      if (target === overlayEl || target?.closest?.('#agy-deck-close')) {
        e.stopPropagation();
        ctx.onClose?.();
        return;
      }

      if (target?.closest?.('#agy-deck-stop-all')) {
        e.stopPropagation();
        ctx.onStopAll?.();
        return;
      }

      const btn = target?.closest?.('[data-deck-action]');
      if (!btn) return;
      e.stopPropagation();

      const action = btn.getAttribute('data-deck-action');
      if (action === 'open-port') {
        const url = btn.getAttribute('data-url') || '';
        if (url && typeof window !== 'undefined') {
          window.open?.(url, '_blank', 'noopener');
        }
        return;
      }
      if (action === 'copy-port') {
        const disp = btn.getAttribute('data-display') || '';
        copyTextWithTitleFeedback(btn, disp);
        return;
      }
      if (action === 'toggle-ports-expand') {
        const portKey = btn.getAttribute('data-port-key') || '';
        if (portKey) {
          if (expandedDeckPortRows.has(portKey)) expandedDeckPortRows.delete(portKey);
          else expandedDeckPortRows.add(portKey);
          renderCommandDeckOverlay(overlayEl, ctx);
        }
        return;
      }

      const name = btn.getAttribute('data-name') || '';
      const rawProj = btn.getAttribute('data-project');
      const project = rawProj ? decodeURIComponent(rawProj) : null;

      if (action === 'run') ctx.onRun?.(name, project);
      else if (action === 'stop') ctx.onStop?.(name, project);
      else if (action === 'restart') ctx.onRestart?.(name, project);
      else if (action === 'reset') ctx.onReset?.(name, project);
      else if (action === 'logs') ctx.onOpenLogs?.(name, project);
    });

    overlayEl.addEventListener('input', (e) => {
      const ctx = overlayEl.__deckCtx__ as DeckRenderContext | undefined;
      if (!ctx) return;
      const target = e.target as HTMLInputElement | null;
      if (target?.id === 'agy-deck-search-input') {
        ctx.onSearchChange?.(target.value);
      }
    });

    overlayEl.addEventListener('keydown', (e) => {
      const ctx = overlayEl.__deckCtx__ as DeckRenderContext | undefined;
      if (!ctx) return;
      const list = ctx.flatItems || [];

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (list.length === 0) return;
        const next = (ctx.selectedIndex ?? -1) + 1;
        ctx.onSelectionChange?.(next >= list.length ? 0 : next);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (list.length === 0) return;
        const prev = (ctx.selectedIndex ?? 0) - 1;
        ctx.onSelectionChange?.(prev < 0 ? list.length - 1 : prev);
      } else if (e.key === 'Enter') {
        if (list.length === 0) return;
        e.preventDefault();
        const idx = ctx.selectedIndex !== undefined && ctx.selectedIndex >= 0 && ctx.selectedIndex < list.length
          ? ctx.selectedIndex
          : 0;
        const item = list[idx];
        if (!item) return;
        if (e.shiftKey) {
          ctx.onRestart?.(item.name, item.projectLabel);
        } else if (isActiveScriptStatus(item.status)) {
          ctx.onOpenLogs?.(item.name, item.projectLabel);
        } else {
          ctx.onRun?.(item.name, item.projectLabel);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        ctx.onClose?.();
      }
    });
  }

  const badge = overlayEl.querySelector('#agy-deck-summary-badge');
  if (badge) {
    badge.textContent = summary.attentionCount > 0
      ? `${summary.activeCount} active · ${summary.failedCount} failed`
      : `${state.matcher.listAllProjectEntries().length} projects`;
  }

  const stopAllBtn = overlayEl.querySelector<HTMLElement>('#agy-deck-stop-all');
  if (stopAllBtn) {
    stopAllBtn.style.display = summary.activeCount > 0 ? 'inline-flex' : 'none';
    stopAllBtn.textContent = `Stop All (${summary.activeCount})`;
  }

  syncUpdateBannerElement(overlayEl.querySelector<HTMLElement>('#agy-deck-update-slot'), {
    ...updateBannerState,
    activeCount: summary.activeCount
  });

  const input = overlayEl.querySelector<HTMLInputElement>('#agy-deck-search-input');
  if (input) {
    if (input.value !== (searchQuery || '')) input.value = searchQuery || '';
    if (focusSearch && overlayEl.ownerDocument.activeElement !== input) {
      try { input.focus(); } catch {}
    }
  }

  const listEl = overlayEl.querySelector<HTMLElement>('#agy-deck-list');
  if (listEl) {
    const prevScroll = listEl.scrollTop;
    let html = '';
    let globalIdx = 0;

    if (attentionItems.length > 0) {
      html += '<div class="agy-deck-section-title">Active & Failed Across Workspace</div>';
      html += attentionItems.map((it) => renderDeckRowHtml(it, globalIdx++ === selectedIndex)).join('');
    }
    if (catalogItems.length > 0) {
      html += '<div class="agy-deck-section-title">Discovered Project Scripts</div>';
      html += catalogItems.map((it) => renderDeckRowHtml(it, globalIdx++ === selectedIndex)).join('');
    }
    if (!html) {
      html = '<div style="padding: 24px; text-align: center; color: var(--agy-text-muted, #94a3b8); font-size: 12px;">No matching scripts across known workspace projects. Open any project menu to cache additional scripts.</div>';
    }
    listEl.innerHTML = html;
    listEl.scrollTop = prevScroll;

    const sel = listEl.querySelector('.agy-script-item.selected');
    sel?.scrollIntoView?.({ block: 'nearest' });
  }

  const countEl = overlayEl.querySelector('#agy-deck-footer-count');
  if (countEl) {
    countEl.textContent = `${flatItems.length} items`;
  }
}
