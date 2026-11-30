import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'events';
import { runCli } from '../src/cli.js';
import {
  McpServer,
  stripAnsi,
  TOOLS,
  handleListScripts,
  handleRunScript,
  handleRestartScript,
  handleGetLogs,
  handleStopScript,
  handleSendInput,
  handleListProjects,
  handleGetConfig,
  handleSetConfig
} from '../src/mcp-server.js';

test('mcp-server: stripAnsi correctly strips ANSI color and escape codes', () => {
  const colored = '\u001b[32mSUCCESS\u001b[39m: \u001b[1mServer ready\u001b[22m on port 3000';
  assert.strictEqual(stripAnsi(colored), 'SUCCESS: Server ready on port 3000');
  assert.strictEqual(stripAnsi('Plain text'), 'Plain text');
  assert.strictEqual(stripAnsi(null), '');
});

test('mcp-server: initialize and tools/list protocol handling', async () => {
  const sent = [];
  const mockClient = {};
  const server = new McpServer(mockClient, (res) => sent.push(res));

  // 1. initialize
  await server.handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { clientInfo: { name: 'test-agent', version: '1.0' } }
  });

  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].id, 1);
  assert.strictEqual(sent[0].result.serverInfo.name, 'scriptdeck');
  assert.ok(sent[0].result.capabilities.tools);

  // 2. tools/list
  await server.handleMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
    params: {}
  });

  assert.strictEqual(sent.length, 2);
  assert.strictEqual(sent[1].id, 2);
  const toolNames = sent[1].result.tools.map(t => t.name);
  assert.ok(toolNames.includes('scriptdeck_list_scripts'));
  assert.ok(toolNames.includes('scriptdeck_run_script'));
  assert.ok(toolNames.includes('scriptdeck_get_logs'));
  assert.ok(toolNames.includes('scriptdeck_stop_script'));
  assert.ok(toolNames.includes('scriptdeck_send_input'));
});

test('mcp-server: handleListScripts returns compact script metadata', async () => {
  const mockClient = {
    getScripts: async (project) => ({
      scripts: [
        {
          name: 'build',
          command: 'turbo run build',
          runner: 'pnpm',
          status: 'idle',
          pid: null,
          exitCode: 0,
          isFavorite: true,
          unwantedBloat: { huge: true }
        },
        {
          name: 'dev',
          command: 'vite',
          runner: 'pnpm',
          status: 'running',
          pid: 4321,
          exitCode: null,
          isFavorite: false
        }
      ]
    })
  };

  const res = await handleListScripts(mockClient, {});
  assert.strictEqual(res.scripts.length, 2);
  assert.strictEqual(res.scripts[0].name, 'build');
  assert.strictEqual(res.scripts[0].status, 'idle');
  assert.strictEqual(res.scripts[0].unwantedBloat, undefined);
  assert.strictEqual(res.scripts[1].pid, 4321);
});

test('mcp-server: handleRunScript with detach: true returns immediately', async () => {
  const mockClient = {
    runScript: async (name, opts, project) => ({
      status: 'running',
      pid: 5678
    }),
    getScripts: async () => ({
      scripts: [{ name: 'dev', status: 'running', pid: 5678 }]
    })
  };

  const start = Date.now();
  const res = await handleRunScript(mockClient, { script: 'dev', detach: true });
  const duration = Date.now() - start;

  assert.ok(duration < 600, `Expected duration under 600ms, took ${duration}ms`);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.script, 'dev');
  assert.strictEqual(res.status, 'running');
  assert.strictEqual(res.pid, 5678);
  assert.strictEqual(res.mode, 'detached');
});

