/**
 * Project Running Tasks Indicator Badge & Hover Status Popover
 * Injects into Antigravity 2.0 sidebar project headers.
 */

export function deriveProjectStatusSummary(tasks) {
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

export function formatStatusBreakdown(projectLabel, summary) {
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

export function computeStatusPopoverPlacement(anchorRect, popoverWidth = 220, popoverHeight = 110) {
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

let activePopoverEl = null;
let popoverHideTimer = null;

export function getOrCreateStatusPopover(doc = (typeof document !== 'undefined' ? document : null)) {
  if (!doc) return null;
  let pop = doc.getElementById ? doc.getElementById('agy-project-status-popover') : null;
  if (!pop && doc.createElement) {
    pop = doc.createElement('div');
    pop.id = 'agy-project-status-popover';
    if (doc.body && doc.body.appendChild) {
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
  return pop;
}

export function showStatusPopover(popoverEl, anchorEl, projectLabel, summary) {
  if (!popoverEl || !anchorEl) return;
  if (popoverHideTimer) {
    clearTimeout(popoverHideTimer);
    popoverHideTimer = null;
  }

  popoverEl.innerHTML = formatStatusBreakdown(projectLabel, summary);
  popoverEl.style.display = 'block';

  const anchorRect = anchorEl.getBoundingClientRect();
  const placement = computeStatusPopoverPlacement(anchorRect);
  popoverEl.style.top = placement.top;
  popoverEl.style.left = placement.left;
  activePopoverEl = popoverEl;
}

export function hideStatusPopover(popoverEl, delayMs = 120) {
  if (!popoverEl) popoverEl = activePopoverEl;
  if (!popoverEl) return;

  if (delayMs > 0) {
    if (popoverHideTimer) clearTimeout(popoverHideTimer);
    popoverHideTimer = setTimeout(() => {
      popoverEl.style.display = 'none';
      popoverHideTimer = null;
    }, delayMs);
  } else {
    popoverEl.style.display = 'none';
  }
}

export function createOrUpdateProjectBadge(headerElement, projectLabel, summary, options = {}) {
  const doc = options.document || headerElement.ownerDocument || (typeof document !== 'undefined' ? document : null);
  if (!doc) return null;
  const iconContainer =
    headerElement.querySelector('.relative.inline-flex') ||
    headerElement.querySelector('[class*="relative"][class*="inline-flex"]') ||
    headerElement.querySelector('svg')?.parentElement;

  if (!iconContainer) return null;

  // Ensure iconContainer has relative positioning
  if (!iconContainer.style.position && getComputedStyleSafe(iconContainer).position === 'static') {
    iconContainer.style.position = 'relative';
  }

  let badge = iconContainer.querySelector('.agy-project-task-badge');

  // Auto-hide rule: If count is 0, hide or remove badge
  if (!summary || !summary.isVisible) {
    if (badge && badge.style.display !== 'none') {
      badge.style.display = 'none';
    }
    return null;
  }

  if (!badge) {
    badge = doc.createElement('span');
    badge.className = 'agy-project-task-badge';
    iconContainer.appendChild(badge);

    badge.addEventListener('mouseenter', (e) => {
      e.stopPropagation();
      const popover = getOrCreateStatusPopover(doc);
      const curSummary = badge.__currentSummary__ || summary;
      showStatusPopover(popover, badge, projectLabel, curSummary);
    });

    badge.addEventListener('mouseleave', () => {
      const popover = getOrCreateStatusPopover(doc);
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

export function mountProjectIndicators(projectTasksMap, options = {}) {
  const doc = options.document || document;
  const headers = doc.querySelectorAll('[data-testid="project-header"]');
  const mounted = [];

  headers.forEach((header) => {
    const projectLabel =
      header.getAttribute('data-project-label') ||
      header.querySelector('span.truncate')?.textContent?.trim() ||
      '';

    const tasks = (projectTasksMap && projectTasksMap.get(projectLabel)) || [];
    const summary = deriveProjectStatusSummary(tasks);
    const badge = createOrUpdateProjectBadge(header, projectLabel, summary, options);
    if (badge) mounted.push(badge);
  });

  return mounted;
}

export function getIndicatorStyles() {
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
  `;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getComputedStyleSafe(el) {
  try {
    if (typeof window !== 'undefined' && window.getComputedStyle) {
      return window.getComputedStyle(el);
    }
  } catch {}
  return { position: 'static' };
}
