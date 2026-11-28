import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  registerMcpInConfig,
  registerMcpInCodexToml,
  unregisterMcpInConfig,
  unregisterMcpInCodexToml,
  getAgentConfigPaths,
  getMcpServerConfig,
  copyDirRecursive,
  parseSetupArgs,
  configureGlobalAgentRules,
  registerHookInSettings,
  unregisterHookInSettings,
  setupAgent
} from '../../../scripts/setup-agent.js';
import { DaemonClient } from '../src/daemon-client.js';
import { readAgentRulesConfig, SCRIPTDECK_MARKER_START, SCRIPTDECK_MARKER_END } from '../src/agent-rules.js';
import { uninstallScriptDeck } from '../../../scripts/uninstall-plugin.js';

test('installer: getAgentConfigPaths returns valid path structure', () => {
  const paths = getAgentConfigPaths();
  assert.ok(paths);
  assert.ok('antigravityConfig' in paths);
  assert.ok('antigravityMcp' in paths);
  assert.ok('geminiCliSettings' in paths);
  assert.ok('claudeCode' in paths);
  assert.ok('cursor' in paths);
  assert.ok('codexToml' in paths);

  const serverCfg = getMcpServerConfig();
  assert.strictEqual(serverCfg.command, process.execPath);
  assert.ok(serverCfg.args[0].endsWith('scriptdeck.js'));
  assert.strictEqual(serverCfg.args[1], 'mcp');
});

