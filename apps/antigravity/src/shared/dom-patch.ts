import {
  sortScriptsWithFavorites,
  isActiveScriptStatus,
  getEndpointBrowserUrl,
  formatExposedEndpoint,
  type ExposedEndpoint
} from '@scriptdeck/shared';
import type { LogTabState, ScriptEntry } from './state.ts';
import { icons } from './icons.ts';
import { detectBinaryPrompt } from './prompt-utils.ts';
import { ansiToHtml, escapeHtml, formatScriptDuration } from './formatters.ts';

export interface ScriptListRenderOptions {
  searchFilter?: string;
  projectEnabled?: boolean;
  selectedScriptName?: string | null;
  canonicalKey?: string;
  isActionPending?: (scriptName: string, action: string) => boolean;
}

export function filterAndSortScripts(scripts: ScriptEntry[], searchFilter = ''): ScriptEntry[] {
  const q = searchFilter.trim().toLowerCase();
  return sortScriptsWithFavorites(
    q
      ? scripts.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            String(s.command || '').toLowerCase().includes(q) ||
            String(s.rawCommand || '').toLowerCase().includes(q) ||
            String(s.description || '').toLowerCase().includes(q)
        )
      : scripts
  );
}

function buildRowSignature(
  s: ScriptEntry,
  {
    projectEnabled = true,
    isActionPending
  }: { projectEnabled?: boolean; isActionPending?: (scriptName: string, action: string) => boolean }
): string {
  const portsKey = Array.isArray(s.ports) ? s.ports.map((p) => p.display || `${p.ip}:${p.port}`).join(',') : '';
  const pendingKey = isActionPending
    ? ['run', 'stop', 'restart', 'reset', 'favorite']
        .filter((act) => isActionPending(s.name, act))
        .join(',')
    : '';
  return [
    s.status || 'idle',
    s.isFavorite ? '1' : '0',
    s.allowed === false ? '0' : '1',
    projectEnabled ? '1' : '0',
    s.runner || '',
    s.exitCode ?? '',
    s.rawCommand || s.command || '',
    s.description || '',
    portsKey,
    pendingKey
  ].join('|');
}