test('mcp-server: handleRunScript with detach: false waits for exit and returns tail', async () => {
  let callCount = 0;
  const mockClient = {
    runScript: async () => ({ status: 'running', pid: 9001 }),
    getScripts: async () => {
      callCount++;
      return {
        scripts: [
          {
            name: 'test',
            status: callCount >= 2 ? 'exited' : 'running',
            exitCode: 0,
            durationMs: 500
          }
        ]
      };
    },
    getLogs: async () => ({
      status: 'exited',
      logs: [
        { text: 'Running test 1... PASS' },
        { text: '\u001b[32mAll 42 tests passed\u001b[39m' }
      ]
    })
  };

  const res = await handleRunScript(mockClient, { script: 'test', detach: false });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.status, 'exited');
  assert.strictEqual(res.exitCode, 0);
  assert.ok(res.outputTail.includes('All 42 tests passed'));
  assert.ok(!res.outputTail.includes('\u001b[32m'), 'Output tail should be ANSI stripped');
});

test('mcp-server: handleGetLogs enforces max lines and strips ANSI', async () => {
  const dummyLogs = [];
  for (let i = 1; i <= 100; i++) {
    dummyLogs.push({ text: `\u001b[33mLine ${i}\u001b[39m` });
  }

  const mockClient = {
    getLogs: async () => ({
      status: 'running',
      logs: dummyLogs
    })
  };

  // Request with limit 20
  const res = await handleGetLogs(mockClient, { script: 'dev', lines: 20, strip_ansi: true });
  assert.strictEqual(res.lineCount, 20);
  assert.strictEqual(res.totalLines, 100);
  assert.ok(res.logs.includes('Line 100'));
  assert.ok(!res.logs.includes('\u001b[33m'));
});

test('mcp-server: handleStopScript and handleSendInput', async () => {
  let stopped = false;
  let sentInput = null;

  const mockClient = {
    stopScript: async (name) => {
      stopped = true;
      return true;
    },
    sendInput: async (name, input) => {
      sentInput = input;
      return true;
    }
  };

  const stopRes = await handleStopScript(mockClient, { script: 'server' });
  assert.strictEqual(stopRes.ok, true);
  assert.strictEqual(stopped, true);

  const inputRes = await handleSendInput(mockClient, { script: 'cli', input: 'y\n' });
  assert.strictEqual(inputRes.ok, true);
  assert.strictEqual(sentInput, 'y\n');
});

test('mcp-server: tools/call routing and error handling', async () => {
  const sent = [];
  const mockClient = {
    getScripts: async () => ({
      scripts: [{ name: 'lint', status: 'idle' }]
    })
  };

  const server = new McpServer(mockClient, (res) => sent.push(res));

  // Valid tool call
  await server.handleMessage({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: {
      name: 'scriptdeck_list_scripts',
      arguments: {}
    }
  });

  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].id, 10);
  assert.strictEqual(sent[0].result.isError, false);
  const parsedContent = JSON.parse(sent[0].result.content[0].text);
  assert.strictEqual(parsedContent.scripts[0].name, 'lint');

  // Unknown tool call
  await server.handleMessage({
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: {
      name: 'unknown_tool',
      arguments: {}
    }
  });

  assert.strictEqual(sent.length, 2);
  assert.strictEqual(sent[1].id, 11);
  assert.strictEqual(sent[1].result.isError, true);
  assert.ok(sent[1].result.content[0].text.includes('Unknown tool'));
});

test('mcp-server: initialize captures workspace root and forwards to tool calls', async () => {
  const sent = [];
  let requestedProject = null;
  const mockClient = {
    getScripts: async (project) => {
      requestedProject = project;
      return { scripts: [{ name: 'test', status: 'idle' }] };
    }
  };

  const server = new McpServer(mockClient, (res) => sent.push(res));
  await server.handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      rootPath: '/custom/workspace/root'
    }
  });

  await server.handleMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: {
      name: 'scriptdeck_list_scripts',
      arguments: {}
    }
  });

  assert.strictEqual(requestedProject, '/custom/workspace/root');
});

