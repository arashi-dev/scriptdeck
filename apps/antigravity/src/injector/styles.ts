export function getInjectorStyles(): string {
  return `
    /* Trigger Button in Sidebar - Native Antigravity Action Button */
    .agy-scripts-trigger-btn, #agy-scripts-trigger-btn {
      cursor: pointer;
      user-select: none;
      flex-shrink: 0;
      border: none;
    }
    .agy-script-header-icon {
      color: var(--agy-info-pill-color, #60a5fa);
      width: 16px;
      height: 16px;
      flex-shrink: 0;
    }

    /* Popover Menu - Native Antigravity Glassmorphic Styling */
    #agy-scripts-popover {
      position: fixed;
      width: 330px;
      max-height: 500px;
      background: var(--agy-bg, rgba(13, 14, 18, 0.92));
      backdrop-filter: blur(28px) saturate(190%);
      -webkit-backdrop-filter: blur(28px) saturate(190%);
      border: 1px solid var(--agy-border, rgba(255, 255, 255, 0.08));
      border-radius: 14px;
      box-shadow: var(--agy-specular, inset 0 1px 1px 0 rgba(255, 255, 255, 0.12)),
                  var(--agy-shadow, 0 24px 50px -10px rgba(0, 0, 0, 0.55));
      display: flex;
      flex-direction: column;
      z-index: 99990;
      overflow: hidden;
      font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
      color: var(--agy-text-main, #f3f4f6);
    }
    .agy-popover-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 12px;
      border-bottom: 1px solid var(--agy-header-border, var(--agy-border, rgba(255, 255, 255, 0.08)));
      background: var(--agy-header-bg, transparent);
      gap: 6px;
    }
    .agy-popover-title {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      font-weight: 600;
      color: var(--agy-text-main, #fafafa);
      overflow: hidden;
      min-width: 0;
      flex: 1;
    }
    .agy-popover-title span.project-title {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .agy-popover-header-actions {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .agy-pm-badge, .agy-runner-pill {
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      background: var(--agy-info-pill-bg, rgba(59, 130, 246, 0.18));
      color: var(--agy-info-pill-color, #60a5fa);
      padding: 1px 6px;
      border-radius: 4px;
      border: 1px solid var(--agy-info-pill-border, rgba(59, 130, 246, 0.3));
      flex-shrink: 0;
    }
    .agy-runner-pill {
      font-size: 9px;
      padding: 0 4px;
      line-height: 14px;
    }
    .agy-disallowed-badge {
      font-size: 9px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      padding: 0 5px;
      line-height: 15px;
      border-radius: 4px;
      background: rgba(245, 158, 11, 0.14);
      color: #fbbf24;
      border: 1px solid rgba(245, 158, 11, 0.3);
      flex-shrink: 0;
    }
    .agy-disabled-project-badge {
      font-size: 9px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      padding: 1px 5px;
      border-radius: 4px;
      background: rgba(239, 68, 68, 0.15);
      color: #f87171;
      border: 1px solid rgba(239, 68, 68, 0.32);
      flex-shrink: 0;
    }
    .agy-project-disabled-banner {
      margin: 6px 8px 0;
      padding: 6px 9px;
      border-radius: 7px;
      background: rgba(239, 68, 68, 0.1);
      border: 1px solid rgba(239, 68, 68, 0.28);
      color: #fca5a5;
      font-size: 11px;
      line-height: 1.35;
    }
    .agy-script-item.disallowed {
      opacity: 0.62;
      border-style: dashed;
      border-color: rgba(148, 163, 184, 0.2);
    }
    .agy-script-item.disallowed:hover, .agy-script-item.disallowed.selected {
      opacity: 0.88;
    }
    .agy-script-item.disallowed .agy-script-name {
      color: var(--agy-text-muted, #94a3b8);
    }
    .agy-search-wrap {
      padding: 6px 8px 4px;
      border-bottom: 1px solid var(--agy-header-border, var(--agy-border, rgba(255, 255, 255, 0.06)));
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .agy-search-input {
      width: 100%;
      background: var(--agy-card-bg, rgba(255, 255, 255, 0.04));
      border: 1px solid var(--agy-border, rgba(255, 255, 255, 0.1));
      border-radius: 7px;
      padding: 5px 8px;
      font-size: 12px;
      color: var(--agy-text-main, #f3f4f6);
      outline: none;
      font-family: inherit;
    }
    .agy-search-input:focus {
      border-color: var(--primary, #2F71E3);
      box-shadow: 0 0 0 1px rgba(47, 113, 227, 0.35);
    }
    .agy-search-input::placeholder {
      color: var(--agy-text-muted, #94a3b8);
    }
    .agy-script-list {
      padding: 6px 8px;
      overflow-y: auto;
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .agy-script-item {
      display: flex;
      flex-direction: column;
      padding: 7px 9px;
      border-radius: 8px;
      background: var(--agy-card-bg, rgba(255, 255, 255, 0.03));
      border: 1px solid var(--agy-card-border, transparent);
      transition: background-color 0.12s ease, border-color 0.12s ease;
      gap: 5px;
    }
    .agy-script-item:hover, .agy-script-item.selected {
      background: var(--agy-toolbar-btn-hover, rgba(255, 255, 255, 0.08));
      border-color: var(--agy-border, rgba(255, 255, 255, 0.12));
    }
    .agy-script-item.selected {
      box-shadow: inset 2px 0 0 var(--primary, #2F71E3);
    }
    .agy-script-row-main {
      display: flex;
      align-items: center;
      justify-content: flex-start;
      gap: 8px;
      width: 100%;
    }
    .agy-star-btn {
      background: transparent;
      border: none;
      padding: 3px 2px;
      margin: 0;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--agy-text-muted, #94a3b8);
      opacity: 0.35;
      transition: opacity 0.15s ease, transform 0.12s ease, color 0.15s ease;
      flex-shrink: 0;
      border-radius: 4px;
      line-height: 1;
    }
    .agy-script-item:hover .agy-star-btn {
      opacity: 0.85;
    }
    .agy-star-btn:hover {
      opacity: 1 !important;
      transform: scale(1.15);
    }
    .agy-star-btn.favorited {
      opacity: 1 !important;
      color: #fbbf24;
    }
    .agy-star-icon {
      width: 13px;
      height: 13px;
      display: block;
    }
    .agy-star-btn:not(.favorited) .agy-star-icon {
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .agy-star-btn.favorited .agy-star-icon {
      fill: #fbbf24;
      stroke: #f59e0b;
      stroke-width: 1.5;
      stroke-linecap: round;
      stroke-linejoin: round;
      filter: drop-shadow(0 0 3px rgba(251, 191, 36, 0.45));
    }
    .agy-script-info {
      display: flex;
      flex-direction: column;
      overflow: hidden;
      margin-right: 4px;
      flex: 1;
      min-width: 0;
    }
    .agy-script-title-line {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    .agy-script-name {
      font-size: 12px;
      font-weight: 600;
      color: var(--agy-text-main, #f1f5f9);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .agy-script-meta {
      font-size: 10px;
      color: var(--agy-text-muted, #94a3b8);
      flex-shrink: 0;
    }
    .agy-script-meta.error {
      color: var(--destructive, #f87171);
      font-weight: 600;
    }
    .agy-script-cmd {
      font-size: 10px;
      color: var(--agy-text-muted, #94a3b8);
      font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: copy;
    }
    .agy-script-cmd:hover {
      color: var(--agy-text-main, #e2e8f0);
    }
    .agy-script-ports {
      display: flex;
      align-items: baseline;
      gap: 4px;
      margin-top: 2px;
      font-size: 10px;
      font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
      color: var(--agy-info-pill-color, #60a5fa);
      min-width: 0;
    }
    .agy-script-ports-list {
      flex: 1;
      min-width: 0;
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      overflow: hidden;
      text-overflow: ellipsis;
      word-break: break-word;
      line-height: 1.35;
    }
    .agy-script-ports.expanded .agy-script-ports-list {
      display: block;
      -webkit-line-clamp: unset;
      overflow: visible;
    }
    .agy-port-link {
      background: transparent;
      border: none;
      padding: 0;
      margin: 0;
      font: inherit;
      color: inherit;
      cursor: pointer;
      display: inline;
      text-align: left;
    }
    .agy-port-link.is-http {
      text-decoration: underline;
      text-decoration-color: rgba(96, 165, 250, 0.45);
      text-underline-offset: 2px;
    }
    .agy-port-link:hover {
      color: var(--foreground, #ffffff);
    }
    .agy-ports-toggle {
      background: rgba(96, 165, 250, 0.14);
      border: 1px solid rgba(96, 165, 250, 0.3);
      color: var(--agy-info-pill-color, #60a5fa);
      border-radius: 4px;
      padding: 0 4px;
      font-size: 9px;
      line-height: 14px;
      cursor: pointer;
      flex-shrink: 0;
    }
    .agy-ports-toggle:hover {
      background: rgba(96, 165, 250, 0.24);
    }
    .agy-mini-task-ports {
      font-size: 9px;
      font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
      color: var(--agy-info-pill-color, #60a5fa);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 110px;
      flex-shrink: 1;
    }
    .agy-script-actions {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
      margin-left: auto;
    }
    .agy-btn-action {
      background: var(--agy-toolbar-btn-bg, rgba(255, 255, 255, 0.08));
      border: 1px solid var(--agy-toolbar-btn-border, rgba(255, 255, 255, 0.12));
      color: var(--agy-toolbar-btn-text, #e2e8f0);
      padding: 3px 7px;
      border-radius: 6px;
      font-size: 11px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 3px;
      transition: all 0.12s ease;
    }
    .agy-btn-action:hover {
      background: var(--agy-toolbar-btn-hover, rgba(255, 255, 255, 0.18));
      color: var(--foreground, #fff);
    }
    .agy-btn-action.run {
      color: #34d399;
      border-color: rgba(52, 211, 153, 0.3);
    }
    .agy-btn-action.run:hover {
      background: rgba(52, 211, 153, 0.15);
    }
    .agy-btn-action.stop {
      color: #f87171;
      border-color: rgba(248, 113, 113, 0.3);
    }
    .agy-btn-action.stop:hover {
      background: rgba(248, 113, 113, 0.15);
    }
    .agy-btn-action.restart-btn {
      color: #fbbf24;
      border-color: rgba(251, 191, 36, 0.3);
    }
    .agy-btn-action.restart-btn:hover {
      background: rgba(251, 191, 36, 0.15);
    }
    .agy-btn-action.dismiss-btn {
      color: var(--agy-text-muted, #94a3b8);
      border-color: rgba(148, 163, 184, 0.25);
    }
    .agy-btn-action.dismiss-btn:hover {
      background: rgba(148, 163, 184, 0.18);
      color: var(--agy-text-main, #fff);
    }
    .agy-btn-action.icon-btn {
      padding: 4px 5px;
      min-width: 23px;
      height: 23px;
      justify-content: center;
    }
    .agy-btn-action.terminal-btn {
      color: var(--color-primary, #60a5fa);
      border-color: rgba(96, 165, 250, 0.3);
    }
    .agy-btn-action.terminal-btn:hover {
      background: rgba(96, 165, 250, 0.15);
    }
    .agy-btn-action.stop-all-btn {
      color: #f87171;
      border-color: rgba(248, 113, 113, 0.35);
      font-size: 10px;
      font-weight: 600;
      padding: 2px 6px;
    }

    /* Inline prompt reply bar for needs_interaction scripts */
    .agy-prompt-bar {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-left: 22px;
      padding: 5px 7px;
      border-radius: 6px;
      background: rgba(234, 179, 8, 0.1);
      border: 1px solid rgba(234, 179, 8, 0.32);
    }
    .agy-prompt-text {
      font-size: 10px;
      color: var(--warning, #fbbf24);
      font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .agy-prompt-controls {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .agy-prompt-input {
      flex: 1;
      min-width: 0;
      background: rgba(0, 0, 0, 0.25);
      border: 1px solid rgba(234, 179, 8, 0.3);
      border-radius: 4px;
      padding: 2px 6px;
      font-size: 11px;
      color: var(--agy-text-main, #f3f4f6);
      outline: none;
    }
    .agy-prompt-chip {
      background: rgba(234, 179, 8, 0.18);
      border: 1px solid rgba(234, 179, 8, 0.4);
      color: var(--warning, #fbbf24);
      border-radius: 4px;
      padding: 2px 6px;
      font-size: 10px;
      font-weight: 600;
      cursor: pointer;
    }
    .agy-prompt-chip:hover {
      background: rgba(234, 179, 8, 0.32);
    }

    /* Status Dots */
    .agy-status-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      display: inline-block;
      flex-shrink: 0;
    }
    .agy-status-dot.running {
      background: #34d399;
      box-shadow: 0 0 8px #34d399;
      animation: agy-pulse 1.4s infinite;
    }
    .agy-status-dot.needs_interaction {
      background: var(--warning, #eab308);
      box-shadow: 0 0 8px var(--warning, #eab308);
      animation: agy-pulse 1.1s infinite;
    }
    .agy-status-dot.idle { background: #64748b; }
    .agy-status-dot.success { background: #10b981; }
    .agy-status-dot.failed { background: #ef4444; }
    .agy-status-dot.stopped { background: #94a3b8; }

    @keyframes agy-pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.5; transform: scale(0.85); }
    }

    /* Project Icon Task Badge */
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

    /* Interactive Hover Status Popover */
    #agy-project-status-popover {
      position: fixed;
      z-index: 99999;
      min-width: 240px;
      max-width: 320px;
      background: var(--agy-bg, rgba(13, 14, 18, 0.96));
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
      border: 1px solid var(--agy-border, rgba(255, 255, 255, 0.1));
      border-radius: 10px;
      padding: 8px 10px;
      font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
      color: var(--agy-text-main, #f3f4f6);
      box-shadow: 0 12px 28px -5px rgba(0, 0, 0, 0.55), 0 0 1px 1px rgba(255, 255, 255, 0.06);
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
      flex-wrap: wrap;
      gap: 6px 10px;
      font-size: 11px;
    }
    .agy-status-item {
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .agy-mini-tasks-list {
      margin-top: 7px;
      padding-top: 6px;
      border-top: 1px solid var(--agy-border, rgba(255, 255, 255, 0.08));
      display: flex;
      flex-direction: column;
      gap: 4px;
      max-height: 220px;
      overflow-y: auto;
    }
    .agy-mini-task-row {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      padding: 3px 4px;
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.03);
    }
    .agy-mini-task-name {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 600;
    }
    .agy-mini-task-actions {
      display: flex;
      align-items: center;
      gap: 3px;
      flex-shrink: 0;
    }
    .agy-dot-running { width: 6px; height: 6px; border-radius: 50%; background: var(--primary, #2F71E3); flex-shrink: 0; }
    .agy-dot-warning { width: 6px; height: 6px; border-radius: 50%; background: var(--warning, #eab308); flex-shrink: 0; }
    .agy-dot-error { width: 6px; height: 6px; border-radius: 50%; background: var(--destructive, #ef4444); flex-shrink: 0; }
    .agy-dot-finished { width: 6px; height: 6px; border-radius: 50%; background: #10b981; flex-shrink: 0; }

    /* Sidebar Global Command Deck Pill */
    #agy-global-deck-pill {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin: 6px 8px;
      padding: 6px 10px;
      border-radius: 8px;
      background: var(--agy-card-bg, rgba(255, 255, 255, 0.04));
      border: 1px solid var(--agy-border, rgba(255, 255, 255, 0.08));
      color: var(--agy-text-main, #e2e8f0);
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      user-select: none;
      transition: background-color 0.15s ease, border-color 0.15s ease;
    }
    #agy-global-deck-pill:hover {
      background: var(--agy-toolbar-btn-hover, rgba(255, 255, 255, 0.08));
      border-color: var(--agy-border, rgba(255, 255, 255, 0.16));
    }
    #agy-global-deck-pill.has-error {
      border-color: rgba(239, 68, 68, 0.45);
      background: rgba(239, 68, 68, 0.1);
    }
    #agy-global-deck-pill.has-interaction {
      border-color: rgba(234, 179, 8, 0.45);
      background: rgba(234, 179, 8, 0.1);
    }
    #agy-global-deck-pill.has-running {
      border-color: rgba(47, 113, 227, 0.4);
      background: rgba(47, 113, 227, 0.1);
    }
    .agy-pill-counts {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 10px;
      font-weight: 600;
      color: var(--agy-text-muted, #94a3b8);
    }
    #agy-global-deck-pill.has-update {
      border-color: rgba(16, 185, 129, 0.45);
    }
    .agy-pill-update-badge {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      font-size: 9px;
      font-weight: 700;
      padding: 1px 5px;
      border-radius: 999px;
      background: rgba(16, 185, 129, 0.16);
      border: 1px solid rgba(16, 185, 129, 0.4);
      color: #34d399;
    }

    /* Update Notification Banner */
    .agy-update-slot, .agy-connection-slot {
      display: none;
    }
    .agy-connection-banner {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 5px 10px;
      font-size: 11px;
      background: rgba(245, 158, 11, 0.11);
      border-bottom: 1px solid rgba(245, 158, 11, 0.25);
      color: #fde68a;
    }
    .agy-connection-spinner {
      width: 10px;
      height: 10px;
      border: 1.5px solid rgba(245, 158, 11, 0.32);
      border-top-color: #fbbf24;
      border-radius: 50%;
      flex-shrink: 0;
      animation: agy-spin 0.8s linear infinite;
    }
    .agy-connection-text {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .agy-update-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 10px;
      font-size: 11px;
      background: rgba(16, 185, 129, 0.11);
      border-bottom: 1px solid rgba(16, 185, 129, 0.25);
      color: var(--agy-text-main, #e2e8f0);
    }
    .agy-update-banner.is-warning {
      background: rgba(234, 179, 8, 0.12);
      border-bottom-color: rgba(234, 179, 8, 0.35);
      color: #fde68a;
    }
    .agy-update-banner.is-error {
      background: rgba(239, 68, 68, 0.12);
      border-bottom-color: rgba(239, 68, 68, 0.35);
      color: #fca5a5;
    }
    .agy-update-banner.is-updating {
      background: rgba(59, 130, 246, 0.12);
      border-bottom-color: rgba(59, 130, 246, 0.3);
      color: #93c5fd;
    }
    .agy-update-text {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .agy-update-actions {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .agy-update-btn, .agy-update-confirm-btn, .agy-update-cancel-btn {
      font-size: 10px;
      font-weight: 600;
      padding: 3px 8px;
      border-radius: 5px;
      cursor: pointer;
      border: 1px solid rgba(16, 185, 129, 0.45);
      background: rgba(16, 185, 129, 0.2);
      color: #6ee7b7;
      font-family: inherit;
    }
    .agy-update-btn:hover {
      background: rgba(16, 185, 129, 0.32);
    }
    .agy-update-confirm-btn {
      border-color: rgba(234, 179, 8, 0.55);
      background: rgba(234, 179, 8, 0.22);
      color: #fde047;
    }
    .agy-update-cancel-btn {
      border-color: rgba(148, 163, 184, 0.3);
      background: rgba(255, 255, 255, 0.06);
      color: var(--agy-text-muted, #cbd5e1);
    }

    /* Global Command Deck Modal Overlay */
    #agy-command-deck-overlay {
      position: fixed;
      inset: 0;
      z-index: 99995;
      background: rgba(0, 0, 0, 0.45);
      backdrop-filter: blur(4px);
      display: none;
      align-items: flex-start;
      justify-content: center;
      padding-top: 72px;
      font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
    }
    .agy-command-deck-panel {
      width: min(580px, calc(100vw - 32px));
      max-height: min(560px, calc(100vh - 110px));
      background: var(--agy-bg, rgba(13, 14, 18, 0.96));
      backdrop-filter: blur(28px) saturate(190%);
      border: 1px solid var(--agy-border, rgba(255, 255, 255, 0.12));
      border-radius: 14px;
      box-shadow: var(--agy-specular, inset 0 1px 1px 0 rgba(255, 255, 255, 0.12)),
                  var(--agy-shadow, 0 24px 60px -10px rgba(0, 0, 0, 0.65));
      color: var(--agy-text-main, #f3f4f6);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .agy-deck-section-title {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--agy-text-muted, #94a3b8);
      padding: 6px 6px 2px;
    }
    .agy-project-tag {
      font-size: 10px;
      padding: 1px 5px;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.08);
      color: var(--agy-text-muted, #cbd5e1);
      flex-shrink: 0;
      max-width: 120px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .agy-popover-footer {
      padding: 5px 10px;
      border-top: 1px solid var(--agy-border, rgba(255, 255, 255, 0.07));
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 10px;
      color: var(--agy-text-muted, #64748b);
    }

    /* Non-blocking Toast Banner */
    #agy-scriptdeck-toast {
      position: fixed;
      bottom: 18px;
      right: 18px;
      z-index: 99999;
      max-width: 420px;
      background: var(--agy-bg, rgba(15, 18, 25, 0.96));
      border: 1px solid var(--agy-border, rgba(255, 255, 255, 0.14));
      border-radius: 10px;
      padding: 10px 12px;
      color: var(--agy-text-main, #f3f4f6);
      font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
      font-size: 12px;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
      display: none;
      gap: 8px;
      align-items: center;
    }
    #agy-scriptdeck-toast.error {
      border-color: rgba(239, 68, 68, 0.5);
    }

    @keyframes agy-spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
  `;
}