export function renderScriptRowMainHtml(
  s: ScriptEntry,
  { isActionPending }: { isActionPending?: (scriptName: string, action: string) => boolean } = {}
): string {
  const isAct = isActiveScriptStatus(s.status);
  const isFav = Boolean(s.isFavorite);
  const status = String(s.status || 'idle');
  const dur = formatScriptDuration(s);
  const cmd = s.rawCommand || s.command || '';
  const desc = s.description ? String(s.description).trim() : '';
  const hasExitCode = !isAct && s.exitCode !== null && s.exitCode !== undefined && status !== 'idle';
  const isFailed = status === 'failed' || (hasExitCode && s.exitCode !== 0);
  const showReset = !isAct && (status === 'failed' || status === 'success' || status === 'stopped');

  const pendingRun = Boolean(isActionPending?.(s.name, 'run'));
  const pendingStop = Boolean(isActionPending?.(s.name, 'stop'));
  const pendingRestart = Boolean(isActionPending?.(s.name, 'restart'));
  const pendingReset = Boolean(isActionPending?.(s.name, 'reset'));
  const anyPending = pendingRun || pendingStop || pendingRestart || pendingReset;

  const statusTagHtml =
    status === 'needs_interaction'
      ? '<span class="sd-tag sd-tag-warn">input</span>'
      : hasExitCode
        ? `<span class="sd-tag ${isFailed ? 'sd-tag-danger' : 'sd-tag-success'}">exit ${escapeHtml(s.exitCode)}</span>`
        : '';

  const disallowedTag =
    s.allowed === false
      ? '<span class="sd-tag sd-tag-warn" title="Excluded from 1-at-a-time runner in .scriptdeck.yaml">disallowed</span>'
      : '';

  const portsHtml =
    Array.isArray(s.ports) && s.ports.length > 0
      ? `<div class="sd-ports-line">${s.ports
          .map((ep: ExposedEndpoint) => {
            const navUrl = getEndpointBrowserUrl(ep);
            const text = escapeHtml(ep.display || formatExposedEndpoint(ep));
            return navUrl
              ? `<a class="sd-port-link" href="${escapeHtml(navUrl)}" data-open-url="${escapeHtml(navUrl)}" target="_blank" rel="noopener noreferrer" title="Open ${escapeHtml(navUrl)}">${text}${icons.external(10)}</a>`
              : `<span class="sd-tag sd-tag-muted">${text}</span>`;
          })
          .join('')}</div>`
      : '';

  const actionButtons = isAct
    ? `
      <button class="sd-icon-btn is-stop" type="button" data-action="stop" data-script="${escapeHtml(s.name)}" title="Stop script" aria-label="Stop ${escapeHtml(s.name)}"${anyPending ? ' disabled' : ''}>${pendingStop ? icons.spinner(13) : icons.stop(11)}</button>
      <button class="sd-icon-btn is-restart" type="button" data-action="restart" data-script="${escapeHtml(s.name)}" title="Restart script (Shift+Enter)" aria-label="Restart ${escapeHtml(s.name)}"${anyPending ? ' disabled' : ''}>${pendingRestart ? icons.spinner(13) : icons.restart(13)}</button>
      <button class="sd-icon-btn" type="button" data-action="logs" data-script="${escapeHtml(s.name)}" title="View logs" aria-label="View logs for ${escapeHtml(s.name)}">${icons.logs(13)}</button>
    `
    : `
      <button class="sd-icon-btn is-run" type="button" data-action="run" data-script="${escapeHtml(s.name)}" title="Run script (Enter)" aria-label="Run ${escapeHtml(s.name)}"${anyPending ? ' disabled' : ''}>${pendingRun ? icons.spinner(13) : icons.play(13)}</button>
      ${showReset ? `<button class="sd-icon-btn" type="button" data-action="reset" data-script="${escapeHtml(s.name)}" title="Reset status to idle" aria-label="Reset ${escapeHtml(s.name)}"${anyPending ? ' disabled' : ''}>${pendingReset ? icons.spinner(13) : icons.close(12)}</button>` : ''}
      <button class="sd-icon-btn" type="button" data-action="logs" data-script="${escapeHtml(s.name)}" title="View logs" aria-label="View logs for ${escapeHtml(s.name)}">${icons.logs(13)}</button>
    `;

  return `
    <div class="sd-script-left">
      <button
        class="sd-star-btn ${isFav ? 'is-fav' : ''}"
        type="button"
        data-action="favorite"
        data-script="${escapeHtml(s.name)}"
        title="${isFav ? 'Unstar script' : 'Favorite script'}"
        aria-label="${isFav ? 'Unstar' : 'Favorite'} ${escapeHtml(s.name)}"
      >${isFav ? icons.starFilled(12) : icons.star(12)}</button>
      <div class="sd-script-info">
        <div class="sd-script-title-line">
          <span class="sd-dot ${escapeHtml(status)}" title="Status: ${escapeHtml(status)}"></span>
          <span class="sd-script-name">${escapeHtml(s.name)}</span>
          ${s.runner ? `<span class="sd-tag sd-tag-muted">${escapeHtml(s.runner)}</span>` : ''}
          ${statusTagHtml}
          ${disallowedTag}
          <span class="sd-script-duration" data-duration="${escapeHtml(s.name)}"${dur ? '' : ' style="display:none;"'}>${escapeHtml(dur)}</span>
        </div>
        ${desc ? `<div class="sd-script-desc" title="${escapeHtml(desc)}">${escapeHtml(desc)}</div>` : ''}
        ${cmd ? `<div class="sd-script-cmd" title="${escapeHtml(cmd)}">${escapeHtml(cmd)}</div>` : ''}
        ${portsHtml}
      </div>
    </div>
    <div class="sd-script-actions">${actionButtons}</div>
  `;
}

