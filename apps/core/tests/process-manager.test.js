import { test } from 'node:test';
import assert from 'node:assert';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';
import { RingBuffer, ProcessManager } from '../src/process-manager.js';
import { normalizeProjectKey } from '../src/favorites-store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const echoFixture = path.join(__dirname, 'fixtures', 'echo.js');
const sleepFixture = path.join(__dirname, 'fixtures', 'sleep.js');
const promptFixture = path.join(__dirname, 'fixtures', 'prompt.js');

test('RingBuffer: appends lines and limits to maxLines', () => {
  const buf = new RingBuffer(3);
  buf.append('line 1');
  buf.append('line 2');
  buf.append('line 3');
  assert.strictEqual(buf.getLineCount(), 3);
  assert.strictEqual(buf.getEntries()[0].text, 'line 1');

  // Push 4th line, line 1 must be evicted
  buf.append('line 4');
  assert.strictEqual(buf.getLineCount(), 3);
  assert.strictEqual(buf.getEntries()[0].text, 'line 2');
  assert.strictEqual(buf.getEntries()[2].text, 'line 4');

  buf.clear();
  assert.strictEqual(buf.getLineCount(), 0);
});

test('ProcessManager: executes scripts concurrently and captures output', async () => {
  const mgr = new ProcessManager();

  const exitPromise1 = new Promise((resolve) => {
    const handler = (name, info) => {
      if (name === 'hello') {
        mgr.off('exit', handler);
        resolve(info);
      }
    };
    mgr.on('exit', handler);
  });

  const exitPromise2 = new Promise((resolve) => {
    const handler = (name, info) => {
      if (name === 'world') {
        mgr.off('exit', handler);
        resolve(info);
      }
    };
    mgr.on('exit', handler);
  });

  mgr.runScript('hello', { name: 'node', command: 'node', runArgs: [echoFixture] });
  mgr.runScript('world', { name: 'node', command: 'node', runArgs: [echoFixture] });

  const [res1, res2] = await Promise.all([exitPromise1, exitPromise2]);

  assert.strictEqual(res1.status, 'success');
  assert.strictEqual(res1.exitCode, 0);
  assert.strictEqual(res2.status, 'success');
  assert.strictEqual(res2.exitCode, 0);

  const logs1 = mgr.getLogs('hello').map(l => l.text).join('');
  assert.ok(logs1.includes('hello'));

  const logs2 = mgr.getLogs('world').map(l => l.text).join('');
  assert.ok(logs2.includes('world'));
});

test('ProcessManager: can terminate a running script', async () => {
  const mgr = new ProcessManager();

  const state = mgr.runScript('sleeper', {
    name: 'node',
    command: 'node',
    runArgs: [sleepFixture]
  });

  assert.strictEqual(state.status, 'running');

  // Wait a brief moment to ensure child spawned
  await new Promise(r => setTimeout(r, 200));

  // Stop script
  const stopped = await mgr.stopScript('sleeper');
  assert.strictEqual(stopped, true);
  assert.strictEqual(mgr.getOrCreateScriptState('sleeper').status, 'stopped');
});

test('ProcessManager: can send stdin input to interactive scripts and emit input events', async () => {
  const mgr = new ProcessManager();
  let receivedInputEvent = null;

  mgr.on('input', (name, evt) => {
    if (name === 'prompter') {
      receivedInputEvent = evt;
    }
  });

  const exitPromise = new Promise((resolve) => {
    mgr.on('exit', (name, info) => {
      if (name === 'prompter') resolve(info);
    });
  });

  const state = mgr.runScript('prompter', {
    name: 'node',
    command: 'node',
    runArgs: [promptFixture]
  });

  assert.strictEqual(state.status, 'running');
  assert.ok(state.stdin, 'child stdin should be attached to state');

  // Wait for child to output READY_FOR_INPUT
  await new Promise((resolve) => {
    const checkLog = () => {
      const logs = mgr.getLogs('prompter').map(l => l.text).join('');
      if (logs.includes('READY_FOR_INPUT')) {
        resolve();
      } else {
        setTimeout(checkLog, 50);
      }
    };
    checkLog();
  });

  // Send 'y' confirmation
  const sent = mgr.sendInput('prompter', 'y');
  assert.strictEqual(sent, true);
  assert.ok(receivedInputEvent, 'should emit input event');
  assert.strictEqual(receivedInputEvent.raw, 'y');

  const exitInfo = await exitPromise;
  assert.strictEqual(exitInfo.status, 'success');
  assert.strictEqual(exitInfo.exitCode, 0);

  const logs = mgr.getLogs('prompter').map(l => l.text).join('');
  assert.ok(logs.includes('ECHO:y'), 'child should have received and echoed stdin');
  assert.ok(logs.includes('CONFIRMED'), 'child should have confirmed and exited 0');
  assert.ok(logs.includes('❯ y'), 'logs buffer should include stdin command echo');
});

