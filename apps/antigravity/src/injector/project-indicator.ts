/**
 * Project Running Tasks Indicator Badge & Interactive Hover Status Mini-Deck.
 * Injects into Antigravity 2.0 sidebar project headers.
 */

import { formatEndpointsCommaList, type ExposedEndpoint } from '@scriptdeck/shared';

export interface IndicatorTaskLike {
  name?: string;
  status?: string | undefined;
  exitCode?: number | null | undefined;
  startedAt?: number | null | undefined;
  durationMs?: number | null | undefined;
  ports?: ExposedEndpoint[] | undefined;
}

export interface ProjectStatusSummary {
  runningCount: number;
  badgeCount: number;
  healthyRunningCount: number;
  interactionCount: number;
  failedCount: number;
  finishedCount: number;
  stoppedCount: number;
  colorType: 'running' | 'interaction' | 'error';
  isVisible: boolean;
  tasks: IndicatorTaskLike[];
}

export type BadgeActionHandler = (action: string, scriptName: string, projectLabel: string) => void;
export type BadgeClickHandler = (projectLabel: string, badgeEl: HTMLElement) => void;

export interface MountIndicatorOptions {
  document?: Document;
  onBadgeClick?: BadgeClickHandler;
  onBadgeAction?: BadgeActionHandler;
}

export function deriveProjectStatusSummary(
  tasks: IndicatorTaskLike[] | Record<string, IndicatorTaskLike> | null | undefined
): ProjectStatusSummary {
  const taskList: IndicatorTaskLike[] = Array.isArray(tasks)
    ? tasks
    : (tasks && typeof tasks === 'object' ? Object.values(tasks) : []);

  let healthyRunningCount = 0;
  let interactionCount = 0;
  let failedCount = 0;
  let finishedCount = 0;
  let stoppedCount = 0;
  const actionableTasks: IndicatorTaskLike[] = [];

  for (const t of taskList) {
    if (!t) continue;
    const status = t.status;
    const exitCode = t.exitCode;

    if (status === 'needs_interaction') {
      interactionCount++;
      actionableTasks.push(t);
    } else if (status === 'running') {
      healthyRunningCount++;
      actionableTasks.push(t);
    } else if (status === 'stopped') {
      stoppedCount++;
    } else if (
      status === 'failed' ||
      (status !== 'success' && status !== 'idle' && exitCode !== null && exitCode !== undefined && exitCode !== 0)
    ) {
      failedCount++;
      actionableTasks.push(t);
    } else if (status === 'success' || exitCode === 0) {
      finishedCount++;
    }
  }

  const runningCount = healthyRunningCount + interactionCount;
  const badgeCount = runningCount + failedCount;

  let colorType: 'running' | 'interaction' | 'error' = 'running';
  if (failedCount > 0) {
    colorType = 'error';
  } else if (interactionCount > 0) {
    colorType = 'interaction';
  }

  return {
    runningCount,
    badgeCount,
    healthyRunningCount,
    interactionCount,
    failedCount,
    finishedCount,
    stoppedCount,
    colorType,
    isVisible: badgeCount > 0,
    tasks: actionableTasks
  };
}

function formatShortDuration(task: IndicatorTaskLike): string {
  const ms = (task.status === 'running' || task.status === 'needs_interaction') && task.startedAt
    ? Math.max(0, Date.now() - task.startedAt)
    : task.durationMs;
  if (!ms || ms < 1000) return '';
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  return `${min}m ${sec % 60}s`;
}