export function renderPromptCardInnerHtml(script: ScriptEntry): string {
  const promptText = script.prompt ? String(script.prompt).trim() : 'Waiting for stdin input...';
  const binary = detectBinaryPrompt(promptText);
  const yesCls = binary.defaultChoice === 'yes' ? 'sd-btn-small sd-btn-primary' : 'sd-btn-small sd-btn-warn';
  const noCls = binary.defaultChoice === 'no' ? 'sd-btn-small sd-btn-primary' : 'sd-btn-small sd-btn-warn';
  const quickButtons = binary.isBinary
    ? `<div class="sd-prompt-quick">
         <button class="${yesCls}" type="button" data-prompt-reply="yes" data-script="${escapeHtml(script.name)}" aria-label="Reply Yes to ${escapeHtml(script.name)}">Yes</button>
         <button class="${noCls}" type="button" data-prompt-reply="no" data-script="${escapeHtml(script.name)}" aria-label="Reply No to ${escapeHtml(script.name)}">No</button>
       </div>`
    : '';
  return `
    <div class="sd-prompt-text">${escapeHtml(promptText)}</div>
    <div class="sd-prompt-controls">
      ${quickButtons}
      <form class="sd-prompt-form" data-prompt-form="${escapeHtml(script.name)}">
        <input class="sd-input" type="text" data-prompt-input="${escapeHtml(script.name)}" placeholder="Reply stdin..." autocomplete="off" aria-label="Reply to ${escapeHtml(script.name)}" />
        <button class="sd-btn-small sd-btn-warn" type="submit" title="Send reply">Send</button>
      </form>
    </div>
  `;
}

/**
 * Pure HTML renderer for the script list section (used for initial renders and unit tests).
 */
export function renderScriptListHtml(
  scripts: ScriptEntry[],
  opts: ScriptListRenderOptions = {}
): string {
  const { searchFilter = '', projectEnabled = true, selectedScriptName = null, isActionPending } = opts;
  const visible = filterAndSortScripts(scripts, searchFilter);
  const q = searchFilter.trim();

  if (visible.length === 0) {
    return `<div class="sd-empty" data-empty="true">${q ? `No scripts matching "${escapeHtml(q)}"` : 'No scripts discovered for this workspace.'}</div>`;
  }

  return visible
    .map((s) => {
      const isAct = isActiveScriptStatus(s.status);
      const isSelected = selectedScriptName === s.name;
      const isDisabled = !projectEnabled && !isAct;
      const sig = buildRowSignature(s, { projectEnabled, ...(isActionPending ? { isActionPending } : {}) });
      const promptHtml =
        s.status === 'needs_interaction'
          ? `<div class="sd-prompt-card" data-prompt-card="${escapeHtml(s.name)}" data-prompt-text="${escapeHtml(s.prompt || '')}">${renderPromptCardInnerHtml(s)}</div>`
          : '';
      return `
        <div class="sd-script-row${isSelected ? ' is-selected' : ''}${isDisabled ? ' is-disabled' : ''}" data-script-row="${escapeHtml(s.name)}" data-sig="${escapeHtml(sig)}" role="option" aria-selected="${isSelected ? 'true' : 'false'}">
          <div class="sd-script-row-main" data-row-main="${escapeHtml(s.name)}">${renderScriptRowMainHtml(s, isActionPending ? { isActionPending } : {})}</div>
          ${promptHtml}
        </div>
      `;
    })
    .join('');
}

/**
 * Incrementally patches the script rows inside a container without destroying
 * unchanged row DOM nodes, active prompt inputs, or button hover/focus state.
 */
