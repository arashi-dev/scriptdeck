import { ansiToHtml } from './ansi.js';

/**
 * Slide-out log drawer controller
 */
export class LogDrawer {
  constructor(containerEl, { onClear, onViewStateChange }) {
    this.container = containerEl;
    this.onClear = onClear;
    this.onViewStateChange = onViewStateChange;
    this.activeScript = null;
    this.logs = [];
    this.autoScroll = true;
    this.filterText = '';

    this.renderSkeleton();
  }

  renderSkeleton() {
    this.container.innerHTML = `
      <div class="agy-drawer-header">
        <div class="agy-drawer-title-box">
          <span id="agy-drawer-status-dot" class="agy-status-dot idle"></span>
          <span id="agy-drawer-script-name">Script Logs</span>
        </div>
        <div class="agy-drawer-controls">
          <input type="text" id="agy-log-search" class="agy-search-input" placeholder="Search logs..." />
          <button class="agy-btn-action" id="agy-btn-clear-logs">Clear</button>
          <button class="agy-btn-action" id="agy-btn-copy-logs">Copy</button>
          <button class="agy-btn-action" id="agy-btn-close-drawer" style="padding: 3px 8px;">✕</button>
        </div>
      </div>
      <div class="agy-drawer-body" id="agy-drawer-body"></div>
      <div class="agy-drawer-footer">
        <label style="display:flex; align-items:center; gap:5px; cursor:pointer;">
          <input type="checkbox" id="agy-autoscroll-chk" checked /> Auto-scroll
        </label>
        <span id="agy-log-lines-count">0 lines</span>
      </div>
    `;

    this.container.querySelector('#agy-btn-close-drawer')?.addEventListener('click', () => this.close());
    this.container.querySelector('#agy-btn-clear-logs')?.addEventListener('click', () => {
      this.logs = [];
      this.updateView();
      if (this.onClear && this.activeScript) this.onClear(this.activeScript);
    });
    this.container.querySelector('#agy-btn-copy-logs')?.addEventListener('click', () => {
      const text = this.logs.map(l => l.text).join('');
      navigator.clipboard?.writeText(text);
    });
    this.container.querySelector('#agy-autoscroll-chk')?.addEventListener('change', (e) => {
      this.autoScroll = e.target.checked;
    });
    this.container.querySelector('#agy-log-search')?.addEventListener('input', (e) => {
      this.filterText = e.target.value.toLowerCase();
      this.updateView();
    });
  }

  open(scriptName, initialLogs = []) {
    this.activeScript = scriptName;
    this.logs = initialLogs;
    this.container.classList.add('open');

    const nameEl = this.container.querySelector('#agy-drawer-script-name');
    if (nameEl) nameEl.textContent = `Logs: ${scriptName}`;

    if (this.onViewStateChange) {
      this.onViewStateChange(scriptName, true);
    }
    this.updateView();
  }

  close() {
    this.container.classList.remove('open');
    this.activeScript = null;
    if (this.onViewStateChange) {
      this.onViewStateChange(null, document.hasFocus ? document.hasFocus() : true);
    }
  }

  appendLog(entry) {
    this.logs.push(entry);
    this.updateView();
  }

  updateView() {
    const body = this.container.querySelector('#agy-drawer-body');
    const countEl = this.container.querySelector('#agy-log-lines-count');
    if (!body) return;

    let filtered = this.logs;
    if (this.filterText) {
      filtered = this.logs.filter(e => e.text.toLowerCase().includes(this.filterText));
    }

    body.innerHTML = filtered.map(e => ansiToHtml(e.text)).join('');
    if (countEl) countEl.textContent = `${this.logs.length} lines`;

    if (this.autoScroll) {
      body.scrollTop = body.scrollHeight;
    }
  }
}