test('ProcessManager: rejects sendInput when script is unstarted or stopped', async () => {
  const mgr = new ProcessManager();

  // Test unstarted
  assert.throws(() => {
    mgr.sendInput('nonexistent', 'hello');
  }, /is not running/);

  // Test stopped
  mgr.runScript('sleeper', {
    name: 'node',
    command: 'node',
    runArgs: [sleepFixture]
  });
  await new Promise(r => setTimeout(r, 100));
  await mgr.stopScript('sleeper');

  assert.throws(() => {
    mgr.sendInput('sleeper', 'hello');
  }, /is not running/);
});

test('ProcessManager: prompt hook pipeline detects interactive prompts and sendInput resets state', () => {
  const mgr = new ProcessManager();
  const state = mgr.getOrCreateScriptState('interactive-test', 'my-proj');
  state.status = 'running';

  const statusEvents = [];
  mgr.on('status', (name, info, project) => {
    statusEvents.push({ name, status: info.status, project, prompt: info.prompt });
  });

  // 1. Non-prompt output does not trigger needs_interaction
  const normalMatched = mgr.evaluatePromptHooks('interactive-test', 'Compiling modules... 50%\n', state, 'my-proj');
  assert.strictEqual(normalMatched, false);
  assert.strictEqual(state.status, 'running');

  // 2. Trailing question mark triggers needs_interaction
  const qMatched = mgr.evaluatePromptHooks('interactive-test', 'Do you wish to continue? ', state, 'my-proj');
  assert.strictEqual(qMatched, true);
  assert.strictEqual(state.status, 'needs_interaction');
  assert.strictEqual(statusEvents.length, 1);
  assert.strictEqual(statusEvents[0].status, 'needs_interaction');

  // 3. sendInput resets needs_interaction back to running
  // Mock stdin
  state.childProcess = { stdin: { writable: true, write: () => {} } };
  state.stdin = state.childProcess.stdin;
  mgr.sendInput('interactive-test', 'y', 'my-proj');
  assert.strictEqual(state.status, 'running');
  assert.strictEqual(statusEvents.length, 2);
  assert.strictEqual(statusEvents[1].status, 'running');

  // 4. Test other standard patterns: [y/N], (y/n), password:
  state.status = 'running';
  assert.strictEqual(mgr.evaluatePromptHooks('interactive-test', 'Overwrite target file? [y/N]', state, 'my-proj'), true);
  assert.strictEqual(state.status, 'needs_interaction');

  state.status = 'running';
  assert.strictEqual(mgr.evaluatePromptHooks('interactive-test', 'Enter database password: ', state, 'my-proj'), true);
  assert.strictEqual(state.status, 'needs_interaction');

  state.status = 'running';
  assert.strictEqual(mgr.evaluatePromptHooks('interactive-test', 'Are you sure (y/n)?', state, 'my-proj'), true);
  assert.strictEqual(state.status, 'needs_interaction');

  // 5. Custom hook matcher
  mgr.addPromptHook(/Press any key to continue\.\.\./i);
  state.status = 'running';
  assert.strictEqual(mgr.evaluatePromptHooks('interactive-test', 'Press any key to continue...', state, 'my-proj'), true);
  assert.strictEqual(state.status, 'needs_interaction');
});

