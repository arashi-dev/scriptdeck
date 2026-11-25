import { test } from 'node:test';
import assert from 'node:assert';
import {
  formatTerminalCommand,
  getScriptTerminalKey,
  discoverAntigravityServices,
  isTerminalProcessAlive,
  isTerminalAlive,
  TerminalLauncher
} from '../src/injector/terminal-launcher.js';

test('formatTerminalCommand formats attach and logs correctly', () => {
  // Running scripts
  assert.strictEqual(
    formatTerminalCommand('dev', null, true),
    'scriptdeck attach dev'
  );
  assert.strictEqual(
    formatTerminalCommand('test:watch', 'core-api', true),
    'scriptdeck attach test:watch --project core-api'
  );
  assert.strictEqual(
    formatTerminalCommand('build site', 'my app', true),
    'scriptdeck attach "build site" --project "my app"'
  );

  // Stopped/idle scripts
  assert.strictEqual(
    formatTerminalCommand('build', null, false),
    'scriptdeck logs build'
  );
  assert.strictEqual(
    formatTerminalCommand('lint', 'web', false),
    'scriptdeck logs lint --project web'
  );
  assert.strictEqual(
    formatTerminalCommand('deploy prod', 'infra project', false),
    'scriptdeck logs "deploy prod" --project "infra project"'
  );
});

test('discoverAntigravityServices traverses mock React fibers', () => {
  const mockCommandsService = {
    executeCommand: async () => true,
    hasHandler: () => true
  };
  const mockProcesses = new Map();
  const mockTerminalService = {
    processesById: mockProcesses,
    focus: () => {}
  };

  const rootFiber = {
    tag: 3,
    memoizedProps: {},
    child: {
      tag: 0,
      memoizedProps: {
        value: {
          core: {
            commandsService: mockCommandsService
          }
        }
      },
      sibling: {
        tag: 0,
        memoizedProps: {
          value: mockTerminalService
        }
      }
    }
  };

  const mockDiv = {
    __reactFiber$mock: rootFiber
  };

  const mockDoc = {
    querySelectorAll: () => [mockDiv],
    body: mockDiv
  };

  const { commandsService, terminalService } = discoverAntigravityServices(mockDoc);
  assert.strictEqual(commandsService, mockCommandsService);
  assert.strictEqual(terminalService, mockTerminalService);
});

test('TerminalLauncher spawns new terminal when none exists', async () => {
  const processesById = new Map();
  const executedCommands = [];
  const inputsSent = [];

  const mockCommandsService = {
    executeCommand: async (cmd) => {
      executedCommands.push(cmd);
      // Simulate Antigravity creating a terminal process
      processesById.set('term-123', {
        title: 'powershell.exe',
        input: async (text) => {
          inputsSent.push(text);
        }
      });
    }
  };

  const mockTerminalService = {
    processesById,
    focus: () => {}
  };

  const launcher = new TerminalLauncher({
    getServices: () => ({
      commandsService: mockCommandsService,
      terminalService: mockTerminalService
    }),
    delayMs: 1 // fast for tests
  });

  const res = await launcher.openScriptTerminal('start:dev', 'backend', true);

  assert.strictEqual(res.action, 'spawned');
  assert.strictEqual(res.terminalId, 'term-123');
  assert.strictEqual(res.reused, false);
  assert.strictEqual(executedCommands[0], 'openNewTerminalTab');
  assert.strictEqual(inputsSent[0], 'scriptdeck attach start:dev --project backend\r\n');
  assert.strictEqual(launcher.getTrackedTerminalId('start:dev', 'backend'), 'term-123');
});

test('TerminalLauncher Option B re-uses and focuses existing terminal', async () => {
  const processesById = new Map();
  let focusedId = null;

  processesById.set('term-abc', {
    title: 'powershell.exe',
    input: async () => {}
  });

  const launcher = new TerminalLauncher({
    getServices: () => ({
      commandsService: { executeCommand: async () => assert.fail('Should not execute new tab') },
      terminalService: {
        processesById,
        focus: (id) => { focusedId = id; }
      }
    }),
    delayMs: 1
  });

  // Pre-seed tracked terminal
  launcher.scriptToTerminalMap.set(getScriptTerminalKey('build', null), 'term-abc');

  const res = await launcher.openScriptTerminal('build', null, false);

  assert.strictEqual(res.action, 'focused');
  assert.strictEqual(res.terminalId, 'term-abc');
  assert.strictEqual(res.reused, true);
  assert.strictEqual(focusedId, 'term-abc');
});

test('TerminalLauncher handles stale terminal by spawning new tab', async () => {
  const processesById = new Map();
  const executedCommands = [];
  const inputsSent = [];

  const launcher = new TerminalLauncher({
    getServices: () => ({
      commandsService: {
        executeCommand: async (cmd) => {
          executedCommands.push(cmd);
          processesById.set('term-new', {
            input: async (text) => { inputsSent.push(text); }
          });
        }
      },
      terminalService: {
        processesById,
        focus: () => {}
      }
    }),
    delayMs: 1
  });

  // Track an ID that no longer exists in processesById
  launcher.scriptToTerminalMap.set(getScriptTerminalKey('test', null), 'term-dead');

  const res = await launcher.openScriptTerminal('test', null, false);

  assert.strictEqual(res.action, 'spawned');
  assert.strictEqual(res.terminalId, 'term-new');
  assert.strictEqual(res.reused, false);
  assert.strictEqual(executedCommands[0], 'openNewTerminalTab');
  assert.strictEqual(inputsSent[0], 'scriptdeck logs test\r\n');
  assert.strictEqual(launcher.getTrackedTerminalId('test', null), 'term-new');
});

