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

export interface MountTriggerOptions {
  document?: Document;
}

const TRIGGER_CLASS = 'agy-scripts-trigger-btn';
const TRIGGER_SELECTOR = '.agy-scripts-trigger-btn, #agy-scripts-trigger-btn';
const HEADER_CLEARANCE_PADDING_RIGHT = '88px';

const FALLBACK_NATIVE_BUTTON_CLASSES = [
  'agy-button',
  'agy-button-icon',
  'inline-flex',
  'items-center',
  'font-medium',
  'transition-colors',
  'select-none',
  'outline-none',
  'cursor-pointer',
  'justify-center',
  'disabled:opacity-50',
  'bg-transparent',
  'text-muted-foreground',
  'hover:text-foreground',
  'hover:bg-secondary',
  'focus-visible:text-foreground',
  'focus-visible:bg-secondary',
  'h-6',
  'w-6',
  'shrink-0',
  'flex',
  'rounded-md',
  'hover:bg-sidebar-secondary'
].join(' ');

const TERMINAL_ICON_SVG = `
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true">
    <path d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm0-80h640v-480H160v480Zm80-120h480v-80H240v80Zm0-120 120-120-120-120 56-56 176 176-176 176-56-56Z"></path>
  </svg>
`;

const toggleHandlers = new WeakMap<HTMLButtonElement, (btn: HTMLElement, projectLabel: string) => void>();

function splitClassTokens(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return value.trim().split(/\s+/).filter(Boolean);
}

function hasInlineStyle(el: Element): el is Element & { style: { paddingRight: string } } {
  return 'style' in el && typeof el.style === 'object' && el.style !== null;
}

function findNativeActionSibling(actionContainer: Element): Element | null {
  const children = Array.from(actionContainer.children || []);
  for (const child of children) {
    const tokens = splitClassTokens(child.className);
    if (tokens.includes('agy-button') && tokens.includes('agy-button-icon') && !tokens.includes(TRIGGER_CLASS)) {
      return child;
    }
  }
  return actionContainer.querySelector(`.agy-button.agy-button-icon:not(.${TRIGGER_CLASS})`);
}

function resolveTriggerClassName(actionContainer: Element): string {
  const sibling = findNativeActionSibling(actionContainer);
  const rawClasses = sibling ? sibling.className : FALLBACK_NATIVE_BUTTON_CLASSES;
  const deduped = new Set(splitClassTokens(rawClasses));
  if (deduped.size === 0) {
    for (const token of splitClassTokens(FALLBACK_NATIVE_BUTTON_CLASSES)) {
      deduped.add(token);
    }
  }
  deduped.add(TRIGGER_CLASS);
  return Array.from(deduped).join(' ');
}

function setAttrIfChanged(el: Element, name: string, value: string): void {
  if (el.getAttribute(name) !== value) {
    el.setAttribute(name, value);
  }
}

function syncTriggerButton(
  btn: HTMLButtonElement,
  className: string,
  projectLabel: string,
  titleText: string
): void {
  if (btn.className !== className) {
    btn.className = className;
  }
  if (btn.title !== titleText) {
    btn.title = titleText;
  }
  setAttrIfChanged(btn, 'aria-label', titleText);
  setAttrIfChanged(btn, 'data-project', projectLabel);
  setAttrIfChanged(btn, 'tabindex', '0');
  setAttrIfChanged(btn, 'data-no-drag', '');
}

/**
 * Mounts scripts trigger buttons inside each project row's native hover action container (`.absolute.right-1`),
 * mirroring Antigravity's `.agy-button.agy-button-icon` component classes and hiding/revealing with the row.
 */
export function mountTriggerButtons(
  onToggleMenu: (btn: HTMLElement, projectLabel: string) => void,
  options: MountTriggerOptions = {}
): HTMLButtonElement[] {
  const doc = options.document || document;
  const projectHeaders = doc.querySelectorAll('[data-testid="project-header"]');
  const mountedButtons: HTMLButtonElement[] = [];

  projectHeaders.forEach((header) => {
    const root = header.closest('.group\\/header') || header.parentElement?.closest('[class*="group/header"]') || null;
    const actionContainer = root
      ? root.querySelector('.absolute.right-1') || root.querySelector('[class*="absolute"][class*="right"]')
      : null;

    const searchScope = root || header;
    const existingBtns = Array.from(searchScope.querySelectorAll<HTMLButtonElement>(TRIGGER_SELECTOR));

    if (!actionContainer) {
      for (const staleBtn of existingBtns) {
        staleBtn.remove();
      }
      return;
    }

    const projectLabel =
      header.getAttribute('data-project-label') ||
      header.querySelector('span.truncate')?.textContent?.trim() ||
      '';
    const titleText = projectLabel ? `Run ${projectLabel} scripts` : 'Run package scripts';
    const targetClassName = resolveTriggerClassName(actionContainer);

    const properlyPlaced = existingBtns.find((candidate) => candidate.parentElement === actionContainer) || null;
    for (const candidate of existingBtns) {
      if (candidate !== properlyPlaced) {
        candidate.remove();
      }
    }

    let btn = properlyPlaced;
    if (!btn) {
      const createdBtn = doc.createElement('button');
      createdBtn.type = 'button';
      syncTriggerButton(createdBtn, targetClassName, projectLabel, titleText);
      createdBtn.innerHTML = TERMINAL_ICON_SVG;

      createdBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const handler = toggleHandlers.get(createdBtn);
        const proj = createdBtn.getAttribute('data-project') || '';
        handler?.(createdBtn, proj);
      });

      actionContainer.insertBefore(createdBtn, actionContainer.firstChild || null);
      btn = createdBtn;
    } else {
      syncTriggerButton(btn, targetClassName, projectLabel, titleText);
      if (actionContainer.firstChild !== btn) {
        actionContainer.insertBefore(btn, actionContainer.firstChild || null);
      }
    }

    toggleHandlers.set(btn, onToggleMenu);

    if (hasInlineStyle(header) && header.style.paddingRight !== HEADER_CLEARANCE_PADDING_RIGHT) {
      header.style.paddingRight = HEADER_CLEARANCE_PADDING_RIGHT;
    }

    mountedButtons.push(btn);
  });

  return mountedButtons;
}
