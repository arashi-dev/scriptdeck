import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  SCRIPTDECK_MARKER_START,
  SCRIPTDECK_MARKER_END,
  SCRIPTDECK_RULE_BLOCK,
  WINDSURF_GLOBAL_RULES_MAX_BYTES,
  upsertRuleBlock,
  removeRuleBlock,
  inspectRuleFile,
  readAgentRulesConfig,
  writeAgentRulesConfig,
  writeGlobalInstallerPrefs,
  getGlobalRuleTargets,
  applyRules
} from '../src/agent-rules.ts';
import { buildAgentCatalog, formatClientCapabilities } from '../src/agent-catalog.ts';

function withTempDir<T>(fn: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-rules-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('agent-rules: rule block enforces MCP-only guidance with singleton-routing awareness and no CLI fallback', () => {
  assert.ok(SCRIPTDECK_RULE_BLOCK.startsWith(SCRIPTDECK_MARKER_START));
  assert.ok(SCRIPTDECK_RULE_BLOCK.endsWith(SCRIPTDECK_MARKER_END));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('scriptdeck_list_scripts'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('scriptdeck_run_script'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('scriptdeck_get_logs'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('scriptdeck_stop_script'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('allowed: false'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('1-at-a-time runner'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('enabled: false'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('MCP only'));
  assert.ok(!SCRIPTDECK_RULE_BLOCK.includes('scriptdeck run'));
  assert.ok(Buffer.byteLength(SCRIPTDECK_RULE_BLOCK, 'utf8') < 2000);
});

test('agent-rules: upsertRuleBlock creates, updates idempotently, and preserves user content', () => {
  withTempDir((tmpDir) => {
    const filePath = path.join(tmpDir, 'AGENTS.md');
    fs.writeFileSync(filePath, '# Existing Rules\n\nKeep me intact.\n', 'utf8');

    const first = upsertRuleBlock(filePath);
    assert.strictEqual(first.action, 'updated');
    assert.strictEqual(first.status, 'installed');

    const contentAfterFirst = fs.readFileSync(filePath, 'utf8');
    assert.ok(contentAfterFirst.startsWith('# Existing Rules\n\nKeep me intact.\n\n'));
    assert.ok(contentAfterFirst.includes(SCRIPTDECK_MARKER_START));
    assert.ok(contentAfterFirst.includes(SCRIPTDECK_MARKER_END));

    const second = upsertRuleBlock(filePath);
    assert.strictEqual(second.action, 'unchanged');

    // Simulate stale block upgrade inside surrounding user text
    const staleContent = `# Header\n\n${SCRIPTDECK_MARKER_START}\nold rule\n${SCRIPTDECK_MARKER_END}\n\n# Footer\n`;
    fs.writeFileSync(filePath, staleContent, 'utf8');

    const third = upsertRuleBlock(filePath);
    assert.strictEqual(third.action, 'updated');
    const upgraded = fs.readFileSync(filePath, 'utf8');
    assert.ok(upgraded.includes('# Header'));
    assert.ok(upgraded.includes('# Footer'));
    assert.ok(!upgraded.includes('old rule'));
    assert.strictEqual(upgraded.match(/<!-- scriptdeck:start -->/g)?.length, 1);
  });
});

test('agent-rules: upsertRuleBlock preserves CRLF and UTF-8 BOM and rejects malformed markers', () => {
  withTempDir((tmpDir) => {
    const crlfPath = path.join(tmpDir, 'CRLF.md');
    fs.writeFileSync(crlfPath, '\uFEFF# Top\r\n\r\nBody\r\n', 'utf8');

    upsertRuleBlock(crlfPath);
    const written = fs.readFileSync(crlfPath, 'utf8');
    assert.ok(written.startsWith('\uFEFF# Top\r\n'));
    assert.ok(written.includes(`${SCRIPTDECK_MARKER_START}\r\n`));

    const brokenPath = path.join(tmpDir, 'BROKEN.md');
    fs.writeFileSync(brokenPath, `${SCRIPTDECK_MARKER_START}\nmissing end\n`, 'utf8');
    assert.throws(() => upsertRuleBlock(brokenPath), /Malformed ScriptDeck marker block/);
  });
});

test('agent-rules: removeRuleBlock preserves surrounding text and deletes file only when empty', () => {
  withTempDir((tmpDir) => {
    const sharedPath = path.join(tmpDir, 'GEMINI.md');
    fs.writeFileSync(sharedPath, `# Top Section\n\n${SCRIPTDECK_RULE_BLOCK}\n\n# Bottom Section\n`, 'utf8');

    const resShared = removeRuleBlock(sharedPath);
    assert.strictEqual(resShared.action, 'removed');
    assert.strictEqual(resShared.status, 'not_installed');
    assert.strictEqual(fs.existsSync(sharedPath), true);
    assert.strictEqual(fs.readFileSync(sharedPath, 'utf8'), '# Top Section\n\n# Bottom Section\n');

    const ownedPath = path.join(tmpDir, 'AGENTS.md');
    upsertRuleBlock(ownedPath);
    assert.strictEqual(fs.existsSync(ownedPath), true);

    const resOwned = removeRuleBlock(ownedPath);
    assert.strictEqual(resOwned.action, 'deleted');
    assert.strictEqual(fs.existsSync(ownedPath), false);
  });
});

test('agent-rules: Windsurf global_rules.md enforces 6000-byte size cap without truncating', () => {
  withTempDir((homeDir) => {
    const windsurfDir = path.join(homeDir, '.codeium', 'windsurf', 'memories');
    fs.mkdirSync(windsurfDir, { recursive: true });
    const rulesPath = path.join(windsurfDir, 'global_rules.md');
    const largeUserText = 'x'.repeat(WINDSURF_GLOBAL_RULES_MAX_BYTES - 100);
    fs.writeFileSync(rulesPath, largeUserText, 'utf8');

    const res = upsertRuleBlock(rulesPath, { maxBytes: WINDSURF_GLOBAL_RULES_MAX_BYTES });
    assert.strictEqual(res.action, 'skipped_size_limit');
    assert.strictEqual(res.status, 'not_installed');
    assert.ok(res.warning?.includes('6000-byte limit'));
    assert.strictEqual(fs.readFileSync(rulesPath, 'utf8'), largeUserText);
  });
});

test('agent-rules: global discovery only writes detected clients and respects --target filter', () => {
  withTempDir((homeDir) => {
    fs.mkdirSync(path.join(homeDir, '.gemini'), { recursive: true });
    fs.writeFileSync(path.join(homeDir, '.gemini', 'settings.json'), '{}', 'utf8');
    fs.mkdirSync(path.join(homeDir, '.codex'), { recursive: true });

    const detected = getGlobalRuleTargets({ homeDir, platform: 'linux', appDataDir: '' });
    assert.deepStrictEqual(
      detected.map((d) => d.id),
      ['gemini', 'codex']
    );

    const filtered = getGlobalRuleTargets({
      homeDir,
      platform: 'linux',
      appDataDir: '',
      target: 'codex'
    });
    assert.deepStrictEqual(
      filtered.map((d) => d.id),
      ['codex']
    );

    const applyRes = applyRules({
      action: 'enable',
      homeDir,
      platform: 'linux',
      appDataDir: ''
    });
    assert.strictEqual(applyRes.globalRulesEnabled, true);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'GEMINI.md')), true);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.codex', 'AGENTS.md')), true);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.claude')), false);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.config', 'opencode')), false);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.codeium', 'windsurf')), false);

    // Status reports detected vs undetected clearly
    const statusRes = applyRules({
      action: 'status',
      homeDir,
      platform: 'linux',
      appDataDir: ''
    });
    const geminiStatus = statusRes.targets?.find((t) => t.id === 'gemini');
    const claudeStatus = statusRes.targets?.find((t) => t.id === 'claude');
    assert.strictEqual(geminiStatus?.status, 'installed');
    assert.strictEqual(claudeStatus?.status, 'client_not_detected');

    // Disabling global cleans up and updates config.yaml
    const disableRes = applyRules({
      action: 'disable',
      homeDir,
      platform: 'linux',
      appDataDir: ''
    });
    assert.strictEqual(disableRes.globalRulesEnabled, false);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.gemini', 'GEMINI.md')), false);
    assert.strictEqual(fs.existsSync(path.join(homeDir, '.codex', 'AGENTS.md')), false);
  });
});

