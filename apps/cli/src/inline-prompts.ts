import fs from 'node:fs';
import tty from 'node:tty';

const ANSI_SGR_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[a-zA-Z]`, 'g');
const LEADING_ANSI_SGR_RE = new RegExp(`^${String.fromCharCode(27)}\\[[0-9;]*[a-zA-Z]`);
const KEY_TOKEN_RE = new RegExp(`${String.fromCharCode(27)}(?:\\[[0-9;]*[A-Za-z~]|O[A-Za-z])?|[\\s\\S]`, 'g');

export type PromptStepOutcome<T> =
  | { action: 'submit'; value: T }
  | { action: 'back' }
  | { action: 'cancel' };

export interface MultiSelectOption {
  id: string;
  label: string;
  hint?: string | undefined;
  badge?: string | undefined;
  checked?: boolean | undefined;
}

export interface ReadOnlyPromptItem {
  id: string;
  label: string;
  hint?: string | undefined;
}

export interface MultiSelectState {
  stepLabel?: string | undefined;
  title: string;
  description?: string | undefined;
  items: MultiSelectOption[];
  selectedIds: Set<string>;
  cursorIndex: number;
  readOnlyTitle?: string | undefined;
  readOnlyItems: ReadOnlyPromptItem[];
  showReadOnly: boolean;
  allowBack: boolean;
  emptyNotice?: string | undefined;
  confirmVerb: string;
}

export interface SingleSelectOption<T> {
  value: T;
  label: string;
  badge?: string | undefined;
  description?: string | undefined;
}

export interface SingleSelectState<T> {
  stepLabel?: string | undefined;
  title: string;
  description?: string | undefined;
  note?: string | undefined;
  options: SingleSelectOption<T>[];
  cursorIndex: number;
  allowBack: boolean;
  confirmVerb: string;
}

export interface PromptRenderOptions {
  cols?: number | undefined;
  noColor?: boolean | undefined;
}

export interface PromptIOOptions {
  stdin?: NodeJS.ReadStream | undefined;
  stdout?: NodeJS.WriteStream | undefined;
  noColor?: boolean | undefined;
  env?: Record<string, string | undefined> | undefined;
  platform?: NodeJS.Platform | undefined;
}

export interface MultiSelectPromptConfig {
  stepLabel?: string | undefined;
  title: string;
  description?: string | undefined;
  items: MultiSelectOption[];
  initialSelectedIds?: Iterable<string> | undefined;
  readOnlyTitle?: string | undefined;
  readOnlyItems?: ReadOnlyPromptItem[] | undefined;
  showReadOnlyInitially?: boolean | undefined;
  allowBack?: boolean | undefined;
  emptyNotice?: string | undefined;
  confirmVerb?: string | undefined;
}

export interface SingleSelectPromptConfig<T> {
  stepLabel?: string | undefined;
  title: string;
  description?: string | undefined;
  note?: string | undefined;
  options: SingleSelectOption<T>[];
  initialValue?: T | undefined;
  allowBack?: boolean | undefined;
  confirmVerb?: string | undefined;
}

export class PromptCancelledError extends Error {
  constructor(message = 'Setup cancelled by user.') {
    super(message);
    this.name = 'PromptCancelledError';
  }
}

export function stripAnsi(text: string): string {
  return String(text || '').replace(ANSI_SGR_RE, '');
}

export function shouldUseColor(
  outStream?: { isTTY?: boolean } | null,
  env: Record<string, string | undefined> = process.env,
  explicitNoColor = false
): boolean {
  if (explicitNoColor) return false;
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false;
  if (env.FORCE_COLOR === '0') return false;
  return Boolean(outStream?.isTTY);
}

export function truncateVisible(text: string, maxCols: number): string {
  const limit = Math.max(12, maxCols);
  if (stripAnsi(text).length <= limit) return text;

  let visible = 0;
  let out = '';
  let i = 0;
  let hadAnsi = false;
  const esc = String.fromCharCode(27);

  while (i < text.length) {
    if (text[i] === esc && text[i + 1] === '[') {
      const match = text.slice(i).match(LEADING_ANSI_SGR_RE);
      if (match) {
        out += match[0];
        i += match[0].length;
        hadAnsi = true;
        continue;
      }
    }
    if (visible >= limit - 3) {
      out += '...';
      break;
    }
    out += text[i] ?? '';
    visible++;
    i++;
  }

  return hadAnsi ? `${out}\x1b[0m` : out;
}

export function countVisualLines(text: string, cols = 100): number {
  const safeCols = Math.max(20, cols);
  const rawLines = String(text || '').split('\n');
  let total = 0;
  for (const line of rawLines) {
    const visibleLen = stripAnsi(line).length;
    total += visibleLen === 0 ? 1 : Math.ceil(visibleLen / safeCols);
  }
  return Math.max(1, total);
}

export function splitKeyTokens(raw: string): string[] {
  return raw.match(KEY_TOKEN_RE) ?? [];
}

function paint(code: string, text: string, noColor: boolean): string {
  return noColor ? text : `${code}${text}\x1b[0m`;
}

function wrapText(text: string, maxLen: number): string[] {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const limit = Math.max(24, maxLen);
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= limit) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function createMultiSelectState(config: MultiSelectPromptConfig): MultiSelectState {
  const items = config.items || [];
  const validIds = new Set(items.map((item) => item.id));
  const selectedIds = new Set<string>();

  if (config.initialSelectedIds !== undefined) {
    for (const id of config.initialSelectedIds) {
      if (validIds.has(id)) selectedIds.add(id);
    }
  } else {
    for (const item of items) {
      if (item.checked !== false) selectedIds.add(item.id);
    }
  }

  return {
    stepLabel: config.stepLabel,
    title: config.title,
    description: config.description,
    items,
    selectedIds,
    cursorIndex: 0,
    readOnlyTitle: config.readOnlyTitle || 'Not detected',
    readOnlyItems: config.readOnlyItems || [],
    showReadOnly: Boolean(config.showReadOnlyInitially),
    allowBack: Boolean(config.allowBack),
    emptyNotice: config.emptyNotice,
    confirmVerb: config.confirmVerb || 'continue'
  };
}

export function handleMultiSelectKey(
  state: MultiSelectState,
  keyStr: string
): { render?: boolean; outcome?: PromptStepOutcome<string[]> } {
  if (keyStr === '\x03') {
    return { outcome: { action: 'cancel' } };
  }

  if (keyStr === '\r' || keyStr === '\n') {
    const ordered = state.items.filter((item) => state.selectedIds.has(item.id)).map((item) => item.id);
    return { outcome: { action: 'submit', value: ordered } };
  }

  if (state.allowBack && (keyStr === '\x7f' || keyStr === '\b' || keyStr === '\x1b[D' || keyStr === '\x1b')) {
    return { outcome: { action: 'back' } };
  }

  if ((keyStr === 's' || keyStr === 'S') && state.readOnlyItems.length > 0) {
    state.showReadOnly = !state.showReadOnly;
    return { render: true };
  }

  if (state.items.length === 0) {
    return { render: false };
  }

  if (keyStr === '\x1b[A' || keyStr === 'k' || keyStr === 'K') {
    state.cursorIndex = (state.cursorIndex - 1 + state.items.length) % state.items.length;
    return { render: true };
  }

  if (keyStr === '\x1b[B' || keyStr === 'j' || keyStr === 'J') {
    state.cursorIndex = (state.cursorIndex + 1) % state.items.length;
    return { render: true };
  }

  if (keyStr === ' ') {
    const current = state.items[state.cursorIndex];
    if (current) {
      if (state.selectedIds.has(current.id)) state.selectedIds.delete(current.id);
      else state.selectedIds.add(current.id);
    }
    return { render: true };
  }

  if (keyStr === 'a' || keyStr === 'A') {
    const allSelected = state.items.every((item) => state.selectedIds.has(item.id));
    state.selectedIds.clear();
    if (!allSelected) {
      for (const item of state.items) state.selectedIds.add(item.id);
    }
    return { render: true };
  }

  return { render: false };
}

export function renderMultiSelectPrompt(
  state: MultiSelectState,
  { cols = 100, noColor = false }: PromptRenderOptions = {}
): string {
  const maxWidth = Math.max(40, cols - 1);
  const lines: string[] = [];
  const bar = paint('\x1b[90m', '|', noColor);
  const bullet = paint('\x1b[36m', 'o', noColor);
  const stepPrefix = state.stepLabel ? `${paint('\x1b[36m', state.stepLabel, noColor)}  ` : '';

  lines.push(truncateVisible(`  ${bullet}  ${stepPrefix}${paint('\x1b[1m', state.title, noColor)}`, maxWidth));

  if (state.description) {
    for (const dLine of wrapText(state.description, maxWidth - 6)) {
      lines.push(truncateVisible(`  ${bar}  ${paint('\x1b[90m', dLine, noColor)}`, maxWidth));
    }
  }

  lines.push(`  ${bar}`);

  if (state.items.length === 0) {
    const msg =
      state.emptyNotice ||
      'No supported AI coding tools were detected on this machine.';
    for (const eLine of wrapText(msg, maxWidth - 6)) {
      lines.push(truncateVisible(`  ${bar}  ${paint('\x1b[33m', eLine, noColor)}`, maxWidth));
    }
  } else {
    const maxLabelLen = state.items.reduce((max, item) => Math.max(max, item.label.length), 0);
    const labelCol = Math.min(22, Math.max(12, maxLabelLen + 2));

    state.items.forEach((item, idx) => {
      const focused = idx === state.cursorIndex;
      const checked = state.selectedIds.has(item.id);
      const pointer = focused ? paint('\x1b[36m', '>', noColor) : ' ';
      const box = checked ? paint('\x1b[32m', '[x]', noColor) : paint('\x1b[90m', '[ ]', noColor);
      const labelPad = item.label.padEnd(labelCol);
      const styledLabel = focused ? paint('\x1b[1m', labelPad, noColor) : labelPad;
      const badge = item.badge ? ` ${paint('\x1b[33m', item.badge, noColor)}` : '';
      const hint = item.hint ? `  ${paint('\x1b[90m', item.hint, noColor)}` : '';
      lines.push(truncateVisible(`  ${bar}  ${pointer} ${box} ${styledLabel}${badge}${hint}`, maxWidth));
    });
  }

  if (state.readOnlyItems.length > 0) {
    lines.push(`  ${bar}`);
    if (!state.showReadOnly) {
      const names = state.readOnlyItems.map((item) => item.label).join(', ');
      const toggleHint = paint('\x1b[36m', '[s] show all', noColor);
      lines.push(
        truncateVisible(
          `  ${bar}  ${paint('\x1b[90m', `${state.readOnlyTitle} (${state.readOnlyItems.length}): ${names}`, noColor)}  ${toggleHint}`,
          maxWidth
        )
      );
    } else {
      lines.push(
        truncateVisible(
          `  ${bar}  ${paint('\x1b[90m', `${state.readOnlyTitle} (${state.readOnlyItems.length}, read-only - missing dirs are not created):`, noColor)}`,
          maxWidth
        )
      );
      const maxRoLabel = state.readOnlyItems.reduce((max, item) => Math.max(max, item.label.length), 0);
      const roCol = Math.min(22, Math.max(12, maxRoLabel + 2));
      for (const item of state.readOnlyItems) {
        const labelPad = item.label.padEnd(roCol);
        const hint = item.hint ? `  ${item.hint}` : '';
        lines.push(
          truncateVisible(
            `  ${bar}      ${paint('\x1b[90m', `[-] ${labelPad}${hint}`, noColor)}`,
            maxWidth
          )
        );
      }
    }
  }

  lines.push(`  ${bar}`);

  const hints: string[] = [];
  if (state.items.length > 0) {
    hints.push('[Up/Down] move', '[Space] toggle', '[a] all/none');
  }
  if (state.readOnlyItems.length > 0) {
    hints.push(state.showReadOnly ? '[s] hide undetected' : '[s] show all');
  }
  hints.push(`[Enter] ${state.confirmVerb}`);
  if (state.allowBack) {
    hints.push('[Backspace] back');
  }
  lines.push(truncateVisible(`  ${bar}  ${paint('\x1b[36m', hints.join('  '), noColor)}`, maxWidth));

  return lines.join('\n');
}

export function createSingleSelectState<T>(config: SingleSelectPromptConfig<T>): SingleSelectState<T> {
  const options = config.options || [];
  let cursorIndex = 0;
  if (config.initialValue !== undefined) {
    const idx = options.findIndex((opt) => opt.value === config.initialValue);
    if (idx >= 0) cursorIndex = idx;
  }

  return {
    stepLabel: config.stepLabel,
    title: config.title,
    description: config.description,
    note: config.note,
    options,
    cursorIndex,
    allowBack: Boolean(config.allowBack),
    confirmVerb: config.confirmVerb || 'continue'
  };
}

export function handleSingleSelectKey<T>(
  state: SingleSelectState<T>,
  keyStr: string
): { render?: boolean; outcome?: PromptStepOutcome<T> } {
  if (keyStr === '\x03') {
    return { outcome: { action: 'cancel' } };
  }

  if (state.allowBack && (keyStr === '\x7f' || keyStr === '\b' || keyStr === '\x1b[D' || keyStr === '\x1b')) {
    return { outcome: { action: 'back' } };
  }

  if (state.options.length === 0) {
    return { render: false };
  }

  if (keyStr === '\r' || keyStr === '\n' || keyStr === ' ') {
    const selected = state.options[state.cursorIndex];
    if (selected) {
      return { outcome: { action: 'submit', value: selected.value } };
    }
    return { render: false };
  }

  if (keyStr === '\x1b[A' || keyStr === 'k' || keyStr === 'K') {
    state.cursorIndex = (state.cursorIndex - 1 + state.options.length) % state.options.length;
    return { render: true };
  }

  if (keyStr === '\x1b[B' || keyStr === 'j' || keyStr === 'J') {
    state.cursorIndex = (state.cursorIndex + 1) % state.options.length;
    return { render: true };
  }

  if (keyStr >= '1' && keyStr <= '9') {
    const idx = Number.parseInt(keyStr, 10) - 1;
    if (idx >= 0 && idx < state.options.length) {
      state.cursorIndex = idx;
      return { render: true };
    }
  }

  return { render: false };
}

export function renderSingleSelectPrompt<T>(
  state: SingleSelectState<T>,
  { cols = 100, noColor = false }: PromptRenderOptions = {}
): string {
  const maxWidth = Math.max(40, cols - 1);
  const lines: string[] = [];
  const bar = paint('\x1b[90m', '|', noColor);
  const bullet = paint('\x1b[36m', 'o', noColor);
  const stepPrefix = state.stepLabel ? `${paint('\x1b[36m', state.stepLabel, noColor)}  ` : '';

  lines.push(truncateVisible(`  ${bullet}  ${stepPrefix}${paint('\x1b[1m', state.title, noColor)}`, maxWidth));

  if (state.description) {
    for (const dLine of wrapText(state.description, maxWidth - 6)) {
      lines.push(truncateVisible(`  ${bar}  ${paint('\x1b[90m', dLine, noColor)}`, maxWidth));
    }
  }

  lines.push(`  ${bar}`);

  state.options.forEach((opt, idx) => {
    const focused = idx === state.cursorIndex;
    const pointer = focused ? paint('\x1b[36m', '>', noColor) : ' ';
    const radio = focused ? paint('\x1b[32m', '(*)', noColor) : paint('\x1b[90m', '( )', noColor);
    const label = focused ? paint('\x1b[1m', opt.label, noColor) : opt.label;
    const badge = opt.badge ? `  ${paint('\x1b[36m', `(${opt.badge})`, noColor)}` : '';
    lines.push(truncateVisible(`  ${bar}  ${pointer} ${radio} ${label}${badge}`, maxWidth));

    if (opt.description) {
      for (const optLine of wrapText(opt.description, maxWidth - 11)) {
        lines.push(truncateVisible(`  ${bar}        ${paint('\x1b[90m', optLine, noColor)}`, maxWidth));
      }
    }
  });

  if (state.note) {
    lines.push(`  ${bar}`);
    for (const nLine of wrapText(state.note, maxWidth - 6)) {
      lines.push(truncateVisible(`  ${bar}  ${paint('\x1b[33m', nLine, noColor)}`, maxWidth));
    }
  }

  lines.push(`  ${bar}`);

  const hints = ['[Up/Down] choose', `[Enter] ${state.confirmVerb}`];
  if (state.allowBack) {
    hints.push('[Backspace] back');
  }
  lines.push(truncateVisible(`  ${bar}  ${paint('\x1b[36m', hints.join('  '), noColor)}`, maxWidth));

  return lines.join('\n');
}

export function formatCompletedPromptLine(
  label: string,
  summary: string,
  { cols = 100, noColor = false }: PromptRenderOptions = {}
): string {
  const maxWidth = Math.max(40, cols - 1);
  const okMark = paint('\x1b[32m', '+', noColor);
  const bar = paint('\x1b[90m', '|', noColor);
  const titleText = paint('\x1b[1m', `${label}:`, noColor);
  const summaryText = paint('\x1b[36m', summary, noColor);
  return `${truncateVisible(`  ${okMark}  ${titleText} ${summaryText}`, maxWidth)}\n  ${bar}\n`;
}

export interface TtyInputResolution {
  stream: NodeJS.ReadStream;
  cleanup: () => void;
}

export function resolveInteractiveInputStream(
  inStream: NodeJS.ReadStream = process.stdin,
  outStream: NodeJS.WriteStream = process.stdout,
  platform: NodeJS.Platform = process.platform
): TtyInputResolution | null {
  if (inStream.isTTY && outStream.isTTY) {
    return {
      stream: inStream,
      cleanup: () => {}
    };
  }

  if (platform !== 'win32' && !inStream.isTTY && outStream.isTTY) {
    let fd: number | null = null;
    try {
      fd = fs.openSync('/dev/tty', 'r');
      const ttyStream = new tty.ReadStream(fd);
      return {
        stream: ttyStream as unknown as NodeJS.ReadStream,
        cleanup: () => {
          try { ttyStream.destroy(); } catch {}
          if (fd !== null) {
            try { fs.closeSync(fd); } catch {}
          }
        }
      };
    } catch {
      if (fd !== null) {
        try { fs.closeSync(fd); } catch {}
      }
      return null;
    }
  }

  return null;
}

async function runInlinePromptLoop<S, R>(
  state: S,
  renderFn: (s: S, opts: PromptRenderOptions) => string,
  keyFn: (s: S, keyStr: string) => { render?: boolean; outcome?: PromptStepOutcome<R> },
  summaryFn: (val: R) => { label: string; summary: string },
  io: PromptIOOptions = {}
): Promise<PromptStepOutcome<R>> {
  const outStream = io.stdout || process.stdout;
  const resolvedInput = resolveInteractiveInputStream(io.stdin || process.stdin, outStream, io.platform);
  if (!resolvedInput) {
    throw new Error('Interactive terminal input is not available.');
  }

  const inStream = resolvedInput.stream;
  const noColor = !shouldUseColor(outStream, io.env, Boolean(io.noColor));
  let renderedRows = 0;

  const getCols = () => Math.max(40, outStream.columns || 100);

  const clearPreviousFrame = () => {
    if (renderedRows <= 0) return;
    const up = renderedRows - 1;
    outStream.write(up > 0 ? `\r\x1b[${up}A\x1b[0J` : '\r\x1b[0J');
  };

  const draw = () => {
    const cols = getCols();
    const frame = renderFn(state, { cols, noColor });
    clearPreviousFrame();
    outStream.write(frame);
    renderedRows = countVisualLines(frame, cols);
  };

  const wasRaw = Boolean((inStream as { isRaw?: boolean }).isRaw);
  outStream.write('\x1b[?25l');
  if (inStream.isTTY && typeof inStream.setRawMode === 'function') {
    inStream.setRawMode(true);
  }
  inStream.resume();
  draw();

  return await new Promise<PromptStepOutcome<R>>((resolve) => {
    const onResize = () => draw();

    const finish = (outcome: PromptStepOutcome<R>) => {
      inStream.off('data', onData);
      if (typeof outStream.off === 'function') {
        outStream.off('resize', onResize);
      }
      if (inStream.isTTY && typeof inStream.setRawMode === 'function') {
        try { inStream.setRawMode(wasRaw); } catch {}
      }
      if (typeof inStream.pause === 'function') {
        try { inStream.pause(); } catch {}
      }
      clearPreviousFrame();
      if (outcome.action === 'submit') {
        const { label, summary } = summaryFn(outcome.value);
        outStream.write(formatCompletedPromptLine(label, summary, { cols: getCols(), noColor }));
      } else if (outcome.action === 'cancel') {
        outStream.write(`${paint('\x1b[33m', '  x  Setup cancelled.', noColor)}\n`);
      }
      outStream.write('\x1b[?25h');
      resolvedInput.cleanup();
      resolve(outcome);
    };

    const onData = (chunk: Buffer | string) => {
      const tokens = splitKeyTokens(chunk.toString());
      let shouldRender = false;
      for (const tok of tokens) {
        const res = keyFn(state, tok);
        if (res.outcome) {
          finish(res.outcome);
          return;
        }
        if (res.render) shouldRender = true;
      }
      if (shouldRender) {
        draw();
      }
    };

    inStream.on('data', onData);
    if (typeof outStream.on === 'function') {
      outStream.on('resize', onResize);
    }
  });
}

export async function runMultiSelectPrompt(
  config: MultiSelectPromptConfig,
  io: PromptIOOptions = {}
): Promise<PromptStepOutcome<string[]>> {
  const state = createMultiSelectState(config);
  const labelMap = new Map(state.items.map((item) => [item.id, item.label]));
  return await runInlinePromptLoop(
    state,
    renderMultiSelectPrompt,
    handleMultiSelectKey,
    (selectedIds) => {
      const summary =
        state.items.length === 0
          ? 'none detected (CLI & runtime only)'
          : selectedIds.length === 0
            ? 'none selected'
            : selectedIds.map((id) => labelMap.get(id) || id).join(', ');
      return { label: 'AI tools', summary };
    },
    io
  );
}

export async function runSingleSelectPrompt<T>(
  config: SingleSelectPromptConfig<T>,
  io: PromptIOOptions = {}
): Promise<PromptStepOutcome<T>> {
  const state = createSingleSelectState(config);
  const labelMap = new Map(state.options.map((opt) => [opt.value, opt.label]));
  return await runInlinePromptLoop(
    state,
    renderSingleSelectPrompt,
    handleSingleSelectKey,
    (value) => ({
      label: config.title,
      summary: labelMap.get(value) || String(value)
    }),
    io
  );
}