test('installer: registerMcpInConfig creates config non-destructively in existing directory', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-installer-test-'));
  const testConfigPath = path.join(tmpDir, 'test_mcp_config.json');

  try {
    // 1. Initial creation
    const created = registerMcpInConfig(testConfigPath, 'scriptdeck', { command: 'scriptdeck', args: ['mcp'] });
    assert.strictEqual(created, true);

    const data = JSON.parse(fs.readFileSync(testConfigPath, 'utf8'));
    assert.ok(data.mcpServers);
    assert.deepStrictEqual(data.mcpServers.scriptdeck, { command: 'scriptdeck', args: ['mcp'] });

    // 2. Non-destructive update preserving other servers
    data.mcpServers.otherServer = { command: 'other', args: [] };
    data.customSetting = 123;
    fs.writeFileSync(testConfigPath, JSON.stringify(data, null, 2), 'utf8');

    const updated = registerMcpInConfig(testConfigPath, 'scriptdeck', { command: 'scriptdeck', args: ['mcp', '--port', '54321'] });
    assert.strictEqual(updated, true);

    const reloaded = JSON.parse(fs.readFileSync(testConfigPath, 'utf8'));
    assert.strictEqual(reloaded.customSetting, 123);
    assert.deepStrictEqual(reloaded.mcpServers.otherServer, { command: 'other', args: [] });
    assert.deepStrictEqual(reloaded.mcpServers.scriptdeck, { command: 'scriptdeck', args: ['mcp', '--port', '54321'] });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('installer: registerMcpInConfig returns false if parent directory does not exist', () => {
  const nonExistent = path.join(os.tmpdir(), 'fake-nonexistent-dir-' + Date.now(), 'mcp.json');
  const result = registerMcpInConfig(nonExistent);
  assert.strictEqual(result, false);
});

test('installer: registerMcpInCodexToml writes and updates TOML idempotently', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-codex-test-'));
  const tomlPath = path.join(tmpDir, 'config.toml');

  try {
    fs.writeFileSync(tomlPath, '[windows]\nsandbox = "elevated"\n', 'utf8');
    const ok1 = registerMcpInCodexToml(tomlPath, 'scriptdeck', {
      command: 'C:\\node.exe',
      args: ['E:\\cli\\scriptdeck.js', 'mcp']
    });
    assert.strictEqual(ok1, true);
    let content = fs.readFileSync(tomlPath, 'utf8');
    assert.ok(content.includes('[mcp_servers.scriptdeck]'));
    assert.ok(content.includes('C:/node.exe'));
    assert.ok(content.includes('[windows]'));

    // Update idempotently without duplicating
    const ok2 = registerMcpInCodexToml(tomlPath, 'scriptdeck', {
      command: 'C:\\node2.exe',
      args: ['E:\\cli\\scriptdeck.js', 'mcp']
    });
    assert.strictEqual(ok2, true);
    content = fs.readFileSync(tomlPath, 'utf8');
    assert.strictEqual(content.match(/\[mcp_servers\.scriptdeck\]/g).length, 1);
    assert.ok(content.includes('C:/node2.exe'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('installer: copyDirRecursive copies files while respecting exclusions', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-copy-test-'));
  const srcDir = path.join(tmpDir, 'src');
  const destDir = path.join(tmpDir, 'dest');

  try {
    fs.mkdirSync(path.join(srcDir, 'skills'), { recursive: true });
    fs.mkdirSync(path.join(srcDir, 'sidecars'), { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'plugin.json'), '{}');
    fs.writeFileSync(path.join(srcDir, 'mcp_config.json'), '{}');
    fs.writeFileSync(path.join(srcDir, 'skills', 'SKILL.md'), 'hi');
    fs.writeFileSync(path.join(srcDir, 'sidecars', 'sidecar.json'), '{}');

    copyDirRecursive(srcDir, destDir, new Set(['sidecars', 'mcp_config.json']));
    assert.ok(fs.existsSync(path.join(destDir, 'plugin.json')));
    assert.ok(fs.existsSync(path.join(destDir, 'skills', 'SKILL.md')));
    assert.ok(!fs.existsSync(path.join(destDir, 'sidecars')));
    assert.ok(!fs.existsSync(path.join(destDir, 'mcp_config.json')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('installer: parseSetupArgs handles flags and rejects conflicting combinations', () => {
  assert.strictEqual(parseSetupArgs([]).globalRule, null);
  assert.strictEqual(parseSetupArgs(['--', '--global-rule']).globalRule, true);
  assert.strictEqual(parseSetupArgs(['-y']).globalRule, true);
  assert.strictEqual(parseSetupArgs(['--yes']).globalRule, true);
  assert.strictEqual(parseSetupArgs(['--no-global-rule']).globalRule, false);
  assert.strictEqual(parseSetupArgs(['-n']).globalRule, false);
  assert.strictEqual(parseSetupArgs(['--no']).globalRule, false);

  assert.throws(
    () => parseSetupArgs(['--global-rule', '--no-global-rule']),
    /Cannot combine/
  );
  assert.throws(() => parseSetupArgs(['-y', '-n']), /Cannot combine/);
});

test('installer: configureGlobalAgentRules prompts on first TTY run, persists choice, and honors opt-out on re-runs', async () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-setup-rules-'));
  fs.mkdirSync(path.join(homeDir, '.gemini'), { recursive: true });
  fs.mkdirSync(path.join(homeDir, '.codex'), { recursive: true });

  try {
    // 1. First TTY run declining prompt -> persists false, does not prompt on re-run
    let promptCount = 0;
    const declined = await configureGlobalAgentRules({
      homeDir,
      platform: 'linux',
      appDataDir: '',
      isTTY: true,
      promptFn: async () => {
        promptCount++;
        return false;
      }
    });
    assert.strictEqual(promptCount, 1);
    assert.strictEqual(declined.decision, 'disabled_by_prompt');
    assert.strictEqual(readAgentRulesConfig({ homeDir }).globalRulesEnabled, false);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'GEMINI.md')), false);

    // 2. Subsequent run without flags honors saved opt-out without prompting
    const rerunSkipped = await configureGlobalAgentRules({
      homeDir,
      platform: 'linux',
      appDataDir: '',
      isTTY: true,
      promptFn: async () => {
        promptCount++;
        return true;
      }
    });
    assert.strictEqual(promptCount, 1);
    assert.strictEqual(rerunSkipped.decision, 'skipped_saved_opt_out');
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'GEMINI.md')), false);

    // 3. Explicit --global-rule overrides saved opt-out and updates preference
    const flagEnabled = await configureGlobalAgentRules({
      homeDir,
      platform: 'linux',
      appDataDir: '',
      argv: ['--global-rule'],
      isTTY: false
    });
    assert.strictEqual(flagEnabled.decision, 'enabled_by_flag');
    assert.strictEqual(readAgentRulesConfig({ homeDir }).globalRulesEnabled, true);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'GEMINI.md')), true);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.codex', 'AGENTS.md')), true);

    // 4. Subsequent re-run updates stale marker block automatically when saved true
    const geminiPath = path.join(homeDir, '.gemini', 'GEMINI.md');
    fs.writeFileSync(geminiPath, `${SCRIPTDECK_MARKER_START}\nstale\n${SCRIPTDECK_MARKER_END}\n`, 'utf8');
    const rerunApplied = await configureGlobalAgentRules({
      homeDir,
      platform: 'linux',
      appDataDir: '',
      isTTY: false
    });
    assert.strictEqual(rerunApplied.decision, 'reapplied_saved_opt_in');
    assert.ok(!fs.readFileSync(geminiPath, 'utf8').includes('stale'));

    // 5. Explicit --no-global-rule removes blocks and persists false
    const flagDisabled = await configureGlobalAgentRules({
      homeDir,
      platform: 'linux',
      appDataDir: '',
      argv: ['--no-global-rule'],
      isTTY: false
    });
    assert.strictEqual(flagDisabled.decision, 'disabled_by_flag');
    assert.strictEqual(readAgentRulesConfig({ homeDir }).globalRulesEnabled, false);
    assert.strictEqual(fs.existsSync(geminiPath), false);
  } finally {
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
});

test('installer: non-TTY first setup without flags skips safely without locking in opt-out', async () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-setup-nontty-'));
  fs.mkdirSync(path.join(homeDir, '.gemini'), { recursive: true });
  const logs = [];

  try {
    let promptCalled = false;
    const res = await configureGlobalAgentRules({
      homeDir,
      platform: 'linux',
      appDataDir: '',
      isTTY: false,
      promptFn: async () => {
        promptCalled = true;
        return true;
      },
      log: (msg) => logs.push(msg)
    });

    assert.strictEqual(promptCalled, false);
    assert.strictEqual(res.decision, 'skipped_non_tty');
    assert.strictEqual(res.globalRulesEnabled, null);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'GEMINI.md')), false);
    assert.strictEqual(readAgentRulesConfig({ homeDir }).globalRulesEnabled, null);
    assert.ok(logs.some(l => l.includes('scriptdeck rules enable --global')));
  } finally {
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
});

