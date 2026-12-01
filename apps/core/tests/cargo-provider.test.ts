import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { CargoProvider, parseCargoAliases } from '../src/discovery/providers/cargo-provider.ts';

test('parseCargoAliases: correctly parses strings and arrays', () => {
  const content = `
[package]
name = "my-crate"

[alias]
b = "build"
t = ["test", "--all"]
ci = "test --all --verbose"
# comment
`;

  const aliases = parseCargoAliases(content);
  assert.strictEqual(aliases.b, 'build');
  assert.strictEqual(aliases.t, 'test --all');
  assert.strictEqual(aliases.ci, 'test --all --verbose');
});

test('CargoProvider: discovers standard targets and cargo aliases', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cargo-test-'));
  fs.writeFileSync(path.join(tmpDir, 'Cargo.toml'), '[package]\nname = "demo"\nversion = "0.1.0"\n');

  const cargoConfigDir = path.join(tmpDir, '.cargo');
  fs.mkdirSync(cargoConfigDir, { recursive: true });
  fs.writeFileSync(
    path.join(cargoConfigDir, 'config.toml'),
    `
[alias]
watch-test = "watch -x test"
`
  );

  const provider = new CargoProvider();
  assert.strictEqual(provider.matches(tmpDir), true);

  const scripts = provider.discover(tmpDir);
  const names = scripts.map((s) => s.name);

  assert.ok(names.includes('run'));
  assert.ok(names.includes('test'));
  assert.ok(names.includes('build'));
  assert.ok(names.includes('check'));
  assert.ok(names.includes('watch-test'));

  const watchScript = scripts.find((s) => s.name === 'watch-test');
  assert.ok(watchScript);
  assert.strictEqual(watchScript.runner, 'cargo');
  assert.strictEqual(watchScript.command, 'cargo watch-test');
  assert.strictEqual(watchScript.rawCommand, 'cargo watch -x test');
  assert.strictEqual(watchScript.source, '.cargo/config.toml');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
