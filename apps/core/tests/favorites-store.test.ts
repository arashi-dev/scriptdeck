import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { FavoritesStore, normalizeProjectKey } from '../src/favorites-store.ts';

test('normalizeProjectKey: normalizes paths, URLs, and labels', () => {
  assert.strictEqual(normalizeProjectKey(null), '__default__');
  assert.strictEqual(normalizeProjectKey(''), '__default__');
  assert.strictEqual(normalizeProjectKey('   '), '__default__');
  assert.strictEqual(normalizeProjectKey('Frontend-App'), 'frontend-app');

  const normalizedPath = normalizeProjectKey('E:\\Arash\\Dev\\Project\\');
  assert.strictEqual(normalizedPath, 'e:/arash/dev/project');

  const fromForwardPath = normalizeProjectKey('E:/Arash/Dev/Project');
  assert.strictEqual(fromForwardPath, 'e:/arash/dev/project');

  const fromFileUri = normalizeProjectKey('file:///E:/Arash/Dev/Project');
  assert.strictEqual(fromFileUri, 'e:/arash/dev/project');
});

test('FavoritesStore: saves and loads favorites from disk atomically', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-fav-test-'));
  const testFile = path.join(tmpDir, 'favorites.json');

  try {
    const store1 = new FavoritesStore(testFile);
    assert.strictEqual(store1.isFavorite('dev', 'my-proj'), false);

    // Toggle dev on
    const r1 = store1.toggleFavorite('dev', 'my-proj');
    assert.strictEqual(r1.isFavorite, true);
    assert.deepStrictEqual(r1.favorites, ['dev']);

    // Add build
    const r2 = store1.setFavorite('build', true, 'my-proj');
    assert.strictEqual(r2.isFavorite, true);
    assert.strictEqual(r2.favorites.includes('dev'), true);
    assert.strictEqual(r2.favorites.includes('build'), true);

    // Confirm file exists on disk and is valid JSON
    assert.strictEqual(fs.existsSync(testFile), true);
    const content = JSON.parse(fs.readFileSync(testFile, 'utf8')) as {
      version: number;
      projects: Record<string, string[]>;
    };
    assert.strictEqual(content.version, 1);
    assert.strictEqual(content.projects['my-proj']?.includes('dev'), true);

    // New instance reading same file
    const store2 = new FavoritesStore(testFile);
    assert.strictEqual(store2.isFavorite('dev', 'my-proj'), true);
    assert.strictEqual(store2.isFavorite('build', 'my-proj'), true);
    assert.strictEqual(store2.isFavorite('test', 'my-proj'), false);

    // Toggle dev off
    const r3 = store2.toggleFavorite('dev', 'my-proj');
    assert.strictEqual(r3.isFavorite, false);
    assert.strictEqual(store2.isFavorite('dev', 'my-proj'), false);

    // New instance sees update
    const store3 = new FavoritesStore(testFile);
    assert.strictEqual(store3.isFavorite('dev', 'my-proj'), false);
    assert.strictEqual(store3.isFavorite('build', 'my-proj'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('FavoritesStore: isolates favorites per project and supports path + alias', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-fav-test-'));
  const testFile = path.join(tmpDir, 'favorites.json');

  try {
    const store = new FavoritesStore(testFile);
    const projectPath = 'E:\\projects\\app-alpha';
    const projectLabel = 'app-alpha';

    store.setFavorite('start', true, projectLabel, projectPath);

    // Look up via label
    assert.strictEqual(store.isFavorite('start', projectLabel), true);
    // Look up via path
    assert.strictEqual(store.isFavorite('start', null, projectPath), true);
    // Other project has no favorites
    assert.strictEqual(store.isFavorite('start', 'app-beta'), false);
    assert.strictEqual(store.getFavorites('app-beta').size, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('FavoritesStore: handles missing or corrupted file gracefully', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-fav-test-'));
  const testFile = path.join(tmpDir, 'corrupted.json');

  try {
    // Write corrupted JSON
    fs.writeFileSync(testFile, '{ invalid json content !!!', 'utf8');

    const store = new FavoritesStore(testFile);
    assert.strictEqual(store.getFavorites('any').size, 0);

    // Saving overwrites cleanly with valid JSON
    store.setFavorite('lint', true, 'proj');
    const parsed = JSON.parse(fs.readFileSync(testFile, 'utf8')) as {
      version: number;
      projects: Record<string, string[]>;
    };
    assert.strictEqual(parsed.version, 1);
    assert.deepStrictEqual(parsed.projects['proj'], ['lint']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('FavoritesStore: normalizes legacy backslash keys on load', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-fav-legacy-'));
  const testFile = path.join(tmpDir, 'favorites.json');

  try {
    fs.writeFileSync(
      testFile,
      JSON.stringify({
        version: 1,
        projects: {
          'e:\\arash\\dev\\legacy-app': ['dev', 'test']
        }
      }),
      'utf8'
    );

    const store = new FavoritesStore(testFile);
    assert.strictEqual(store.isFavorite('dev', null, 'E:/Arash/Dev/Legacy-App'), true);
    assert.strictEqual(store.isFavorite('test', null, 'e:\\arash\\dev\\legacy-app'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
