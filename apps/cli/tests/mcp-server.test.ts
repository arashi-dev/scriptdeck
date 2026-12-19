import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli, type CliClientLike } from '../src/cli.ts';
import {
  McpServer,
  stripAnsi,
  handleListScripts,
  handleRunScript,
  handleRestartScript,
  handleGetLogs,
  handleStopScript,
  handleSendInput,
  handleListProjects,
  handleGetConfig,
  handleSetConfig,
  type McpClientLike
} from '../src/mcp-server.ts';

test('mcp-server: stripAnsi correctly strips ANSI color and escape codes', () => {
  const colored = '\u001b[32mSUCCESS\u001b[39m: \u001b[1mServer ready\u001b[22m on port 3000';
  assert.strictEqual(stripAnsi(colored), 'SUCCESS: Server ready on port 3000');
  assert.strictEqual(stripAnsi('Plain text'), 'Plain text');
  assert.strictEqual(stripAnsi(null), '');
});

test('mcp-server: initialize and tools/list protocol handling', async () => {
  const sent: Array<{
    id?: unknown;
    result?: {
      serverInfo?: { name?: string };
      capabilities?: { tools?: unknown };
      tools?: Array<{ name: string }>;
    };
  }> = [];
  const mockClient: McpClientLike = {};
  const server = new McpServer(mockClient, (res) => sent.push(res as (typeof sent)[number]));

  // 1. initialize
  await server.handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { clientInfo: { name: 'test-agent', version: '1.0' } }
  });

  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0]?.id, 1);
  assert.strictEqual(sent[0]?.result?.serverInfo?.name, 'scriptdeck');
  assert.ok(sent[0]?.result?.capabilities?.tools);

  // 2. tools/list
  await server.handleMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
    params: {}
  });

  assert.strictEqual(sent.length, 2);
  assert.strictEqual(sent[1]?.id, 2);
  const toolNames = (sent[1]?.result?.tools || []).map((t) => t.name);
  assert.ok(toolNames.includes('scriptdeck_list_scripts'));
  assert.ok(toolNames.includes('scriptdeck_run_script'));
  assert.ok(toolNames.includes('scriptdeck_get_logs'));
  assert.ok(toolNames.includes('scriptdeck_stop_script'));
  assert.ok(toolNames.includes('scriptdeck_send_input'));
});

test('mcp-server: handleListScripts returns compact script metadata', async () => {
  const mockClient: McpClientLike = {
    getScripts: async () => ({
      scripts: [
        {
          name: 'build',
          command: 'turbo run build',
          runner: 'pnpm',
          status: 'idle',
          pid: null,
          exitCode: 0,
          unwantedBloat: { huge: true }
        } as unknown as NonNullable<Awaited<ReturnType<NonNullable<McpClientLike['getScripts']>>>['scripts']>[number],
        {
          name: 'dev',
          command: 'vite',
          runner: 'pnpm',
          status: 'running',
          pid: 4321,
          exitCode: null
        }
      ]
    })
  };

  const res = (await handleListScripts(mockClient, {})) as {
    scripts: Array<{ name: string; status: string; pid: number | null; unwantedBloat?: unknown }>;
  };
  assert.strictEqual(res.scripts.length, 2);
  assert.strictEqual(res.scripts[0]?.name, 'build');
  assert.strictEqual(res.scripts[0]?.status, 'idle');
  assert.strictEqual(res.scripts[0]?.unwantedBloat, undefined);
  assert.strictEqual(res.scripts[1]?.pid, 4321);
});

test('mcp-server: handleRunScript with detach: true returns immediately', async () => {
  const mockClient: McpClientLike = {
    runScript: async () => ({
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
  const mockClient: McpClientLike = {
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
      logs: [{ text: 'Running test 1... PASS' }, { text: '\u001b[32mAll 42 tests passed\u001b[39m' }]
    })
  };

  const res = await handleRunScript(mockClient, { script: 'test', detach: false });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.status, 'exited');
  assert.strictEqual(res.exitCode, 0);
  const tail = String(res.outputTail || '');
  assert.ok(tail.includes('All 42 tests passed'));
  assert.ok(!tail.includes('\u001b[32m'), 'Output tail should be ANSI stripped');
});

