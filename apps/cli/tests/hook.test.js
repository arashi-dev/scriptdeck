import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  splitShellSegments,
  tokenizeSegment,
  resolveMonorepoTarget,
  evaluateHookPayload,
  formatHookOutput,
  runHookCommand
} from '../src/hook.js';
import { writeHookEnforcementConfig } from '../src/agent-rules.js';

async function withTempFixture(setupFn, testFn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-hook-test-'));
  try {
    setupFn(dir);
    return await testFn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function makeNodeMonorepo(root) {
  fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n", 'utf8');
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: 'monorepo-root',
      scripts: {
        'check-types': 'tsc -b',
        check: 'biome check',
        'dashboard:build': 'pnpm turbo build --filter @dahir/dashboard'
      }
    }),
    'utf8'
  );
  const dashDir = path.join(root, 'apps', 'dashboard');
  fs.mkdirSync(dashDir, { recursive: true });
  fs.writeFileSync(
    path.join(dashDir, 'package.json'),
    JSON.stringify({
      name: '@dahir/dashboard',
      scripts: {
        dev: 'portless cloud.dahir vite dev',
        'dev:direct': 'vite dev --port 3000',
        test: 'vitest run'
      }
    }),
    'utf8'
  );
}

test('hook: segment splitting and Windows path tokenization preserve quotes and strip PowerShell guards', () => {
  const segments = splitShellSegments(
    'pnpm --filter @dahir/dashboard test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm check-types && pnpm exec biome check "E:\\repo\\src\\a.ts"'
  );
  assert.deepStrictEqual(segments, [
    'pnpm --filter @dahir/dashboard test',
    'pnpm check-types',
    'pnpm exec biome check "E:\\repo\\src\\a.ts"'
  ]);

  const tokens = tokenizeSegment('scriptdeck run -d dev:direct --project "E:\\arash\\dev\\apps\\dashboard"');
  assert.deepStrictEqual(tokens, [
    'scriptdeck',
    'run',
    '-d',
    'dev:direct',
    '--project',
    'E:\\arash\\dev\\apps\\dashboard'
  ]);
});

test('hook: denies monorepo sub-package dev server and test scripts with exact MCP + CLI hints', async () => {
  await withTempFixture(makeNodeMonorepo, async (root) => {
    const homeDir = path.join(root, '.fake-home');
    const dashDir = path.join(root, 'apps', 'dashboard');

    const devRes = await evaluateHookPayload(
      {
        toolCall: {
          name: 'run_command',
          args: { CommandLine: 'pnpm --filter @dahir/dashboard dev:direct', IsDaemon: true }
        },
        cwd: root
      },
      { client: 'antigravity', homeDir, env: {} }
    );

    assert.strictEqual(devRes.decision, 'deny');
    assert.ok(devRes.reason.includes('"dev:direct"'));
    assert.ok(devRes.reason.includes(JSON.stringify(dashDir)));
    assert.ok(devRes.reason.includes('detach: true'));
    assert.ok(devRes.reason.includes('scriptdeck run -d dev:direct --project'));

    const testRes = await evaluateHookPayload(
      {
        toolCall: {
          name: 'run_command',
          args: { CommandLine: 'pnpm -C apps/dashboard test', IsDaemon: false }
        },
        cwd: root
      },
      { client: 'antigravity', homeDir, env: {} }
    );
    assert.strictEqual(testRes.decision, 'deny');
    assert.ok(testRes.reason.includes('detach: false'));
  });
});

test('hook: denies compound chains containing discoverable scripts and notes ad-hoc segments separately', async () => {
  await withTempFixture(makeNodeMonorepo, async (root) => {
    const homeDir = path.join(root, '.fake-home');
    const res = await evaluateHookPayload(
      {
        toolCall: {
          name: 'run_command',
          args: {
            CommandLine: 'pnpm exec biome check --write apps/dashboard/src/a.ts; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm dashboard:build'
          }
        },
        cwd: root
      },
      { client: 'antigravity', homeDir, env: {} }
    );

    assert.strictEqual(res.decision, 'deny');
    assert.ok(res.reason.includes('"dashboard:build"'));
    assert.ok(res.reason.includes('Run non-script commands separately in shell'));
    assert.ok(res.reason.includes('pnpm exec biome check --write'));
  });
});

