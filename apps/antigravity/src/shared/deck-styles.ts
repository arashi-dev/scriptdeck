export function getDeckStyles(): string {
  return `
    :root {
      color-scheme: light dark;
      --sd-bg: var(--color-background-primary, #f8fafc);
      --sd-bg-elev: var(--color-background-secondary, #ffffff);
      --sd-bg-muted: var(--color-background-tertiary, #f1f5f9);
      --sd-text: var(--color-text-primary, #0f172a);
      --sd-text-muted: var(--color-text-secondary, #475569);
      --sd-text-faint: var(--color-text-tertiary, #64748b);
      --sd-border: var(--color-border-primary, rgba(15, 23, 42, 0.12));
      --sd-border-subtle: var(--color-border-secondary, rgba(15, 23, 42, 0.08));
      --sd-accent: var(--color-ring-primary, #2563eb);
      --sd-accent-soft: color-mix(in srgb, var(--sd-accent) 14%, transparent);
      --sd-danger: var(--color-text-danger, #dc2626);
      --sd-danger-bg: var(--color-background-danger, rgba(220, 38, 38, 0.12));
      --sd-warn: var(--color-text-warning, #d97706);
      --sd-warn-bg: var(--color-background-warning, rgba(217, 119, 6, 0.14));
      --sd-success: var(--color-text-success, #16a34a);
      --sd-success-bg: var(--color-background-success, rgba(22, 163, 74, 0.14));
      --sd-font: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
      --sd-mono: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
    }

    @media (prefers-color-scheme: dark) {
      :root:not([data-theme="light"]) {
        --sd-bg: var(--color-background-primary, #0f1117);
        --sd-bg-elev: var(--color-background-secondary, #161922);
        --sd-bg-muted: var(--color-background-tertiary, #1d212d);
        --sd-text: var(--color-text-primary, #f1f5f9);
        --sd-text-muted: var(--color-text-secondary, #94a3b8);
        --sd-text-faint: var(--color-text-tertiary, #64748b);
        --sd-border: var(--color-border-primary, rgba(255, 255, 255, 0.1));
        --sd-border-subtle: var(--color-border-secondary, rgba(255, 255, 255, 0.06));
        --sd-accent: var(--color-ring-primary, #3b82f6);
        --sd-danger: var(--color-text-danger, #f87171);
        --sd-warn: var(--color-text-warning, #fbbf24);
        --sd-success: var(--color-text-success, #4ade80);
      }
    }

    :root[data-theme="dark"] {
      --sd-bg: var(--color-background-primary, #0f1117);
      --sd-bg-elev: var(--color-background-secondary, #161922);
      --sd-bg-muted: var(--color-background-tertiary, #1d212d);
      --sd-text: var(--color-text-primary, #f1f5f9);
      --sd-text-muted: var(--color-text-secondary, #94a3b8);
      --sd-text-faint: var(--color-text-tertiary, #64748b);
      --sd-border: var(--color-border-primary, rgba(255, 255, 255, 0.1));
      --sd-border-subtle: var(--color-border-secondary, rgba(255, 255, 255, 0.06));
      --sd-accent: var(--color-ring-primary, #3b82f6);
      --sd-danger: var(--color-text-danger, #f87171);
      --sd-warn: var(--color-text-warning, #fbbf24);
      --sd-success: var(--color-text-success, #4ade80);
    }

    * { box-sizing: border-box; }

    html, body, #app {
      height: 100%;
      width: 100%;
      margin: 0;
      padding: 0;
      overflow: hidden;
      background: var(--sd-bg);
      color: var(--sd-text);
      font-family: var(--sd-font);
      font-size: 13px;
      line-height: 1.4;
    }

    .sd-root {
      height: 100%;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .sd-header {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 12px;
      background: var(--sd-bg-elev);
      border-bottom: 1px solid var(--sd-border);
    }

    .sd-brand {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }

    .sd-brand-title {
      font-weight: 600;
      font-size: 13px;
      white-space: nowrap;
    }

    .sd-global-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 500;
      background: var(--sd-bg-muted);
      color: var(--sd-text-muted);
      border: 1px solid var(--sd-border-subtle);
      white-space: nowrap;
    }
    .sd-global-pill.is-running { background: var(--sd-accent-soft); color: var(--sd-accent); border-color: color-mix(in srgb, var(--sd-accent) 30%, transparent); }
    .sd-global-pill.is-interaction { background: var(--sd-warn-bg); color: var(--sd-warn); }
    .sd-global-pill.is-error { background: var(--sd-danger-bg); color: var(--sd-danger); }

    .sd-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--sd-text-faint);
      flex-shrink: 0;
    }
    .sd-dot.running { background: var(--sd-accent); }
    .sd-dot.needs_interaction { background: var(--sd-warn); }
    .sd-dot.failed { background: var(--sd-danger); }
    .sd-dot.success { background: var(--sd-success); }

    .sd-header-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    .sd-btn, .sd-btn-small, .sd-icon-btn {
      font-family: inherit;
      font-size: 12px;
      font-weight: 500;
      color: var(--sd-text-muted);
      background: var(--sd-bg-muted);
      border: 1px solid var(--sd-border);
      border-radius: 6px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
    }
    .sd-btn { padding: 4px 8px; }
    .sd-btn-small { padding: 2px 7px; font-size: 11px; }
    .sd-icon-btn { width: 26px; height: 26px; padding: 0; background: transparent; border-color: transparent; }
    .sd-btn:hover, .sd-btn-small:hover, .sd-icon-btn:hover {
      background: var(--sd-bg-muted);
      color: var(--sd-text);
      border-color: var(--sd-border);
    }
    .sd-btn-primary { background: var(--sd-accent); color: #ffffff; border-color: transparent; }
    .sd-btn-primary:hover { filter: brightness(1.08); color: #ffffff; background: var(--sd-accent); }
    .sd-btn-danger { background: var(--sd-danger-bg); color: var(--sd-danger); border-color: color-mix(in srgb, var(--sd-danger) 30%, transparent); }
    .sd-btn:disabled, .sd-icon-btn:disabled { opacity: 0.45; cursor: not-allowed; }

    .sd-toolbar {
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--sd-border-subtle);
      background: var(--sd-bg);
    }

    .sd-projects-strip {
      display: flex;
      align-items: center;
      gap: 6px;
      overflow-x: auto;
      padding-bottom: 2px;
      scrollbar-width: thin;
    }

    .sd-project-chip-wrap {
      position: relative;
      display: inline-flex;
      flex-shrink: 0;
    }

    .sd-project-chip-wrap.is-pinned {
      position: sticky;
      left: 0;
      z-index: 2;
      background: var(--sd-bg);
      padding-right: 6px;
      margin-right: 2px;
      border-right: 1px solid var(--sd-border);
    }

    .sd-project-chip-wrap.is-pinned .sd-project-chip {
      max-width: 170px;
    }

    .sd-pin-icon {
      width: 11px;
      height: 11px;
      flex-shrink: 0;
      color: var(--sd-accent);
      opacity: 0.9;
    }

    .sd-project-chip {
      font-family: inherit;
      font-size: 12px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 9px;
      border-radius: 8px;
      background: var(--sd-bg-elev);
      color: var(--sd-text-muted);
      border: 1px solid var(--sd-border);
      cursor: pointer;
      white-space: nowrap;
      max-width: 220px;
    }
    .sd-project-chip.is-active {
      background: var(--sd-accent-soft);
      color: var(--sd-text);
      border-color: color-mix(in srgb, var(--sd-accent) 45%, transparent);
      font-weight: 600;
    }
    .sd-project-chip-label {
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sd-proj-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 16px;
      height: 16px;
      padding: 0 4px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 700;
      color: #ffffff;
      background: var(--sd-accent);
    }
    .sd-proj-badge.badge-interaction { background: var(--sd-warn); color: #111827; }
    .sd-proj-badge.badge-error { background: var(--sd-danger); }

    .sd-search-row {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .sd-input {
      flex: 1;
      min-width: 0;
      font-family: inherit;
      font-size: 12px;
      padding: 5px 9px;
      border-radius: 6px;
      border: 1px solid var(--sd-border);
      background: var(--sd-bg-elev);
      color: var(--sd-text);
      outline: none;
    }
    .sd-input:focus {
      border-color: var(--sd-accent);
    }
    .sd-pm-pill, .sd-tag {
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      padding: 2px 6px;
      border-radius: 4px;
      background: var(--sd-accent-soft);
      color: var(--sd-accent);
      white-space: nowrap;
    }
    .sd-tag-warn { background: var(--sd-warn-bg); color: var(--sd-warn); }
    .sd-tag-muted { background: var(--sd-bg-muted); color: var(--sd-text-muted); text-transform: none; }

    .sd-banner, .sd-update-banner {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 12px;
      font-size: 12px;
      border-bottom: 1px solid var(--sd-border-subtle);
      background: var(--sd-accent-soft);
      color: var(--sd-text);
    }
    .sd-banner.is-warn, .sd-update-banner.is-warning { background: var(--sd-warn-bg); color: var(--sd-warn); }
    .sd-banner.is-error, .sd-update-banner.is-error { background: var(--sd-danger-bg); color: var(--sd-danger); }
    .sd-update-actions { display: flex; align-items: center; gap: 6px; }

    .sd-tooltip-bar {
      font-size: 11px;
      color: var(--sd-text-muted);
      padding: 3px 12px;
      background: var(--sd-bg-muted);
      border-bottom: 1px solid var(--sd-border-subtle);
      flex-shrink: 0;
    }

    .sd-main {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .sd-scripts-scroll {
      flex: 1;
      min-height: 110px;
      overflow-y: auto;
      padding: 6px 8px;
    }

    .sd-script-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 8px;
      border-radius: 8px;
      border: 1px solid transparent;
      margin-bottom: 2px;
    }
    .sd-script-row:hover {
      background: var(--sd-bg-elev);
      border-color: var(--sd-border-subtle);
    }
    .sd-script-left {
      display: flex;
      align-items: flex-start;
      gap: 6px;
      min-width: 0;
      flex: 1;
    }
    .sd-star-btn {
      background: transparent;
      border: none;
      padding: 2px;
      margin-top: 1px;
      cursor: pointer;
      color: var(--sd-text-faint);
      opacity: 0.55;
      line-height: 1;
      font-size: 13px;
    }
    .sd-script-row:hover .sd-star-btn, .sd-star-btn.is-fav { opacity: 1; }
    .sd-star-btn.is-fav { color: #f59e0b; }

    .sd-script-info {
      min-width: 0;
      flex: 1;
    }
    .sd-script-title-line {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .sd-script-name {
      font-weight: 600;
      font-size: 13px;
      color: var(--sd-text);
    }
    .sd-script-duration {
      font-size: 11px;
      color: var(--sd-text-faint);
      font-variant-numeric: tabular-nums;
    }
    .sd-script-cmd {
      font-family: var(--sd-mono);
      font-size: 11px;
      color: var(--sd-text-faint);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      margin-top: 1px;
    }
    .sd-ports-line {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      margin-top: 3px;
    }
    .sd-port-link {
      font-family: var(--sd-mono);
      font-size: 10px;
      padding: 1px 6px;
      border-radius: 4px;
      background: var(--sd-success-bg);
      color: var(--sd-success);
      text-decoration: none;
      border: 1px solid color-mix(in srgb, var(--sd-success) 25%, transparent);
    }
    .sd-port-link:hover { text-decoration: underline; }

    .sd-script-actions {
      display: flex;
      align-items: center;
      gap: 3px;
      flex-shrink: 0;
    }

    .sd-empty {
      padding: 24px 12px;
      text-align: center;
      color: var(--sd-text-muted);
      font-size: 12px;
    }

    .sd-logs-pane {
      flex: 0 0 46%;
      min-height: 150px;
      max-height: 68%;
      display: flex;
      flex-direction: column;
      border-top: 1px solid var(--sd-border);
      background: var(--sd-bg-elev);
    }
    .sd-tabs-bar {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 4px 8px;
      border-bottom: 1px solid var(--sd-border-subtle);
      overflow-x: auto;
    }
    .sd-tab {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 8px;
      border-radius: 6px;
      font-size: 11px;
      color: var(--sd-text-muted);
      background: transparent;
      border: 1px solid transparent;
      cursor: pointer;
      white-space: nowrap;
    }
    .sd-tab.is-active {
      background: var(--sd-bg-muted);
      color: var(--sd-text);
      border-color: var(--sd-border);
      font-weight: 600;
    }
    .sd-tab-close {
      border: none;
      background: transparent;
      color: inherit;
      cursor: pointer;
      padding: 0 2px;
      opacity: 0.7;
      font-size: 12px;
      line-height: 1;
    }
    .sd-tab-close:hover { opacity: 1; }

    .sd-logs-toolbar {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 4px 10px;
      font-size: 11px;
      color: var(--sd-text-muted);
      border-bottom: 1px solid var(--sd-border-subtle);
    }
    .sd-logs-output {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding: 8px 10px;
      margin: 0;
      font-family: var(--sd-mono);
      font-size: 11.5px;
      line-height: 1.45;
      white-space: pre-wrap;
      word-break: break-word;
      background: var(--sd-bg);
    }
    .sd-log-line.is-stdin { color: var(--sd-accent); }
    .sd-log-line.is-stderr { color: var(--sd-danger); }

    .sd-stdin-bar {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 8px;
      border-top: 1px solid var(--sd-border-subtle);
      background: var(--sd-bg-elev);
    }
  `;
}
