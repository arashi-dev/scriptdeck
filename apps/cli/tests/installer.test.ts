import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import {
  registerMcpInConfig,
  registerMcpInCodexToml,
  registerMcpInOpenCode,
  registerMcpInZed,
  getAgentConfigPaths,
  getMcpServerConfig,
  copyDirRecursive,
  parseSetupArgs,
  resolveSelectedAgents,
  resolveDefaultAllowed,
  configureGlobalAgentRules,
  unregisterHookInSettings,
  setupAgent,
  syncStagedIntegrations,
  ensureWindowsToastAumid,
  resolveWorkspaceRoot
} from '../../../scripts/setup-agent.ts';
import { DaemonClient } from '../src/daemon-client.ts';
import { readAgentRulesConfig } from '../src/agent-rules.ts';
import { uninstallScriptDeck, removeWindowsToastAumid } from '../../../scripts/uninstall-plugin.ts';

test('installer: getAgentConfigPaths returns valid 9-client path structure', () => {
  const paths = getAgentConfigPaths();
  assert.ok(paths);
  assert.ok('antigravityMcp' in paths);
  assert.ok('geminiCliSettings' in paths);
  assert.ok('claudeCode' in paths);
  assert.ok('cursor' in paths);
  assert.ok('codexToml' in paths);
  assert.ok('opencode' in paths);
  assert.ok('windsurfMcp' in paths);
  assert.ok('zedSettings' in paths);

  const serverCfg = getMcpServerConfig();
  assert.ok(serverCfg.command === process.execPath || serverCfg.command === 'bun');
  assert.ok(serverCfg.args[0]?.endsWith('scriptdeck.js') || serverCfg.args[0]?.endsWith('scriptdeck.ts'));
  assert.strictEqual(serverCfg.args[1], 'mcp');
});