test('mcp-server: handleListScripts returns knownProjects hint when default dir has no scripts', async () => {
  const mockClient = {
    getScripts: async () => ({ dir: '/home/user', scripts: [] }),
    getProjects: async () => ({
      projects: [{ label: 'my-app', dir: '/projects/my-app', hasPackageJson: true }]
    })
  };

  const res = await handleListScripts(mockClient, { project: '/home/user' });
  assert.strictEqual(res.scripts.length, 0);
  assert.ok(res.hint.includes('project'));
  assert.strictEqual(res.knownProjects.length, 1);
  assert.strictEqual(res.knownProjects[0].label, 'my-app');
});

test('mcp-server: stripAnsi strips OSC window title sequences and handleGetLogs filters TUI padding', async () => {
  const rawChunks = [
    { text: '> turbo run dev\x1b]0;C:\\WINDOWS\\system32\\cmd.exe\x07\r\n' },
    { text: '    @dahir/edge#dev     │\r\n                        │\r\n                        │\r\n' },
    { text: '\r- Loading...\r\u001b[31mError: Port 3000 is already in use\u001b[39m\r\n' }
  ];

  const mockClient = {
    getLogs: async () => ({ status: 'failed', logs: rawChunks })
  };

  const res = await handleGetLogs(mockClient, { script: 'dev', lines: 50, strip_ansi: true });
  assert.ok(!res.logs.includes('0;C:\\WINDOWS'), 'OSC title payload must be stripped');
  assert.ok(!res.logs.includes('                        │'), 'Empty TUI padding lines must be filtered');
  assert.ok(!res.logs.includes('Loading...'), 'Carriage return spinner should resolve to final text');
  assert.ok(res.logs.includes('Error: Port 3000 is already in use'));
});

test('mcp-server: handleRunScript recognizes ProcessManager failed and needs_interaction statuses', async () => {
  const failedClient = {
    runScript: async () => ({ status: 'running', pid: 100 }),
    getScripts: async () => ({ scripts: [{ name: 'build', status: 'failed', exitCode: 2, durationMs: 300 }] }),
    getLogs: async () => ({ status: 'failed', logs: [{ text: 'Compilation error\n' }] })
  };

  const failRes = await handleRunScript(failedClient, { script: 'build', detach: false });
  assert.strictEqual(failRes.ok, false);
  assert.strictEqual(failRes.status, 'failed');
  assert.strictEqual(failRes.exitCode, 2);
  assert.ok(failRes.outputTail.includes('Compilation error'));

  const promptClient = {
    runScript: async () => ({ status: 'running', pid: 101 }),
    getScripts: async () => ({
      scripts: [{ name: 'deploy', status: 'needs_interaction', prompt: 'Continue? [y/N]', durationMs: 250 }]
    }),
    getLogs: async () => ({ status: 'needs_interaction', logs: [{ text: 'Continue? [y/N]\n' }] })
  };

  const promptRes = await handleRunScript(promptClient, { script: 'deploy', detach: false });
  assert.strictEqual(promptRes.ok, false);
  assert.strictEqual(promptRes.status, 'needs_interaction');
  assert.strictEqual(promptRes.prompt, 'Continue? [y/N]');
});