export function formatStatusBreakdown(
  projectLabel: string,
  summary: Pick<
    ProjectStatusSummary,
    'runningCount' | 'healthyRunningCount' | 'interactionCount' | 'finishedCount' | 'failedCount'
  > & { tasks?: IndicatorTaskLike[] },
  tasks: IndicatorTaskLike[] | null = null
): string {
  const title = projectLabel || 'Project';
  const runningText = summary.runningCount > 0
    ? `${summary.runningCount} ${summary.runningCount === 1 ? 'task' : 'tasks'} running`
    : `${summary.failedCount} ${summary.failedCount === 1 ? 'task' : 'tasks'} failed`;

  const items: string[] = [];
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

  const list = Array.isArray(tasks) ? tasks : (Array.isArray(summary.tasks) ? summary.tasks : []);
  const encodedProject = encodeURIComponent(projectLabel || '');
  let taskRowsHtml = '';
  if (list.length > 0) {
    const rows = list.slice(0, 6).map((t) => {
      const isAct = t.status === 'running' || t.status === 'needs_interaction';
      const dotClass = t.status === 'needs_interaction'
        ? 'agy-dot-warning'
        : (t.status === 'running' ? 'agy-dot-running' : 'agy-dot-error');
      const dur = formatShortDuration(t);
      const badgeText = t.status === 'failed'
        ? `exit ${t.exitCode ?? 1}`
        : (t.status === 'needs_interaction' ? 'input' : dur);
      const safeName = escapeHtml(t.name);
      const portsList = isAct && Array.isArray(t.ports) && t.ports.length > 0
        ? formatEndpointsCommaList(t.ports)
        : '';
      const compactPorts = portsList
        ? (portsList.length > 22 ? `${portsList.slice(0, 19)}...` : portsList)
        : '';
      return `
        <div class="agy-mini-task-row">
          <span class="${dotClass}"></span>
          <span class="agy-mini-task-name" title="${safeName}">${safeName}</span>
          ${compactPorts ? `<span class="agy-mini-task-ports" title="${escapeHtml(portsList)}">${escapeHtml(compactPorts)}</span>` : ''}
          ${badgeText ? `<span class="agy-script-meta ${t.status === 'failed' ? 'error' : ''}">${escapeHtml(badgeText)}</span>` : ''}
          <div class="agy-mini-task-actions">
            ${isAct
              ? `<button class="agy-btn-action stop icon-btn" data-badge-action="stop" data-script="${safeName}" data-project="${encodedProject}" title="Stop ${safeName}">■</button>`
              : `<button class="agy-btn-action restart-btn icon-btn" data-badge-action="restart" data-script="${safeName}" data-project="${encodedProject}" title="Retry ${safeName}">↻</button>
                 <button class="agy-btn-action dismiss-btn icon-btn" data-badge-action="reset" data-script="${safeName}" data-project="${encodedProject}" title="Dismiss ${safeName}">×</button>`
            }
            <button class="agy-btn-action terminal-btn icon-btn" data-badge-action="attach" data-script="${safeName}" data-project="${encodedProject}" title="${isAct ? 'Attach terminal' : 'View logs'}">&gt;_</button>
          </div>
        </div>
      `;
    }).join('');
    taskRowsHtml = `<div class="agy-mini-tasks-list">${rows}</div>`;
  }

  return `
    <div class="agy-popover-project-name">${escapeHtml(title)}</div>
    <div class="agy-popover-running-header">${runningText}</div>
    <div class="agy-popover-breakdown-row">
      ${items.join('')}
    </div>
    ${taskRowsHtml}
  `;
}

export function computeStatusPopoverPlacement(
  anchorRect: { top: number; bottom: number; left: number; right: number },
  popoverWidth = 260,
  popoverHeight = 140
): { top: string; left: string } {
  const vWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vHeight = typeof window !== 'undefined' ? window.innerHeight : 768;

  let left = anchorRect.right + 8;
  if (left + popoverWidth > vWidth - 10) {
    left = Math.max(10, anchorRect.left - popoverWidth - 8);
  }

  let top = anchorRect.top - 4;
  if (top + popoverHeight > vHeight - 10) {
    top = Math.max(10, vHeight - popoverHeight - 10);
  }

  return {
    top: `${Math.round(top)}px`,
    left: `${Math.round(left)}px`
  };
}

let activePopoverEl: HTMLElement | null = null;
let popoverHideTimer: ReturnType<typeof setTimeout> | null = null;
let activeHoverContext: { popoverEl: HTMLElement; anchorEl: HTMLElement; projectLabel: string } | null = null;