test('agent-rules: Cursor .mdc rule includes alwaysApply frontmatter and cleans up cleanly', () => {
  withTempDir((homeDir) => {
    fs.mkdirSync(path.join(homeDir, '.cursor'), { recursive: true });
    applyRules({ action: 'enable', target: 'cursor', homeDir, platform: 'linux', appDataDir: '' });
    const mdcPath = path.join(homeDir, '.cursor', 'rules', 'scriptdeck.mdc');
    assert.strictEqual(fs.existsSync(mdcPath), true);
    const content = fs.readFileSync(mdcPath, 'utf8');
    assert.ok(content.includes('alwaysApply: true'));
    assert.ok(content.includes(SCRIPTDECK_MARKER_START));

    applyRules({ action: 'disable', target: 'cursor', homeDir, platform: 'linux', appDataDir: '' });
    assert.strictEqual(fs.existsSync(mdcPath), false);
  });
});

test('agent-rules: YAML config persistence stores selectedAgents, defaultAllowed, and globalRulesEnabled', () => {
  withTempDir((homeDir) => {
    const initial = readAgentRulesConfig({ homeDir });
    assert.strictEqual(initial.globalRulesEnabled, null);
    assert.strictEqual(initial.defaultAllowed, true);

    writeGlobalInstallerPrefs(
      { selectedAgents: ['antigravity', 'cursor'], defaultAllowed: false, globalRulesEnabled: true },
      { homeDir }
    );
    const reloaded = readAgentRulesConfig({ homeDir });
    assert.deepStrictEqual(reloaded.selectedAgents, ['antigravity', 'cursor']);
    assert.strictEqual(reloaded.defaultAllowed, false);
    assert.strictEqual(reloaded.globalRulesEnabled, true);
    assert.ok(reloaded.configPath.endsWith('config.yaml'));

    writeAgentRulesConfig(false, { homeDir });
    const afterDisable = readAgentRulesConfig({ homeDir });
    assert.strictEqual(afterDisable.globalRulesEnabled, false);
    assert.strictEqual(afterDisable.defaultAllowed, false);
  });
});

