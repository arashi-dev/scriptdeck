import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  registerMcpInConfig,
  registerMcpInCodexToml,
  getAgentConfigPaths,
  getMcpServerConfig,
  copyDirRecursive,
  parseSetupArgs,
  configureGlobalAgentRules
} from '../../../scripts/setup-agent.js';
import { readAgentRulesConfig, SCRIPTDECK_MARKER_START, SCRIPTDECK_MARKER_END } from '../src/agent-rules.js';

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
