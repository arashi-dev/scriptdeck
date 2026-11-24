import { loadFavorites, toggleFavorite, sortScriptsWithFavorites } from './favorites.js';

export function computePopoverPlacement(anchorRect, viewportWidth, viewportHeight) {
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

/**
 * Renders the glassmorphic scripts popover with star icon toggle, script name,
 * run/stop button, status indicator badge, and logs launcher button.
 */
export function renderPopover(popoverEl, {
  scripts,
  packageManager,
  project,
  onRun,
  onStop,
  onOpenLogs,
  onRefresh,
  onToggleFavorite,
  storage = null
}) {
  const pm = packageManager || 'npm';
  const displayTitle = project ? `Scripts (${project})` : 'Package Scripts';

  const favorites = loadFavorites(project, storage);
  if (Array.isArray(scripts)) {
    for (const s of scripts) {
      if (s.isFavorite) favorites.add(s.name);
    }
  }
  const sortedScripts = sortScriptsWithFavorites(scripts || [], favorites);

  let itemsHtml = '';
  if (!sortedScripts || sortedScripts.length === 0) {
    itemsHtml = `<div style="padding: 18px; text-align: center; color: #94a3b8; font-size: 12px;">No scripts found in package.json</div>`;
  } else {
    itemsHtml = sortedScripts.map(s => {
      const isRunning = s.status === 'running';
      const isFav = favorites.has(s.name);
      const timerText = isRunning && s.durationMs ? ` (${Math.round(s.durationMs / 1000)}s)` : '';
      return `
        <div class="agy-script-item" data-script="${s.name}">
          <button class="agy-star-btn ${isFav ? 'favorited' : ''}" data-action="toggle-fav" data-name="${s.name}" title="${isFav ? 'Remove from favorites' : 'Mark as favorite'}">
            <svg class="agy-star-icon" viewBox="0 0 24 24">
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
            </svg>
          </button>
          <div class="agy-script-info">
            <div style="display:flex; align-items:center; gap:6px;">
              <span class="agy-status-dot ${s.status}"></span>
              <span class="agy-script-name">${s.name}</span>
              <span style="font-size:10px; color:#64748b;">${timerText}</span>
            </div>
            <span class="agy-script-cmd">${s.command || ''}</span>
          </div>
          <div class="agy-script-actions">
            ${isRunning
              ? `<button class="agy-btn-action stop icon-btn" data-action="stop" data-name="${s.name}" title="Stop script" aria-label="Stop ${s.name}">
                   <svg class="agy-action-icon" viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
                     <rect x="5" y="5" width="14" height="14" rx="2"></rect>
                   </svg>
                 </button>`
              : `<button class="agy-btn-action run icon-btn" data-action="run" data-name="${s.name}" title="Run script" aria-label="Run ${s.name}">
                   <svg class="agy-action-icon" viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
                     <polygon points="6 4 20 12 6 20 6 4"></polygon>
                   </svg>
                 </button>`
            }
            <button class="agy-btn-action terminal-btn icon-btn" data-action="logs" data-name="${s.name}" title="${isRunning ? 'Attach in terminal' : 'View logs in terminal'}" aria-label="Terminal logs for ${s.name}">
              <svg class="agy-action-icon" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="4 17 10 11 4 5"></polyline>
                <line x1="12" y1="19" x2="20" y2="19"></line>
              </svg>
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  const listEl = popoverEl.querySelector('.agy-script-list');
  const prevScroll = listEl ? listEl.scrollTop : 0;

  popoverEl.innerHTML = `
    <div class="agy-popover-header">
      <div class="agy-popover-title">
        <svg class="agy-script-header-icon" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 -960 960 960" fill="currentColor">
          <path d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm0-80h640v-480H160v480Zm80-120h480v-80H240v80Zm0-120 120-120-120-120 56-56 176 176-176 176-56-56Z"></path>
        </svg>
        <span class="project-title truncate" style="max-width: 190px;" title="${displayTitle}">${displayTitle}</span>
        <span class="agy-pm-badge">${pm}</span>
      </div>
      <button class="agy-btn-action" id="agy-btn-popover-refresh" title="Refresh scripts">↻</button>
    </div>
    <div class="agy-script-list">${itemsHtml}</div>
  `;

  const newListEl = popoverEl.querySelector('.agy-script-list');
  if (newListEl) {
    newListEl.scrollTop = prevScroll;
  }

  // Attach button events
  popoverEl.querySelector('#agy-btn-popover-refresh')?.addEventListener('click', () => {
    if (onRefresh) onRefresh();
  });

  popoverEl.querySelectorAll('[data-action]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const action = btn.getAttribute('data-action');
      const name = btn.getAttribute('data-name');
      if (action === 'toggle-fav') {
        if (onToggleFavorite) {
          onToggleFavorite(name, project);
        } else {
          toggleFavorite(name, project, storage);
          renderPopover(popoverEl, {
            scripts,
            packageManager,
            project,
            onRun,
            onStop,
            onOpenLogs,
            onRefresh,
            onToggleFavorite,
            storage
          });
        }
      }
      if (action === 'run' && onRun) onRun(name, project);
      if (action === 'stop' && onStop) onStop(name, project);
      if (action === 'logs' && onOpenLogs) onOpenLogs(name, project);
    });
  });
}
