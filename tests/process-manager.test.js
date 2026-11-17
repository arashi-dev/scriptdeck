import { test } from 'node:test';
import assert from 'node:assert';
import path from 'path';
import { fileURLToPath } from 'url';
import { RingBuffer, ProcessManager } from '../src/process-manager.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const echoFixture = path.join(__dirname, 'fixtures', 'echo.js');
const sleepFixture = path.join(__dirname, 'fixtures', 'sleep.js');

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
