import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { compareSemver } from './browser.js';

export * from './browser.js';
export * from './config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Resolves the permanent ScriptDeck user home directory (`~/.scriptdeck` or `SCRIPTDECK_HOME`).
 */
export function getScriptDeckHome(options = {}) {
  const env = options.env || process.env;
  if (options.scriptdeckHome) {
    return path.resolve(options.scriptdeckHome);
  }
  if (env.SCRIPTDECK_HOME && env.SCRIPTDECK_HOME.trim()) {
    return path.resolve(env.SCRIPTDECK_HOME.trim());
  }
  const homeDir = options.homeDir || os.homedir();
  return path.join(homeDir, '.scriptdeck');
}

/**
 * Returns platform-arch key matching GitHub Release archive names.
 */
export function getPlatformKey(platform = process.platform, arch = process.arch) {
  return `${platform}-${arch}`;
}

/**
 * Returns release archive extension for the specified OS platform.
 */
export function getArchiveExtension(platform = process.platform) {
  return platform === 'win32' ? 'zip' : 'tar.gz';
}

function readJsonIfExists(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isSubpath(childPath, parentPath) {
  const rel = path.relative(path.resolve(parentPath), path.resolve(childPath));
  if (!rel) return true;
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Resolves the active ScriptDeck runtime version from staged `runtime-manifest.json`,
 * explicit overrides, or nearest `package.json`.
 */
export function getRuntimeVersion(options = {}) {
  const env = options.env || process.env;
  if (options.version && typeof options.version === 'string') {
    return options.version.trim().replace(/^v/i, '');
  }
  if (!options.ignoreEnv && env.SCRIPTDECK_VERSION && env.SCRIPTDECK_VERSION.trim()) {
    return env.SCRIPTDECK_VERSION.trim().replace(/^v/i, '');
  }

  let dir = path.resolve(options.fromDir || __dirname);
  const visited = new Set();

  while (dir && !visited.has(dir)) {
    visited.add(dir);

    const runtimeManifest = readJsonIfExists(path.join(dir, 'runtime-manifest.json'));
    if (runtimeManifest && typeof runtimeManifest.version === 'string' && runtimeManifest.version.trim()) {
      return runtimeManifest.version.trim().replace(/^v/i, '');
    }

    const pkg = readJsonIfExists(path.join(dir, 'package.json'));
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim().replace(/^v/i, '');
    }

    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return '0.0.0';
}

/**
 * Determines whether the running code executes from a staged `~/.scriptdeck/versions/<ver>`
 * release (`'staged'`) or from a local source checkout (`'dev'`).
 */
export function getInstallMode(options = {}) {
  const env = options.env || process.env;
  if (!options.ignoreEnv && (env.SCRIPTDECK_INSTALL_MODE === 'staged' || env.SCRIPTDECK_INSTALL_MODE === 'dev')) {
    return env.SCRIPTDECK_INSTALL_MODE;
  }

  const probePath = path.resolve(options.entryPath || options.fromDir || __dirname);
  const versionsDir = path.join(getScriptDeckHome(options), 'versions');

  if (process.platform === 'win32') {
    const normProbe = probePath.toLowerCase();
    const normVersions = path.resolve(versionsDir).toLowerCase();
    if (normProbe === normVersions || normProbe.startsWith(normVersions + path.sep)) {
      return 'staged';
    }
  } else if (isSubpath(probePath, versionsDir)) {
    return 'staged';
  }

  let dir = probePath;
  const visited = new Set();
  while (dir && !visited.has(dir)) {
    visited.add(dir);
    if (fs.existsSync(path.join(dir, 'runtime-manifest.json'))) {
      return 'staged';
    }
    if (fs.existsSync(path.join(dir, '.git')) || fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
      return 'dev';
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return 'dev';
}

/**
 * Reads `~/.scriptdeck/current.json` if present.
 */
export function readCurrentManifest(options = {}) {
  const currentFile = path.join(getScriptDeckHome(options), 'current.json');
  return readJsonIfExists(currentFile);
}

/**
 * Atomically writes UTF-8 content to a target file via temporary sibling + rename.
 */
export function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = path.join(dir, `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  fs.writeFileSync(tmpPath, content, 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

/**
 * Atomically updates `~/.scriptdeck/current.json` to point to `version`.
 */
export function writeCurrentManifest(version, options = {}) {
  const home = getScriptDeckHome(options);
  const currentFile = path.join(home, 'current.json');
  const payload = {
    version: String(version).trim().replace(/^v/i, ''),
    updatedAt: new Date().toISOString()
  };
  writeFileAtomic(currentFile, JSON.stringify(payload, null, 2));
  return currentFile;
}

/**
 * Writes stable `~/.scriptdeck/launch-core.mjs`, `~/.scriptdeck/launch-cli.mjs`,
 * and `~/.scriptdeck/bin/scriptdeck` shims that dispatch via `current.json`.
 */
export function ensureStagedLaunchers(options = {}) {
  const home = getScriptDeckHome(options);
  const binDir = path.join(home, 'bin');
  if (!fs.existsSync(home)) fs.mkdirSync(home, { recursive: true });
  if (!fs.existsSync(binDir)) fs.mkdirSync(binDir, { recursive: true });

  const nodeExec = options.nodePath || process.execPath;

  const launchCore = [
    "import fs from 'fs';",
    "import path from 'path';",
    "import { fileURLToPath, pathToFileURL } from 'url';",
    '',
    'const root = path.dirname(fileURLToPath(import.meta.url));',
    "const current = JSON.parse(fs.readFileSync(path.join(root, 'current.json'), 'utf8'));",
    "const entry = path.join(root, 'versions', current.version, 'apps', 'core', 'src', 'index.js');",
    'await import(pathToFileURL(entry).href);',
    ''
  ].join('\n');

  const launchCli = [
    "import fs from 'fs';",
    "import path from 'path';",
    "import { fileURLToPath, pathToFileURL } from 'url';",
    '',
    'const root = path.dirname(fileURLToPath(import.meta.url));',
    "const current = JSON.parse(fs.readFileSync(path.join(root, 'current.json'), 'utf8'));",
    "const entry = path.join(root, 'versions', current.version, 'apps', 'cli', 'bin', 'scriptdeck.js');",
    'await import(pathToFileURL(entry).href);',
    ''
  ].join('\n');

  const launchCorePath = path.join(home, 'launch-core.mjs');
  const launchCliPath = path.join(home, 'launch-cli.mjs');
  writeFileAtomic(launchCorePath, launchCore);
  writeFileAtomic(launchCliPath, launchCli);

  const cmdPath = path.join(binDir, 'scriptdeck.cmd');
  const cmdBody = [
    '@echo off',
    `if exist "${nodeExec}" (`,
    `  "${nodeExec}" "%~dp0..\\launch-cli.mjs" %*`,
    ') else (',
    '  node "%~dp0..\\launch-cli.mjs" %*',
    ')',
    ''
  ].join('\r\n');
  writeFileAtomic(cmdPath, cmdBody);

  const posixPath = path.join(binDir, 'scriptdeck');
  const posixBody = [
    '#!/usr/bin/env sh',
    'SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)',
    `NODE_BIN="${nodeExec}"`,
    'if [ ! -x "$NODE_BIN" ]; then NODE_BIN="node"; fi',
    'exec "$NODE_BIN" "$SCRIPT_DIR/../launch-cli.mjs" "$@"',
    ''
  ].join('\n');
  writeFileAtomic(posixPath, posixBody);
  try { fs.chmodSync(posixPath, 0o755); } catch {}

  return {
    scriptdeckHome: home,
    binDir,
    launchCorePath,
    launchCliPath,
    cmdPath,
    posixPath
  };
}

/**
 * Prunes older `~/.scriptdeck/versions/*` directories, retaining `keepVersion`
 * plus at most `keepRollbackCount` (default 1) most recent prior versions.
 */
export function pruneStagedVersions(keepVersion, options = {}) {
  const home = getScriptDeckHome(options);
  const versionsDir = path.join(home, 'versions');
  const keepRollbackCount = options.keepRollbackCount ?? 1;
  if (!fs.existsSync(versionsDir)) return { kept: [], removed: [] };

  const cleanKeep = String(keepVersion || '').trim().replace(/^v/i, '');
  const entries = fs.readdirSync(versionsDir, { withFileTypes: true })
    .filter(e => e.isDirectory() && !e.name.startsWith('.'))
    .map(e => e.name)
    .sort((a, b) => compareSemver(b, a));

  const kept = [];
  const removed = [];

  for (const ver of entries) {
    if (ver === cleanKeep) {
      kept.push(ver);
    }
  }

  let rollbackRemaining = keepRollbackCount;
  for (const ver of entries) {
    if (ver === cleanKeep) continue;
    if (rollbackRemaining > 0) {
      kept.push(ver);
      rollbackRemaining--;
    } else {
      const target = path.join(versionsDir, ver);
      try {
        fs.rmSync(target, { recursive: true, force: true });
        removed.push(ver);
      } catch {}
    }
  }

  return { kept, removed };
}