test('agent-rules: inspectRuleFile distinguishes installed, not_installed, and client_not_detected', () => {
  withTempDir((tmpDir) => {
    const p = path.join(tmpDir, 'AGENTS.md');
    assert.strictEqual(inspectRuleFile(p, false).status, 'client_not_detected');
    assert.strictEqual(inspectRuleFile(p, true).status, 'not_installed');
    upsertRuleBlock(p);
    assert.strictEqual(inspectRuleFile(p, true).status, 'installed');
  });
});

test('agent-catalog: provides detectHint paths and concise capability tags for all 9 clients', () => {
  withTempDir((homeDir) => {
    const catalog = buildAgentCatalog({ homeDir, platform: 'linux', appDataDir: '' });
    assert.strictEqual(catalog.length, 9);
    for (const entry of catalog) {
      assert.ok(entry.detectHint.startsWith('checked '), `missing detectHint on ${entry.id}`);
    }
    const agy = catalog.find((c) => c.id === 'antigravity');
    const desktop = catalog.find((c) => c.id === 'claude-desktop');
    const cursor = catalog.find((c) => c.id === 'cursor');
    assert.ok(agy && formatClientCapabilities(agy).includes('IDE plugin'));
    assert.strictEqual(desktop ? formatClientCapabilities(desktop) : '', 'MCP');
    assert.ok(cursor && formatClientCapabilities(cursor).includes('.mdc rule'));
  });
});