test('ProcessManager: filters getAllScriptStatuses cleanly across multiple projects and directory aliases', () => {
  const mgr = new ProcessManager();
  const s1 = mgr.getOrCreateScriptState('dev', 'alpha-app', 'E:/projects/alpha-app', true);
  s1.status = 'running';
  s1.pid = 111;

  const s2 = mgr.getOrCreateScriptState('dev', 'beta-app', 'E:/projects/beta-app', true);
  s2.status = 'failed';
  s2.pid = 222;

  const alphaByLabel = mgr.getAllScriptStatuses('alpha-app');
  assert.strictEqual(Object.keys(alphaByLabel).length, 1);
  assert.strictEqual(alphaByLabel.dev.pid, 111);

  const alphaByPath = mgr.getAllScriptStatuses('e:\\projects\\alpha-app', 'e:\\projects\\alpha-app', true);
  assert.strictEqual(Object.keys(alphaByPath).length, 1);
  assert.strictEqual(alphaByPath.dev.status, 'running');
  assert.strictEqual(alphaByPath.dev.pid, 111);

  const betaByPath = mgr.getAllScriptStatuses('e:\\projects\\beta-app', 'e:\\projects\\beta-app', true);
  assert.strictEqual(betaByPath.dev.status, 'failed');
});

test('ProcessManager: spawns child processes with canonical cwd when given lowercase Windows paths', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cwd-case-'));
  const mixedDir = path.join(tmpRoot, 'MixedCwdProject');
  const printCwdScript = path.join(tmpRoot, 'print-cwd.mjs');
  fs.mkdirSync(mixedDir);
  fs.writeFileSync(printCwdScript, 'console.log("CWD:" + process.cwd());\n');

  const isCaseInsensitiveOs = process.platform === 'win32' || process.platform === 'darwin';
  const expectedCwd = isCaseInsensitiveOs
    ? fs.realpathSync.native(mixedDir)
    : path.normalize(mixedDir);
  const inputDir = isCaseInsensitiveOs ? expectedCwd.toLowerCase() : expectedCwd;
  const stripTerminalNoise = (s) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '').replace(/\r/g, '');

  try {
    const mgr = new ProcessManager(inputDir);
    assert.strictEqual(mgr.workspaceDir, expectedCwd);

    const runAndCaptureCwd = (scriptName, customCwd, usePty) => new Promise((resolve, reject) => {
      const handler = (name, info) => {
        if (name === scriptName) {
          mgr.off('exit', handler);
          const rawOut = mgr.getLogs(scriptName, inputDir, expectedCwd, true).map(l => l.text).join('');
          if (info.exitCode !== 0) {
            reject(new Error(`Script ${scriptName} exited with code ${info.exitCode}:\n${rawOut}`));
            return;
          }
          resolve(stripTerminalNoise(rawOut));
        }
      };
      mgr.on('exit', handler);
      mgr.runScript(
        scriptName,
        { name: 'node', command: 'node', runArgs: [printCwdScript] },
        customCwd,
        inputDir,
        { authoritativeDir: true, usePty }
      );
    });

    const spawnOutput = await runAndCaptureCwd('cwd-spawn', inputDir, false);
    assert.ok(spawnOutput.includes(`CWD:${expectedCwd}`), `Expected canonical cwd "${expectedCwd}" in spawn output:\n${spawnOutput}`);

    const defaultOutput = await runAndCaptureCwd('cwd-default', null, false);
    assert.ok(defaultOutput.includes(`CWD:${expectedCwd}`), `Expected canonical default cwd "${expectedCwd}" in output:\n${defaultOutput}`);

    if (process.platform === 'win32') {
      const ptyOutput = await runAndCaptureCwd('cwd-pty', inputDir, true);
      assert.ok(ptyOutput.includes(`CWD:${expectedCwd}`), `Expected canonical cwd "${expectedCwd}" in PTY output:\n${ptyOutput}`);
    }

    const state = mgr.findScriptState('cwd-spawn', inputDir, expectedCwd, true);
    assert.ok(state);
    assert.strictEqual(state.projectDir, normalizeProjectKey(expectedCwd));
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    } catch {}
  }
});