test('mcp-server: runCli suppresses update notice when invoking mcp even when update is cached', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-mcp-quiet-'));
  const scriptdeckHome = path.join(tmpRoot, '.scriptdeck');
  fs.mkdirSync(path.join(scriptdeckHome, 'state'), { recursive: true });
  fs.writeFileSync(path.join(scriptdeckHome, 'state', 'update-check.json'), JSON.stringify({
    checkedAt: Date.now(),
    latestVersion: '9.9.9'
  }), 'utf8');

  let stderrBuf = '';
  let stdoutBuf = '';
  const origLog = console.log;
  console.log = (msg) => { stdoutBuf += msg + '\n'; };

  try {
    await runCli(['mcp', '--help'], {}, {
      homeDir: tmpRoot,
      scriptdeckHome,
      stderr: { write: (s) => { stderrBuf += s; } }
    });
    assert.strictEqual(stderrBuf, '');
    assert.ok(stdoutBuf.includes('Usage: scriptdeck mcp'));
  } finally {
    console.log = origLog;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('mcp-server: enforces allowed:false / enabled:false, merges config defaults, and handles new MCP tools', async () => {
  const sent = [];
  let setConfigCalls = 0;
  let lastRunOpts = null;

  const mockClient = {
    getScripts: async () => ({
      enabled: true,
      hasConfigFile: true,
      configPath: '/proj/.scriptdeck.yaml',
      defaults: { allowed: true, detach: false, timeout_seconds: 45 },
      scripts: [
        { name: 'dev', command: 'pnpm dev', allowed: true, allowedSource: 'explicit', detach: true, description: 'Dev server' },
        { name: 'danger', command: 'pnpm danger', allowed: false, allowedSource: 'explicit' },
        { name: 'locked', command: 'pnpm locked', allowed: true, allow_args: false, args: ['--safe'] }
      ]
    }),
    runScript: async (name, opts) => {
      lastRunOpts = opts;
      return { status: 'running', pid: 777 };
    },
    restartScript: async (name, opts) => {
      lastRunOpts = opts;
      return { status: 'running', pid: 888 };
    },
    getLogs: async () => ({ status: 'running', logs: [{ text: 'ready\n' }] }),
    getProjects: async () => ({ projects: [{ label: 'proj', dir: '/proj' }] }),
    getPs: async () => ({ scripts: [{ name: 'dev', status: 'running', pid: 777 }] }),
    getConfig: async () => ({ enabled: true, configPath: '/proj/.scriptdeck.yaml', defaults: { allowed: true } }),
    setConfig: async (patch) => {
      setConfigCalls++;
      return { ok: true, applied: patch };
    }
  };

  const server = new McpServer(mockClient, (r) => sent.push(r), '/proj');

  // 1. Disallowed script returns isError: true
  await server.handleMessage({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: { name: 'scriptdeck_run_script', arguments: { script: 'danger' } }
  });
  assert.strictEqual(sent[0].result.isError, true);
  assert.ok(sent[0].result.content[0].text.includes('not allowed'));

  // 2. Omitted detach inherits script config detach: true
  const devRes = await handleRunScript(mockClient, { script: 'dev', project: '/proj' });
  assert.strictEqual(devRes.mode, 'detached');
  assert.strictEqual(devRes.pid, 777);

  // 3. allow_args: false rejects runtime args
  await assert.rejects(
    () => handleRunScript(mockClient, { script: 'locked', args: ['--extra'], project: '/proj' }),
    /disallows extra CLI arguments/
  );

  // 4. scriptdeck_restart_script uses config defaults
  const restartRes = await handleRestartScript(mockClient, { script: 'dev', project: '/proj' });
  assert.strictEqual(restartRes.pid, 888);
  assert.strictEqual(restartRes.mode, 'detached');
  assert.ok(lastRunOpts);

  // 5. scriptdeck_list_projects & scriptdeck_get_config
  const projRes = await handleListProjects(mockClient);
  assert.strictEqual(projRes.projects.length, 1);
  assert.strictEqual(projRes.processes.length, 1);
  const cfgRes = await handleGetConfig(mockClient, { project: '/proj' });
  assert.strictEqual(cfgRes.enabled, true);

  // 6. scriptdeck_set_config requires user_approved: true
  await assert.rejects(
    () => handleSetConfig(mockClient, { project: '/proj', scripts: { danger: { allowed: true } } }),
    /user_approved: true/
  );
  const setRes = await handleSetConfig(mockClient, {
    project: '/proj',
    scripts: { dev: { detach: true } },
    user_approved: true
  });
  assert.strictEqual(setConfigCalls, 1);
  assert.strictEqual(setRes.ok, true);

  // 7. Disabled project rejects run
  mockClient.getScripts = async () => ({ enabled: false, configPath: '/proj/.scriptdeck.yaml', scripts: [{ name: 'dev', allowed: true }] });
  await assert.rejects(
    () => handleRunScript(mockClient, { script: 'dev', project: '/proj' }),
    /disabled for this project/
  );
});
