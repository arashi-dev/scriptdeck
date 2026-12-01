import { test } from 'bun:test';
import assert from 'node:assert';
import { EventEmitter } from 'node:events';
import {
  countVisualLines,
  createMultiSelectState,
  createSingleSelectState,
  formatCompletedPromptLine,
  handleMultiSelectKey,
  handleSingleSelectKey,
  renderMultiSelectPrompt,
  renderSingleSelectPrompt,
  runMultiSelectPrompt,
  runSingleSelectPrompt,
  shouldUseColor,
  splitKeyTokens,
  stripAnsi,
  truncateVisible
} from '../src/inline-prompts.ts';

class MockTtyInput extends EventEmitter {
  isTTY = true;
  isRaw = false;
  rawCalls: boolean[] = [];
  paused = false;

  setRawMode(flag: boolean): this {
    this.isRaw = flag;
    this.rawCalls.push(flag);
    return this;
  }

  resume(): this {
    this.paused = false;
    return this;
  }

  pause(): this {
    this.paused = true;
    return this;
  }
}

class MockTtyOutput extends EventEmitter {
  isTTY = true;
  columns = 90;
  chunks: string[] = [];

  write(chunk: string): boolean {
    this.chunks.push(chunk);
    return true;
  }

  fullOutput(): string {
    return this.chunks.join('');
  }
}

test('inline-prompts: ANSI width helpers respect NO_COLOR, wrapping, and key token splitting', () => {
  assert.strictEqual(stripAnsi('\x1b[36mhello\x1b[0m'), 'hello');
  assert.strictEqual(shouldUseColor({ isTTY: true }, {}), true);
  assert.strictEqual(shouldUseColor({ isTTY: true }, { NO_COLOR: '1' }), false);
  assert.strictEqual(shouldUseColor({ isTTY: true }, { FORCE_COLOR: '0' }), false);
  assert.strictEqual(shouldUseColor({ isTTY: false }, {}), false);

  assert.strictEqual(countVisualLines('abc\ndef', 80), 2);
  assert.strictEqual(countVisualLines('a'.repeat(45), 20), 3);

  const truncated = truncateVisible('\x1b[32m' + 'x'.repeat(40) + '\x1b[0m', 20);
  assert.ok(stripAnsi(truncated).length <= 20);
  assert.ok(truncated.endsWith('\x1b[0m'));

  assert.deepStrictEqual(splitKeyTokens('\x1b[B \r'), ['\x1b[B', ' ', '\r']);
});

test('inline-prompts: multi-select handles navigation, toggles, read-only show-all, and zero-client state', () => {
  const state = createMultiSelectState({
    stepLabel: 'Step 1 of 3',
    title: 'Which AI coding tools should ScriptDeck configure?',
    description: 'Select tools to configure.',
    items: [
      { id: 'antigravity', label: 'Antigravity', hint: 'IDE plugin, MCP, skills', checked: true },
      { id: 'claude', label: 'Claude Code', hint: 'MCP, skills', checked: true }
    ],
    readOnlyTitle: 'Not detected',
    readOnlyItems: [{ id: 'cursor', label: 'Cursor', hint: 'checked ~/.cursor' }]
  });

  const frameCollapsed = renderMultiSelectPrompt(state, { cols: 100, noColor: true });
  assert.ok(frameCollapsed.includes('Step 1 of 3'));
  assert.ok(frameCollapsed.includes('[x] Antigravity'));
  assert.ok(frameCollapsed.includes('Not detected (1): Cursor'));
  assert.ok(frameCollapsed.includes('[s] show all'));
  assert.ok(!frameCollapsed.includes('checked ~/.cursor'));

  // Toggle show all
  const showRes = handleMultiSelectKey(state, 's');
  assert.strictEqual(showRes.render, true);
  const frameExpanded = renderMultiSelectPrompt(state, { cols: 100, noColor: true });
  assert.ok(frameExpanded.includes('[-] Cursor'));
  assert.ok(frameExpanded.includes('checked ~/.cursor'));
  assert.ok(frameExpanded.includes('[s] hide undetected'));

  // Move down to claude, toggle off, submit
  handleMultiSelectKey(state, '\x1b[B');
  handleMultiSelectKey(state, ' ');
  const submitOne = handleMultiSelectKey(state, '\r');
  assert.deepStrictEqual(submitOne.outcome, { action: 'submit', value: ['antigravity'] });

  // Toggle all/none
  handleMultiSelectKey(state, 'a');
  assert.strictEqual(state.selectedIds.size, 2);
  handleMultiSelectKey(state, 'a');
  assert.strictEqual(state.selectedIds.size, 0);

  // Ctrl+C cancels
  assert.deepStrictEqual(handleMultiSelectKey(state, '\x03').outcome, { action: 'cancel' });

  // Zero-client empty notice renders cleanly
  const emptyState = createMultiSelectState({
    stepLabel: 'Step 1 of 3',
    title: 'Which AI coding tools should ScriptDeck configure?',
    items: [],
    emptyNotice: 'No supported AI tools found. Continuing CLI install.'
  });
  const emptyFrame = renderMultiSelectPrompt(emptyState, { cols: 90, noColor: true });
  assert.ok(emptyFrame.includes('No supported AI tools found.'));
  assert.deepStrictEqual(handleMultiSelectKey(emptyState, '\r').outcome, { action: 'submit', value: [] });
});