test('ProcessManager: resetStatus clears non-running state to idle while preserving logs', async () => {
  const mgr = new ProcessManager();
  const state = mgr.getOrCreateScriptState('broken', 'proj-a');
  state.status = 'failed';
  state.exitCode = 1;
  state.durationMs = 1234;
  state.lastPrompt = 'Continue?';
  state.logBuffer.append('error line\n', 'stderr');

  const statusEvents = [];
  mgr.on('status', (name, info, proj) => statusEvents.push({ name, info, proj }));

  const resetOk = mgr.resetStatus('broken', 'proj-a');
  assert.strictEqual(resetOk, true);
  assert.strictEqual(state.status, 'idle');
  assert.strictEqual(state.exitCode, null);
  assert.strictEqual(state.lastPrompt, null);
  assert.strictEqual(state.logBuffer.getLineCount(), 1);
  assert.strictEqual(statusEvents.length, 1);
  assert.strictEqual(statusEvents[0].info.status, 'idle');

  // Active running process cannot be reset while child exists
  const runningState = mgr.getOrCreateScriptState('live', 'proj-a');
  runningState.status = 'running';
  runningState.childProcess = { pid: 999 };
  assert.strictEqual(mgr.resetStatus('live', 'proj-a'), false);
  assert.strictEqual(runningState.status, 'running');
});

test('ProcessManager: restartScript stops active process and launches new run', async () => {
  const mgr = new ProcessManager();
  mgr.runScript('sleeper-restart', {
    name: 'node',
    command: 'node',
    runArgs: [sleepFixture]
  }, null, 'proj-r', { usePty: false });

  await new Promise(r => setTimeout(r, 120));
  const firstPid = mgr.findScriptState('sleeper-restart', 'proj-r').pid;
  assert.ok(firstPid);

  const restarted = await mgr.restartScript('sleeper-restart', {
    name: 'node',
    command: 'node',
    runArgs: [echoFixture]
  }, null, 'proj-r', { usePty: false });

  assert.strictEqual(restarted.status, 'running');
  assert.notStrictEqual(restarted.pid, firstPid);

  await new Promise(r => setTimeout(r, 300));
  assert.strictEqual(mgr.findScriptState('sleeper-restart', 'proj-r').status, 'success');
});

test('ProcessManager: stopAll supports project-scoped termination', async () => {
  const mgr = new ProcessManager();
  mgr.runScript('s1', { name: 'node', command: 'node', runArgs: [sleepFixture] }, null, 'proj-1', { usePty: false });
  mgr.runScript('s2', { name: 'node', command: 'node', runArgs: [sleepFixture] }, null, 'proj-2', { usePty: false });

  await new Promise(r => setTimeout(r, 150));

  const stoppedProj1 = await mgr.stopAll('proj-1');
  assert.deepStrictEqual(stoppedProj1, ['s1']);
  assert.strictEqual(mgr.findScriptState('s1', 'proj-1').status, 'stopped');
  assert.strictEqual(mgr.findScriptState('s2', 'proj-2').status, 'running');

  await mgr.stopAll();
  assert.strictEqual(mgr.findScriptState('s2', 'proj-2').status, 'stopped');
});

test('ProcessManager: applies policy env, cwd, pty, and base args with allow_args enforcement', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-policy-test-'));
  const subDir = path.join(tmpRoot, 'sub');
  const scriptFile = path.join(tmpRoot, 'inspect.mjs');
  fs.mkdirSync(subDir, { recursive: true });
  fs.writeFileSync(
    scriptFile,
    'console.log(JSON.stringify({ cwd: process.cwd(), val: process.env.SD_TEST_ENV, argv: process.argv.slice(2) }));\n',
    'utf8'
  );

  try {
    const mgr = new ProcessManager(tmpRoot);
    const out = await new Promise((resolve) => {
      mgr.on('exit', (name) => {
        if (name === 'inspect') {
          resolve(mgr.getLogs('inspect', tmpRoot, tmpRoot, true).map((l) => l.text).join(''));
        }
      });
      mgr.runScript(
        'inspect',
        { name: 'node', command: 'node', runArgs: [scriptFile] },
        tmpRoot,
        tmpRoot,
        {
          authoritativeDir: true,
          args: ['--blocked-extra'],
          policy: {
            pty: false,
            cwd: 'sub',
            env: { SD_TEST_ENV: 'from-policy' },
            args: ['--base-flag'],
            allow_args: false
          }
        }
      );
    });

    assert.ok(out.includes(path.basename(subDir)), `Expected sub cwd in output:\n${out}`);
    assert.ok(out.includes('from-policy'), `Expected policy env in output:\n${out}`);
    assert.ok(out.includes('--base-flag'), `Expected base arg in output:\n${out}`);
    assert.ok(!out.includes('--blocked-extra'), `Did not expect blocked extra arg in output:\n${out}`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