test('isTerminalProcessAlive detects disposed or exited terminals', () => {
  assert.strictEqual(isTerminalProcessAlive(null), false);
  assert.strictEqual(isTerminalProcessAlive({ isDisposed: true }), false);
  assert.strictEqual(isTerminalProcessAlive({ disposed: true }), false);
  assert.strictEqual(isTerminalProcessAlive({ disposed: () => true }), false);
  assert.strictEqual(isTerminalProcessAlive({ exitCode: 1 }), false);
  assert.strictEqual(isTerminalProcessAlive({ exitCode: 0 }), false);
  assert.strictEqual(isTerminalProcessAlive({ isStale: true }), false);
  assert.strictEqual(isTerminalProcessAlive({ isStale: () => true }), false);

  // Alive terminal process
  assert.strictEqual(isTerminalProcessAlive({
    isDisposed: false,
    disposed: false,
    exitCode: undefined
  }), true);
});

test('isTerminalAlive checks focusHandlers and underlying processes', () => {
  const focusHandlers = new Map();
  const processesById = new Map();

  // 1. In processesById but NOT in focusHandlers (tab closed in UI)
  processesById.set('term-closed', { isDisposed: false });
  assert.strictEqual(isTerminalAlive('term-closed', { focusHandlers, processesById }), false);

  // 2. In focusHandlers and alive in processesById
  focusHandlers.set('term-open', () => {});
  processesById.set('term-open', { isDisposed: false });
  assert.strictEqual(isTerminalAlive('term-open', { focusHandlers, processesById }), true);

  // 3. In focusHandlers but marked disposed in processesById
  focusHandlers.set('term-disposed', () => {});
  processesById.set('term-disposed', { isDisposed: true });
  assert.strictEqual(isTerminalAlive('term-disposed', { focusHandlers, processesById }), false);
});

test('TerminalLauncher detects closed terminal tab and respawns new tab', async () => {
  const processesById = new Map();
  const focusHandlers = new Map();
  const executedCommands = [];
  const inputsSent = [];

  // Simulate a terminal tab that was closed: still in processesById, but isDisposed = true, and removed from focusHandlers
  processesById.set('term-old-closed', {
    title: 'powershell.exe',
    isDisposed: true,
    exitCode: 1
  });

  const launcher = new TerminalLauncher({
    getServices: () => ({
      commandsService: {
        executeCommand: async (cmd) => {
          executedCommands.push(cmd);
          processesById.set('term-new-tab', {
            isDisposed: false,
            input: async (text) => { inputsSent.push(text); }
          });
          focusHandlers.set('term-new-tab', () => {});
        }
      },
      terminalService: {
        processesById,
        focusHandlers,
        focus: (id) => focusHandlers.has(id)
      }
    }),
    delayMs: 1
  });

  // Track the closed terminal ID
  launcher.scriptToTerminalMap.set(getScriptTerminalKey('dev', 'my-proj'), 'term-old-closed');

  // Request logs: should detect term-old-closed is dead/closed, clear it, and spawn a new tab
  const res = await launcher.openScriptTerminal('dev', 'my-proj', true);

  assert.strictEqual(res.action, 'spawned');
  assert.strictEqual(res.terminalId, 'term-new-tab');
  assert.strictEqual(res.reused, false);
  assert.strictEqual(executedCommands[0], 'openNewTerminalTab');
  assert.strictEqual(inputsSent[0], 'scriptdeck attach dev --project my-proj\r\n');
  assert.strictEqual(launcher.getTrackedTerminalId('dev', 'my-proj'), 'term-new-tab');
});

test('TerminalLauncher proc.onExit callback purges tracked terminal key', async () => {
  const processesById = new Map();
  let exitCallback = null;

  const launcher = new TerminalLauncher({
    getServices: () => ({
      commandsService: {
        executeCommand: async () => {
          processesById.set('term-tracked', {
            isDisposed: false,
            input: async () => {},
            onExit: (cb) => { exitCallback = cb; }
          });
        }
      },
      terminalService: {
        processesById,
        focus: () => true
      }
    }),
    delayMs: 1
  });

  await launcher.openScriptTerminal('build', null, false);
  assert.strictEqual(launcher.getTrackedTerminalId('build', null), 'term-tracked');

  // Trigger onExit
  assert.ok(exitCallback);
  exitCallback(0);

  // Key should be purged immediately
  assert.strictEqual(launcher.getTrackedTerminalId('build', null), null);
});

test('formatTerminalCommand treats needs_interaction as attachable and quotes unsafe args', () => {
  assert.strictEqual(
    formatTerminalCommand('setup', 'my-proj', 'needs_interaction'),
    'scriptdeck attach setup --project my-proj'
  );
  assert.strictEqual(
    formatTerminalCommand('build:prod', 'My App', 'running'),
    'scriptdeck attach build:prod --project "My App"'
  );
});

test('TerminalLauncher re-probes services when stale and invokes onError fallback when unavailable', async () => {
  let forceRefreshCalls = 0;
  let errorPayload = null;

  const launcher = new TerminalLauncher({
    getServices: (forceRefresh) => {
      if (forceRefresh) forceRefreshCalls++;
      return { commandsService: null, terminalService: null };
    },
    onError: (err) => { errorPayload = err; },
    delayMs: 1
  });

  const res = await launcher.openScriptTerminal('dev', 'my-app', 'running');
  assert.strictEqual(forceRefreshCalls, 1);
  assert.strictEqual(res.action, 'failed');
  assert.strictEqual(res.command, 'scriptdeck attach dev --project my-app');
  assert.ok(errorPayload);
  assert.strictEqual(errorPayload.command, 'scriptdeck attach dev --project my-app');
});
