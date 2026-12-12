import { test } from 'bun:test';
import assert from 'node:assert';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { RingBuffer, ProcessManager, type ScriptProcessState } from '../src/process-manager.ts';
import { normalizeProjectKey } from '../src/favorites-store.ts';
import { isPtyBackendAvailable } from '../src/pty-backend.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const echoFixture = path.join(__dirname, 'fixtures', 'echo.ts');
const sleepFixture = path.join(__dirname, 'fixtures', 'sleep.ts');
const promptFixture = path.join(__dirname, 'fixtures', 'prompt.ts');

test('RingBuffer: appends lines and limits to maxLines', () => {
  const buf = new RingBuffer(3);
  buf.append('line 1');
  buf.append('line 2');
  buf.append('line 3');
  assert.strictEqual(buf.getLineCount(), 3);
  assert.strictEqual(buf.getEntries()[0]?.text, 'line 1');

  // Push 4th line, line 1 must be evicted
  buf.append('line 4');
  assert.strictEqual(buf.getLineCount(), 3);
  assert.strictEqual(buf.getEntries()[0]?.text, 'line 2');
  assert.strictEqual(buf.getEntries()[2]?.text, 'line 4');

  buf.clear();
  assert.strictEqual(buf.getLineCount(), 0);
});

test('ProcessManager: executes scripts concurrently and captures output', async () => {
  const mgr = new ProcessManager();

  const exitPromise1 = new Promise<{ status: string | null; exitCode: number | null }>((resolve) => {
    const handler = (name: string, info: { status: string | null; exitCode: number | null }) => {
      if (name === 'hello') {
        mgr.off('exit', handler);
        resolve(info);
      }
    };
    mgr.on('exit', handler);
  });

  const exitPromise2 = new Promise<{ status: string | null; exitCode: number | null }>((resolve) => {
    const handler = (name: string, info: { status: string | null; exitCode: number | null }) => {
      if (name === 'world') {
        mgr.off('exit', handler);
        resolve(info);
      }
    };
    mgr.on('exit', handler);
  });

  mgr.runScript('hello', { name: 'bun', command: 'bun', runArgs: [echoFixture] });
  mgr.runScript('world', { name: 'bun', command: 'bun', runArgs: [echoFixture] });

  const [res1, res2] = await Promise.all([exitPromise1, exitPromise2]);

  assert.strictEqual(res1.status, 'success');
  assert.strictEqual(res1.exitCode, 0);
  assert.strictEqual(res2.status, 'success');
  assert.strictEqual(res2.exitCode, 0);

  const logs1 = mgr.getLogs('hello').map((l) => l.text).join('');
  assert.ok(logs1.includes('hello'));

  const logs2 = mgr.getLogs('world').map((l) => l.text).join('');
  assert.ok(logs2.includes('world'));
});

test('ProcessManager: can terminate a running script', async () => {
  const mgr = new ProcessManager();

  const state = mgr.runScript('sleeper', {
    name: 'bun',
    command: 'bun',
    runArgs: [sleepFixture]
  });

  assert.strictEqual(state.status, 'running');

  // Wait a brief moment to ensure child spawned
  await new Promise((r) => setTimeout(r, 200));

  // Stop script
  const stopped = await mgr.stopScript('sleeper');
  assert.strictEqual(stopped, true);
  assert.strictEqual(mgr.getOrCreateScriptState('sleeper').status, 'stopped');
});