export function getOrCreateStatusPopover(
  doc: Document | null = (typeof document !== 'undefined' ? document : null),
  onAction: BadgeActionHandler | null = null
): HTMLElement | null {
  if (!doc) return null;
  let pop = typeof doc.getElementById === 'function' ? doc.getElementById('agy-project-status-popover') : null;
  if (!pop && typeof doc.createElement === 'function') {
    pop = doc.createElement('div');
    pop.id = 'agy-project-status-popover';
    if (doc.body && typeof doc.body.appendChild === 'function') {
      doc.body.appendChild(pop);
    }

    pop.addEventListener('mouseenter', () => {
      if (popoverHideTimer) {
        clearTimeout(popoverHideTimer);
        popoverHideTimer = null;
      }
    });

    pop.addEventListener('mouseleave', () => {
      hideStatusPopover(pop);
    });
  }

  if (pop && onAction && !pop.__actionClickBound__) {
    pop.__actionClickBound__ = true;
    pop.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      const btn = target?.closest ? target.closest('[data-badge-action]') : null;
      if (!btn) return;
      e.stopPropagation();
      e.preventDefault();
      const action = btn.getAttribute('data-badge-action') || '';
      const scriptName = btn.getAttribute('data-script') || '';
      const rawProj = btn.getAttribute('data-project');
      const projectLabel = rawProj ? decodeURIComponent(rawProj) : '';
      pop?.__onBadgeAction__?.(action, scriptName, projectLabel);
    });
  }
  if (pop && onAction) {
    pop.__onBadgeAction__ = onAction;
  }

  return pop;
}

export function showStatusPopover(
  popoverEl: HTMLElement | null,
  anchorEl: HTMLElement | null,
  projectLabel: string,
  summary: ProjectStatusSummary,
  tasks: IndicatorTaskLike[] | null = null
): void {
  if (!popoverEl || !anchorEl) return;
  if (popoverHideTimer) {
    clearTimeout(popoverHideTimer);
    popoverHideTimer = null;
  }

  popoverEl.innerHTML = formatStatusBreakdown(projectLabel, summary, tasks);
  popoverEl.style.display = 'block';

  const anchorRect = anchorEl.getBoundingClientRect();
  const placement = computeStatusPopoverPlacement(anchorRect);
  popoverEl.style.top = placement.top;
  popoverEl.style.left = placement.left;
  activePopoverEl = popoverEl;
  activeHoverContext = { popoverEl, anchorEl, projectLabel };
}

export function refreshOpenStatusPopover(resolveTasksFn: (projectLabel: string) => IndicatorTaskLike[]): void {
  if (!activeHoverContext || !activePopoverEl || activePopoverEl.style.display === 'none') {
    return;
  }
  const { popoverEl, anchorEl, projectLabel } = activeHoverContext;
  if (anchorEl.isConnected === false) {
    hideStatusPopover(popoverEl, 0);
    return;
  }
  const tasks = typeof resolveTasksFn === 'function' ? resolveTasksFn(projectLabel) : [];
  const summary = deriveProjectStatusSummary(tasks);
  if (!summary.isVisible) {
    hideStatusPopover(popoverEl, 0);
    return;
  }
  popoverEl.innerHTML = formatStatusBreakdown(projectLabel, summary, summary.tasks);
}

export function hideStatusPopover(popoverEl: HTMLElement | null = null, delayMs = 140): void {
  const targetPop = popoverEl || activePopoverEl;
  if (!targetPop) return;

  if (delayMs > 0) {
    if (popoverHideTimer) clearTimeout(popoverHideTimer);
    popoverHideTimer = setTimeout(() => {
      targetPop.style.display = 'none';
      popoverHideTimer = null;
      activeHoverContext = null;
    }, delayMs);
  } else {
    targetPop.style.display = 'none';
    activeHoverContext = null;
  }
}