export function patchScriptList(
  container: HTMLElement,
  doc: Document,
  scripts: ScriptEntry[],
  opts: ScriptListRenderOptions = {}
): void {
  const canPatch =
    typeof doc?.createElement === 'function' &&
    typeof container?.querySelector === 'function' &&
    typeof container?.appendChild === 'function' &&
    Boolean(container?.children);

  if (!canPatch) {
    container.innerHTML = renderScriptListHtml(scripts, opts);
    return;
  }

  const { searchFilter = '', projectEnabled = true, selectedScriptName = null, isActionPending } = opts;
  const visible = filterAndSortScripts(scripts, searchFilter);
  const q = searchFilter.trim();

  if (visible.length === 0) {
    container.innerHTML = `<div class="sd-empty" data-empty="true">${q ? `No scripts matching "${escapeHtml(q)}"` : 'No scripts discovered for this workspace.'}</div>`;
    return;
  }

  const emptyEl = container.querySelector('[data-empty="true"]');
  if (emptyEl) emptyEl.remove();

  const existingMap = new Map<string, HTMLElement>();
  for (const child of Array.from(container.children)) {
    const el = child as HTMLElement;
    const name = el.getAttribute?.('data-script-row');
    if (name) existingMap.set(name, el);
  }

  const desiredNames = new Set(visible.map((s) => s.name));
  for (const [name, el] of existingMap.entries()) {
    if (!desiredNames.has(name)) {
      el.remove();
      existingMap.delete(name);
    }
  }

  let cursor: ChildNode | null = container.firstChild;
  for (const s of visible) {
    const isAct = isActiveScriptStatus(s.status);
    const isSelected = selectedScriptName === s.name;
    const isDisabled = !projectEnabled && !isAct;
    const sig = buildRowSignature(s, { projectEnabled, ...(isActionPending ? { isActionPending } : {}) });

    let row = existingMap.get(s.name);
    if (!row) {
      row = doc.createElement('div');
      row.setAttribute('data-script-row', s.name);
      row.setAttribute('role', 'option');
      const mainDiv = doc.createElement('div');
      mainDiv.className = 'sd-script-row-main';
      mainDiv.setAttribute('data-row-main', s.name);
      mainDiv.innerHTML = renderScriptRowMainHtml(s, isActionPending ? { isActionPending } : {});
      row.appendChild(mainDiv);
      row.setAttribute('data-sig', sig);
    } else if (row.getAttribute('data-sig') !== sig) {
      const mainDiv = row.querySelector('[data-row-main]') as HTMLElement | null;
      if (mainDiv) {
        mainDiv.innerHTML = renderScriptRowMainHtml(s, isActionPending ? { isActionPending } : {});
      }
      row.setAttribute('data-sig', sig);
    }

    const nextClass = `sd-script-row${isSelected ? ' is-selected' : ''}${isDisabled ? ' is-disabled' : ''}`;
    if (row.className !== nextClass) row.className = nextClass;
    row.setAttribute('aria-selected', isSelected ? 'true' : 'false');

    // Preserve active inline prompt input draft & focus when script remains in needs_interaction
    const existingCard = row.querySelector('[data-prompt-card]') as HTMLElement | null;
    if (s.status === 'needs_interaction') {
      const promptText = s.prompt ? String(s.prompt).trim() : 'Waiting for stdin input...';
      if (!existingCard) {
        const card = doc.createElement('div');
        card.className = 'sd-prompt-card';
        card.setAttribute('data-prompt-card', s.name);
        card.setAttribute('data-prompt-text', promptText);
        card.innerHTML = renderPromptCardInnerHtml(s);
        row.appendChild(card);
      } else if (existingCard.getAttribute('data-prompt-text') !== promptText) {
        // Update prompt label & quick-reply buttons without replacing the input element
        const textEl = existingCard.querySelector('.sd-prompt-text');
        if (textEl) textEl.textContent = promptText;
        existingCard.setAttribute('data-prompt-text', promptText);
        const binary = detectBinaryPrompt(promptText);
        const controls = existingCard.querySelector('.sd-prompt-controls');
        const oldQuick = existingCard.querySelector('.sd-prompt-quick');
        if (binary.isBinary && controls && !oldQuick) {
          const quick = doc.createElement('div');
          quick.className = 'sd-prompt-quick';
          const yesCls = binary.defaultChoice === 'yes' ? 'sd-btn-small sd-btn-primary' : 'sd-btn-small sd-btn-warn';
          const noCls = binary.defaultChoice === 'no' ? 'sd-btn-small sd-btn-primary' : 'sd-btn-small sd-btn-warn';
          quick.innerHTML = `<button class="${yesCls}" type="button" data-prompt-reply="yes" data-script="${escapeHtml(s.name)}" aria-label="Reply Yes to ${escapeHtml(s.name)}">Yes</button><button class="${noCls}" type="button" data-prompt-reply="no" data-script="${escapeHtml(s.name)}" aria-label="Reply No to ${escapeHtml(s.name)}">No</button>`;
          controls.insertBefore(quick, controls.firstChild);
        } else if (!binary.isBinary && oldQuick) {
          oldQuick.remove();
        }
      }
    } else if (existingCard) {
      existingCard.remove();
    }

    if (row !== cursor) {
      container.insertBefore(row, cursor);
    } else {
      cursor = cursor?.nextSibling ?? null;
    }
  }
}

/**
 * Updates only duration text nodes in place without rebuilding any row DOM.
 */
export function updateDurationNodes(container: HTMLElement | null | undefined, scripts: ScriptEntry[]): boolean {
  if (!container || typeof container.querySelectorAll !== 'function') return false;
  const nodes = container.querySelectorAll('[data-duration]');
  const byName = new Map(scripts.map((s) => [s.name, s]));
  let updated = false;
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i] as HTMLElement;
    const name = el.getAttribute('data-duration');
    if (!name) continue;
    const script = byName.get(name);
    const dur = script ? formatScriptDuration(script) : '';
    if (el.textContent !== dur) {
      el.textContent = dur;
      updated = true;
    }
    const nextDisplay = dur ? '' : 'none';
    if (el.style.display !== nextDisplay) {
      el.style.display = nextDisplay;
    }
  }
  return updated;
}

