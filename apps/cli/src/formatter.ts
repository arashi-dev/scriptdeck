import { formatEndpointsCommaList, type ExposedEndpoint } from '@scriptdeck/shared';

const ANSI_REGEX = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[a-zA-Z]`, 'g');

export function formatTimeAgo(timestamp: number | null | undefined): string {
  if (!timestamp) return '-';
  const diffSec = Math.floor((Date.now() - timestamp) / 1000);
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

export function formatDuration(durationMs: number | null | undefined): string {
  if (durationMs === null || durationMs === undefined) return '-';
  const sec = durationMs / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const remSec = Math.floor(sec % 60);
  return `${min}m ${remSec}s`;
}

export function formatStatus(
  status: string | null | undefined,
  exitCode?: number | null,
  noColor = false
): string {
  let label = status || 'idle';
  let color = '\x1b[0m';

  switch (status) {
    case 'running':
      color = '\x1b[32m'; // green
      label = 'running';
      break;
    case 'needs_interaction':
      color = '\x1b[33m\x1b[1m'; // bold yellow
      label = 'needs interaction';
      break;
    case 'success':
    case 'finished':
      color = '\x1b[36m'; // cyan
      label = `finished (${exitCode ?? 0})`;
      break;
    case 'failed':
      color = '\x1b[31m'; // red
      label = `failed (${exitCode ?? 1})`;
      break;
    case 'stopped':
      color = '\x1b[90m'; // gray
      label = 'stopped';
      break;
    default:
      color = '\x1b[90m';
      label = 'idle';
  }

  if (noColor || !process.stdout.isTTY) {
    return label;
  }
  return `${color}${label}\x1b[0m`;
}

/**
 * Builds an aligned ASCII table from headers and row data.
 */
export function buildTable(headers: string[], rows: string[][]): string {
  const colWidths = headers.map((h, i) => {
    const headerLen = h.length;
    const maxRowLen = rows.reduce((max, row) => {
      const cell = String(row[i] || '').replace(ANSI_REGEX, '');
      return Math.max(max, cell.length);
    }, 0);
    return Math.max(headerLen, maxRowLen) + 2;
  });

  let output = '';
  // Header line
  output +=
    headers
      .map((h, i) => h.padEnd(colWidths[i] ?? h.length))
      .join('')
      .trimEnd() + '\n';

  // Rows
  for (const row of rows) {
    output +=
      row
        .map((cell, i) => {
          const cleanLen = String(cell || '').replace(ANSI_REGEX, '').length;
          const padLen = Math.max(0, (colWidths[i] ?? cleanLen) - cleanLen);
          return String(cell || '') + ' '.repeat(padLen);
        })
        .join('')
        .trimEnd() + '\n';
  }

  return output.trimEnd();
}

export interface PsScriptEntry {
  name: string;
  status?: string | null | undefined;
  exitCode?: number | null | undefined;
  pid?: number | null | undefined;
  startedAt?: number | null | undefined;
  endedAt?: number | null | undefined;
  durationMs?: number | null | undefined;
  dir?: string | null | undefined;
  ports?: ExposedEndpoint[] | undefined;
}

export interface FormatPsTableOptions {
  noTrunc?: boolean | undefined;
  maxPortsWidth?: number | undefined;
}

function truncatePortsCell(raw: string, maxLen: number): string {
  if (!raw || raw.length <= maxLen) return raw;
  if (maxLen <= 3) return raw.slice(0, maxLen);
  return `${raw.slice(0, maxLen - 3)}...`;
}

export function formatPsTable(
  scripts: PsScriptEntry[] | null | undefined,
  isAll = false,
  noColor = false,
  options: FormatPsTableOptions = {}
): string {
  if (!scripts || scripts.length === 0) {
    return 'No scripts have been executed yet.';
  }

  const noTrunc = Boolean(options.noTrunc);
  const colsBudget =
    options.maxPortsWidth ??
    (process.stdout.columns && process.stdout.columns > 0
      ? Math.max(28, Math.min(48, process.stdout.columns - (isAll ? 82 : 60)))
      : 44);

  const headers = isAll
    ? ['DIRECTORY', 'SCRIPT', 'STATUS', 'PID', 'STARTED', 'EXITED', 'DURATION', 'PORTS']
    : ['SCRIPT', 'STATUS', 'PID', 'STARTED', 'EXITED', 'DURATION', 'PORTS'];

  const rows = scripts.map((s) => {
    const statusCol = formatStatus(s.status, s.exitCode, noColor);
    const pidCol = s.pid ? String(s.pid) : '-';
    const startedCol = formatTimeAgo(s.startedAt);
    const exitedCol = s.endedAt ? formatTimeAgo(s.endedAt) : '-';
    const durCol = formatDuration(s.durationMs);
    const rawPorts = formatEndpointsCommaList(s.ports) || '-';
    const portsCol = noTrunc ? rawPorts : truncatePortsCell(rawPorts, colsBudget);

    if (isAll) {
      return [s.dir || process.cwd(), s.name, statusCol, pidCol, startedCol, exitedCol, durCol, portsCol];
    }

    return [s.name, statusCol, pidCol, startedCol, exitedCol, durCol, portsCol];
  });

  return buildTable(headers, rows);
}

export interface LsScriptEntry {
  name: string;
  runner?: string | null | undefined;
  allowed?: boolean | undefined;
  allowedSource?: string | null | undefined;
  source?: string | null | undefined;
  command?: string | null | undefined;
  rawCommand?: string | null | undefined;
}

export function formatLsTable(scripts: LsScriptEntry[] | null | undefined): string {
  if (!scripts || scripts.length === 0) {
    return 'No scripts found in current directory.';
  }

  const headers = ['SCRIPT', 'RUNNER', 'ALLOWED', 'SOURCE', 'COMMAND'];
  const rows = scripts.map((s) => {
    const allowedLabel =
      s.allowed === false
        ? s.allowedSource === 'explicit'
          ? 'no'
          : 'no (default)'
        : s.allowedSource === 'explicit'
          ? 'yes'
          : 'yes (default)';
    return [
      s.name,
      s.runner || 'npm',
      allowedLabel,
      s.source || 'package.json',
      s.command || s.rawCommand || '-'
    ];
  });

  return buildTable(headers, rows);
}
