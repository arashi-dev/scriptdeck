import {
  deriveProjectStatusSummary,
  formatStatusBreakdown,
  computeStatusPopoverPlacement,
  getOrCreateStatusPopover,
  showStatusPopover,
  hideStatusPopover,
  createOrUpdateProjectBadge,
  mountProjectIndicators,
  getIndicatorStyles
} from './project-indicator.ts';

export {
  deriveProjectStatusSummary,
  formatStatusBreakdown,
  computeStatusPopoverPlacement,
  getOrCreateStatusPopover,
  showStatusPopover,
  hideStatusPopover,
  createOrUpdateProjectBadge,
  mountProjectIndicators,
  getIndicatorStyles
};

const TERMINAL_ICON_SVG = `
  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 -960 960 960" fill="currentColor" style="width:14px;height:14px;pointer-events:none;">
    <path d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm0-80h640v-480H160v480Zm80-120h480v-80H240v80Zm0-120 120-120-120-120 56-56 176 176-176 176-56-56Z"></path>
  </svg>
`;

export function mountTriggerButtons(
  onToggleMenu: (btn: HTMLElement, projectLabel: string) => void
): HTMLButtonElement[] {
  const projectHeaders = document.querySelectorAll('[data-testid="project-header"]');
  const mountedButtons: HTMLButtonElement[] = [];

  projectHeaders.forEach((header) => {
    const labelSpan = header.querySelector('span.truncate');
    const projectLabel = header.getAttribute('data-project-label') || labelSpan?.textContent?.trim() || 'workspace';
    const rootContainer = header.closest('.group\\/header') || header.closest('[class*="group/header"]') || header.parentElement;
    if (!rootContainer) return;

    const addBtn = rootContainer.querySelector('[data-tooltip-id="new-conversation-button"]');
    const actionArea = addBtn ? addBtn.parentElement : header;
    if (!actionArea) return;

    let btn = rootContainer.querySelector<HTMLButtonElement>('.agy-scripts-trigger-btn');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'agy-scripts-trigger-btn h-5 w-5 rounded hover:bg-gray-500/20 flex items-center justify-center text-muted-foreground transition-colors';
      btn.title = `Run Package Scripts (${projectLabel})`;
      btn.setAttribute('aria-label', `Run Package Scripts for ${projectLabel}`);
      btn.setAttribute('data-project', projectLabel);
      btn.innerHTML = TERMINAL_ICON_SVG;

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const proj = btn?.getAttribute('data-project') || 'workspace';
        if (btn) {
          onToggleMenu(btn, proj);
        }
      });

      if (addBtn && addBtn.parentElement === actionArea) {
        actionArea.insertBefore(btn, addBtn);
      } else {
        actionArea.appendChild(btn);
      }
    } else if (btn.getAttribute('data-project') !== projectLabel) {
      btn.setAttribute('data-project', projectLabel);
      btn.title = `Run Package Scripts (${projectLabel})`;
      btn.setAttribute('aria-label', `Run Package Scripts for ${projectLabel}`);
    }

    mountedButtons.push(btn);
  });

  return mountedButtons;
}
