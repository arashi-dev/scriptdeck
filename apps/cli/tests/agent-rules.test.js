import { test } from 'node:test';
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
  writeHookEnforcementConfig,
  getGlobalRuleTargets,
  getProjectRuleTargets,
  applyRules
} from '../src/agent-rules.js';

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-rules-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('agent-rules: rule block contains required guidance and stays compact', () => {
  assert.ok(SCRIPTDECK_RULE_BLOCK.startsWith(SCRIPTDECK_MARKER_START));
  assert.ok(SCRIPTDECK_RULE_BLOCK.endsWith(SCRIPTDECK_MARKER_END));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('scriptdeck_list_scripts'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('scriptdeck_run_script'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('scriptdeck_get_logs'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('scriptdeck_stop_script'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('IsDaemon'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('detach: true'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('detach: false'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('sub-package'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('raw shell'));
  assert.ok(SCRIPTDECK_RULE_BLOCK.includes('infra-runner'));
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
    assert.strictEqual(upgraded.match(/<!-- scriptdeck:start -->/g).length, 1);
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
    fs.writeFileSync(
      sharedPath,
      `# Top Section\n\n${SCRIPTDECK_RULE_BLOCK}\n\n# Bottom Section\n`,
      'utf8'
    );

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
    assert.ok(res.warning.includes('6000-byte limit'));
    assert.strictEqual(fs.readFileSync(rulesPath, 'utf8'), largeUserText);
  });
});

test('agent-rules: global discovery only writes detected clients and respects --target filter', () => {
  withTempDir((homeDir) => {
    fs.mkdirSync(path.join(homeDir, '.gemini'), { recursive: true });
    fs.mkdirSync(path.join(homeDir, '.codex'), { recursive: true });

    const detected = getGlobalRuleTargets({ homeDir, platform: 'linux', appDataDir: '' });
    assert.deepStrictEqual(detected.map(d => d.id), ['gemini', 'codex']);

    const filtered = getGlobalRuleTargets({
      homeDir,
      platform: 'linux',
      appDataDir: '',
      target: 'codex'
    });
    assert.deepStrictEqual(filtered.map(d => d.id), ['codex']);

    const applyRes = applyRules({
      scope: 'global',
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
      scope: 'global',
      action: 'status',
      homeDir,
      platform: 'linux',
      appDataDir: ''
    });
    const geminiStatus = statusRes.targets.find(t => t.id === 'gemini');
    const claudeStatus = statusRes.targets.find(t => t.id === 'claude');
    assert.strictEqual(geminiStatus.status, 'installed');
    assert.strictEqual(claudeStatus.status, 'client_not_detected');

    // Disabling global cleans up and updates config
    const disableRes = applyRules({
      scope: 'global',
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

test('agent-rules: project targets default to AGENTS.md and support --target and dryRun', () => {
  withTempDir((repoDir) => {
    const defaultTargets = getProjectRuleTargets(repoDir, { action: 'enable' });
    assert.deepStrictEqual(defaultTargets.map(t => t.label), ['AGENTS.md']);

    const dry = applyRules({ scope: 'project', action: 'enable', projectDir: repoDir, dryRun: true });
    assert.strictEqual(dry.results[0].action, 'created');
    assert.strictEqual(fs.existsSync(path.join(repoDir, 'AGENTS.md')), false);

    applyRules({ scope: 'project', action: 'enable', projectDir: repoDir });
    assert.strictEqual(fs.existsSync(path.join(repoDir, 'AGENTS.md')), true);
    assert.strictEqual(fs.existsSync(path.join(repoDir, 'GEMINI.md')), false);
    assert.strictEqual(fs.existsSync(path.join(repoDir, 'CLAUDE.md')), false);

    // Explicitly add GEMINI.md and CLAUDE.md, then disable without --target cleans all three
    applyRules({ scope: 'project', action: 'enable', projectDir: repoDir, target: 'gemini,claude' });
    assert.strictEqual(fs.existsSync(path.join(repoDir, 'GEMINI.md')), true);
    assert.strictEqual(fs.existsSync(path.join(repoDir, 'CLAUDE.md')), true);

    const status = applyRules({ scope: 'project', action: 'status', projectDir: repoDir });
    assert.strictEqual(status.targets.length, 3);
    assert.ok(status.targets.every(t => t.status === 'installed'));

    applyRules({ scope: 'project', action: 'disable', projectDir: repoDir });
    assert.strictEqual(fs.existsSync(path.join(repoDir, 'AGENTS.md')), false);
    assert.strictEqual(fs.existsSync(path.join(repoDir, 'GEMINI.md')), false);
    assert.strictEqual(fs.existsSync(path.join(repoDir, 'CLAUDE.md')), false);
  });
});

test('agent-rules: config persistence preserves existing keys in ~/.scriptdeck/config.json', () => {
  withTempDir((homeDir) => {
    const cfgPath = path.join(homeDir, '.scriptdeck', 'config.json');
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, JSON.stringify({ customKey: 'keep' }), 'utf8');

    const initial = readAgentRulesConfig({ homeDir });
    assert.strictEqual(initial.globalRulesEnabled, null);
    assert.strictEqual(initial.hookEnforcement, null);

    writeAgentRulesConfig(false, { homeDir });
    writeHookEnforcementConfig(true, { homeDir });
    const reloaded = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.strictEqual(reloaded.customKey, 'keep');
    assert.strictEqual(reloaded.globalRulesEnabled, false);
    assert.strictEqual(reloaded.hookEnforcement, true);
    assert.ok(typeof reloaded.updatedAt === 'string');

    writeHookEnforcementConfig(false, { homeDir });
    const afterHookDisable = readAgentRulesConfig({ homeDir });
    assert.strictEqual(afterHookDisable.globalRulesEnabled, false);
    assert.strictEqual(afterHookDisable.hookEnforcement, false);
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