test('installer: setupAgent in staged mode writes stable launchers, real plugin copy, sidecar, and MCP configs', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-staged-setup-'));
  const homeDir = path.join(tmpRoot, 'home');
  const scriptdeckHome = path.join(homeDir, '.scriptdeck');
  const stagedRoot = path.join(scriptdeckHome, 'versions', '2.1.0');

  try {
    // Prepare minimal staged runtime tree + pre-existing agent directories
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'dist'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'core', 'src'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'cli', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(stagedRoot, 'runtime-manifest.json'), JSON.stringify({ version: '2.1.0' }), 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'plugin.json'), JSON.stringify({ name: 'scriptdeck', version: '2.1.0' }), 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck', 'SKILL.md'), '# Skill v2.1.0', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'dist', 'ui-bundle.js'), '// bundle', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'core', 'src', 'index.js'), '// core', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'cli', 'bin', 'scriptdeck.js'), '// cli', 'utf8');

    fs.mkdirSync(path.join(homeDir, '.gemini', 'config'), { recursive: true });
    fs.mkdirSync(path.join(homeDir, '.cursor'), { recursive: true });
    fs.mkdirSync(path.join(homeDir, '.codex'), { recursive: true });

    await setupAgent({
      mode: 'staged',
      stagedRoot,
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      isTTY: false,
      skipSidecarNotify: true,
      silent: true
    });

    const currentJson = JSON.parse(fs.readFileSync(path.join(scriptdeckHome, 'current.json'), 'utf8'));
    assert.strictEqual(currentJson.version, '2.1.0');
    assert.ok(fs.existsSync(path.join(scriptdeckHome, 'launch-core.mjs')));
    assert.ok(fs.existsSync(path.join(scriptdeckHome, 'launch-cli.mjs')));
    assert.ok(fs.existsSync(path.join(scriptdeckHome, 'bin', 'scriptdeck')));
    assert.ok(fs.existsSync(path.join(scriptdeckHome, 'bin', 'scriptdeck.cmd')));

    const pluginDest = path.join(homeDir, '.gemini', 'config', 'plugins', 'scriptdeck');
    assert.strictEqual(fs.lstatSync(pluginDest).isSymbolicLink(), false);
    assert.ok(fs.existsSync(path.join(pluginDest, 'plugin.json')));
    assert.ok(fs.existsSync(path.join(pluginDest, 'dist', 'ui-bundle.js')));

    const sidecar = JSON.parse(fs.readFileSync(path.join(homeDir, '.gemini', 'config', 'sidecars', 'scriptdeck', 'sidecar.json'), 'utf8'));
    assert.ok(sidecar.args[0].endsWith('launch-core.mjs'));

    const agyMcp = JSON.parse(fs.readFileSync(path.join(homeDir, '.gemini', 'config', 'mcp_config.json'), 'utf8'));
    assert.ok(agyMcp.mcpServers.scriptdeck.args[0].endsWith('launch-cli.mjs'));
    assert.strictEqual(agyMcp.mcpServers.scriptdeck.args[1], 'mcp');

    const cursorMcp = JSON.parse(fs.readFileSync(path.join(homeDir, '.cursor', 'mcp.json'), 'utf8'));
    assert.ok(cursorMcp.mcpServers.scriptdeck.args[0].endsWith('launch-cli.mjs'));

    const codexToml = fs.readFileSync(path.join(homeDir, '.codex', 'config.toml'), 'utf8');
    assert.ok(codexToml.includes('launch-cli.mjs'));

    assert.ok(fs.existsSync(path.join(homeDir, '.cursor', 'skills', 'scriptdeck', 'SKILL.md')));

    // DaemonClient resolves staged core entrypoint cleanly
    const client = new DaemonClient(54321);
    const resolvedCore = client.resolveCoreEntry({ homeDir, scriptdeckHome });
    assert.ok(fs.existsSync(resolvedCore));

    // Unregister helpers clean up MCP cleanly
    assert.strictEqual(unregisterMcpInConfig(path.join(homeDir, '.cursor', 'mcp.json')), true);
    assert.strictEqual(unregisterMcpInCodexToml(path.join(homeDir, '.codex', 'config.toml')), true);
    assert.strictEqual(fs.readFileSync(path.join(homeDir, '.codex', 'config.toml'), 'utf8').includes('scriptdeck'), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('installer: setupAgent in dev mode points sidecar and MCP directly to repo checkout without touching ~/.scriptdeck/bin', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-dev-setup-'));
  const homeDir = path.join(tmpRoot, 'home');
  const scriptdeckHome = path.join(homeDir, '.scriptdeck');
  fs.mkdirSync(path.join(homeDir, '.gemini', 'config'), { recursive: true });

  try {
    await setupAgent({
      mode: 'dev',
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      isTTY: false,
      skipNpmLink: true,
      skipSidecarNotify: true,
      silent: true
    });

    const sidecar = JSON.parse(fs.readFileSync(path.join(homeDir, '.gemini', 'config', 'sidecars', 'scriptdeck', 'sidecar.json'), 'utf8'));
    assert.ok(sidecar.args[0].endsWith('/apps/core/src/index.js'));

    const agyMcp = JSON.parse(fs.readFileSync(path.join(homeDir, '.gemini', 'config', 'mcp_config.json'), 'utf8'));
    assert.ok(agyMcp.mcpServers.scriptdeck.args[0].endsWith('scriptdeck.js'));
    assert.strictEqual(fs.existsSync(path.join(scriptdeckHome, 'bin')), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('installer: uninstallScriptDeck removes sidecar/plugin/staged runtime and preserves config unless --purge is set', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-uninstall-test-'));
  const homeDir = path.join(tmpRoot, 'home');
  const scriptdeckHome = path.join(homeDir, '.scriptdeck');
  const stagedRoot = path.join(scriptdeckHome, 'versions', '2.1.0');

  try {
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'core', 'src'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'cli', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(stagedRoot, 'runtime-manifest.json'), JSON.stringify({ version: '2.1.0' }), 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'plugin.json'), '{}', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck', 'SKILL.md'), '# Skill', 'utf8');
    fs.mkdirSync(path.join(homeDir, '.gemini', 'config'), { recursive: true });
    fs.writeFileSync(path.join(homeDir, '.gemini', 'config', 'mcp_config.json'), JSON.stringify({}), 'utf8');
    fs.mkdirSync(path.join(homeDir, '.cursor'), { recursive: true });

    await setupAgent({
      mode: 'staged',
      stagedRoot,
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      isTTY: false,
      globalRule: true,
      skipSidecarNotify: true,
      silent: true
    });

    // Non-purge uninstall keeps config.json and MCP/rules while removing plugin/sidecar/staged files
    let stopped = false;
    await uninstallScriptDeck({
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      purge: false,
      skipSidecarNotify: true,
      silent: true,
      stopDaemonFn: async () => { stopped = true; }
    });

    assert.strictEqual(stopped, true);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'config', 'plugins', 'scriptdeck')), false);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'config', 'sidecars', 'scriptdeck')), false);
    assert.strictEqual(fs.existsSync(path.join(scriptdeckHome, 'versions')), false);
    assert.strictEqual(fs.existsSync(path.join(scriptdeckHome, 'bin')), false);
    assert.strictEqual(fs.existsSync(path.join(scriptdeckHome, 'config.json')), true);

    // Purge uninstall removes config.json, MCP registrations, skills, and global rule blocks
    await uninstallScriptDeck({
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      purge: true,
      skipDaemonStop: true,
      skipSidecarNotify: true,
      silent: true
    });

    assert.strictEqual(fs.existsSync(scriptdeckHome), false);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.cursor', 'skills', 'scriptdeck')), false);
    const cursorCfg = JSON.parse(fs.readFileSync(path.join(homeDir, '.cursor', 'mcp.json'), 'utf8'));
    assert.strictEqual(cursorCfg.mcpServers.scriptdeck, undefined);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'GEMINI.md')), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('installer: setupAgent wires cli-path.json and Gemini/Claude hooks idempotently while uninstall preserves third-party hooks', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-hooks-install-'));
  const homeDir = path.join(tmpRoot, 'home');
  const scriptdeckHome = path.join(homeDir, '.scriptdeck');
  const geminiSettings = path.join(homeDir, '.gemini', 'settings.json');
  const claudeDir = path.join(homeDir, '.claude');
  const claudeSettings = path.join(claudeDir, 'settings.json');

  try {
    fs.mkdirSync(path.join(homeDir, '.gemini', 'config'), { recursive: true });
    fs.mkdirSync(claudeDir, { recursive: true });

    // Seed pre-existing rtk and codebase-memory-mcp hooks
    fs.writeFileSync(geminiSettings, JSON.stringify({
      hooks: {
        BeforeTool: [
          { matcher: 'run_shell_command', hooks: [{ type: 'command', command: 'rtk-hook-gemini.sh' }] }
        ],
        SessionStart: [
          { matcher: 'startup', hooks: [{ type: 'command', command: 'cbm-session' }] }
        ]
      }
    }, null, 2), 'utf8');

    fs.writeFileSync(claudeSettings, JSON.stringify({
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'rtk hook claude' }] },
          { matcher: 'Grep|Glob', hooks: [{ type: 'command', command: 'cbm-code-discovery-gate.cmd' }] }
        ]
      }
    }, null, 2), 'utf8');

    const opts = {
      mode: 'dev',
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      isTTY: false,
      skipNpmLink: true,
      skipSidecarNotify: true,
      silent: true
    };

    // Run setupAgent twice to verify idempotency
    await setupAgent(opts);
    await setupAgent(opts);

    // 1. Plugin directory contains rules/AGENTS.md, hooks.json, hooks/pre-tool-use.mjs, and hooks/cli-path.json
    const pluginRoot = path.join(homeDir, '.gemini', 'config', 'plugins', 'scriptdeck');
    assert.strictEqual(fs.existsSync(path.join(pluginRoot, 'rules', 'AGENTS.md')), true);
    assert.strictEqual(fs.existsSync(path.join(pluginRoot, 'hooks.json')), true);
    assert.strictEqual(fs.existsSync(path.join(pluginRoot, 'hooks', 'pre-tool-use.mjs')), true);
    const cliPathJson = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'hooks', 'cli-path.json'), 'utf8'));
    assert.ok(cliPathJson.cliEntry.endsWith('scriptdeck.js'));

    // 2. Gemini CLI settings.json has rtk + 1 scriptdeck BeforeTool hook and intact SessionStart
    const geminiParsed = JSON.parse(fs.readFileSync(geminiSettings, 'utf8'));
    assert.strictEqual(geminiParsed.hooks.BeforeTool.length, 2);
    assert.strictEqual(geminiParsed.hooks.SessionStart.length, 1);

    // 3. Claude Code settings.json has rtk + cbm + 1 scriptdeck PreToolUse hook
    const claudeParsed = JSON.parse(fs.readFileSync(claudeSettings, 'utf8'));
    assert.strictEqual(claudeParsed.hooks.PreToolUse.length, 3);

    // 4. Uninstall cleans only ScriptDeck hooks, keeping rtk & cbm intact
    await uninstallScriptDeck({
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      purge: false,
      skipDaemonStop: true,
      skipSidecarNotify: true,
      silent: true
    });

    const geminiAfter = JSON.parse(fs.readFileSync(geminiSettings, 'utf8'));
    assert.strictEqual(geminiAfter.hooks.BeforeTool.length, 1);
    assert.strictEqual(geminiAfter.hooks.BeforeTool[0].hooks[0].command, 'rtk-hook-gemini.sh');

    const claudeAfter = JSON.parse(fs.readFileSync(claudeSettings, 'utf8'));
    assert.strictEqual(claudeAfter.hooks.PreToolUse.length, 2);
    assert.ok(claudeAfter.hooks.PreToolUse.every(e => !JSON.stringify(e).includes('scriptdeck')));

    // Direct helper test on missing dir returns false safely
    assert.strictEqual(
      registerHookInSettings(path.join(tmpRoot, 'nonexistent', 'settings.json'), {
        eventName: 'BeforeTool', matcher: 'run_shell_command', command: 'scriptdeck hook gemini'
      }),
      false
    );
    assert.strictEqual(unregisterHookInSettings(path.join(tmpRoot, 'nonexistent', 'settings.json'), 'BeforeTool'), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
