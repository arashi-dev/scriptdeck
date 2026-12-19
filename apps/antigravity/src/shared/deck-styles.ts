/**
 * Seamless Antigravity-native CSS design system for ScriptDeck's Aux Pane.
 * Priority order: SEP-1865 (--color-*) -> Antigravity (--agy-*) -> neutral fallbacks.
 */
export function getDeckStyles(): string {
  return `
    :root {
      color-scheme: light dark;
      --sd-bg: var(--color-background-primary, var(--agy-bg, #ffffff));
      --sd-bg-elev: var(--color-background-secondary, var(--agy-card-bg, #f7f7f8));
      --sd-bg-muted: var(--color-background-tertiary, var(--agy-btn-bg, #efefef));
      --sd-bg-inverse: var(--color-background-inverse, #18181b);
      --sd-bg-disabled: var(--color-background-disabled, rgba(24, 24, 27, 0.05));

      --sd-text: var(--color-text-primary, var(--agy-text-main, #1f1f22));
      --sd-text-muted: var(--color-text-secondary, var(--agy-text-muted, #5f6368));
      --sd-text-faint: var(--color-text-tertiary, #7a7f87);
      --sd-text-inverse: var(--color-text-inverse, #ffffff);
      --sd-text-disabled: var(--color-text-disabled, #9ca3af);

      --sd-border: var(--color-border-primary, var(--agy-border, rgba(0, 0, 0, 0.12)));
      --sd-border-subtle: var(--color-border-secondary, rgba(0, 0, 0, 0.07));
      --sd-border-inverse: var(--color-border-inverse, rgba(255, 255, 255, 0.16));

      --sd-accent: var(--color-ring-primary, var(--color-text-info, var(--primary, #2563eb)));
      --sd-accent-soft: var(--color-background-info, color-mix(in srgb, var(--sd-accent) 12%, transparent));
      --sd-accent-border: var(--color-border-info, color-mix(in srgb, var(--sd-accent) 32%, transparent));
      --sd-ring: var(--color-ring-primary, #2563eb);

      --sd-info: var(--color-text-info, #1d4ed8);
      --sd-info-bg: var(--color-background-info, rgba(37, 99, 235, 0.1));
      --sd-info-border: var(--color-border-info, rgba(37, 99, 235, 0.25));

      --sd-danger: var(--color-text-danger, var(--destructive, #dc2626));
      --sd-danger-bg: var(--color-background-danger, rgba(220, 38, 38, 0.1));
      --sd-danger-border: var(--color-border-danger, rgba(220, 38, 38, 0.28));

      --sd-warn: var(--color-text-warning, var(--warning, #b45309));
      --sd-warn-bg: var(--color-background-warning, rgba(217, 119, 6, 0.11));
      --sd-warn-border: var(--color-border-warning, rgba(217, 119, 6, 0.3));

      --sd-success: var(--color-text-success, #15803d);
      --sd-success-bg: var(--color-background-success, rgba(22, 163, 74, 0.1));
      --sd-success-border: var(--color-border-success, rgba(22, 163, 74, 0.25));

      --sd-hover: color-mix(in srgb, var(--sd-text) 5.5%, transparent);
      --sd-hover-strong: color-mix(in srgb, var(--sd-text) 9%, transparent);
      --sd-popover-shadow: 0 10px 28px -6px rgba(0, 0, 0, 0.18), 0 2px 6px rgba(0, 0, 0, 0.08);
      --sd-font: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, system-ui, sans-serif);
      --sd-mono: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace);
      --sd-radius: 6px;
      --sd-radius-sm: 4px;
      --sd-radius-lg: 8px;
    }

    @media (prefers-color-scheme: dark) {
      :root:not([data-theme="light"]) {
        --sd-bg: var(--color-background-primary, var(--agy-bg, #181818));
        --sd-bg-elev: var(--color-background-secondary, var(--agy-card-bg, #1f1f1f));
        --sd-bg-muted: var(--color-background-tertiary, var(--agy-btn-bg, #282829));
        --sd-bg-inverse: var(--color-background-inverse, #f4f4f5);
        --sd-bg-disabled: var(--color-background-disabled, rgba(255, 255, 255, 0.05));

        --sd-text: var(--color-text-primary, var(--agy-text-main, #e5e5e7));
        --sd-text-muted: var(--color-text-secondary, var(--agy-text-muted, #a1a1a6));
        --sd-text-faint: var(--color-text-tertiary, #78787e);
        --sd-text-inverse: var(--color-text-inverse, #18181b);
        --sd-text-disabled: var(--color-text-disabled, #636368);

        --sd-border: var(--color-border-primary, var(--agy-border, rgba(255, 255, 255, 0.11)));
        --sd-border-subtle: var(--color-border-secondary, rgba(255, 255, 255, 0.065));
        --sd-border-inverse: var(--color-border-inverse, rgba(0, 0, 0, 0.2));

        --sd-accent: var(--color-ring-primary, var(--color-text-info, var(--primary, #60a5fa)));
        --sd-accent-soft: var(--color-background-info, color-mix(in srgb, var(--sd-accent) 14%, transparent));
        --sd-accent-border: var(--color-border-info, color-mix(in srgb, var(--sd-accent) 34%, transparent));
        --sd-ring: var(--color-ring-primary, #60a5fa);

        --sd-info: var(--color-text-info, #7cb4ff);
        --sd-info-bg: var(--color-background-info, rgba(96, 165, 250, 0.13));
        --sd-info-border: var(--color-border-info, rgba(96, 165, 250, 0.28));

        --sd-danger: var(--color-text-danger, var(--destructive, #f87171));
        --sd-danger-bg: var(--color-background-danger, rgba(248, 113, 113, 0.13));
        --sd-danger-border: var(--color-border-danger, rgba(248, 113, 113, 0.3));

        --sd-warn: var(--color-text-warning, var(--warning, #fbbf24));
        --sd-warn-bg: var(--color-background-warning, rgba(251, 191, 36, 0.12));
        --sd-warn-border: var(--color-border-warning, rgba(251, 191, 36, 0.32));

        --sd-success: var(--color-text-success, #4ade80);
        --sd-success-bg: var(--color-background-success, rgba(74, 222, 128, 0.12));
        --sd-success-border: var(--color-border-success, rgba(74, 222, 128, 0.26));

        --sd-hover: color-mix(in srgb, var(--sd-text) 6%, transparent);
        --sd-hover-strong: color-mix(in srgb, var(--sd-text) 10.5%, transparent);
        --sd-popover-shadow: 0 14px 36px -8px rgba(0, 0, 0, 0.56), 0 0 0 1px rgba(255, 255, 255, 0.04);
      }
    }

    :root[data-theme="dark"] {
      --sd-bg: var(--color-background-primary, var(--agy-bg, #181818));
      --sd-bg-elev: var(--color-background-secondary, var(--agy-card-bg, #1f1f1f));
      --sd-bg-muted: var(--color-background-tertiary, var(--agy-btn-bg, #282829));
      --sd-bg-inverse: var(--color-background-inverse, #f4f4f5);
      --sd-bg-disabled: var(--color-background-disabled, rgba(255, 255, 255, 0.05));

      --sd-text: var(--color-text-primary, var(--agy-text-main, #e5e5e7));
      --sd-text-muted: var(--color-text-secondary, var(--agy-text-muted, #a1a1a6));
      --sd-text-faint: var(--color-text-tertiary, #78787e);
      --sd-text-inverse: var(--color-text-inverse, #18181b);
      --sd-text-disabled: var(--color-text-disabled, #636368);

      --sd-border: var(--color-border-primary, var(--agy-border, rgba(255, 255, 255, 0.11)));
      --sd-border-subtle: var(--color-border-secondary, rgba(255, 255, 255, 0.065));
      --sd-border-inverse: var(--color-border-inverse, rgba(0, 0, 0, 0.2));

      --sd-accent: var(--color-ring-primary, var(--color-text-info, var(--primary, #60a5fa)));
      --sd-accent-soft: var(--color-background-info, color-mix(in srgb, var(--sd-accent) 14%, transparent));
      --sd-accent-border: var(--color-border-info, color-mix(in srgb, var(--sd-accent) 34%, transparent));
      --sd-ring: var(--color-ring-primary, #60a5fa);

      --sd-info: var(--color-text-info, #7cb4ff);
      --sd-info-bg: var(--color-background-info, rgba(96, 165, 250, 0.13));
      --sd-info-border: var(--color-border-info, rgba(96, 165, 250, 0.28));

      --sd-danger: var(--color-text-danger, var(--destructive, #f87171));
      --sd-danger-bg: var(--color-background-danger, rgba(248, 113, 113, 0.13));
      --sd-danger-border: var(--color-border-danger, rgba(248, 113, 113, 0.3));

      --sd-warn: var(--color-text-warning, var(--warning, #fbbf24));
      --sd-warn-bg: var(--color-background-warning, rgba(251, 191, 36, 0.12));
      --sd-warn-border: var(--color-border-warning, rgba(251, 191, 36, 0.32));

      --sd-success: var(--color-text-success, #4ade80);
      --sd-success-bg: var(--color-background-success, rgba(74, 222, 128, 0.12));
      --sd-success-border: var(--color-border-success, rgba(74, 222, 128, 0.26));

      --sd-hover: color-mix(in srgb, var(--sd-text) 6%, transparent);
      --sd-hover-strong: color-mix(in srgb, var(--sd-text) 10.5%, transparent);
      --sd-popover-shadow: 0 14px 36px -8px rgba(0, 0, 0, 0.56), 0 0 0 1px rgba(255, 255, 255, 0.04);
    }

    *, *::before, *::after { box-sizing: border-box; }

    html, body, #app {
      height: 100%;
      width: 100%;
      margin: 0;
      padding: 0;
      overflow: hidden;
      background: var(--sd-bg);
      color: var(--sd-text);
      font-family: var(--sd-font);
      font-size: 12.5px;
      line-height: 1.4;
      -webkit-font-smoothing: antialiased;
    }

    /* Slim native scrollbars */
    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb {
      background: color-mix(in srgb, var(--sd-text) 18%, transparent);
      border-radius: 999px;
    }
    ::-webkit-scrollbar-thumb:hover {
      background: color-mix(in srgb, var(--sd-text) 32%, transparent);
    }
    * { scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--sd-text) 20%, transparent) transparent; }

    :focus-visible {
      outline: 2px solid var(--sd-ring);
      outline-offset: 1px;
    }

    @keyframes sd-pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.45; transform: scale(0.92); }
    }
    @keyframes sd-spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
    @media (prefers-reduced-motion: reduce) {
      .sd-dot.running, .sd-dot.needs_interaction, .sd-spin {
        animation: none !important;
      }
      * { transition: none !important; }
    }

    .sd-icon { flex-shrink: 0; display: block; }
    .sd-spin { animation: sd-spin 0.8s linear infinite; }

    .sd-root {
      height: 100%;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      position: relative;
      background: var(--sd-bg);
    }

    /* ---- Header ---- */
    .sd-header {
      flex-shrink: 0;
      height: 40px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 0 10px;
      background: var(--sd-bg);
      border-bottom: 1px solid var(--sd-border-subtle);
      position: relative;
      z-index: 20;
    }

    .sd-brand {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }

    .sd-brand-logo {
      flex-shrink: 0;
      display: block;
      border-radius: 4px;
    }

    .sd-brand-title {
      font-weight: 600;
      font-size: 12.5px;
      letter-spacing: -0.01em;
      color: var(--sd-text);
      white-space: nowrap;
    }

    .sd-global-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 22px;
      padding: 0 8px;
      border-radius: 999px;
      font-family: inherit;
      font-size: 11px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      background: var(--sd-bg-elev);
      color: var(--sd-text-muted);
      border: 1px solid var(--sd-border-subtle);
      white-space: nowrap;
      cursor: pointer;
      transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
    }
    .sd-global-pill:hover { background: var(--sd-hover-strong); border-color: var(--sd-border); color: var(--sd-text); }
    .sd-global-pill.is-open { border-color: var(--sd-accent-border); background: var(--sd-accent-soft); color: var(--sd-text); }
    .sd-global-pill.is-running { background: var(--sd-info-bg); color: var(--sd-info); border-color: var(--sd-info-border); }
    .sd-global-pill.is-interaction { background: var(--sd-warn-bg); color: var(--sd-warn); border-color: var(--sd-warn-border); }
    .sd-global-pill.is-error { background: var(--sd-danger-bg); color: var(--sd-danger); border-color: var(--sd-danger-border); }

    .sd-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--sd-text-faint);
      opacity: 0.55;
      flex-shrink: 0;
    }
    .sd-dot.running {
      background: var(--sd-accent);
      opacity: 1;
      animation: sd-pulse 1.8s ease-in-out infinite;
    }
    .sd-dot.needs_interaction {
      background: var(--sd-warn);
      opacity: 1;
      animation: sd-pulse 1.2s ease-in-out infinite;
    }
    .sd-dot.failed { background: var(--sd-danger); opacity: 1; }
    .sd-dot.success { background: var(--sd-success); opacity: 0.9; }
    .sd-dot.stopped { background: var(--sd-text-faint); opacity: 0.65; }

    .sd-header-actions {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }

    /* ---- Buttons ---- */
    .sd-btn, .sd-btn-small, .sd-icon-btn {
      font-family: inherit;
      font-size: 11.5px;
      font-weight: 500;
      color: var(--sd-text-muted);
      background: transparent;
      border: 1px solid transparent;
      border-radius: var(--sd-radius);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      white-space: nowrap;
      transition: background 110ms ease, color 110ms ease, border-color 110ms ease;
    }
    .sd-btn {
      height: 26px;
      padding: 0 9px;
      background: var(--sd-bg-elev);
      border-color: var(--sd-border);
      color: var(--sd-text);
    }
    .sd-btn-small {
      height: 22px;
      padding: 0 7px;
      font-size: 11px;
      background: var(--sd-bg-elev);
      border-color: var(--sd-border);
      color: var(--sd-text-muted);
    }
    .sd-icon-btn {
      width: 24px;
      height: 24px;
      padding: 0;
      border-radius: var(--sd-radius-sm);
    }
    .sd-btn:hover, .sd-btn-small:hover, .sd-icon-btn:hover {
      background: var(--sd-hover-strong);
      color: var(--sd-text);
    }
    .sd-btn:hover, .sd-btn-small:hover {
      border-color: var(--sd-border);
    }
    .sd-icon-btn.is-active {
      background: var(--sd-accent-soft);
      color: var(--sd-accent);
    }
    .sd-icon-btn.is-run:hover { color: var(--sd-success); background: var(--sd-success-bg); }
    .sd-icon-btn.is-stop:hover { color: var(--sd-danger); background: var(--sd-danger-bg); }
    .sd-icon-btn.is-restart:hover { color: var(--sd-warn); background: var(--sd-warn-bg); }
    .sd-btn-primary {
      background: var(--sd-accent);
      color: var(--sd-text-inverse);
      border-color: transparent;
    }
    .sd-btn-primary:hover {
      filter: brightness(1.08);
      background: var(--sd-accent);
      color: var(--sd-text-inverse);
    }
    .sd-btn-danger {
      background: var(--sd-danger-bg);
      color: var(--sd-danger);
      border-color: var(--sd-danger-border);
    }
    .sd-btn-danger:hover {
      background: color-mix(in srgb, var(--sd-danger) 18%, transparent);
      color: var(--sd-danger);
    }
    .sd-btn-warn {
      background: var(--sd-warn-bg);
      color: var(--sd-warn);
      border-color: var(--sd-warn-border);
    }
    .sd-btn-warn:hover {
      background: color-mix(in srgb, var(--sd-warn) 20%, transparent);
      color: var(--sd-warn);
    }
    .sd-btn:disabled, .sd-btn-small:disabled, .sd-icon-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
      pointer-events: none;
    }

    /* ---- Banners ---- */
    .sd-banner, .sd-update-banner {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 10px;
      font-size: 11.5px;
      border-bottom: 1px solid var(--sd-border-subtle);
      background: var(--sd-info-bg);
      color: var(--sd-info);
    }
    .sd-banner.is-warn, .sd-update-banner.is-warning {
      background: var(--sd-warn-bg);
      color: var(--sd-warn);
      border-bottom-color: var(--sd-warn-border);
    }
    .sd-banner.is-error, .sd-update-banner.is-error {
      background: var(--sd-danger-bg);
      color: var(--sd-danger);
      border-bottom-color: var(--sd-danger-border);
    }
    .sd-update-actions { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }

    /* ---- Single-Row Toolbar ---- */
    .sd-toolbar {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 7px 10px;
      border-bottom: 1px solid var(--sd-border-subtle);
      background: var(--sd-bg);
      position: relative;
      z-index: 15;
    }

    .sd-ws-trigger {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 28px;
      max-width: 156px;
      min-width: 0;
      flex-shrink: 0;
      padding: 0 7px 0 8px;
      border-radius: var(--sd-radius);
      border: 1px solid var(--sd-border);
      background: var(--sd-bg-elev);
      color: var(--sd-text);
      font-family: inherit;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: background 110ms ease, border-color 110ms ease;
    }
    .sd-ws-trigger:hover { background: var(--sd-hover-strong); }
    .sd-ws-trigger.is-open { border-color: var(--sd-accent-border); background: var(--sd-hover); }
    .sd-ws-trigger-label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .sd-ws-attn-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .sd-ws-attn-dot.is-error { background: var(--sd-danger); }
    .sd-ws-attn-dot.is-interaction { background: var(--sd-warn); }
    .sd-pin-icon { color: var(--sd-accent); opacity: 0.9; }

    .sd-search-wrap {
      flex: 1;
      min-width: 0;
      position: relative;
      display: flex;
      align-items: center;
    }
    .sd-search-icon {
      position: absolute;
      left: 7px;
      color: var(--sd-text-faint);
      pointer-events: none;
      display: flex;
      align-items: center;
    }
    .sd-input {
      width: 100%;
      min-width: 0;
      height: 28px;
      font-family: inherit;
      font-size: 12px;
      padding: 0 8px;
      border-radius: var(--sd-radius);
      border: 1px solid var(--sd-border);
      background: var(--sd-bg-elev);
      color: var(--sd-text);
      outline: none;
      transition: border-color 110ms ease, background 110ms ease;
    }
    .sd-input::placeholder { color: var(--sd-text-faint); }
    .sd-input:focus { border-color: var(--sd-ring); background: var(--sd-bg); }
    .sd-search-wrap .sd-input { padding-left: 25px; padding-right: 22px; }
    .sd-kbd-hint {
      position: absolute;
      right: 6px;
      font-family: var(--sd-mono);
      font-size: 10px;
      line-height: 1;
      padding: 2px 4px;
      border-radius: 3px;
      color: var(--sd-text-faint);
      border: 1px solid var(--sd-border-subtle);
      background: var(--sd-bg);
      pointer-events: none;
    }
    .sd-search-wrap:focus-within .sd-kbd-hint { display: none; }

    /* ---- Meta pills ---- */
    .sd-pm-pill, .sd-tag {
      display: inline-flex;
      align-items: center;
      font-size: 10px;
      font-weight: 500;
      letter-spacing: 0.02em;
      padding: 1px 5px;
      border-radius: var(--sd-radius-sm);
      background: var(--sd-bg-muted);
      color: var(--sd-text-muted);
      white-space: nowrap;
      line-height: 1.4;
    }
    .sd-tag-warn { background: var(--sd-warn-bg); color: var(--sd-warn); }
    .sd-tag-danger { background: var(--sd-danger-bg); color: var(--sd-danger); }
    .sd-tag-success { background: var(--sd-success-bg); color: var(--sd-success); }
    .sd-tag-info { background: var(--sd-info-bg); color: var(--sd-info); }
    .sd-tag-muted { background: var(--sd-bg-muted); color: var(--sd-text-muted); }

    /* ---- Popovers (Workspace Dropdown & Active Tasks) ---- */
    .sd-popover {
      position: absolute;
      top: calc(100% + 4px);
      background: var(--sd-bg-elev);
      border: 1px solid var(--sd-border);
      border-radius: var(--sd-radius-lg);
      box-shadow: var(--sd-popover-shadow);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      z-index: 50;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      max-height: min(360px, 65vh);
    }
    .sd-ws-popover { left: 10px; right: 10px; }
    .sd-tasks-popover { left: 10px; right: 10px; }
    .sd-popover-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 6px 10px;
      font-size: 11px;
      font-weight: 600;
      color: var(--sd-text-muted);
      border-bottom: 1px solid var(--sd-border-subtle);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .sd-popover-search {
      padding: 6px 8px;
      border-bottom: 1px solid var(--sd-border-subtle);
    }
    .sd-popover-search .sd-input { height: 26px; font-size: 11.5px; }
    .sd-popover-list {
      overflow-y: auto;
      padding: 4px;
    }
    .sd-ws-item {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 8px;
      border-radius: var(--sd-radius);
      border: none;
      background: transparent;
      color: var(--sd-text);
      font-family: inherit;
      font-size: 12px;
      text-align: left;
      cursor: pointer;
    }
    .sd-ws-item:hover { background: var(--sd-hover); }
    .sd-ws-item.is-active { background: var(--sd-accent-soft); }
    .sd-ws-item-left {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      flex: 1;
    }
    .sd-ws-item-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 500;
    }
    .sd-ws-item-right {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .sd-proj-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 16px;
      height: 16px;
      padding: 0 5px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      color: var(--sd-info);
      background: var(--sd-info-bg);
    }
    .sd-proj-badge.badge-interaction { background: var(--sd-warn-bg); color: var(--sd-warn); }
    .sd-proj-badge.badge-error { background: var(--sd-danger-bg); color: var(--sd-danger); }

    .sd-task-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 8px;
      border-radius: var(--sd-radius);
    }
    .sd-task-item:hover { background: var(--sd-hover); }
    .sd-task-main {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
      flex: 1;
      cursor: pointer;
    }
    .sd-task-text { min-width: 0; flex: 1; }
    .sd-task-title {
      display: flex;
      align-items: center;
      gap: 5px;
      font-size: 12px;
      font-weight: 500;
      color: var(--sd-text);
    }
    .sd-task-sub {
      font-size: 10.5px;
      color: var(--sd-text-faint);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .sd-task-actions {
      display: flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
    }

    /* ---- Main Split Container ---- */
    .sd-main {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .sd-scripts-scroll {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      padding: 4px 6px 8px;
    }

    .sd-context-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 4px 6px 5px;
      font-size: 10.5px;
      color: var(--sd-text-faint);
    }
    .sd-context-left {
      display: flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
    }
    .sd-context-path {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-family: var(--sd-mono);
      font-size: 10px;
    }

    /* ---- Script Rows ---- */
    .sd-script-row {
      display: flex;
      flex-direction: column;
      gap: 5px;
      padding: 6px 7px;
      border-radius: var(--sd-radius);
      border: 1px solid transparent;
      margin-bottom: 1px;
      transition: background 100ms ease, border-color 100ms ease;
    }
    .sd-script-row:hover {
      background: var(--sd-hover);
    }
    .sd-script-row.is-selected {
      background: var(--sd-accent-soft);
      border-color: var(--sd-accent-border);
    }
    .sd-script-row.is-disabled { opacity: 0.65; }

    .sd-script-row-main {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      min-width: 0;
    }
    .sd-script-left {
      display: flex;
      align-items: flex-start;
      gap: 5px;
      min-width: 0;
      flex: 1;
    }
    .sd-star-btn {
      width: 20px;
      height: 20px;
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: transparent;
      border: none;
      padding: 0;
      margin-top: 0;
      border-radius: var(--sd-radius-sm);
      cursor: pointer;
      color: var(--sd-text-faint);
      opacity: 0.35;
      transition: opacity 100ms ease, color 100ms ease, background 100ms ease;
    }
    .sd-script-row:hover .sd-star-btn,
    .sd-script-row.is-selected .sd-star-btn,
    .sd-star-btn:focus-visible,
    .sd-star-btn.is-fav {
      opacity: 1;
    }
    .sd-star-btn:hover { background: var(--sd-hover-strong); color: var(--sd-text); }
    .sd-star-btn.is-fav { color: var(--sd-warn); }

    .sd-script-info {
      min-width: 0;
      flex: 1;
    }
    .sd-script-title-line {
      display: flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
      flex-wrap: wrap;
    }
    .sd-script-name {
      font-weight: 500;
      font-size: 12.5px;
      color: var(--sd-text);
      letter-spacing: -0.005em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 100%;
    }
    .sd-script-duration {
      font-size: 10.5px;
      color: var(--sd-text-faint);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .sd-script-cmd {
      font-family: var(--sd-mono);
      font-size: 10.5px;
      color: var(--sd-text-faint);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      margin-top: 1px;
    }
    .sd-script-desc {
      font-size: 11px;
      color: var(--sd-text-muted);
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
      display: inline-flex;
      align-items: center;
      gap: 3px;
      font-family: var(--sd-mono);
      font-size: 10px;
      padding: 1px 5px;
      border-radius: var(--sd-radius-sm);
      background: var(--sd-success-bg);
      color: var(--sd-success);
      text-decoration: none;
      border: 1px solid var(--sd-success-border);
      line-height: 1.35;
    }
    .sd-port-link:hover { filter: brightness(1.06); text-decoration: underline; }

    .sd-script-actions {
      display: flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
    }

    /* ---- Inline Prompt Card ---- */
    .sd-prompt-card {
      margin-left: 25px;
      padding: 7px 8px;
      border-radius: var(--sd-radius);
      background: var(--sd-warn-bg);
      border: 1px solid var(--sd-warn-border);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .sd-prompt-text {
      font-size: 11.5px;
      color: var(--sd-warn);
      font-weight: 500;
      word-break: break-word;
      line-height: 1.35;
    }
    .sd-prompt-controls {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-wrap: wrap;
    }
    .sd-prompt-quick {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .sd-prompt-form {
      display: flex;
      align-items: center;
      gap: 4px;
      flex: 1;
      min-width: 120px;
    }
    .sd-prompt-form .sd-input {
      height: 24px;
      font-size: 11.5px;
      background: var(--sd-bg);
    }

    .sd-empty {
      padding: 28px 16px;
      text-align: center;
      color: var(--sd-text-faint);
      font-size: 12px;
    }

    /* ---- Split Drag Handle ---- */
    .sd-split-handle {
      flex: 0 0 6px;
      cursor: row-resize;
      display: flex;
      align-items: center;
      justify-content: center;
      background: transparent;
      user-select: none;
      touch-action: none;
      position: relative;
      z-index: 5;
    }
    .sd-split-handle::before {
      content: '';
      width: 100%;
      height: 1px;
      background: var(--sd-border);
      transition: background 120ms ease, height 120ms ease;
    }
    .sd-split-handle::after {
      content: '';
      position: absolute;
      width: 28px;
      height: 3px;
      border-radius: 999px;
      background: color-mix(in srgb, var(--sd-text) 16%, transparent);
      transition: background 120ms ease;
    }
    .sd-split-handle:hover::before,
    .sd-split-handle.is-dragging::before {
      height: 2px;
      background: var(--sd-accent);
    }
    .sd-split-handle:hover::after,
    .sd-split-handle.is-dragging::after {
      background: var(--sd-accent);
    }

    /* ---- Logs Console Drawer ---- */
    .sd-logs-pane {
      flex: 0 0 auto;
      min-height: 0;
      display: flex;
      flex-direction: column;
      background: var(--sd-bg-elev);
      position: relative;
      overflow: hidden;
    }
    .sd-logs-pane.is-collapsed {
      height: auto !important;
      flex: 0 0 auto !important;
    }
    .sd-logs-pane.is-maximized {
      flex: 1 1 auto !important;
      height: auto !important;
    }

    .sd-tabs-bar {
      flex-shrink: 0;
      height: 30px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      padding: 0 6px;
      border-bottom: 1px solid var(--sd-border-subtle);
      background: var(--sd-bg-elev);
    }
    .sd-tabs-list {
      display: flex;
      align-items: center;
      gap: 2px;
      overflow-x: auto;
      min-width: 0;
      flex: 1;
      scrollbar-width: none;
    }
    .sd-tabs-list::-webkit-scrollbar { display: none; }
    .sd-tabs-controls {
      display: flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
    }
    .sd-tab {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 24px;
      padding: 0 6px 0 7px;
      border-radius: var(--sd-radius-sm);
      font-family: inherit;
      font-size: 11px;
      color: var(--sd-text-muted);
      background: transparent;
      border: 1px solid transparent;
      cursor: pointer;
      white-space: nowrap;
      transition: background 100ms ease, color 100ms ease;
    }
    .sd-tab:hover { background: var(--sd-hover); color: var(--sd-text); }
    .sd-tab.is-active {
      background: var(--sd-bg);
      color: var(--sd-text);
      border-color: var(--sd-border);
      font-weight: 500;
    }
    .sd-tab-close {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 15px;
      height: 15px;
      border-radius: 3px;
      border: none;
      background: transparent;
      color: inherit;
      cursor: pointer;
      padding: 0;
      opacity: 0.55;
    }
    .sd-tab-close:hover { opacity: 1; background: var(--sd-hover-strong); }

    .sd-logs-toolbar {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 4px 6px;
      border-bottom: 1px solid var(--sd-border-subtle);
      background: var(--sd-bg-elev);
    }
    .sd-log-search-wrap {
      flex: 1;
      min-width: 0;
      position: relative;
      display: flex;
      align-items: center;
    }
    .sd-log-search-wrap .sd-search-icon { left: 6px; }
    .sd-log-search-wrap .sd-input {
      height: 22px;
      font-size: 11px;
      padding: 0 36px 0 22px;
      background: var(--sd-bg);
    }
    .sd-log-match-count {
      position: absolute;
      right: 6px;
      font-size: 10px;
      font-variant-numeric: tabular-nums;
      color: var(--sd-text-faint);
      pointer-events: none;
    }

    .sd-logs-body {
      flex: 1;
      min-height: 0;
      position: relative;
      display: flex;
      flex-direction: column;
    }

    .sd-logs-output {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      overflow-x: auto;
      padding: 6px 8px;
      margin: 0;
      font-family: var(--sd-mono);
      font-size: 11px;
      line-height: 1.5;
      white-space: pre;
      background: var(--sd-bg);
      color: var(--sd-text);
    }
    .sd-logs-output.is-wrap {
      white-space: pre-wrap;
      word-break: break-word;
      overflow-x: hidden;
    }
    .sd-log-line.is-stdin { color: var(--sd-info); }
    .sd-log-line.is-stderr { color: var(--sd-danger); }
    .sd-log-empty { color: var(--sd-text-faint); font-style: italic; }

    .sd-jump-latest {
      position: absolute;
      right: 10px;
      bottom: 8px;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 24px;
      padding: 0 9px;
      border-radius: 999px;
      font-family: inherit;
      font-size: 11px;
      font-weight: 500;
      background: var(--sd-bg-inverse);
      color: var(--sd-text-inverse);
      border: 1px solid var(--sd-border-inverse);
      box-shadow: var(--sd-popover-shadow);
      cursor: pointer;
      z-index: 6;
    }
    .sd-jump-latest:hover { filter: brightness(1.08); }

    .sd-stdin-bar {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      gap: 5px;
      padding: 5px 6px;
      border-top: 1px solid var(--sd-border-subtle);
      background: var(--sd-bg-elev);
    }
    .sd-stdin-bar .sd-input {
      height: 26px;
      font-family: var(--sd-mono);
      font-size: 11.5px;
      background: var(--sd-bg);
    }

    /* ---- Footer Key Hints ---- */
    .sd-footer {
      flex-shrink: 0;
      height: 22px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 0 10px;
      border-top: 1px solid var(--sd-border-subtle);
      background: var(--sd-bg);
      font-size: 10px;
      color: var(--sd-text-faint);
      white-space: nowrap;
      overflow: hidden;
    }
    .sd-footer-hints {
      display: flex;
      align-items: center;
      gap: 8px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .sd-footer kbd {
      font-family: var(--sd-mono);
      font-size: 9.5px;
      padding: 0 3px;
      border-radius: 3px;
      border: 1px solid var(--sd-border-subtle);
      background: var(--sd-bg-elev);
      color: var(--sd-text-muted);
    }
  `;
}
