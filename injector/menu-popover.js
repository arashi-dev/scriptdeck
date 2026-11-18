/**
 * Renders the glassmorphic scripts popover with script name, run/stop button,
 * status indicator badge, and logs launcher button.
 */
export function renderPopover(popoverEl, { scripts, packageManager, project, onRun, onStop, onOpenLogs, onRefresh }) {
  const pm = packageManager || 'npm';
  const displayTitle = project ? `Scripts (${project})` : 'Package Scripts';

  let itemsHtml = '';
  if (!scripts || scripts.length === 0) {
    itemsHtml = `<div style="padding: 18px; text-align: center; color: #94a3b8; font-size: 12px;">No scripts found in package.json</div>`;
  } else {
    itemsHtml = scripts.map(s => {
      const isRunning = s.status === 'running';
      const timerText = isRunning && s.durationMs ? ` (${Math.round(s.durationMs / 1000)}s)` : '';
      return `
        <div class="agy-script-item" data-script="${s.name}">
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
              ? `<button class="agy-btn-action stop" data-action="stop" data-name="${s.name}">⏹ Stop</button>`
              : `<button class="agy-btn-action run" data-action="run" data-name="${s.name}">▶ Run</button>`
            }
            <button class="agy-btn-action" data-action="logs" data-name="${s.name}">Logs</button>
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
        <svg class="agy-script-bolt-icon" viewBox="0 0 24 24" fill="currentColor">
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>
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
      if (action === 'run' && onRun) onRun(name, project);
      if (action === 'stop' && onStop) onStop(name, project);
      if (action === 'logs' && onOpenLogs) onOpenLogs(name, project);
    });
  });
}
