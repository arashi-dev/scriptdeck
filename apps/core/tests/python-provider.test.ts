import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { PythonProvider, parsePyprojectScripts } from '../src/discovery/providers/python-provider.ts';

test('parsePyprojectScripts: extracts project.scripts and tool.poetry.scripts', () => {
  const content = `
[project]
name = "api-service"
version = "0.1.0"

[project.scripts]
serve = "api.main:run_server"
cli = "api.cli:app"

[tool.poetry.scripts]
worker = "api.worker:start"
`;

  const parsed = parsePyprojectScripts(content);
  assert.strictEqual(parsed.serve?.entrypoint, 'api.main:run_server');
  assert.strictEqual(parsed.cli?.entrypoint, 'api.cli:app');
  assert.strictEqual(parsed.worker?.entrypoint, 'api.worker:start');
});

test('PythonProvider: discovers pyproject.toml scripts and respects uv.lock', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'python-test-'));
  fs.writeFileSync(path.join(tmpDir, 'uv.lock'), '');
  fs.writeFileSync(
    path.join(tmpDir, 'pyproject.toml'),
    `
[project.scripts]
api = "app:start"
`
  );

  const provider = new PythonProvider();
  assert.strictEqual(provider.matches(tmpDir), true);

  const scripts = provider.discover(tmpDir);
  assert.strictEqual(scripts.length, 1);
  assert.strictEqual(scripts[0]?.name, 'api');
  assert.strictEqual(scripts[0]?.runner, 'uv');
  assert.strictEqual(scripts[0]?.command, 'uv run api');
  assert.strictEqual(scripts[0]?.rawCommand, 'app:start');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