test('hook: allows scriptdeck CLI, git, pnpm exec, package installs, ad-hoc daemons, and unsupported ecosystems', async () => {
  await withTempFixture(makeNodeMonorepo, async (root) => {
    const homeDir = path.join(root, '.fake-home');
    const allowedCmds = [
      { CommandLine: 'scriptdeck run -d dev:direct --project "apps/dashboard"', IsDaemon: false },
      { CommandLine: 'git status --short', IsDaemon: false },
      { CommandLine: 'pnpm exec biome check --write apps/dashboard/src/a.ts', IsDaemon: false },
      { CommandLine: 'pnpm install', IsDaemon: false },
      { CommandLine: 'npx vitest run apps/dashboard/src/foo.test.ts', IsDaemon: false },
      { CommandLine: 'node scratch/mock-cloud-api.mjs', IsDaemon: true }
    ];

    for (const args of allowedCmds) {
      const res = await evaluateHookPayload(
        { toolCall: { name: 'run_command', args }, cwd: root },
        { client: 'antigravity', homeDir, env: {} }
      );
      assert.strictEqual(res.decision, 'allow', `Expected allow for: ${args.CommandLine}`);
    }

    // Unsupported Maven/Docker repo passes through cleanly
    const javaDir = path.join(root, 'java-api');
    fs.mkdirSync(javaDir, { recursive: true });
    fs.writeFileSync(path.join(javaDir, 'pom.xml'), '<project/>', 'utf8');
    const javaRes = await evaluateHookPayload(
      { toolCall: { name: 'run_command', args: { CommandLine: './mvnw spring-boot:run', IsDaemon: true } }, cwd: javaDir },
      { client: 'antigravity', homeDir, env: {} }
    );
    assert.strictEqual(javaRes.decision, 'allow');
  });
});

test('hook: supports Rust Cargo.toml and Python pyproject.toml / manage.py manifests cleanly', async () => {
  await withTempFixture((root) => {
    const rustDir = path.join(root, 'rust-app');
    fs.mkdirSync(path.join(rustDir, '.cargo'), { recursive: true });
    fs.writeFileSync(path.join(rustDir, 'Cargo.toml'), '[package]\nname="app"\n', 'utf8');
    fs.writeFileSync(path.join(rustDir, '.cargo', 'config.toml'), '[alias]\nt = "test --all"\n', 'utf8');

    const pyDir = path.join(root, 'py-app');
    fs.mkdirSync(pyDir, { recursive: true });
    fs.writeFileSync(path.join(pyDir, 'pyproject.toml'), '[project.scripts]\nserve = "app:main"\n', 'utf8');
    fs.writeFileSync(path.join(pyDir, 'manage.py'), '#!/usr/bin/env python\n', 'utf8');
  }, async (root) => {
    const homeDir = path.join(root, '.fake-home');
    const rustDir = path.join(root, 'rust-app');
    const pyDir = path.join(root, 'py-app');

    // Rust: cargo build & alias denied; cargo fmt and targeted single test allowed
    assert.strictEqual(
      (await evaluateHookPayload({ toolCall: { name: 'run_command', args: { CommandLine: 'cargo build' } }, cwd: rustDir }, { homeDir, env: {} })).decision,
      'deny'
    );
    assert.strictEqual(
      (await evaluateHookPayload({ toolCall: { name: 'run_command', args: { CommandLine: 'cargo t' } }, cwd: rustDir }, { homeDir, env: {} })).decision,
      'deny'
    );
    assert.strictEqual(
      (await evaluateHookPayload({ toolCall: { name: 'run_command', args: { CommandLine: 'cargo test specific_unit_test' } }, cwd: rustDir }, { homeDir, env: {} })).decision,
      'allow'
    );
    assert.strictEqual(
      (await evaluateHookPayload({ toolCall: { name: 'run_command', args: { CommandLine: 'cargo fmt --check' } }, cwd: rustDir }, { homeDir, env: {} })).decision,
      'allow'
    );

    // Python: manage.py runserver & uv run serve denied; ad-hoc script allowed
    const dj = await evaluateHookPayload(
      { toolCall: { name: 'run_command', args: { CommandLine: 'python manage.py runserver' } }, cwd: pyDir },
      { homeDir, env: {} }
    );
    assert.strictEqual(dj.decision, 'deny');
    assert.ok(dj.reason.includes('detach: true'));

    assert.strictEqual(
      (await evaluateHookPayload({ toolCall: { name: 'run_command', args: { CommandLine: 'uv run serve' } }, cwd: pyDir }, { homeDir, env: {} })).decision,
      'deny'
    );
    assert.strictEqual(
      (await evaluateHookPayload({ toolCall: { name: 'run_command', args: { CommandLine: 'python ad_hoc.py' } }, cwd: pyDir }, { homeDir, env: {} })).decision,
      'allow'
    );
  });
});

