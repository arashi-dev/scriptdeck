import { isActiveScriptStatus } from '@scriptdeck/shared';

export function escapeHtml(str: string | number | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const OSC_RE = new RegExp(`${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)`, 'g');
const SGR_TOKEN_RE = new RegExp(`${ESC}\\[([0-9;]*)m`, 'g');
const NON_SGR_CSI_RE = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[A-LN-Za-ln-z~@]`, 'g');

const ANSI_COLORS: Record<number, string> = {
  30: 'var(--sd-ansi-black, #52525b)',
  31: 'var(--color-text-danger, #f87171)',
  32: 'var(--sd-ansi-green, #4ade80)',
  33: 'var(--color-text-warning, #facc15)',
  34: 'var(--color-ring-primary, #60a5fa)',
  35: 'var(--sd-ansi-magenta, #c084fc)',
  36: 'var(--sd-ansi-cyan, #22d3ee)',
  37: 'var(--color-text-primary, #e4e4e7)',
  90: 'var(--color-text-tertiary, #71717a)',
  91: 'var(--color-text-danger, #fca5a5)',
  92: 'var(--sd-ansi-green, #86efac)',
  93: 'var(--color-text-warning, #fde047)',
  94: 'var(--color-ring-primary, #93c5fd)',
  95: 'var(--sd-ansi-magenta, #d8b4fe)',
  96: 'var(--sd-ansi-cyan, #67e8f9)',
  97: '#ffffff'
};

/**
 * Strips ANSI OSC and CSI escape sequences into clean plain text.
 */
export function stripAnsi(raw: string | null | undefined): string {
  if (!raw) return '';
  return String(raw).replace(OSC_RE, '').replace(SGR_TOKEN_RE, '').replace(NON_SGR_CSI_RE, '');
}

/**
 * Converts basic ANSI SGR color/bold sequences into HTML spans with safe escaping.
 */
export function ansiToHtml(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = String(raw).replace(OSC_RE, '').replace(NON_SGR_CSI_RE, '');
  let out = '';
  let lastIdx = 0;
  let color: string | null = null;
  let bold = false;
  let spanOpen = false;

  const closeSpan = () => {
    if (spanOpen) {
      out += '</span>';
      spanOpen = false;
    }
  };

  const openSpanIfNeeded = () => {
    if (!color && !bold) return;
    const styles: string[] = [];
    if (color) styles.push(`color:${color}`);
    if (bold) styles.push('font-weight:600');
    out += `<span style="${styles.join(';')}">`;
    spanOpen = true;
  };

  SGR_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SGR_TOKEN_RE.exec(cleaned)) !== null) {
    if (match.index > lastIdx) {
      out += escapeHtml(cleaned.slice(lastIdx, match.index));
    }
    lastIdx = match.index + match[0].length;
    const codes = (match[1] || '0').split(';').map((n) => parseInt(n || '0', 10));
    closeSpan();
    for (const code of codes) {
      if (code === 0) {
        color = null;
        bold = false;
      } else if (code === 1) {
        bold = true;
      } else if (code === 22) {
        bold = false;
      } else if (code === 39) {
        color = null;
      } else if (ANSI_COLORS[code]) {
        color = ANSI_COLORS[code]!;
      }
    }
    openSpanIfNeeded();
  }

  if (lastIdx < cleaned.length) {
    out += escapeHtml(cleaned.slice(lastIdx));
  }
  closeSpan();
  return out;
}

export function formatScriptDuration(script: { status?: string; startedAt?: number | null; durationMs?: number | null } | null | undefined): string {
  const isAct = isActiveScriptStatus(script?.status);
  const ms = isAct && script?.startedAt
    ? Math.max(0, Date.now() - script.startedAt)
    : script?.durationMs;
  if (ms === null || ms === undefined) return '';
  if (ms < 1000 && !isAct) return `${ms}ms`;
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  return `${min}m ${sec % 60}s`;
}