export function createOrUpdateProjectBadge(
  headerElement: Element,
  projectLabel: string,
  summary: Partial<ProjectStatusSummary> | null | undefined,
  options: MountIndicatorOptions = {}
): HTMLElement | null {
  const doc = options.document || headerElement.ownerDocument || (typeof document !== 'undefined' ? document : null);
  if (!doc) return null;
  const iconContainer = (
    headerElement.querySelector('.relative.inline-flex') ||
    headerElement.querySelector('[class*="relative"][class*="inline-flex"]') ||
    headerElement.querySelector('svg')?.parentElement
  ) as HTMLElement | null;

  if (!iconContainer) return null;

  if (!iconContainer.style.position && getComputedStyleSafe(iconContainer).position === 'static') {
    iconContainer.style.position = 'relative';
  }

  let badge = iconContainer.querySelector<HTMLElement>('.agy-project-task-badge');

  if (!summary || !summary.isVisible) {
    if (badge && badge.style.display !== 'none') {
      badge.style.display = 'none';
    }
    return null;
  }

  const normalizedSummary: ProjectStatusSummary = {
    runningCount: summary.runningCount ?? 0,
    badgeCount: summary.badgeCount ?? summary.runningCount ?? 0,
    healthyRunningCount: summary.healthyRunningCount ?? summary.runningCount ?? 0,
    interactionCount: summary.interactionCount ?? 0,
    failedCount: summary.failedCount ?? 0,
    finishedCount: summary.finishedCount ?? 0,
    stoppedCount: summary.stoppedCount ?? 0,
    colorType: summary.colorType ?? 'running',
    isVisible: Boolean(summary.isVisible),
    tasks: summary.tasks ?? []
  };

  if (!badge) {
    badge = doc.createElement('span');
    badge.className = 'agy-project-task-badge';
    iconContainer.appendChild(badge);

    badge.addEventListener('mouseenter', (e) => {
      e.stopPropagation();
      const popover = getOrCreateStatusPopover(doc, badge?.__onBadgeAction__ || null);
      const curSummary = (badge?.__currentSummary__ as ProjectStatusSummary | undefined) || normalizedSummary;
      const curLabel = badge?.__projectLabel__ ?? projectLabel;
      showStatusPopover(popover, badge, curLabel, curSummary, curSummary.tasks || null);
    });

    badge.addEventListener('mouseleave', () => {
      const popover = getOrCreateStatusPopover(doc, badge?.__onBadgeAction__ || null);
      hideStatusPopover(popover);
    });

    badge.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (badge && typeof badge.__onBadgeClick__ === 'function') {
        badge.__onBadgeClick__(badge.__projectLabel__ ?? projectLabel, badge);
      }
    });
  }

  badge.__currentSummary__ = normalizedSummary;
  badge.__projectLabel__ = projectLabel;
  if (options.onBadgeClick) badge.__onBadgeClick__ = options.onBadgeClick;
  if (options.onBadgeAction) badge.__onBadgeAction__ = options.onBadgeAction;

  const projAttr = projectLabel || '';
  if (badge.getAttribute('data-project') !== projAttr) {
    badge.setAttribute('data-project', projAttr);
  }

  const displayCount = normalizedSummary.badgeCount;
  const ariaLabel = normalizedSummary.failedCount > 0
    ? `${normalizedSummary.runningCount} running, ${normalizedSummary.failedCount} failed tasks`
    : `${displayCount} tasks running`;
  if (badge.getAttribute('aria-label') !== ariaLabel) {
    badge.setAttribute('aria-label', ariaLabel);
  }

  const countStr = String(displayCount);
  if (badge.textContent !== countStr) {
    badge.textContent = countStr;
  }

  if (badge.style.display !== 'inline-flex') {
    badge.style.display = 'inline-flex';
  }

  const nextClassName = `agy-project-task-badge agy-badge-${normalizedSummary.colorType}`;
  if (badge.className !== nextClassName) {
    badge.className = nextClassName;
  }

  return badge;
}

export function mountProjectIndicators(
  projectTasksSource: ((label: string) => IndicatorTaskLike[]) | Map<string, IndicatorTaskLike[]>,
  options: MountIndicatorOptions = {}
): HTMLElement[] {
  const doc = options.document || document;
  const headers = doc.querySelectorAll('[data-testid="project-header"]');
  const mounted: HTMLElement[] = [];

  const getTasks = typeof projectTasksSource === 'function'
    ? projectTasksSource
    : (label: string) => (projectTasksSource && projectTasksSource.get(label)) || [];

  headers.forEach((header) => {
    const projectLabel =
      header.getAttribute('data-project-label') ||
      header.querySelector('span.truncate')?.textContent?.trim() ||
      '';

    const tasks = getTasks(projectLabel);
    const summary = deriveProjectStatusSummary(tasks);
    const badge = createOrUpdateProjectBadge(header, projectLabel, summary, options);
    if (badge) mounted.push(badge);
  });

  refreshOpenStatusPopover(getTasks);
  return mounted;
}

export function getIndicatorStyles(): string {
  return `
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
  `;
}

function escapeHtml(str: string | number | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getComputedStyleSafe(el: Element): { position: string } {
  try {
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      return window.getComputedStyle(el);
    }
  } catch {}
  return { position: 'static' };
}