test('ProcessManager: can send stdin input to interactive scripts and emit input events', async () => {
  const mgr = new ProcessManager();
  let receivedInputEvent: { raw: string } | null = null;

  mgr.on('input', (name: string, evt: { raw: string }) => {
    if (name === 'prompter') {
      receivedInputEvent = evt;
    }
  });

  const exitPromise = new Promise<{ status: string | null; exitCode: number | null }>((resolve) => {
    mgr.on('exit', (name: string, info: { status: string | null; exitCode: number | null }) => {
      if (name === 'prompter') resolve(info);
    });
  });

  const state = mgr.runScript('prompter', {
    name: 'bun',
    command: 'bun',
    runArgs: [promptFixture]
  });

  assert.strictEqual(state.status, 'running');
  assert.ok(state.stdin, 'child stdin should be attached to state');

  if (state.isPty) {
    assert.strictEqual(mgr.resizePty('prompter', 100, 32), true);
  }

  // Wait for child to output READY_FOR_INPUT
  await new Promise<void>((resolve) => {
    const checkLog = () => {
      const logs = mgr.getLogs('prompter').map((l) => l.text).join('');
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
  const inputEvt = receivedInputEvent as { raw: string } | null;
  assert.ok(inputEvt, 'should emit input event');
  assert.strictEqual(inputEvt.raw, 'y');

  const exitInfo = await exitPromise;
  assert.strictEqual(exitInfo.status, 'success');
  assert.strictEqual(exitInfo.exitCode, 0);

  const logs = mgr.getLogs('prompter').map((l) => l.text).join('');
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
    name: 'bun',
    command: 'bun',
    runArgs: [sleepFixture]
  });
  await new Promise((r) => setTimeout(r, 100));
  await mgr.stopScript('sleeper');

  assert.throws(() => {
    mgr.sendInput('sleeper', 'hello');
  }, /is not running/);
});

test('ProcessManager: prompt hook pipeline detects interactive prompts and sendInput resets state', () => {
  const mgr = new ProcessManager();
  const state = mgr.getOrCreateScriptState('interactive-test', 'my-proj');
  state.status = 'running';

  const statusEvents: Array<{ name: string; status: string; project: string | null; prompt: string | null | undefined }> = [];
  mgr.on('status', (name: string, info: { status: string; prompt?: string | null | undefined }, project: string | null) => {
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
  assert.strictEqual(statusEvents[0]?.status, 'needs_interaction');

  // 3. sendInput resets needs_interaction back to running
  // Mock stdin
  const mockStdin: NonNullable<ScriptProcessState['stdin']> = {
    writable: true,
    write: () => true,
    end: () => {}
  };
  state.childProcess = { pid: 1 } as unknown as ScriptProcessState['childProcess'];
  state.stdin = mockStdin;
  mgr.sendInput('interactive-test', 'y', 'my-proj');
  assert.strictEqual(state.status, 'running');
  assert.strictEqual(statusEvents.length, 2);
  assert.strictEqual(statusEvents[1]?.status, 'running');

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
  assert.strictEqual(alphaByLabel.dev?.pid, 111);

  const alphaByPath = mgr.getAllScriptStatuses('e:\\projects\\alpha-app', 'e:\\projects\\alpha-app', true);
  assert.strictEqual(Object.keys(alphaByPath).length, 1);
  assert.strictEqual(alphaByPath.dev?.status, 'running');
  assert.strictEqual(alphaByPath.dev?.pid, 111);

  const betaByPath = mgr.getAllScriptStatuses('e:\\projects\\beta-app', 'e:\\projects\\beta-app', true);
  assert.strictEqual(betaByPath.dev?.status, 'failed');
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
  const escRe = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]|${String.fromCharCode(27)}\\][^${String.fromCharCode(7)}]*${String.fromCharCode(7)}`, 'g');
  const stripTerminalNoise = (s: string) => s.replace(escRe, '').replace(/\r/g, '');

  try {
    const mgr = new ProcessManager(inputDir);
    assert.strictEqual(mgr.workspaceDir, expectedCwd);

    const runAndCaptureCwd = (scriptName: string, customCwd: string | null, usePty: boolean) =>
      new Promise<string>((resolve, reject) => {
        const handler = (name: string, info: { exitCode: number | null }) => {
          if (name === scriptName) {
            mgr.off('exit', handler);
            const rawOut = mgr.getLogs(scriptName, inputDir, expectedCwd, true).map((l) => l.text).join('');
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

    if (process.platform === 'win32' && isPtyBackendAvailable()) {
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

  const statusEvents: Array<{ name: string; info: { status: string }; proj: string | null }> = [];
  mgr.on('status', (name: string, info: { status: string }, proj: string | null) => {
    statusEvents.push({ name, info, proj });
  });

  const resetOk = mgr.resetStatus('broken', 'proj-a');
  assert.strictEqual(resetOk, true);
  assert.strictEqual(state.status, 'idle');
  assert.strictEqual(state.exitCode, null);
  assert.strictEqual(state.lastPrompt, null);
  assert.strictEqual(state.logBuffer.getLineCount(), 1);
  assert.strictEqual(statusEvents.length, 1);
  assert.strictEqual(statusEvents[0]?.info.status, 'idle');

  // Active running process cannot be reset while child exists
  const runningState = mgr.getOrCreateScriptState('live', 'proj-a');
  runningState.status = 'running';
  runningState.childProcess = { pid: 999 } as unknown as ScriptProcessState['childProcess'];
  assert.strictEqual(mgr.resetStatus('live', 'proj-a'), false);
  assert.strictEqual(runningState.status, 'running');
});

test('ProcessManager: restartScript stops active process and launches new run', async () => {
  const mgr = new ProcessManager();
  mgr.runScript(
    'sleeper-restart',
    {
      name: 'bun',
      command: 'bun',
      runArgs: [sleepFixture]
    },
    null,
    'proj-r',
    { usePty: false }
  );

  await new Promise((r) => setTimeout(r, 120));
  const firstPid = mgr.findScriptState('sleeper-restart', 'proj-r')?.pid;
  assert.ok(firstPid);

  const restarted = await mgr.restartScript(
    'sleeper-restart',
    {
      name: 'bun',
      command: 'bun',
      runArgs: [echoFixture]
    },
    null,
    'proj-r',
    { usePty: false }
  );

  assert.strictEqual(restarted.status, 'running');
  assert.notStrictEqual(restarted.pid, firstPid);

  await new Promise((r) => setTimeout(r, 300));
  assert.strictEqual(mgr.findScriptState('sleeper-restart', 'proj-r')?.status, 'success');
});

test('ProcessManager: stopAll supports project-scoped termination', async () => {
  const mgr = new ProcessManager();
  mgr.runScript('s1', { name: 'bun', command: 'bun', runArgs: [sleepFixture] }, null, 'proj-1', { usePty: false });
  mgr.runScript('s2', { name: 'bun', command: 'bun', runArgs: [sleepFixture] }, null, 'proj-2', { usePty: false });

  await new Promise((r) => setTimeout(r, 150));

  const stoppedProj1 = await mgr.stopAll('proj-1');
  assert.deepStrictEqual(stoppedProj1, ['s1']);
  assert.strictEqual(mgr.findScriptState('s1', 'proj-1')?.status, 'stopped');
  assert.strictEqual(mgr.findScriptState('s2', 'proj-2')?.status, 'running');

  await mgr.stopAll();
  assert.strictEqual(mgr.findScriptState('s2', 'proj-2')?.status, 'stopped');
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
    const out = await new Promise<string>((resolve) => {
      mgr.on('exit', (name: string) => {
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

test('ProcessManager: PTY natural exit and stopScript complete cleanly across PTY and non-PTY modes', async () => {
  const mgr = new ProcessManager();

  // 1. Natural PTY completion (if PTY backend available)
  if (isPtyBackendAvailable()) {
    const ptyDone = new Promise<{ status: string | null; exitCode: number | null }>((resolve) => {
      const onExit = (name: string, info: { status: string | null; exitCode: number | null }) => {
        if (name === 'pty-echo') {
          mgr.off('exit', onExit);
          resolve(info);
        }
      };
      mgr.on('exit', onExit);
    });
    const ptyState = mgr.runScript(
      'pty-echo',
      { name: 'bun', command: 'bun', runArgs: [echoFixture] },
      null,
      'pty-win-check',
      { usePty: true }
    );
    assert.strictEqual(ptyState.isPty, true);
    const ptyRes = await ptyDone;
    assert.strictEqual(ptyRes.status, 'success');
    assert.strictEqual(ptyRes.exitCode, 0);

    // 2. Explicit PTY stopScript
    mgr.runScript(
      'pty-sleep',
      { name: 'bun', command: 'bun', runArgs: [sleepFixture] },
      null,
      'pty-win-check',
      { usePty: true }
    );
    await new Promise((r) => setTimeout(r, 150));
    const stoppedPty = await mgr.stopScript('pty-sleep', 'pty-win-check');
    assert.strictEqual(stoppedPty, true);
    assert.strictEqual(mgr.findScriptState('pty-sleep', 'pty-win-check')?.status, 'stopped');
  }

  // 3. Non-PTY stopScript
  mgr.runScript(
    'spawn-sleep',
    { name: 'bun', command: 'bun', runArgs: [sleepFixture] },
    null,
    'pty-win-check',
    { usePty: false }
  );
  await new Promise((r) => setTimeout(r, 150));
  const stoppedSpawn = await mgr.stopScript('spawn-sleep', 'pty-win-check');
  assert.strictEqual(stoppedSpawn, true);
  assert.strictEqual(mgr.findScriptState('spawn-sleep', 'pty-win-check')?.status, 'stopped');
});

test('ProcessManager: detects live listening port of child server and clears it on stop/reset', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-pm-ports-'));
  const serverScript = path.join(tmpDir, 'listen.ts');
  fs.writeFileSync(
    serverScript,
    `import net from 'node:net';
const srv = net.createServer();
srv.listen(0, '127.0.0.1', () => {
  const addr = srv.address();
  if (addr && typeof addr === 'object') {
    console.log('Listening on http://127.0.0.1:' + addr.port);
  }
});
setInterval(() => {}, 1000);
`,
    'utf8'
  );

  const mgr = new ProcessManager(tmpDir);
  const statusUpdates: Array<{ status?: string; ports?: Array<{ display: string; port: number }> }> = [];
  mgr.on('status', (name: string, info: { status?: string; ports?: Array<{ display: string; port: number }> }) => {
    if (name === 'serve') statusUpdates.push(info);
  });

  try {
    mgr.runScript('serve', { name: 'bun', command: 'bun', runArgs: ['run', serverScript] }, tmpDir, 'port-proj', {
      usePty: false
    });

    const deadline = Date.now() + 8000;
    let detectedPort = 0;
    while (Date.now() < deadline) {
      await mgr.refreshPorts();
      const state = mgr.findScriptState('serve', 'port-proj', tmpDir);
      if (state && state.ports.length > 0) {
        detectedPort = state.ports[0]?.port ?? 0;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    const activeState = mgr.findScriptState('serve', 'port-proj', tmpDir);
    assert.ok(activeState, 'Expected script state');
    assert.ok(detectedPort > 0, 'Expected OS port monitor to detect real listening port');
    assert.strictEqual(activeState.ports[0]?.ip, '127.0.0.1');
    assert.strictEqual(activeState.ports[0]?.protocol, 'http');
    assert.strictEqual(activeState.ports[0]?.display, `http://127.0.0.1:${detectedPort}`);
    assert.ok(statusUpdates.some((s) => (s.ports || []).some((p) => p.port === detectedPort)));

    await mgr.stopScript('serve', 'port-proj', tmpDir);
    assert.deepStrictEqual(mgr.findScriptState('serve', 'port-proj', tmpDir)?.ports, []);

    mgr.resetStatus('serve', 'port-proj', tmpDir);
    assert.deepStrictEqual(mgr.findScriptState('serve', 'port-proj', tmpDir)?.ports, []);
  } finally {
    await mgr.stopAll();
    mgr.portMonitor.stop();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
});