export interface LogRenderResult {
  matchedCount: number;
  totalCount: number;
  rebuilt: boolean;
}

/**
 * Incrementally appends ANSI-formatted log lines into a viewport element,
 * rebuilding only when tab, version, filter, or wrap signature changes.
 */
export class LogViewportUpdater {
  private lastTabId: string | null = null;
  private lastVersion = -1;
  private lastFilter = '';
  private lastRenderedCount = 0;
  private rafPending = false;
  private queuedFlush: (() => void) | null = null;

  reset(): void {
    this.lastTabId = null;
    this.lastVersion = -1;
    this.lastFilter = '';
    this.lastRenderedCount = 0;
  }

  schedule(fn: () => void): void {
    this.queuedFlush = fn;
    if (typeof requestAnimationFrame !== 'function') {
      const work = this.queuedFlush;
      this.queuedFlush = null;
      work?.();
      return;
    }
    if (this.rafPending) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      const work = this.queuedFlush;
      this.queuedFlush = null;
      work?.();
    });
  }

  render(outEl: HTMLElement, doc: Document, tab: LogTabState, logSearch = ''): LogRenderResult {
    const q = logSearch.trim().toLowerCase();
    const totalCount = tab.lines.length;
    const canIncremental =
      typeof doc?.createElement === 'function' &&
      typeof doc?.createDocumentFragment === 'function' &&
      typeof outEl?.appendChild === 'function';

    const matchesLine = (text: string): boolean => !q || text.toLowerCase().includes(q);
    const sameContext =
      canIncremental &&
      this.lastTabId === tab.id &&
      this.lastVersion === tab.version &&
      this.lastFilter === q &&
      totalCount >= this.lastRenderedCount;

    let rebuilt = false;
    let matchedCount = 0;

    if (sameContext) {
      if (totalCount > this.lastRenderedCount) {
        const frag = doc.createDocumentFragment();
        for (let i = this.lastRenderedCount; i < totalCount; i++) {
          const line = tab.lines[i];
          if (!line || !matchesLine(line.text)) continue;
          const span = doc.createElement('span');
          span.className =
            line.stream === 'stdin'
              ? 'sd-log-line is-stdin'
              : line.stream === 'stderr'
                ? 'sd-log-line is-stderr'
                : 'sd-log-line';
          span.innerHTML = ansiToHtml(line.text);
          frag.appendChild(span);
        }
        const emptyNode = outEl.querySelector?.('[data-log-empty="true"]');
        if (emptyNode && frag.childNodes.length > 0) emptyNode.remove();
        outEl.appendChild(frag);
      }
      this.lastRenderedCount = totalCount;
      matchedCount = q
        ? tab.lines.reduce((acc, l) => acc + (matchesLine(l.text) ? 1 : 0), 0)
        : totalCount;
    } else {
      rebuilt = true;
      const filtered = q ? tab.lines.filter((l) => matchesLine(l.text)) : tab.lines;
      matchedCount = filtered.length;
      if (totalCount === 0) {
        outEl.innerHTML = '<span class="sd-log-empty" data-log-empty="true">No output recorded yet.</span>';
      } else if (filtered.length === 0) {
        outEl.innerHTML = `<span class="sd-log-empty" data-log-empty="true">No log lines matching "${escapeHtml(logSearch.trim())}".</span>`;
      } else {
        outEl.innerHTML = filtered
          .map((line) => {
            const cls =
              line.stream === 'stdin'
                ? 'sd-log-line is-stdin'
                : line.stream === 'stderr'
                  ? 'sd-log-line is-stderr'
                  : 'sd-log-line';
            return `<span class="${cls}">${ansiToHtml(line.text)}</span>`;
          })
          .join('');
      }
      this.lastTabId = tab.id;
      this.lastVersion = tab.version;
      this.lastFilter = q;
      this.lastRenderedCount = totalCount;
    }

    if (tab.followScroll) {
      outEl.scrollTop = outEl.scrollHeight;
    }

    return { matchedCount, totalCount, rebuilt };
  }
}