test('installer: registerMcpInConfig creates config non-destructively in existing directory', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-installer-test-'));
  const testConfigPath = path.join(tmpDir, 'test_mcp_config.json');

  try {
    const created = registerMcpInConfig(testConfigPath, 'scriptdeck', { command: 'scriptdeck', args: ['mcp'] });
    assert.strictEqual(created, true);

    const data = JSON.parse(fs.readFileSync(testConfigPath, 'utf8')) as {
      customSetting?: number;
      mcpServers: Record<string, unknown>;
    };
    assert.deepStrictEqual(data.mcpServers.scriptdeck, { command: 'scriptdeck', args: ['mcp'] });

    data.mcpServers.otherServer = { command: 'other', args: [] };
    data.customSetting = 123;
    fs.writeFileSync(testConfigPath, JSON.stringify(data, null, 2), 'utf8');

    const updated = registerMcpInConfig(testConfigPath, 'scriptdeck', {
      command: 'scriptdeck',
      args: ['mcp', '--port', '54321']
    });
    assert.strictEqual(updated, true);

    const reloaded = JSON.parse(fs.readFileSync(testConfigPath, 'utf8')) as {
      customSetting?: number;
      mcpServers: Record<string, unknown>;
    };
    assert.strictEqual(reloaded.customSetting, 123);
    assert.deepStrictEqual(reloaded.mcpServers.otherServer, { command: 'other', args: [] });
    assert.deepStrictEqual(reloaded.mcpServers.scriptdeck, {
      command: 'scriptdeck',
      args: ['mcp', '--port', '54321']
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('installer: registerMcpInConfig returns false if parent directory does not exist', () => {
  const nonExistent = path.join(os.tmpdir(), 'fake-nonexistent-dir-' + Date.now(), 'mcp.json');
  assert.strictEqual(registerMcpInConfig(nonExistent), false);
});

test('installer: registerMcpInCodexToml, OpenCode, and Zed write idempotently', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-multi-mcp-'));
  const tomlPath = path.join(tmpDir, 'config.toml');
  const ocPath = path.join(tmpDir, 'opencode.json');
  const zedPath = path.join(tmpDir, 'settings.json');

  try {
    fs.writeFileSync(tomlPath, '[windows]\nsandbox = "elevated"\n', 'utf8');
    assert.strictEqual(
      registerMcpInCodexToml(tomlPath, 'scriptdeck', { command: 'C:\\node.exe', args: ['E:\\cli\\scriptdeck.js', 'mcp'] }),
      true
    );
    const content = fs.readFileSync(tomlPath, 'utf8');
    assert.ok(content.includes('[mcp_servers.scriptdeck]'));
    assert.ok(content.includes('C:/node.exe'));

    assert.strictEqual(registerMcpInOpenCode(ocPath, 'scriptdeck', { command: 'node', args: ['cli.js', 'mcp'] }), true);
    const oc = JSON.parse(fs.readFileSync(ocPath, 'utf8')) as {
      mcp: { scriptdeck: { type: string; command: string[] } };
    };
    assert.strictEqual(oc.mcp.scriptdeck.type, 'local');
    assert.deepStrictEqual(oc.mcp.scriptdeck.command, ['node', 'cli.js', 'mcp']);

    assert.strictEqual(registerMcpInZed(zedPath, 'scriptdeck', { command: 'node', args: ['cli.js', 'mcp'] }), true);
    const zed = JSON.parse(fs.readFileSync(zedPath, 'utf8')) as {
      context_servers: { scriptdeck: { source: string } };
    };
    assert.strictEqual(zed.context_servers.scriptdeck.source, 'custom');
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
    fs.mkdirSync(path.join(srcDir, 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'plugin.json'), '{}');
    fs.writeFileSync(path.join(srcDir, 'hooks.json'), '{}');
    fs.writeFileSync(path.join(srcDir, 'skills', 'SKILL.md'), 'hi');
    fs.writeFileSync(path.join(srcDir, 'hooks', 'pre-tool-use.mjs'), '{}');

    copyDirRecursive(srcDir, destDir, new Set(['hooks', 'hooks.json']));
    assert.ok(fs.existsSync(path.join(destDir, 'plugin.json')));
    assert.ok(fs.existsSync(path.join(destDir, 'skills', 'SKILL.md')));
    assert.ok(!fs.existsSync(path.join(destDir, 'hooks')));
    assert.ok(!fs.existsSync(path.join(destDir, 'hooks.json')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('installer: parseSetupArgs handles rule, agent, default-allowed, and --yes flags', () => {
  const empty = parseSetupArgs([]);
  assert.strictEqual(empty.yes, false);
  assert.strictEqual(empty.globalRule, null);
  assert.strictEqual(empty.defaultAllowed, null);
  assert.strictEqual(empty.agents, null);

  const custom = parseSetupArgs(['--agents', 'antigravity,claude', '--no-default-allowed', '-y']);
  assert.strictEqual(custom.yes, true);
  assert.strictEqual(custom.agents, 'antigravity,claude');
  assert.strictEqual(custom.defaultAllowed, false);
  assert.strictEqual(custom.globalRule, true);

  const yesWithOverrides = parseSetupArgs(['--yes', '--agents', 'claude', '--no-default-allowed', '--no-global-rule']);
  assert.strictEqual(yesWithOverrides.yes, true);
  assert.strictEqual(yesWithOverrides.agents, 'claude');
  assert.strictEqual(yesWithOverrides.defaultAllowed, false);
  assert.strictEqual(yesWithOverrides.globalRule, false);

  assert.throws(() => parseSetupArgs(['--global-rule', '--no-global-rule']), /Cannot combine/);
  assert.throws(() => parseSetupArgs(['--default-allowed', '--no-default-allowed']), /Cannot combine/);
});

test('installer: resolveSelectedAgents and resolveDefaultAllowed support TTY checklist and flags', async () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-select-agents-'));
  fs.mkdirSync(path.join(homeDir, '.gemini', 'config'), { recursive: true });
  fs.mkdirSync(path.join(homeDir, '.cursor'), { recursive: true });
  fs.mkdirSync(path.join(homeDir, '.codex'), { recursive: true });

  try {
    let seenClients: string[] = [];
    const picked = await resolveSelectedAgents({
      homeDir,
      platform: 'linux',
      appDataDir: '',
      isTTY: true,
      selectAgentsFn: async (clients: Array<{ id: string }>) => {
        seenClients = clients.map((c) => c.id);
        return ['antigravity', 'cursor'];
      }
    });
    assert.ok(seenClients.includes('antigravity'));
    assert.ok(seenClients.includes('cursor'));
    assert.ok(seenClients.includes('codex'));
    assert.deepStrictEqual(picked, ['antigravity', 'cursor']);

    const byFlag = await resolveSelectedAgents({
      homeDir,
      platform: 'linux',
      appDataDir: '',
      argv: ['--agents=codex']
    });
    assert.deepStrictEqual(byFlag, ['codex']);

    const defFalse = await resolveDefaultAllowed({
      homeDir,
      isTTY: true,
      promptFn: async () => false
    });
    assert.strictEqual(defFalse, false);
  } finally {
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
});

test('installer: configureGlobalAgentRules persists opt-out in config.yaml and non-TTY defaults to enabled', async () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-setup-rules-'));
  fs.mkdirSync(path.join(homeDir, '.gemini'), { recursive: true });
  fs.writeFileSync(path.join(homeDir, '.gemini', 'settings.json'), '{}', 'utf8');
  fs.mkdirSync(path.join(homeDir, '.codex'), { recursive: true });

  try {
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

    // Subsequent run honors opt-out without prompting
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

    // Explicit --global-rule overrides saved opt-out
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

    // Fresh non-TTY installs default to enabled across detected clients
    const homeDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-setup-nontty-'));
    try {
      fs.mkdirSync(path.join(homeDir2, '.gemini'), { recursive: true });
      fs.writeFileSync(path.join(homeDir2, '.gemini', 'settings.json'), '{}', 'utf8');
      const res = await configureGlobalAgentRules({
        homeDir: homeDir2,
        platform: 'linux',
        appDataDir: '',
        isTTY: false
      });
      assert.strictEqual(res.decision, 'enabled_non_tty_default');
      assert.strictEqual(fs.existsSync(path.join(homeDir2, '.gemini', 'GEMINI.md')), true);
    } finally {
      fs.rmSync(homeDir2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
});

test('installer: setupAgent in staged mode writes launchers, 9-client MCP, both skills, schema, and cleans legacy hooks', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-staged-setup-'));
  const homeDir = path.join(tmpRoot, 'home');
  const scriptdeckHome = path.join(homeDir, '.scriptdeck');
  const stagedRoot = path.join(scriptdeckHome, 'versions', '2.1.0');

  try {
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck-setup'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'dist', 'sidecar-ui'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'core', 'dist'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'cli', 'dist', 'bin'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'packages', 'shared', 'schemas'), { recursive: true });
    fs.writeFileSync(path.join(stagedRoot, 'runtime-manifest.json'), JSON.stringify({ version: '2.1.0' }), 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'plugin.json'), JSON.stringify({ name: 'scriptdeck', version: '2.1.0' }), 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck', 'SKILL.md'), '# Skill', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck-setup', 'SKILL.md'), '# Setup Skill', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'dist', 'sidecar-ui', 'index.html'), '<!doctype html>', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'dist', 'mcp-app.html'), '<!doctype html>', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'core', 'dist', 'index.js'), '// core', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'cli', 'dist', 'bin', 'scriptdeck.js'), '// cli', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'packages', 'shared', 'schemas', 'config.schema.json'), '{"title":"ScriptDeck"}', 'utf8');

    fs.mkdirSync(path.join(homeDir, '.gemini', 'config'), { recursive: true });
    fs.mkdirSync(path.join(homeDir, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(homeDir, '.cursor'), { recursive: true });
    fs.mkdirSync(path.join(homeDir, '.codex'), { recursive: true });
    fs.mkdirSync(path.join(homeDir, '.config', 'opencode'), { recursive: true });
    fs.mkdirSync(path.join(homeDir, '.codeium', 'windsurf'), { recursive: true });
    fs.mkdirSync(path.join(homeDir, '.config', 'zed'), { recursive: true });

    // Seed legacy ScriptDeck hook alongside third-party hooks
    const geminiSettings = path.join(homeDir, '.gemini', 'settings.json');
    fs.writeFileSync(
      geminiSettings,
      JSON.stringify(
        {
          hooks: {
            BeforeTool: [
              { matcher: 'run_shell_command', hooks: [{ type: 'command', command: 'rtk-hook-gemini.sh' }] },
              { matcher: 'run_shell_command', hooks: [{ type: 'command', command: 'node /home/.scriptdeck/launch-cli.mjs hook gemini' }] }
            ]
          }
        },
        null,
        2
      ),
      'utf8'
    );

    const claudeSettings = path.join(homeDir, '.claude', 'settings.json');
    fs.writeFileSync(
      claudeSettings,
      JSON.stringify(
        {
          hooks: {
            PreToolUse: [
              { matcher: 'Bash', hooks: [{ type: 'command', command: 'rtk hook claude' }] },
              { matcher: 'Bash', hooks: [{ type: 'command', command: 'node /home/.scriptdeck/launch-cli.mjs hook claude' }] }
            ]
          }
        },
        null,
        2
      ),
      'utf8'
    );

    await setupAgent({
      mode: 'staged',
      stagedRoot,
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      argv: ['--no-default-allowed'],
      isTTY: false,
      skipSidecarNotify: true,
      silent: true
    });

    // Global YAML prefs + local schema copy
    const cfg = readAgentRulesConfig({ homeDir });
    assert.strictEqual(cfg.defaultAllowed, false);
    assert.ok(fs.existsSync(path.join(scriptdeckHome, 'config.yaml')));
    assert.ok(fs.existsSync(path.join(scriptdeckHome, 'config.schema.json')));

    // Plugin excludes hooks and configures native sidecar web UI
    const pluginDest = path.join(homeDir, '.gemini', 'config', 'plugins', 'scriptdeck');
    assert.ok(fs.existsSync(path.join(pluginDest, 'plugin.json')));
    assert.strictEqual(fs.existsSync(path.join(pluginDest, 'hooks.json')), false);
    assert.strictEqual(fs.existsSync(path.join(pluginDest, 'hooks')), false);
    const sidecarCfg = JSON.parse(
      fs.readFileSync(path.join(homeDir, '.gemini', 'config', 'sidecars', 'scriptdeck', 'sidecar.json'), 'utf8')
    ) as {
      has_web_ui?: boolean;
      ui_config?: { views?: Array<{ entrypoint?: string; show_in_toolbar?: boolean }> };
    };
    assert.strictEqual(sidecarCfg.has_web_ui, true);
    assert.strictEqual(sidecarCfg.ui_config?.views?.[0]?.entrypoint, 'SIDECAR_UI_ENTRYPOINT_AUX_PANE');
    assert.strictEqual(sidecarCfg.ui_config?.views?.[0]?.show_in_toolbar, true);

    // Legacy hooks cleaned while keeping rtk intact
    const geminiAfter = JSON.parse(fs.readFileSync(geminiSettings, 'utf8')) as {
      hooks: { BeforeTool: Array<{ hooks: Array<{ command: string }> }> };
    };
    assert.strictEqual(geminiAfter.hooks.BeforeTool.length, 1);
    assert.strictEqual(geminiAfter.hooks.BeforeTool[0]?.hooks[0]?.command, 'rtk-hook-gemini.sh');
    const claudeAfter = JSON.parse(fs.readFileSync(claudeSettings, 'utf8')) as {
      hooks: { PreToolUse: unknown[] };
    };
    assert.strictEqual(claudeAfter.hooks.PreToolUse.length, 1);

    // 9-client MCP + both skills + Cursor .mdc
    assert.ok(fs.existsSync(path.join(homeDir, '.cursor', 'skills', 'scriptdeck', 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(homeDir, '.cursor', 'skills', 'scriptdeck-setup', 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(homeDir, '.cursor', 'rules', 'scriptdeck.mdc')));
    assert.ok((JSON.parse(fs.readFileSync(path.join(homeDir, '.config', 'opencode', 'opencode.json'), 'utf8')) as { mcp: { scriptdeck: unknown } }).mcp.scriptdeck);
    assert.ok((JSON.parse(fs.readFileSync(path.join(homeDir, '.codeium', 'windsurf', 'mcp_config.json'), 'utf8')) as { mcpServers: { scriptdeck: unknown } }).mcpServers.scriptdeck);
    assert.ok((JSON.parse(fs.readFileSync(path.join(homeDir, '.config', 'zed', 'settings.json'), 'utf8')) as { context_servers: { scriptdeck: unknown } }).context_servers.scriptdeck);

    // DaemonClient resolves staged core cleanly
    const client = new DaemonClient(54321);
    assert.ok(fs.existsSync(client.resolveCoreEntry({ homeDir, scriptdeckHome })));

    // Non-purge uninstall keeps config.yaml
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
    assert.strictEqual(fs.existsSync(path.join(scriptdeckHome, 'config.yaml')), true);
    assert.strictEqual(fs.existsSync(path.join(scriptdeckHome, 'bin')), false);

    // Purge uninstall cleans all clients + both skills + config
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
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.cursor', 'skills', 'scriptdeck-setup')), false);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.cursor', 'rules', 'scriptdeck.mdc')), false);
    assert.strictEqual((JSON.parse(fs.readFileSync(path.join(homeDir, '.config', 'opencode', 'opencode.json'), 'utf8')) as { mcp: { scriptdeck?: unknown } }).mcp.scriptdeck, undefined);
    assert.strictEqual((JSON.parse(fs.readFileSync(path.join(homeDir, '.config', 'zed', 'settings.json'), 'utf8')) as { context_servers: { scriptdeck?: unknown } }).context_servers.scriptdeck, undefined);

    assert.strictEqual(unregisterHookInSettings(path.join(tmpRoot, 'nonexistent', 'settings.json'), 'BeforeTool'), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('installer: syncStagedIntegrations previews dryRun, refreshes opted-in global rules, respects opt-out and selectedAgents', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-sync-integrations-'));
  const homeDir = path.join(tmpRoot, 'home');
  const scriptdeckHome = path.join(homeDir, '.scriptdeck');
  const stagedRoot = path.join(scriptdeckHome, 'versions', '2.2.0');

  try {
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck-setup'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'dist', 'sidecar-ui'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'core', 'dist'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'cli', 'dist', 'bin'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'packages', 'shared', 'schemas'), { recursive: true });
    fs.writeFileSync(path.join(stagedRoot, 'runtime-manifest.json'), JSON.stringify({ version: '2.2.0' }), 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'plugin.json'), JSON.stringify({ name: 'scriptdeck', version: '2.2.0' }), 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck', 'SKILL.md'), '# Skill', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck-setup', 'SKILL.md'), '# Setup Skill', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'dist', 'sidecar-ui', 'index.html'), '<!doctype html>', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'dist', 'mcp-app.html'), '<!doctype html>', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'core', 'dist', 'index.js'), '// core', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'cli', 'dist', 'bin', 'scriptdeck.js'), '// cli', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'packages', 'shared', 'schemas', 'config.schema.json'), '{"title":"ScriptDeck"}', 'utf8');

    fs.mkdirSync(path.join(homeDir, '.gemini', 'config'), { recursive: true });
    fs.writeFileSync(path.join(homeDir, '.gemini', 'settings.json'), '{}', 'utf8');
    fs.mkdirSync(path.join(homeDir, '.claude'), { recursive: true });
    fs.mkdirSync(scriptdeckHome, { recursive: true });
    fs.writeFileSync(
      path.join(scriptdeckHome, 'config.json'),
      JSON.stringify({
        globalRulesEnabled: true,
        selectedAgents: ['antigravity', 'gemini']
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(homeDir, '.gemini', 'GEMINI.md'),
      'Custom user rule\n\n<!-- scriptdeck:start -->\n# Old Rule\n<!-- scriptdeck:end -->\n',
      'utf8'
    );

    const dryReport = await syncStagedIntegrations({
      mode: 'staged',
      stagedRoot,
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      dryRun: true
    });
    assert.strictEqual(dryReport.ok, true);
    assert.strictEqual(dryReport.dryRun, true);
    assert.strictEqual(dryReport.configMigrated, true);
    assert.strictEqual(dryReport.hasImpactfulChanges, true);
    assert.strictEqual(dryReport.rulesChanges.length, 1);
    assert.strictEqual((dryReport.newlyDetectedClients as Array<{ id: string }>).some((c) => c.id === 'claude'), true);
    assert.strictEqual(fs.existsSync(path.join(scriptdeckHome, 'config.yaml')), false);
    assert.ok(fs.readFileSync(path.join(homeDir, '.gemini', 'GEMINI.md'), 'utf8').includes('# Old Rule'));

    const applyReport = await syncStagedIntegrations({
      mode: 'staged',
      stagedRoot,
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      dryRun: false,
      silent: true
    });
    assert.strictEqual(applyReport.ok, true);
    assert.strictEqual(applyReport.rulesChanges.length, 1);
    const updatedGeminiMd = fs.readFileSync(path.join(homeDir, '.gemini', 'GEMINI.md'), 'utf8');
    assert.ok(updatedGeminiMd.includes('Custom user rule'));
    assert.ok(updatedGeminiMd.includes('MCP only (no CLI)'));
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.claude', 'CLAUDE.md')), false);

    // Opt-out respects global_rules_enabled: false
    fs.writeFileSync(path.join(homeDir, '.gemini', 'GEMINI.md'), 'No rule here\n', 'utf8');
    const yamlCfg = fs
      .readFileSync(path.join(scriptdeckHome, 'config.yaml'), 'utf8')
      .replace('global_rules_enabled: true', 'global_rules_enabled: false');
    fs.writeFileSync(path.join(scriptdeckHome, 'config.yaml'), yamlCfg, 'utf8');

    const optOutReport = await syncStagedIntegrations({
      mode: 'staged',
      stagedRoot,
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      dryRun: false,
      silent: true
    });
    assert.strictEqual(optOutReport.rulesChanges.length, 0);
    assert.strictEqual(fs.readFileSync(path.join(homeDir, '.gemini', 'GEMINI.md'), 'utf8'), 'No rule here\n');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

class MockWizardInput extends EventEmitter {
  isTTY = true;
  isRaw = false;
  setRawMode(flag: boolean): this {
    this.isRaw = flag;
    return this;
  }
  resume(): this {
    return this;
  }
  pause(): this {
    return this;
  }
}

class MockWizardOutput extends EventEmitter {
  isTTY = true;
  columns = 100;
  chunks: string[] = [];
  write(chunk: string): boolean {
    this.chunks.push(chunk);
    return true;
  }
  text(): string {
    return this.chunks.join('');
  }
}

function createFakeStagedRoot(stagedRoot: string, version = '2.3.0'): void {
  fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck'), { recursive: true });
  fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck-setup'), { recursive: true });
  fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'dist', 'sidecar-ui'), { recursive: true });
  fs.mkdirSync(path.join(stagedRoot, 'apps', 'core', 'dist'), { recursive: true });
  fs.mkdirSync(path.join(stagedRoot, 'apps', 'cli', 'dist', 'bin'), { recursive: true });
  fs.mkdirSync(path.join(stagedRoot, 'packages', 'shared', 'schemas'), { recursive: true });
  fs.writeFileSync(path.join(stagedRoot, 'runtime-manifest.json'), JSON.stringify({ version }), 'utf8');
  fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'plugin.json'), JSON.stringify({ name: 'scriptdeck', version }), 'utf8');
  fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck', 'SKILL.md'), '# Skill', 'utf8');
  fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck-setup', 'SKILL.md'), '# Setup Skill', 'utf8');
  fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'dist', 'sidecar-ui', 'index.html'), '<!doctype html>', 'utf8');
  fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'dist', 'mcp-app.html'), '<!doctype html>', 'utf8');
  fs.writeFileSync(path.join(stagedRoot, 'apps', 'core', 'dist', 'index.js'), '// core', 'utf8');
  fs.writeFileSync(path.join(stagedRoot, 'apps', 'cli', 'dist', 'bin', 'scriptdeck.js'), '// cli', 'utf8');
  fs.writeFileSync(path.join(stagedRoot, 'packages', 'shared', 'schemas', 'config.schema.json'), '{"title":"ScriptDeck"}', 'utf8');
}

function scheduleKeySequence(inStream: MockWizardInput, keys: string[]): void {
  let delay = 5;
  for (const key of keys) {
    setTimeout(() => {
      inStream.emit('data', Buffer.from(key));
    }, delay);
    delay += 8;
  }
}

test('installer: setupAgent interactive wizard supports back-navigation, prefilled re-runs, Step 3 skip, and --yes', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-wizard-flow-'));
  const homeDir = path.join(tmpRoot, 'home');
  const scriptdeckHome = path.join(homeDir, '.scriptdeck');
  const stagedRoot = path.join(scriptdeckHome, 'versions', '2.3.0');

  try {
    createFakeStagedRoot(stagedRoot, '2.3.0');
    fs.mkdirSync(path.join(homeDir, '.gemini', 'config'), { recursive: true });
    fs.writeFileSync(path.join(homeDir, '.gemini', 'settings.json'), '{}', 'utf8');
    fs.mkdirSync(path.join(homeDir, '.claude'), { recursive: true });

    // 1. Fresh interactive run (detected order: antigravity, gemini, claude):
    //    Step 1: deselect Gemini CLI -> Antigravity + Claude Code
    //    Step 2: Enter (Accept Run via ScriptDeck by default)
    //    Step 3: Backspace (return to Step 2)
    //    Step 2: Down (Require explicit opt-in), Enter
    //    Step 3: Down (Skip global rules), Enter -> installs immediately
    const in1 = new MockWizardInput();
    const out1 = new MockWizardOutput();
    const logs1: string[] = [];
    scheduleKeySequence(in1, [
      '\x1b[B', ' ', '\r',
      '\r',
      '\x7f',
      '\x1b[B', '\r',
      '\x1b[B', '\r'
    ]);

    const ok1 = await setupAgent({
      mode: 'staged',
      stagedRoot,
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      stdin: in1 as unknown as NodeJS.ReadStream,
      stdout: out1 as unknown as NodeJS.WriteStream,
      noColor: true,
      skipSidecarNotify: true,
      log: (...args: unknown[]) => logs1.push(args.map(String).join(' '))
    });
    assert.strictEqual(ok1, true);
    const cfg1 = readAgentRulesConfig({ homeDir, scriptdeckHome });
    assert.deepStrictEqual(cfg1.selectedAgents, ['antigravity', 'claude']);
    assert.strictEqual(cfg1.defaultAllowed, false);
    assert.strictEqual(cfg1.globalRulesEnabled, false);
    assert.ok(out1.text().includes('Step 1 of 3'));
    assert.ok(out1.text().includes('Run via ScriptDeck by default'));
    assert.ok(out1.text().includes('Opt-in'));
    assert.ok(out1.text().includes('Step 3 of 3'));
    assert.ok(logs1.some((l) => l.includes('setup complete!')));

    // 2. Interactive re-run still opens wizard pre-filled with saved choices (Enter, Enter, Enter keeps them)
    const in2 = new MockWizardInput();
    const out2 = new MockWizardOutput();
    scheduleKeySequence(in2, ['\r', '\r', '\r']);
    const ok2 = await setupAgent({
      mode: 'staged',
      stagedRoot,
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      stdin: in2 as unknown as NodeJS.ReadStream,
      stdout: out2 as unknown as NodeJS.WriteStream,
      noColor: true,
      skipSidecarNotify: true,
      log: () => {}
    });
    assert.strictEqual(ok2, true);
    assert.ok(out2.text().includes('Step 1 of 3'));
    const cfg2 = readAgentRulesConfig({ homeDir, scriptdeckHome });
    assert.deepStrictEqual(cfg2.selectedAgents, ['antigravity', 'claude']);
    assert.strictEqual(cfg2.defaultAllowed, false);
    assert.strictEqual(cfg2.globalRulesEnabled, false);

    // 3. --yes skips all interactive prompts even in TTY and applies defaults + explicit overrides
    const in3 = new MockWizardInput();
    const out3 = new MockWizardOutput();
    const ok3 = await setupAgent({
      mode: 'staged',
      stagedRoot,
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      argv: ['--yes', '--agents', 'antigravity,claude', '--default-allowed'],
      stdin: in3 as unknown as NodeJS.ReadStream,
      stdout: out3 as unknown as NodeJS.WriteStream,
      noColor: true,
      skipSidecarNotify: true,
      log: () => {}
    });
    assert.strictEqual(ok3, true);
    assert.strictEqual(out3.text(), '');
    const cfg3 = readAgentRulesConfig({ homeDir, scriptdeckHome });
    assert.deepStrictEqual(cfg3.selectedAgents, ['antigravity', 'claude']);
    assert.strictEqual(cfg3.defaultAllowed, true);
    assert.strictEqual(cfg3.globalRulesEnabled, true);

    // 4. Selecting only Claude Desktop (no rule support) skips Step 3 cleanly
    const desktopHome = path.join(tmpRoot, 'desktop-home');
    const desktopAppData = path.join(desktopHome, 'AppData', 'Roaming');
    const desktopScriptDeck = path.join(desktopHome, '.scriptdeck');
    fs.mkdirSync(path.join(desktopAppData, 'Claude'), { recursive: true });
    const in4 = new MockWizardInput();
    const out4 = new MockWizardOutput();
    const logs4: string[] = [];
    scheduleKeySequence(in4, ['\r', '\r']);
    const ok4 = await setupAgent({
      mode: 'staged',
      stagedRoot,
      homeDir: desktopHome,
      scriptdeckHome: desktopScriptDeck,
      appDataDir: desktopAppData,
      platform: 'win32',
      stdin: in4 as unknown as NodeJS.ReadStream,
      stdout: out4 as unknown as NodeJS.WriteStream,
      noColor: true,
      skipSidecarNotify: true,
      log: (...args: unknown[]) => logs4.push(args.map(String).join(' '))
    });
    assert.strictEqual(ok4, true);
    assert.ok(!out4.text().includes('Step 3 of 3'));
    assert.ok(logs4.some((l) => l.includes('Global AI rules: skipped')));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('installer: Windows toast AUMID registration and uninstall cleanup run with windowsHide and temp-home guards', async () => {
  const regCalls: Array<{ file: string; args: string[]; opts: Record<string, unknown> }> = [];
  const registered = ensureWindowsToastAumid({
    platform: 'win32',
    execFileSyncFn: (file, args, opts) => {
      regCalls.push({ file, args, opts });
    }
  });
  assert.strictEqual(registered, true);
  assert.strictEqual(regCalls.length, 1);
  assert.strictEqual(regCalls[0]?.file, 'reg');
  assert.ok(regCalls[0]?.args.includes('HKCU\\Software\\Classes\\AppUserModelId\\ScriptDeck'));
  assert.strictEqual(regCalls[0]?.opts.windowsHide, true);

  // Skips on non-win32 and dryRun
  assert.strictEqual(ensureWindowsToastAumid({ platform: 'linux', execFileSyncFn: () => {} }), false);
  assert.strictEqual(ensureWindowsToastAumid({ platform: 'win32', dryRun: true, execFileSyncFn: () => {} }), false);

  const delCalls: Array<{ file: string; args: string[]; opts: Record<string, unknown> }> = [];
  const removed = removeWindowsToastAumid({
    platform: 'win32',
    execFileSyncFn: (file, args, opts) => {
      delCalls.push({ file, args, opts });
    }
  });
  assert.strictEqual(removed, true);
  assert.strictEqual(delCalls.length, 1);
  assert.strictEqual(delCalls[0]?.file, 'reg');
  assert.ok(delCalls[0]?.args.includes('delete'));
  assert.ok(delCalls[0]?.args.includes('HKCU\\Software\\Classes\\AppUserModelId\\ScriptDeck'));
  assert.strictEqual(delCalls[0]?.opts.windowsHide, true);

  // Wired through syncStagedIntegrations and uninstallScriptDeck via injectable hooks
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-aumid-flow-'));
  try {
    let hookRegCalled = 0;
    let hookUnregCalled = 0;
    const stagedRoot = path.join(tmpRoot, 'staged');
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity'), { recursive: true });
    fs.writeFileSync(path.join(stagedRoot, 'runtime-manifest.json'), JSON.stringify({ version: '1.3.1' }), 'utf8');

    const syncRes = await syncStagedIntegrations({
      mode: 'staged',
      stagedRoot,
      homeDir: tmpRoot,
      scriptdeckHome: path.join(tmpRoot, '.scriptdeck'),
      appDataDir: path.join(tmpRoot, 'AppData'),
      platform: 'win32',
      silent: true,
      registerAumidFn: () => {
        hookRegCalled++;
        return true;
      }
    });
    assert.strictEqual(hookRegCalled, 1);
    assert.ok(syncRes.steps.includes('windows_toast_aumid'));

    const uninstRes = await uninstallScriptDeck({
      homeDir: tmpRoot,
      scriptdeckHome: path.join(tmpRoot, '.scriptdeck'),
      appDataDir: path.join(tmpRoot, 'AppData'),
      platform: 'win32',
      silent: true,
      skipDaemonStop: true,
      skipSidecarNotify: true,
      unregisterAumidFn: () => {
        hookUnregCalled++;
        return true;
      }
    });
    assert.strictEqual(hookUnregCalled, 1);
    assert.ok(uninstRes.removed.includes('HKCU\\Software\\Classes\\AppUserModelId\\ScriptDeck'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('installer: resolveWorkspaceRoot distinguishes source, compiled dist/, and staged runtime roots', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-workspace-root-'));

  try {
    // 1. Built monorepo (<repo>/dist/scripts -> <repo>)
    const repoRoot = path.join(tmpRoot, 'repo');
    const distScriptsDir = path.join(repoRoot, 'dist', 'scripts');
    fs.mkdirSync(path.join(repoRoot, 'apps', 'antigravity'), { recursive: true });
    fs.mkdirSync(distScriptsDir, { recursive: true });
    fs.writeFileSync(path.join(repoRoot, 'apps', 'antigravity', 'plugin.json'), '{}', 'utf8');
    assert.strictEqual(resolveWorkspaceRoot(distScriptsDir), repoRoot);

    // 2. Source checkout (<repo>/scripts -> <repo>)
    const srcScriptsDir = path.join(repoRoot, 'scripts');
    fs.mkdirSync(srcScriptsDir, { recursive: true });
    assert.strictEqual(resolveWorkspaceRoot(srcScriptsDir), repoRoot);

    // 3. Staged release archive (versions/<ver>/scripts -> versions/<ver>)
    const stagedRoot = path.join(tmpRoot, 'home', '.scriptdeck', 'versions', '1.4.1');
    const stagedScriptsDir = path.join(stagedRoot, 'scripts');
    fs.mkdirSync(stagedScriptsDir, { recursive: true });
    fs.writeFileSync(path.join(stagedRoot, 'runtime-manifest.json'), JSON.stringify({ version: '1.4.1' }), 'utf8');
    assert.strictEqual(resolveWorkspaceRoot(stagedScriptsDir), stagedRoot);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('installer: antigravity-only setup avoids duplicate skills/rules and prunes stale Gemini/Agents duplicates', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-agy-dedup-'));
  const homeDir = path.join(tmpRoot, 'home');
  const scriptdeckHome = path.join(homeDir, '.scriptdeck');
  const stagedRoot = path.join(scriptdeckHome, 'versions', '2.3.0');

  try {
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'assets'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck-setup'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'antigravity', 'dist', 'sidecar-ui'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'core', 'dist'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'apps', 'cli', 'dist', 'bin'), { recursive: true });
    fs.mkdirSync(path.join(stagedRoot, 'packages', 'shared', 'schemas'), { recursive: true });
    fs.writeFileSync(path.join(stagedRoot, 'runtime-manifest.json'), JSON.stringify({ version: '2.3.0' }), 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'plugin.json'), JSON.stringify({ name: 'scriptdeck', version: '2.3.0' }), 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'assets', 'logo.svg'), '<svg></svg>', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck', 'SKILL.md'), '# Skill', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'skills', 'scriptdeck-setup', 'SKILL.md'), '# Setup', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'dist', 'sidecar-ui', 'index.html'), '<!doctype html>', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'antigravity', 'dist', 'mcp-app.html'), '<!doctype html>', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'core', 'dist', 'index.js'), '// core', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'apps', 'cli', 'dist', 'bin', 'scriptdeck.js'), '// cli', 'utf8');
    fs.writeFileSync(path.join(stagedRoot, 'packages', 'shared', 'schemas', 'config.schema.json'), '{"title":"ScriptDeck"}', 'utf8');

    fs.mkdirSync(path.join(homeDir, '.gemini', 'config'), { recursive: true });
    // Stale duplicates from older releases
    fs.mkdirSync(path.join(homeDir, '.gemini', 'skills', 'scriptdeck'), { recursive: true });
    fs.writeFileSync(path.join(homeDir, '.gemini', 'skills', 'scriptdeck', 'SKILL.md'), '# Stale', 'utf8');
    fs.mkdirSync(path.join(homeDir, '.agents', 'skills', 'scriptdeck-setup'), { recursive: true });
    fs.writeFileSync(path.join(homeDir, '.agents', 'skills', 'scriptdeck-setup', 'SKILL.md'), '# Stale', 'utf8');
    fs.writeFileSync(
      path.join(homeDir, '.gemini', 'GEMINI.md'),
      '# Personal\n\n<!-- scriptdeck:start -->\n# Stale Rule\n<!-- scriptdeck:end -->\n',
      'utf8'
    );

    await setupAgent({
      mode: 'staged',
      stagedRoot,
      homeDir,
      scriptdeckHome,
      appDataDir: '',
      platform: 'linux',
      argv: ['--yes', '--agents', 'antigravity', '--global-rule'],
      isTTY: false,
      skipSidecarNotify: true,
      silent: true
    });

    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'skills', 'scriptdeck')), false);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.agents', 'skills', 'scriptdeck-setup')), false);
    assert.strictEqual(fs.readFileSync(path.join(homeDir, '.gemini', 'GEMINI.md'), 'utf8'), '# Personal\n');
    assert.strictEqual(
      fs.existsSync(path.join(homeDir, '.gemini', 'config', 'plugins', 'scriptdeck', 'skills', 'scriptdeck', 'SKILL.md')),
      true
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