test('inline-prompts: single-select handles prefill, arrow/number keys, back navigation, and rendering', () => {
  const state = createSingleSelectState<boolean>({
    stepLabel: 'Step 2 of 3',
    title: 'Default permission when AI agents run scripts',
    description: 'Controls defaults.allowed in ~/.scriptdeck/config.yaml.',
    note: 'Manual runs in the IDE and TUI always work.',
    allowBack: true,
    confirmVerb: 'install',
    initialValue: false,
    options: [
      { value: true, label: 'Allow scripts by default', badge: 'Recommended', description: 'Agents run discovered scripts.' },
      { value: false, label: 'Require explicit allowlist', badge: 'Stricter', description: 'Only allowed scripts run.' }
    ]
  });

  assert.strictEqual(state.cursorIndex, 1);
  const frame = renderSingleSelectPrompt(state, { cols: 100, noColor: true });
  assert.ok(frame.includes('Step 2 of 3'));
  assert.ok(frame.includes('> (*) Require explicit allowlist'));
  assert.ok(frame.includes('Manual runs in the IDE and TUI always work.'));
  assert.ok(frame.includes('[Backspace] back'));

  // Number key jumps to option 1
  handleSingleSelectKey(state, '1');
  assert.strictEqual(state.cursorIndex, 0);

  // Backspace steps back
  assert.deepStrictEqual(handleSingleSelectKey(state, '\x7f').outcome, { action: 'back' });
  assert.deepStrictEqual(handleSingleSelectKey(state, '\x1b[D').outcome, { action: 'back' });
  assert.deepStrictEqual(handleSingleSelectKey(state, '\x1b').outcome, { action: 'back' });

  // Enter submits option 1
  assert.deepStrictEqual(handleSingleSelectKey(state, '\r').outcome, { action: 'submit', value: true });

  const summary = formatCompletedPromptLine('AI tools', 'Antigravity', { noColor: true });
  assert.ok(summary.includes('+  AI tools: Antigravity'));
});

test('inline-prompts: interactive raw-mode runners restore TTY state and emit summary lines', async () => {
  const inStream = new MockTtyInput();
  const outStream = new MockTtyOutput();

  const multiPromise = runMultiSelectPrompt(
    {
      stepLabel: 'Step 1 of 3',
      title: 'Select AI clients',
      items: [
        { id: 'antigravity', label: 'Antigravity', checked: true },
        { id: 'cursor', label: 'Cursor', checked: true }
      ]
    },
    {
      stdin: inStream as unknown as NodeJS.ReadStream,
      stdout: outStream as unknown as NodeJS.WriteStream,
      noColor: true
    }
  );

  // Toggle cursor off and confirm
  inStream.emit('data', Buffer.from('\x1b[B'));
  inStream.emit('data', Buffer.from(' '));
  inStream.emit('data', Buffer.from('\r'));

  const multiOutcome = await multiPromise;
  assert.deepStrictEqual(multiOutcome, { action: 'submit', value: ['antigravity'] });
  assert.deepStrictEqual(inStream.rawCalls, [true, false]);
  assert.strictEqual(inStream.paused, true);
  assert.ok(outStream.fullOutput().includes('\x1b[?25l'));
  assert.ok(outStream.fullOutput().includes('\x1b[?25h'));
  assert.ok(outStream.fullOutput().includes('+  AI tools: Antigravity'));

  const singleIn = new MockTtyInput();
  const singleOut = new MockTtyOutput();
  const singlePromise = runSingleSelectPrompt<boolean>(
    {
      stepLabel: 'Step 2 of 3',
      title: 'Default permission',
      allowBack: true,
      options: [
        { value: true, label: 'Allow by default' },
        { value: false, label: 'Explicit allowlist' }
      ]
    },
    {
      stdin: singleIn as unknown as NodeJS.ReadStream,
      stdout: singleOut as unknown as NodeJS.WriteStream,
      noColor: true
    }
  );
  singleIn.emit('data', Buffer.from('\x7f'));
  const singleOutcome = await singlePromise;
  assert.deepStrictEqual(singleOutcome, { action: 'back' });
  assert.deepStrictEqual(singleIn.rawCalls, [true, false]);
});
