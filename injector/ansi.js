/**
 * Simple, fast ANSI escape sequence to HTML converter for streaming logs.
 */
export function ansiToHtml(str) {
  if (!str) return '';

  // Escape basic HTML chars first
  let escaped = str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const ANSI_COLOR_MAP = {
    '30': '#4b5563', // black/gray
    '31': '#ef4444', // red
    '32': '#10b981', // green
    '33': '#f59e0b', // yellow
    '34': '#3b82f6', // blue
    '35': '#8b5cf6', // magenta/purple
    '36': '#06b6d4', // cyan
    '37': '#f3f4f6', // white
    '90': '#6b7280', // bright black
    '91': '#f87171', // bright red
    '92': '#34d399', // bright green
    '93': '#fbbf24', // bright yellow
    '94': '#60a5fa', // bright blue
    '95': '#a78bfa', // bright magenta
    '96': '#22d3ee', // bright cyan
    '97': '#ffffff'  // bright white
  };

  // Replace ANSI style resets and colors
  escaped = escaped.replace(/\x1b\[([0-9;]+)m/g, (match, codes) => {
    if (codes === '0' || codes === '') {
      return '</span>';
    }
    const parts = codes.split(';');
    let styles = [];
    for (const code of parts) {
      if (ANSI_COLOR_MAP[code]) {
        styles.push(`color: ${ANSI_COLOR_MAP[code]};`);
      } else if (code === '1') {
        styles.push('font-weight: bold;');
      } else if (code === '4') {
        styles.push('text-decoration: underline;');
      }
    }
    if (styles.length > 0) {
      return `<span style="${styles.join(' ')}">`;
    }
    return '';
  });

  return escaped;
}
