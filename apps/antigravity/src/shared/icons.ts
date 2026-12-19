/**
 * Inline SVG icon helpers and brand mark for the Antigravity ScriptDeck panel.
 * All icons use a uniform 16x16 viewBox and inherit currentColor.
 */

function svg(body: string, { size = 14, className = '', filled = false }: { size?: number; className?: string; filled?: boolean } = {}): string {
  const cls = className ? `sd-icon ${className}` : 'sd-icon';
  const fill = filled ? 'currentColor' : 'none';
  const stroke = filled ? 'none' : 'currentColor';
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 16 16" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export const icons = {
  brandLogo: (size = 18): string =>
    `<svg class="sd-brand-logo" width="${size}" height="${size}" viewBox="0 0 128 128" aria-hidden="true">
      <defs>
        <linearGradient id="sd-logo-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#3b82f6" />
          <stop offset="100%" stop-color="#1d4ed8" />
        </linearGradient>
        <linearGradient id="sd-logo-bolt" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#fbbf24" />
          <stop offset="100%" stop-color="#f59e0b" />
        </linearGradient>
      </defs>
      <rect x="12" y="12" width="104" height="104" rx="24" fill="url(#sd-logo-bg)" />
      <path d="M34 44 L54 64 L34 84" stroke="#ffffff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" fill="none" />
      <polygon points="76 34 60 66 74 66 66 94 92 58 78 58" fill="url(#sd-logo-bolt)" stroke="#ffffff" stroke-width="2" stroke-linejoin="round" />
    </svg>`,

  play: (size = 13): string =>
    svg('<path d="M4.5 3.25l7.5 4.75-7.5 4.75z" />', { size, filled: true }),

  stop: (size = 12): string =>
    svg('<rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />', { size, filled: true }),

  restart: (size = 13): string =>
    svg('<path d="M13 8a5 5 0 1 1-1.35-3.43" /><path d="M13 2.5v2.6h-2.6" />', { size }),

  logs: (size = 13): string =>
    svg('<path d="M2.5 4.5l3 3-3 3" /><path d="M7.5 11.5h6" />', { size }),

  star: (size = 13): string =>
    svg('<path d="M8 2.2l1.78 3.61 3.98.58-2.88 2.81.68 3.96L8 11.29l-3.56 1.87.68-3.96-2.88-2.81 3.98-.58L8 2.2z" />', { size }),

  starFilled: (size = 13): string =>
    svg('<path d="M8 1.9l1.86 3.77 4.16.6-3.01 2.94.71 4.14L8 11.39l-3.72 1.96.71-4.14-3.01-2.94 4.16-.6L8 1.9z" />', { size, filled: true }),

  reset: (size = 13): string =>
    svg('<path d="M3 8a5 5 0 1 0 1.46-3.54L3 5.9" /><path d="M3 2.5v3.4h3.4" />', { size }),

  clear: (size = 13): string =>
    svg('<path d="M2.5 4.2h11" /><path d="M6 4.2V2.8h4v1.4" /><path d="M4.2 4.2l.6 8.5a1 1 0 0 0 1 .9h4.4a1 1 0 0 0 1-.9l.6-8.5" />', { size }),

  copy: (size = 13): string =>
    svg('<rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.2" /><path d="M10.5 5.5V3.8a1 1 0 0 0-1-1H3.8a1 1 0 0 0-1 1v5.7a1 1 0 0 0 1 1h1.7" />', { size }),

  check: (size = 13): string =>
    svg('<path d="M3 8.2l3.1 3.1L13 4.4" />', { size }),

  search: (size = 13): string =>
    svg('<circle cx="7" cy="7" r="4.25" /><path d="M13 13l-2.8-2.8" />', { size }),

  chevronDown: (size = 12): string =>
    svg('<path d="M4 6l4 4 4-4" />', { size }),

  chevronUp: (size = 12): string =>
    svg('<path d="M4 10l4-4 4 4" />', { size }),

  pin: (size = 12): string =>
    svg('<path d="M9.828.722a.5.5 0 0 1 .354.146l4.95 4.95a.5.5 0 0 1-.707.707l-.71-.71-3.18 3.18a5.5 5.5 0 0 1-.61 2.26.5.5 0 0 1-.78.12L6.68 8.91 2.495 13.1a.5.5 0 0 1-.707-.708L5.97 8.207 3.51 5.747a.5.5 0 0 1 .12-.78 5.5 5.5 0 0 1 2.26-.61l3.18-3.18-.71-.71a.5.5 0 0 1 .354-.853z" />', { size, filled: true, className: 'sd-pin-icon' }),

  wrap: (size = 13): string =>
    svg('<path d="M2.5 4h11" /><path d="M2.5 8h8a2 2 0 1 1 0 4H8.5" /><path d="M10 10.5L8.2 12l1.8 1.5" /><path d="M2.5 12h3" />', { size }),

  collapse: (size = 13): string =>
    svg('<path d="M3 10.5l5-5 5 5" />', { size }),

  collapseDown: (size = 13): string =>
    svg('<path d="M3 5.5l5 5 5-5" />', { size }),

  maximize: (size = 12): string =>
    svg('<path d="M9.5 2.5h4v4" /><path d="M6.5 13.5h-4v-4" /><path d="M13.5 2.5l-4.5 4.5" /><path d="M2.5 13.5l4.5-4.5" />', { size }),

  minimize: (size = 12): string =>
    svg('<path d="M10 6h3.5V2.5" /><path d="M6 10H2.5v3.5" /><path d="M13.5 2.5L10 6" /><path d="M2.5 13.5L6 10" />', { size }),

  close: (size = 12): string =>
    svg('<path d="M3.8 3.8l8.4 8.4" /><path d="M12.2 3.8l-8.4 8.4" />', { size }),

  refresh: (size = 13): string =>
    svg('<path d="M13.2 8a5.2 5.2 0 1 1-1.52-3.68" /><path d="M13.2 2.4v2.9h-2.9" />', { size }),

  arrowDown: (size = 12): string =>
    svg('<path d="M8 2.8v9.8" /><path d="M4.2 9l3.8 3.8 3.8-3.8" />', { size }),

  spinner: (size = 13): string =>
    svg('<path d="M8 2.2a5.8 5.8 0 0 1 5.8 5.8" />', { size, className: 'sd-spin' }),

  external: (size = 11): string =>
    svg('<path d="M9.5 2.5h4v4" /><path d="M13.5 2.5l-6.5 6.5" /><path d="M11.5 9v3.5a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1H7" />', { size }),

  folder: (size = 12): string =>
    svg('<path d="M2.2 4.3a1 1 0 0 1 1-1h3l1.3 1.4h5.3a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1V4.3z" />', { size }),

  send: (size = 12): string =>
    svg('<path d="M13.5 2.5L7 9" /><path d="M13.5 2.5l-4.2 11L7 9 2.5 6.7l11-4.2z" />', { size })
};