test('hook: respects SCRIPTDECK_ENFORCE=0 and persisted hookEnforcement=false kill-switches', async () => {
  await withTempFixture(makeNodeMonorepo, async (root) => {
    const homeDir = path.join(root, '.fake-home');
    const payload = {
      toolCall: { name: 'run_command', args: { CommandLine: 'pnpm check-types' } },
      cwd: root
    };

    // Env kill-switch allows immediately
    const envBypass = await evaluateHookPayload(payload, { homeDir, env: { SCRIPTDECK_ENFORCE: '0' } });
    assert.strictEqual(envBypass.decision, 'allow');

    // Config kill-switch allows immediately
    writeHookEnforcementConfig(false, { homeDir });
    const cfgBypass = await evaluateHookPayload(payload, { homeDir, env: {} });
    assert.strictEqual(cfgBypass.decision, 'allow');

    // Re-enabling blocks again
    writeHookEnforcementConfig(true, { homeDir });
    const reEnabled = await evaluateHookPayload(payload, { homeDir, env: {} });
    assert.strictEqual(reEnabled.decision, 'deny');
  });
});

test('hook: formats wire JSON cleanly for antigravity, gemini, and claude and fails open on malformed stdin', async () => {
  await withTempFixture(makeNodeMonorepo, async (root) => {
    const homeDir = path.join(root, '.fake-home');

    // Gemini BeforeTool deny & allow
    let outGemini = '';
    await runHookCommand({
      client: 'gemini',
      homeDir,
      env: {},
      readStdin: () => JSON.stringify({
        tool_name: 'run_shell_command',
        tool_input: { command: 'pnpm check-types', dir_path: root }
      }),
      writeStdout: (s) => { outGemini += s; }
    });
    const parsedGemini = JSON.parse(outGemini);
    assert.strictEqual(parsedGemini.decision, 'deny');
    assert.ok(parsedGemini.reason.includes('check-types'));

    // Claude PreToolUse deny format
    let outClaude = '';
    await runHookCommand({
      client: 'claude',
      homeDir,
      env: {},
      readStdin: () => JSON.stringify({
        tool_name: 'Bash',
        tool_input: { command: 'pnpm check-types' },
        cwd: root
      }),
      writeStdout: (s) => { outClaude += s; }
    });
    const parsedClaude = JSON.parse(outClaude);
    assert.strictEqual(parsedClaude.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.strictEqual(parsedClaude.hookSpecificOutput.permissionDecision, 'deny');
    assert.ok(parsedClaude.hookSpecificOutput.permissionDecisionReason.includes('check-types'));

    // Malformed stdin -> fail-open
    let outBroken = '';
    await runHookCommand({
      client: 'antigravity',
      homeDir,
      env: {},
      readStdin: () => '{not valid json',
      writeStdout: (s) => { outBroken += s; }
    });
    assert.deepStrictEqual(JSON.parse(outBroken), { decision: 'allow' });

    // Format helper allow shapes
    assert.deepStrictEqual(formatHookOutput('antigravity', { decision: 'allow' }), { decision: 'allow' });
    assert.deepStrictEqual(formatHookOutput('gemini', { decision: 'allow' }), {});
    assert.deepStrictEqual(formatHookOutput('claude', { decision: 'allow' }), {});
  });
});

test('hook: cd / pushd segment updates effective directory for subsequent script match', async () => {
  await withTempFixture(makeNodeMonorepo, async (root) => {
    const homeDir = path.join(root, '.fake-home');
    const dashDir = path.join(root, 'apps', 'dashboard');
    const res = await evaluateHookPayload(
      {
        toolCall: {
          name: 'run_command',
          args: { CommandLine: 'cd apps/dashboard && pnpm dev:direct', IsDaemon: true }
        },
        cwd: root
      },
      { client: 'antigravity', homeDir, env: {} }
    );
    assert.strictEqual(res.decision, 'deny');
    assert.strictEqual(res.matches[0].project, dashDir);
    assert.strictEqual(res.matches[0].script, 'dev:direct');
  });
});
