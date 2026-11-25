import { test } from 'node:test';
import assert from 'node:assert';
import {
  getFavoritesStorageKey,
  loadFavorites,
  saveFavorites,
  toggleFavorite,
  toggleFavoriteRemote,
  migrateLegacyFavorites,
  sortScriptsWithFavorites,
  STORAGE_PREFIX
} from '../src/injector/favorites.js';
import { renderPopover } from '../src/injector/menu-popover.js';

class MockStorage {
  constructor(initialData = {}) {
    this.store = new Map(Object.entries(initialData));
  }
  getItem(key) {
    return this.store.has(key) ? this.store.get(key) : null;
  }
  setItem(key, value) {
    this.store.set(key, String(value));
  }
  removeItem(key) {
    this.store.delete(key);
  }
  clear() {
    this.store.clear();
  }
}

test('getFavoritesStorageKey: creates project-scoped storage keys', () => {
  assert.strictEqual(getFavoritesStorageKey(null), `${STORAGE_PREFIX}__default__`);
  assert.strictEqual(getFavoritesStorageKey(''), `${STORAGE_PREFIX}__default__`);
  assert.strictEqual(getFavoritesStorageKey('backend'), `${STORAGE_PREFIX}backend`);
  assert.strictEqual(getFavoritesStorageKey('packages/web'), `${STORAGE_PREFIX}packages/web`);
});

test('loadFavorites & saveFavorites: persists and retrieves favorites via storage', () => {
  const mockStorage = new MockStorage();
  const project = 'my-project';

  // Initially empty
  const initial = loadFavorites(project, mockStorage);
  assert.strictEqual(initial.size, 0);

  // Save favorites
  saveFavorites(project, new Set(['dev', 'test']), mockStorage);

  const loaded = loadFavorites(project, mockStorage);
  assert.strictEqual(loaded.size, 2);
  assert.strictEqual(loaded.has('dev'), true);
  assert.strictEqual(loaded.has('test'), true);
  assert.strictEqual(loaded.has('build'), false);
});

test('loadFavorites: falls back to memory if storage throws or is absent', () => {
  const throwingStorage = {
    getItem() {
      throw new Error('Access denied');
    },
    setItem() {
      throw new Error('Access denied');
    }
  };

  const project = 'isolated-proj';
  const favs = loadFavorites(project, throwingStorage);
  assert.strictEqual(favs.size, 0);

  saveFavorites(project, new Set(['start']), throwingStorage);
  const reloaded = loadFavorites(project, throwingStorage);
  assert.strictEqual(reloaded.has('start'), true);
});

test('toggleFavorite: adds and removes scripts per project', () => {
  const mockStorage = new MockStorage();
  const project = 'frontend';

  // 1. Toggle 'dev' -> becomes favorite
  const res1 = toggleFavorite('dev', project, mockStorage);
  assert.strictEqual(res1.isFavorite, true);
  assert.strictEqual(res1.favorites.has('dev'), true);

  // 2. Toggle 'build' -> becomes favorite
  const res2 = toggleFavorite('build', project, mockStorage);
  assert.strictEqual(res2.isFavorite, true);
  assert.strictEqual(res2.favorites.has('dev'), true);
  assert.strictEqual(res2.favorites.has('build'), true);

  // 3. Toggle 'dev' again -> removes favorite
  const res3 = toggleFavorite('dev', project, mockStorage);
  assert.strictEqual(res3.isFavorite, false);
  assert.strictEqual(res3.favorites.has('dev'), false);
  assert.strictEqual(res3.favorites.has('build'), true);

  // 4. Verify project isolation: project 'backend' still has no favorites
  const backendFavs = loadFavorites('backend', mockStorage);
  assert.strictEqual(backendFavs.size, 0);
});

test('sortScriptsWithFavorites: favorites float to top and sort alphanumerically', () => {
  const scripts = [
    { name: 'test' },
    { name: 'build' },
    { name: 'dev' },
    { name: 'lint' },
    { name: 'preview' },
    { name: 'dev:watch' }
  ];

  // Mark 'preview' and 'build' as favorites
  const favorites = new Set(['preview', 'build']);
  const sorted = sortScriptsWithFavorites(scripts, favorites);

  const names = sorted.map(s => s.name);
  assert.deepStrictEqual(names, [
    // Favorites group (alphanumeric)
    'build',
    'preview',
    // Non-favorites group (alphanumeric)
    'dev',
    'dev:watch',
    'lint',
    'test'
  ]);
});

test('sortScriptsWithFavorites: with no favorites, sorts all alphanumerically', () => {
  const scripts = [
    { name: 'test' },
    { name: 'build' },
    { name: 'clean' },
    { name: 'start' }
  ];

  const sorted = sortScriptsWithFavorites(scripts, new Set());
  const names = sorted.map(s => s.name);
  assert.deepStrictEqual(names, [
    'build',
    'clean',
    'start',
    'test'
  ]);
});

