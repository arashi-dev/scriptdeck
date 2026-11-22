export {
  deriveProjectStatusSummary,
  formatStatusBreakdown,
  createOrUpdateProjectBadge,
  mountProjectIndicators,
  getIndicatorStyles
} from './project-indicator.js';

/**
 * Injects scripts action buttons into the native hover action container next to
 * all project headers in Antigravity 2.0 sidebar.
 */
export function mountTriggerButtons(onToggleMenu) {
  const projectHeaders = document.querySelectorAll('[data-testid="project-header"]');
  const mounted = [];

  projectHeaders.forEach((header) => {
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
      }
      cur.remove();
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
      if (onToggleMenu) onToggleMenu(btn, projectLabel);
    });

    if (actionContainer) {
      actionContainer.insertBefore(btn, actionContainer.firstChild);
      header.style.paddingRight = '88px';
    } else {
      const nameSpan = header.querySelector('span.truncate') || header;
      nameSpan.parentElement.appendChild(btn);
    }

    mounted.push(btn);
  });

  return mounted;
}