test('mcp-server: handleGetLogs enforces max lines and strips ANSI', async () => {
  const dummyLogs: Array<{ text: string }> = [];
  for (let i = 1; i <= 100; i++) {
    dummyLogs.push({ text: `\u001b[33mLine ${i}\u001b[39m` });
  }

  const mockClient: McpClientLike = {
    getLogs: async () => ({
      status: 'running',
      logs: dummyLogs
    })
  };

  // Request with limit 20
  const res = await handleGetLogs(mockClient, { script: 'dev', lines: 20, strip_ansi: true });
  assert.strictEqual(res.lineCount, 20);
  assert.strictEqual(res.totalLines, 100);
  const logsText = String(res.logs || '');
  assert.ok(logsText.includes('Line 100'));
  assert.ok(!logsText.includes('\u001b[33m'));
});

test('mcp-server: handleStopScript and handleSendInput', async () => {
  let stopped = false;
  let sentInput: string | null = null;

  const mockClient: McpClientLike = {
    stopScript: async () => {
      stopped = true;
      return true;
    },
    sendInput: async (_name, input) => {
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
  const sent: Array<{
    id?: unknown;
    result?: { isError?: boolean; content: Array<{ text: string }> };
  }> = [];
  const mockClient: McpClientLike = {
    getScripts: async () => ({
      scripts: [{ name: 'lint', status: 'idle' }]
    })
  };

  const server = new McpServer(mockClient, (res) => sent.push(res as (typeof sent)[number]));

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
  assert.strictEqual(sent[0]?.id, 10);
  assert.strictEqual(sent[0]?.result?.isError, false);
  const parsedContent = JSON.parse(sent[0]?.result?.content[0]?.text || '{}') as {
    scripts: Array<{ name: string }>;
  };
  assert.strictEqual(parsedContent.scripts[0]?.name, 'lint');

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
  assert.strictEqual(sent[1]?.id, 11);
  assert.strictEqual(sent[1]?.result?.isError, true);
  assert.ok(sent[1]?.result?.content[0]?.text.includes('Unknown tool'));
});

test('mcp-server: initialize captures workspace root and forwards to tool calls', async () => {
  const sent: unknown[] = [];
  let requestedProject: string | null | undefined = null;
  const mockClient: McpClientLike = {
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
  const mockClient: McpClientLike = {
    getScripts: async () => ({ dir: '/home/user', scripts: [] }),
    getProjects: async () => ({
      projects: [{ label: 'my-app', dir: '/projects/my-app', hasPackageJson: true }]
    })
  };

  const res = (await handleListScripts(mockClient, { project: '/home/user' })) as {
    scripts: unknown[];
    hint: string;
    knownProjects: Array<{ label: string }>;
  };
  assert.strictEqual(res.scripts.length, 0);
  assert.ok(res.hint.includes('project'));
  assert.strictEqual(res.knownProjects.length, 1);
  assert.strictEqual(res.knownProjects[0]?.label, 'my-app');
});

test('mcp-server: stripAnsi strips OSC window title sequences and handleGetLogs filters TUI padding', async () => {
  const rawChunks = [
    { text: '> turbo run dev\x1b]0;C:\\WINDOWS\\system32\\cmd.exe\x07\r\n' },
    { text: '    @dahir/edge#dev     │\r\n                        │\r\n                        │\r\n' },
    { text: '\r- Loading...\r\u001b[31mError: Port 3000 is already in use\u001b[39m\r\n' }
  ];

  const mockClient: McpClientLike = {
    getLogs: async () => ({ status: 'failed', logs: rawChunks })
  };

  const res = await handleGetLogs(mockClient, { script: 'dev', lines: 50, strip_ansi: true });
  const logsText = String(res.logs || '');
  assert.ok(!logsText.includes('0;C:\\WINDOWS'), 'OSC title payload must be stripped');
  assert.ok(!logsText.includes('                        │'), 'Empty TUI padding lines must be filtered');
  assert.ok(!logsText.includes('Loading...'), 'Carriage return spinner should resolve to final text');
  assert.ok(logsText.includes('Error: Port 3000 is already in use'));
});

test('mcp-server: handleRunScript recognizes ProcessManager failed and needs_interaction statuses', async () => {
  const failedClient: McpClientLike = {
    runScript: async () => ({ status: 'running', pid: 100 }),
    getScripts: async () => ({ scripts: [{ name: 'build', status: 'failed', exitCode: 2, durationMs: 300 }] }),
    getLogs: async () => ({ status: 'failed', logs: [{ text: 'Compilation error\n' }] })
  };

  const failRes = await handleRunScript(failedClient, { script: 'build', detach: false });
  assert.strictEqual(failRes.ok, false);
  assert.strictEqual(failRes.status, 'failed');
  assert.strictEqual(failRes.exitCode, 2);
  assert.ok(String(failRes.outputTail || '').includes('Compilation error'));

  const promptClient: McpClientLike = {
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
  fs.writeFileSync(
    path.join(scriptdeckHome, 'state', 'update-check.json'),
    JSON.stringify({
      checkedAt: Date.now(),
      latestVersion: '9.9.9'
    }),
    'utf8'
  );

  let stderrBuf = '';
  let stdoutBuf = '';
  const origLog = console.log;
  console.log = (msg: unknown) => {
    stdoutBuf += String(msg) + '\n';
  };

  try {
    await runCli(['mcp', '--help'], {} as CliClientLike, {
      homeDir: tmpRoot,
      scriptdeckHome,
      stderr: {
        write: (s: string) => {
          stderrBuf += s;
        }
      }
    });
    assert.strictEqual(stderrBuf, '');
    assert.ok(stdoutBuf.includes('Usage: scriptdeck mcp'));
  } finally {
    console.log = origLog;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('mcp-server: enforces allowed:false / enabled:false, merges config defaults, and handles new MCP tools', async () => {
  const sent: Array<{ result?: { isError?: boolean; content: Array<{ text: string }> } }> = [];
  let setConfigCalls = 0;
  let lastRunOpts: Record<string, unknown> | undefined;

  const mockClient: McpClientLike = {
    getScripts: async () => ({
      enabled: true,
      hasConfigFile: true,
      configPath: '/proj/.scriptdeck.yaml',
      defaults: { allowed: true, detach: false, timeout_seconds: 45, pty: true, lines: 50, strip_ansi: true, args: [], allow_args: true, env: {} },
      scripts: [
        { name: 'dev', command: 'pnpm dev', allowed: true, allowedSource: 'explicit', detach: true, description: 'Dev server' },
        { name: 'danger', command: 'pnpm danger', allowed: false, allowedSource: 'explicit' },
        { name: 'locked', command: 'pnpm locked', allowed: true, allow_args: false, args: ['--safe'] }
      ]
    }),
    runScript: async (_name, opts) => {
      lastRunOpts = opts;
      return { status: 'running', pid: 777 };
    },
    restartScript: async (_name, opts) => {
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

  const server = new McpServer(mockClient, (r) => sent.push(r as (typeof sent)[number]), '/proj');

  // 1. Disallowed script returns isError: true
  await server.handleMessage({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: { name: 'scriptdeck_run_script', arguments: { script: 'danger' } }
  });
  assert.strictEqual(sent[0]?.result?.isError, true);
  assert.ok(sent[0]?.result?.content[0]?.text.includes('not allowed'));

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
  mockClient.getScripts = async () => ({
    enabled: false,
    configPath: '/proj/.scriptdeck.yaml',
    scripts: [{ name: 'dev', allowed: true }]
  });
  await assert.rejects(
    () => handleRunScript(mockClient, { script: 'dev', project: '/proj' }),
    /disabled for this project/
  );
});

test('mcp-server: includes exposed ports on list_scripts, list_projects, and detached run_script', async () => {
  const samplePorts = [
    { ip: '0.0.0.0', port: 3000, transport: 'tcp' as const, protocol: 'http' as const, display: 'http://0.0.0.0:3000' },
    { ip: '127.0.0.1', port: 4000, transport: 'tcp' as const, protocol: 'ws' as const, display: 'ws://127.0.0.1:4000' }
  ];
  const mockClient: McpClientLike = {
    getScripts: async () => ({
      dir: '/proj',
      enabled: true,
      scripts: [
        {
          name: 'dev',
          command: 'vite',
          runner: 'pnpm',
          status: 'running',
          pid: 555,
          allowed: true,
          ports: samplePorts
        }
      ]
    }),
    runScript: async () => ({ status: 'running', pid: 555 }),
    getProjects: async () => ({ projects: [{ dir: '/proj', label: 'proj' }] }),
    getPs: async () => ({ scripts: [{ name: 'dev', status: 'running', pid: 555, ports: samplePorts }] })
  };

  const listed = (await handleListScripts(mockClient, { project: '/proj' })) as {
    scripts: Array<{ name: string; ports?: unknown[] }>;
  };
  assert.deepStrictEqual(listed.scripts[0]?.ports, samplePorts);

  const projects = await handleListProjects(mockClient, { include_processes: true });
  assert.deepStrictEqual((projects.processes[0] as { ports?: unknown[] })?.ports, samplePorts);

  const runRes = await handleRunScript(mockClient, { script: 'dev', project: '/proj', detach: true });
  assert.deepStrictEqual(runRes.ports, samplePorts);
});

test('mcp-server: advertises resources capability, serves ui://scriptdeck/deck.html, and handles command_deck + app-only tools', async () => {
  const sent: Array<{
    id?: unknown;
    error?: { code?: number; message?: string };
    result?: {
      capabilities?: { tools?: unknown; resources?: unknown };
      tools?: Array<{ name: string; _meta?: Record<string, unknown> }>;
      resources?: Array<{ uri: string; mimeType: string }>;
      contents?: Array<{ uri: string; mimeType: string; text: string }>;
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
    };
  }> = [];

  const toggled: Array<{ script: string; project?: string | null }> = [];
  const cleared: Array<{ script: string; project?: string | null }> = [];
  const resetScripts: Array<{ script: string; project?: string | null }> = [];
  const stoppedAll: Array<string | null> = [];
  const viewStates: Array<Record<string, unknown>> = [];

  const mockClient: McpClientLike = {
    getProjects: async () => ({ projects: [{ label: 'proj-a', dir: '/proj-a' }] }),
    getPs: async () => ({ scripts: [{ name: 'dev', status: 'running', pid: 901 }] }),
    getScripts: async () => ({
      dir: '/proj-a',
      packageManager: 'pnpm',
      scripts: [{ name: 'dev', command: 'vite', status: 'running', isFavorite: true }]
    }),
    toggleFavorite: async (script, project) => {
      toggled.push({ script, ...(project !== undefined ? { project } : {}) });
      return { ok: true, isFavorite: true, favorites: [script] };
    },
    stopAll: async (project) => {
      stoppedAll.push(project ?? null);
      return { ok: true, stoppedScripts: ['dev'] };
    },
    clearLogs: async (script, project) => {
      cleared.push({ script, ...(project !== undefined ? { project } : {}) });
      return { ok: true, script, project };
    },
    resetScript: async (script, project) => {
      resetScripts.push({ script, ...(project !== undefined ? { project } : {}) });
      return { ok: true, script, project, reset: true };
    },
    setViewState: async (patch) => {
      viewStates.push(patch as Record<string, unknown>);
      return { ok: true };
    },
    getUpdateStatus: async () => ({ currentVersion: '1.4.1', updateAvailable: false }),
    applyUpdate: async () => ({ ok: true })
  };

  const fakeHtmlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-mcp-app-html-'));
  const fakeHtmlPath = path.join(fakeHtmlDir, 'mcp-app.html');
  fs.writeFileSync(fakeHtmlPath, '<!doctype html><html><body>MCP Deck</body></html>', 'utf8');

  try {
    const server = new McpServer(mockClient, (res) => sent.push(res as (typeof sent)[number]), null, fakeHtmlPath);

    await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    assert.ok(sent[0]?.result?.capabilities?.tools);
    assert.ok(sent[0]?.result?.capabilities?.resources);

    await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const deckTool = sent[1]?.result?.tools?.find((t) => t.name === 'scriptdeck_command_deck');
    assert.ok(deckTool);
    const uiMeta = deckTool?._meta?.ui as { resourceUri?: string } | undefined;
    const agyMeta = deckTool?._meta?.['com.google.antigravity/ui'] as { entrypoints?: Array<{ type: string }> } | undefined;
    assert.strictEqual(uiMeta?.resourceUri, 'ui://scriptdeck/deck.html');
    assert.deepStrictEqual(
      agyMeta?.entrypoints?.map((e) => e.type),
      ['global', 'aux_pane']
    );

    const favTool = sent[1]?.result?.tools?.find((t) => t.name === 'scriptdeck_toggle_favorite');
    assert.deepStrictEqual((favTool?._meta?.ui as { visibility?: string[] })?.visibility, ['app']);

    await server.handleMessage({ jsonrpc: '2.0', id: 3, method: 'resources/list', params: {} });
    assert.strictEqual(sent[2]?.result?.resources?.[0]?.uri, 'ui://scriptdeck/deck.html');
    assert.strictEqual(sent[2]?.result?.resources?.[0]?.mimeType, 'text/html;profile=mcp-app');

    await server.handleMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'resources/read',
      params: { uri: 'ui://scriptdeck/deck.html' }
    });
    assert.strictEqual(sent[3]?.result?.contents?.[0]?.mimeType, 'text/html;profile=mcp-app');
    assert.ok(sent[3]?.result?.contents?.[0]?.text.includes('MCP Deck'));

    await server.handleMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'resources/read',
      params: { uri: 'ui://unknown' }
    });
    assert.strictEqual(sent[4]?.error?.code, -32602);

    await server.handleMessage({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'scriptdeck_command_deck', arguments: {} }
    });
    assert.strictEqual(sent[5]?.result?.isError, false);
    assert.strictEqual((sent[5]?.result?.structuredContent?.projects as Array<{ label: string }>)?.[0]?.label, 'proj-a');

    await server.handleMessage({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'scriptdeck_toggle_favorite', arguments: { script: 'dev', project: '/proj-a' } }
    });
    assert.strictEqual(toggled[0]?.script, 'dev');
    assert.strictEqual(sent[6]?.result?.structuredContent?.isFavorite, true);

    await server.handleMessage({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'scriptdeck_set_view_state', arguments: { activeScript: 'dev', project: '/proj-a', isFocused: true } }
    });
    assert.strictEqual(viewStates[0]?.activeScript, 'dev');

    await server.handleMessage({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'scriptdeck_stop_all', arguments: {} }
    });
    assert.strictEqual(stoppedAll.length, 1);

    const clearTool = sent[1]?.result?.tools?.find((t) => t.name === 'scriptdeck_clear_logs');
    const resetTool = sent[1]?.result?.tools?.find((t) => t.name === 'scriptdeck_reset_script');
    assert.deepStrictEqual((clearTool?._meta?.ui as { visibility?: string[] })?.visibility, ['app']);
    assert.deepStrictEqual((resetTool?._meta?.ui as { visibility?: string[] })?.visibility, ['app']);

    await server.handleMessage({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'scriptdeck_clear_logs', arguments: { script: 'dev', project: '/proj-a' } }
    });
    assert.strictEqual(cleared[0]?.script, 'dev');
    assert.strictEqual(cleared[0]?.project, '/proj-a');
    assert.strictEqual(sent[9]?.result?.structuredContent?.ok, true);

    await server.handleMessage({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'scriptdeck_reset_script', arguments: { script: 'dev', project: '/proj-a' } }
    });
    assert.strictEqual(resetScripts[0]?.script, 'dev');
    assert.strictEqual(resetScripts[0]?.project, '/proj-a');
    assert.strictEqual(sent[10]?.result?.structuredContent?.reset, true);
  } finally {
    fs.rmSync(fakeHtmlDir, { recursive: true, force: true });
  }
});