test('renderPopover: renders star button and respects favorites order', () => {
  const mockStorage = new MockStorage();
  saveFavorites('proj1', new Set(['build']), mockStorage);

  let capturedHtml = '';
  const popoverEl = {
    get innerHTML() { return capturedHtml; },
    set innerHTML(val) { capturedHtml = val; },
    querySelector(sel) {
      if (sel === '.agy-script-list') return { scrollTop: 10 };
      return null;
    },
    querySelectorAll(sel) {
      return [];
    }
  };

  renderPopover(popoverEl, {
    scripts: [
      { name: 'test', command: 'vitest' },
      { name: 'build', command: 'vite build' },
      { name: 'dev', command: 'vite' }
    ],
    project: 'proj1',
    storage: mockStorage
  });

  // Verify 'build' is favorited and rendered first
  assert.ok(capturedHtml.includes('data-script="build"'));
  assert.ok(capturedHtml.includes('agy-star-btn favorited'));
  assert.ok(capturedHtml.includes('title="Remove from favorites"'));

  // Verify 'dev' and 'test' are not favorited
  assert.ok(capturedHtml.includes('data-script="dev"'));
  assert.ok(capturedHtml.includes('title="Mark as favorite"'));

  // Verify order in HTML: build comes before dev, dev before test
  const buildIdx = capturedHtml.indexOf('data-script="build"');
  const devIdx = capturedHtml.indexOf('data-script="dev"');
  const testIdx = capturedHtml.indexOf('data-script="test"');

  assert.ok(buildIdx < devIdx, 'favorited "build" must appear before "dev"');
  assert.ok(devIdx < testIdx, '"dev" must appear before "test" (alphanumeric)');
});

test('renderPopover: clicking toggle-fav invokes onToggleFavorite callback', () => {
  const mockStorage = new MockStorage();
  let clickedName = null;
  let clickedProject = null;

  const buttons = [
    {
      getAttribute(attr) {
        if (attr === 'data-action') return 'toggle-fav';
        if (attr === 'data-name') return 'test';
        return null;
      },
      addEventListener(evt, fn) {
        this.handler = fn;
      }
    }
  ];

  const popoverEl = {
    innerHTML: '',
    querySelector() { return null; },
    querySelectorAll(sel) {
      if (sel === '[data-action]') return buttons;
      return [];
    }
  };

  renderPopover(popoverEl, {
    scripts: [{ name: 'test' }],
    project: 'projX',
    storage: mockStorage,
    onToggleFavorite: (name, project) => {
      clickedName = name;
      clickedProject = project;
    }
  });

  buttons[0].handler({ stopPropagation() {} });
  assert.strictEqual(clickedName, 'test');
  assert.strictEqual(clickedProject, 'projX');
});

test('sortScriptsWithFavorites: respects item.isFavorite without explicit Set', () => {
  const scripts = [
    { name: 'test', isFavorite: false },
    { name: 'build', isFavorite: true },
    { name: 'clean', isFavorite: false },
    { name: 'start', isFavorite: true }
  ];

  const sorted = sortScriptsWithFavorites(scripts);
  const names = sorted.map(s => s.name);
  assert.deepStrictEqual(names, [
    'build',
    'start',
    'clean',
    'test'
  ]);
});

test('renderPopover: renders scripts with daemon isFavorite flag', () => {
  let capturedHtml = '';
  const popoverEl = {
    get innerHTML() { return capturedHtml; },
    set innerHTML(val) { capturedHtml = val; },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };

  renderPopover(popoverEl, {
    scripts: [
      { name: 'test', isFavorite: false },
      { name: 'watch', isFavorite: true }
    ],
    project: 'daemon-proj'
  });

  const watchIdx = capturedHtml.indexOf('data-script="watch"');
  const testIdx = capturedHtml.indexOf('data-script="test"');
  assert.ok(watchIdx < testIdx, 'daemon favorite "watch" must appear before "test"');
  assert.ok(capturedHtml.includes('agy-star-btn favorited'));
});

test('migrateLegacyFavorites: reads legacy storage, posts to daemon API, and cleans up', async () => {
  const mockStorage = new MockStorage({
    [`${STORAGE_PREFIX}legacy-proj`]: JSON.stringify(['build', 'deploy'])
  });

  let postedUrl = null;
  let postedBody = null;

  globalThis.fetch = async (url, opts) => {
    postedUrl = url;
    postedBody = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ ok: true }) };
  };

  await migrateLegacyFavorites('legacy-proj', 'http://127.0.0.1:54321', mockStorage);

  assert.strictEqual(postedUrl, 'http://127.0.0.1:54321/api/favorites?project=legacy-proj');
  assert.deepStrictEqual(postedBody.favorites, ['build', 'deploy']);
  assert.strictEqual(mockStorage.getItem(`${STORAGE_PREFIX}legacy-proj`), null);
});

test('toggleFavoriteRemote: posts to daemon toggle endpoint', async () => {
  let requestedUrl = null;

  globalThis.fetch = async (url) => {
    requestedUrl = url;
    return {
      ok: true,
      json: async () => ({ ok: true, script: 'dev', isFavorite: true })
    };
  };

  const res = await toggleFavoriteRemote('dev', 'my-proj', 'http://127.0.0.1:54321');
  assert.strictEqual(requestedUrl, 'http://127.0.0.1:54321/api/scripts/dev/favorite?project=my-proj');
  assert.strictEqual(res.isFavorite, true);
});

test('sortScriptsWithFavorites: non-favorites order non-idle statuses before idle in alpha-numeric order', () => {
  const scripts = [
    { name: 'clean', status: 'idle' },
    { name: 'test', status: 'running' },
    { name: 'dev', status: 'idle' },
    { name: 'build', status: 'failed' },
    { name: 'check', status: 'success' },
    { name: 'ask', status: 'needs_interaction' },
    { name: 'preview', status: 'stopped' },
    { name: 'alpha', status: 'idle' }
  ];

  const favorites = new Set(['dev']);
  const sorted = sortScriptsWithFavorites(scripts, favorites);
  assert.deepStrictEqual(
    sorted.map((s) => s.name),
    [
      // Favorites first
      'dev',
      // Non-favorites non-idle (alpha-numeric)
      'ask',
      'build',
      'check',
      'preview',
      'test',
      // Non-favorites idle (alpha-numeric)
      'alpha',
      'clean'
    ]
  );
});
