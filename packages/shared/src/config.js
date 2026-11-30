import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import YAML from 'yaml';
import { GITHUB_OWNER, GITHUB_REPO } from './browser.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const CONFIG_SCHEMA_VERSION = 1;
export const PROJECT_CONFIG_FILENAME = '.scriptdeck.yaml';
export const PROJECT_CONFIG_FILENAMES = ['.scriptdeck.yaml', '.scriptdeck.yml'];
export const GLOBAL_CONFIG_FILENAME = 'config.yaml';
export const LEGACY_GLOBAL_CONFIG_FILENAME = 'config.json';

export const DEFAULT_SCRIPT_DEFAULTS = Object.freeze({
  allowed: true,
  detach: false,
  timeout_seconds: 45,
  pty: true,
  lines: 50,
  strip_ansi: true,
  args: [],
  allow_args: true,
  env: {},
  cwd: null
});

export const LOCKED_POLICY_FIELDS = new Set(['enabled', 'allowed', 'env', 'cwd', 'allow_args']);
export const OVERRIDABLE_SCRIPT_FIELDS = new Set(['detach', 'timeout_seconds', 'pty', 'lines', 'strip_ansi', 'args']);

const TOP_LEVEL_KEYS = new Set(['schema_version', 'enabled', 'defaults', 'scripts', 'global']);
const DEFAULTS_KEYS = new Set([
  'allowed', 'detach', 'timeout_seconds', 'pty', 'lines', 'strip_ansi', 'args', 'allow_args', 'env', 'cwd'
]);
const SCRIPT_KEYS = new Set([...DEFAULTS_KEYS, 'description']);
const GLOBAL_KEYS = new Set(['selected_agents', 'global_rules_enabled', 'updated_at']);

function writeFileAtomicLocal(filePath, content) {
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

function readJsonQuiet(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function resolveVersionForSchema(options = {}) {
  const env = options.env || process.env;
  const raw = options.version || env.SCRIPTDECK_VERSION || readPackageVersionFallback(options.fromDir);
  const clean = String(raw || '').trim().replace(/^v/i, '');
  return clean && clean !== '0.0.0' ? clean : null;
}

function readPackageVersionFallback(fromDir = __dirname) {
  let dir = path.resolve(fromDir || __dirname);
  const visited = new Set();
  while (dir && !visited.has(dir)) {
    visited.add(dir);
    const runtimeManifest = readJsonQuiet(path.join(dir, 'runtime-manifest.json'));
    if (runtimeManifest?.version) return runtimeManifest.version;
    const pkg = readJsonQuiet(path.join(dir, 'package.json'));
    if (pkg?.version) return pkg.version;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * Builds the version-pinned JSON Schema URL for `# yaml-language-server` hints.
 */
export function getSchemaUrl(options = {}) {
  const ver = typeof options === 'string' ? options.trim().replace(/^v/i, '') : resolveVersionForSchema(options);
  if (!ver) {
    return `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest/download/config.schema.json`;
  }
  return `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/v${ver}/config.schema.json`;
}

/**
 * Formats the yaml-language-server schema directive line.
 */
export function formatSchemaHeader(options = {}) {
  return `# yaml-language-server: $schema=${getSchemaUrl(options)}`;
}

/**
 * Locates the bundled `config.schema.json` file in dev checkouts or staged builds.
 */
export function getBundledSchemaPath(fromDir = __dirname) {
  const candidates = [
    path.resolve(fromDir || __dirname, '../schemas/config.schema.json'),
    path.resolve(__dirname, '../schemas/config.schema.json'),
    path.resolve(__dirname, '../../../packages/shared/schemas/config.schema.json')
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }
  return null;
}

/**
 * Copies the bundled `config.schema.json` into `~/.scriptdeck/config.schema.json` for local/offline tooling.
 */
export function syncLocalSchemaCopy(options = {}) {
  const src = options.schemaPath || getBundledSchemaPath(options.fromDir);
  if (!src || !fs.existsSync(src)) return null;
  const dir = getGlobalConfigDir(options);
  const dest = path.join(dir, 'config.schema.json');
  const content = fs.readFileSync(src, 'utf8');
  if (!options.dryRun) {
    writeFileAtomicLocal(dest, content);
  }
  return dest;
}

/**
 * Inserts or updates the `# yaml-language-server: $schema=...` directive in YAML text.
 */
export function applySchemaHeader(yamlText, options = {}) {
  const header = formatSchemaHeader(options);
  const eol = yamlText.includes('\r\n') ? '\r\n' : '\n';
  const lines = String(yamlText || '').split(/\r?\n/);
  const existingIdx = lines.findIndex((line) => /^\s*#\s*yaml-language-server:\s*\$schema=/.test(line));
  if (existingIdx !== -1) {
    lines[existingIdx] = header;
    const out = lines.join(eol);
    return out.endsWith('\n') ? out : `${out}${eol}`;
  }
  const trimmed = String(yamlText || '').replace(/^\uFEFF/, '').trimStart();
  if (!trimmed) {
    return `${header}${eol}`;
  }
  const out = `${header}${eol}${trimmed}`;
  return out.endsWith('\n') ? out : `${out}${eol}`;
}

/**
 * Resolves the user-global ScriptDeck config directory (`~/.scriptdeck` or `SCRIPTDECK_CONFIG_DIR`).
 */
export function getGlobalConfigDir(options = {}) {
  const env = options.env || process.env;
  if (options.configPath) {
    return path.dirname(path.resolve(options.configPath));
  }
  if (options.configDir) {
    return path.resolve(options.configDir);
  }
  if (env.SCRIPTDECK_CONFIG_DIR && env.SCRIPTDECK_CONFIG_DIR.trim()) {
    return path.resolve(env.SCRIPTDECK_CONFIG_DIR.trim());
  }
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
 * Resolves `~/.scriptdeck/config.yaml` (honoring explicit `.yaml`/`.yml` overrides or mapping `.json` sibling).
 */
export function getGlobalConfigPath(options = {}) {
  if (options.configPath) {
    const resolved = path.resolve(options.configPath);
    if (/\.ya?ml$/i.test(resolved)) return resolved;
    return path.join(path.dirname(resolved), GLOBAL_CONFIG_FILENAME);
  }
  return path.join(getGlobalConfigDir(options), GLOBAL_CONFIG_FILENAME);
}

/**
 * Resolves the legacy `~/.scriptdeck/config.json` path for seamless migration.
 */
export function getLegacyGlobalJsonPath(options = {}) {
  if (options.legacyJsonPath) return path.resolve(options.legacyJsonPath);
  if (options.configPath && /\.json$/i.test(options.configPath)) {
    return path.resolve(options.configPath);
  }
  return path.join(getGlobalConfigDir(options), LEGACY_GLOBAL_CONFIG_FILENAME);
}

/**
 * Normalizes and migrates parsed YAML/JSON config fields to the current schema version.
 */
export function migrateConfigData(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { schema_version: CONFIG_SCHEMA_VERSION };
  }
  const out = structuredClone(raw);
  if (out.schema_version === undefined) {
    out.schema_version = CONFIG_SCHEMA_VERSION;
  }
  // Support migrating legacy/shortcut `default_allowed` into `defaults.allowed`
  if (typeof out.default_allowed === 'boolean') {
    if (!out.defaults || typeof out.defaults !== 'object' || Array.isArray(out.defaults)) {
      out.defaults = {};
    }
    if (out.defaults.allowed === undefined) {
      out.defaults.allowed = out.default_allowed;
    }
    delete out.default_allowed;
  }
  return out;
}

function validateScriptPolicyBlock(block, prefix, errors, allowDescription = false) {
  if (block === undefined) return;
  if (!block || typeof block !== 'object' || Array.isArray(block)) {
    errors.push(`${prefix} must be an object`);
    return;
  }
  const allowedKeys = allowDescription ? SCRIPT_KEYS : DEFAULTS_KEYS;
  for (const key of Object.keys(block)) {
    if (!allowedKeys.has(key)) {
      errors.push(`Unknown property '${prefix}.${key}'`);
    }
  }
  for (const boolField of ['allowed', 'detach', 'pty', 'strip_ansi', 'allow_args']) {
    if (block[boolField] !== undefined && typeof block[boolField] !== 'boolean') {
      errors.push(`${prefix}.${boolField} must be a boolean`);
    }
  }
  if (block.timeout_seconds !== undefined) {
    if (typeof block.timeout_seconds !== 'number' || !Number.isFinite(block.timeout_seconds) || block.timeout_seconds < 1 || block.timeout_seconds > 86400) {
      errors.push(`${prefix}.timeout_seconds must be a number between 1 and 86400`);
    }
  }
  if (block.lines !== undefined) {
    if (!Number.isInteger(block.lines) || block.lines < 1 || block.lines > 200) {
      errors.push(`${prefix}.lines must be an integer between 1 and 200`);
    }
  }
  if (block.args !== undefined) {
    if (!Array.isArray(block.args) || !block.args.every((item) => typeof item === 'string')) {
      errors.push(`${prefix}.args must be an array of strings`);
    }
  }
  if (block.env !== undefined) {
    if (!block.env || typeof block.env !== 'object' || Array.isArray(block.env)) {
      errors.push(`${prefix}.env must be a key-value map of strings`);
    } else {
      for (const [k, v] of Object.entries(block.env)) {
        if (typeof v !== 'string') {
          errors.push(`${prefix}.env.${k} must be a string`);
        }
      }
    }
  }
  if (block.cwd !== undefined && block.cwd !== null) {
    if (typeof block.cwd !== 'string' || !block.cwd.trim()) {
      errors.push(`${prefix}.cwd must be a non-empty string`);
    }
  }
  if (allowDescription && block.description !== undefined && typeof block.description !== 'string') {
    errors.push(`${prefix}.description must be a string`);
  }
}

/**
 * Validates parsed config data against ScriptDeck schema rules.
 */
export function validateConfigData(data) {
  const errors = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { valid: false, errors: ['Config root must be a YAML mapping/object'] };
  }

  for (const key of Object.keys(data)) {
    if (!TOP_LEVEL_KEYS.has(key)) {
      errors.push(`Unknown top-level property '${key}'`);
    }
  }

  if (data.schema_version !== undefined && (!Number.isInteger(data.schema_version) || data.schema_version < 1)) {
    errors.push('schema_version must be an integer >= 1');
  }
  if (data.enabled !== undefined && typeof data.enabled !== 'boolean') {
    errors.push('enabled must be a boolean');
  }

  validateScriptPolicyBlock(data.defaults, 'defaults', errors, false);

  if (data.scripts !== undefined) {
    if (!data.scripts || typeof data.scripts !== 'object' || Array.isArray(data.scripts)) {
      errors.push('scripts must be a mapping of script names to config objects');
    } else {
      for (const [name, cfg] of Object.entries(data.scripts)) {
        validateScriptPolicyBlock(cfg, `scripts.${name}`, errors, true);
      }
    }
  }

  if (data.global !== undefined) {
    if (!data.global || typeof data.global !== 'object' || Array.isArray(data.global)) {
      errors.push('global must be an object');
    } else {
      for (const key of Object.keys(data.global)) {
        if (!GLOBAL_KEYS.has(key)) {
          errors.push(`Unknown property 'global.${key}'`);
        }
      }
      if (data.global.selected_agents !== undefined) {
        if (!Array.isArray(data.global.selected_agents) || !data.global.selected_agents.every((s) => typeof s === 'string')) {
          errors.push('global.selected_agents must be an array of strings');
        }
      }
      if (
        data.global.global_rules_enabled !== undefined &&
        data.global.global_rules_enabled !== null &&
        typeof data.global.global_rules_enabled !== 'boolean'
      ) {
        errors.push('global.global_rules_enabled must be a boolean or null');
      }
      if (data.global.updated_at !== undefined && typeof data.global.updated_at !== 'string') {
        errors.push('global.updated_at must be a string');
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

function parseYamlLayer(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { exists: false, filePath, data: {}, doc: null, parseError: null };
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const doc = YAML.parseDocument(raw);
    if (doc.errors && doc.errors.length > 0) {
      return { exists: true, filePath, data: {}, doc, parseError: doc.errors[0].message };
    }
    const jsVal = doc.toJS();
    const migrated = migrateConfigData(jsVal || {});
    return { exists: true, filePath, data: migrated, doc, parseError: null };
  } catch (err) {
    return { exists: true, filePath, data: {}, doc: null, parseError: err.message };
  }
}

function buildLegacyMigratedGlobalData(legacyJson) {
  if (!legacyJson || typeof legacyJson !== 'object') return null;
  const out = {
    schema_version: CONFIG_SCHEMA_VERSION,
    defaults: { allowed: true },
    global: {}
  };
  if (typeof legacyJson.defaultAllowed === 'boolean') {
    out.defaults.allowed = legacyJson.defaultAllowed;
  }
  if (typeof legacyJson.globalRulesEnabled === 'boolean') {
    out.global.global_rules_enabled = legacyJson.globalRulesEnabled;
  }
  if (Array.isArray(legacyJson.selectedAgents)) {
    out.global.selected_agents = legacyJson.selectedAgents.filter((s) => typeof s === 'string');
  }
  if (typeof legacyJson.updatedAt === 'string') {
    out.global.updated_at = legacyJson.updatedAt;
  }
  if (Object.keys(out.global).length === 0) {
    delete out.global;
  }
  return out;
}

/**
 * Reads `~/.scriptdeck/config.yaml`, auto-migrating from legacy `config.json` when absent.
 */
export function readGlobalConfig(options = {}) {
  const yamlPath = getGlobalConfigPath(options);
  const legacyJsonPath = getLegacyGlobalJsonPath(options);

  if (fs.existsSync(yamlPath)) {
    const parsed = parseYamlLayer(yamlPath);
    return {
      configPath: yamlPath,
      legacyJsonPath,
      exists: true,
      migrated: false,
      parseError: parsed.parseError,
      data: parsed.data
    };
  }

  const legacy = readJsonQuiet(legacyJsonPath);
  if (legacy) {
    const migratedData = buildLegacyMigratedGlobalData(legacy) || {
      schema_version: CONFIG_SCHEMA_VERSION,
      defaults: { allowed: true }
    };
    if (!options.dryRun && options.autoMigrate !== false) {
      try {
        writeYamlDocument(yamlPath, buildDocumentFromData(migratedData), options);
      } catch {}
    }
    return {
      configPath: yamlPath,
      legacyJsonPath,
      exists: true,
      migrated: true,
      parseError: null,
      data: migratedData
    };
  }

  return {
    configPath: yamlPath,
    legacyJsonPath,
    exists: false,
    migrated: false,
    parseError: null,
    data: {
      schema_version: CONFIG_SCHEMA_VERSION,
      defaults: { allowed: true }
    }
  };
}

function buildDocumentFromData(data) {
  const doc = new YAML.Document(migrateConfigData(data));
  return doc;
}

function writeYamlDocument(filePath, doc, options = {}) {
  const rendered = applySchemaHeader(doc.toString({ indent: 2 }), options);
  if (!options.dryRun) {
    writeFileAtomicLocal(filePath, rendered);
  }
  return rendered;
}

function ensureDocMapNode(doc, keyPath) {
  let current = doc.contents;
  if (!YAML.isMap(current)) {
    doc.contents = doc.createNode({});
    current = doc.contents;
  }
  for (const key of keyPath) {
    let next = current.get(key, true);
    if (!YAML.isMap(next)) {
      next = doc.createNode({});
      current.set(key, next);
    }
    current = next;
  }
  return current;
}

function setDocValue(doc, keyPath, value) {
  if (keyPath.length === 0) return;
  const parent = ensureDocMapNode(doc, keyPath.slice(0, -1));
  const leaf = keyPath[keyPath.length - 1];
  if (value === undefined) {
    parent.delete(leaf);
  } else {
    parent.set(leaf, doc.createNode(value));
  }
}

function deleteDocValue(doc, keyPath) {
  if (keyPath.length === 0 || !YAML.isMap(doc.contents)) return;
  let current = doc.contents;
  for (let i = 0; i < keyPath.length - 1; i++) {
    const child = current.get(keyPath[i], true);
    if (!YAML.isMap(child)) return;
    current = child;
  }
  current.delete(keyPath[keyPath.length - 1]);
}

function pruneEmptyScriptMap(doc, scriptName) {
  if (!YAML.isMap(doc.contents)) return;
  const scriptsNode = doc.contents.get('scripts', true);
  if (!YAML.isMap(scriptsNode)) return;
  const scriptNode = scriptsNode.get(scriptName, true);
  if (YAML.isMap(scriptNode) && scriptNode.items.length === 0) {
    scriptsNode.delete(scriptName);
  }
  if (scriptsNode.items.length === 0) {
    doc.contents.delete('scripts');
  }
}

/**
 * Updates `~/.scriptdeck/config.yaml` while preserving user comments and schema header.
 */
export function writeGlobalConfig(mutator, options = {}) {
  const existing = readGlobalConfig({ ...options, autoMigrate: false });
  const yamlPath = existing.configPath;

  let doc;
  if (fs.existsSync(yamlPath)) {
    const raw = fs.readFileSync(yamlPath, 'utf8').replace(/^\uFEFF/, '');
    doc = YAML.parseDocument(raw);
    if (!YAML.isMap(doc.contents)) {
      doc = buildDocumentFromData(existing.data);
    }
  } else {
    doc = buildDocumentFromData(existing.data);
  }

  if (!doc.has('schema_version')) {
    doc.set('schema_version', CONFIG_SCHEMA_VERSION);
  }

  const helpers = {
    set(keyPath, value) {
      setDocValue(doc, keyPath, value);
    },
    unset(keyPath) {
      deleteDocValue(doc, keyPath);
    }
  };

  if (typeof mutator === 'function') {
    mutator(doc, helpers);
  } else if (mutator && typeof mutator === 'object') {
    for (const [k, v] of Object.entries(mutator)) {
      setDocValue(doc, [k], v);
    }
  }

  setDocValue(doc, ['global', 'updated_at'], new Date().toISOString());

  const candidate = migrateConfigData(doc.toJS() || {});
  const validation = validateConfigData(candidate);
  if (!validation.valid) {
    throw new Error(`Invalid global config: ${validation.errors.join('; ')}`);
  }

  writeYamlDocument(yamlPath, doc, options);
  return {
    configPath: yamlPath,
    data: candidate
  };
}

/**
 * Synchronizes `~/.scriptdeck/config.schema.json` and `~/.scriptdeck/config.yaml` `$schema` header on update/setup.
 */
export function syncGlobalConfigOnUpdate(options = {}) {
  const schemaCopyPath = syncLocalSchemaCopy(options);
  const current = readGlobalConfig(options);
  if (!current.exists && options.createIfMissing !== true) {
    return {
      schemaCopyPath,
      configPath: current.configPath,
      updated: false,
      migrated: false,
      schemaUpdated: Boolean(schemaCopyPath)
    };
  }
  const yamlPath = current.configPath;
  let doc;
  if (fs.existsSync(yamlPath)) {
    const raw = fs.readFileSync(yamlPath, 'utf8').replace(/^\uFEFF/, '');
    doc = YAML.parseDocument(raw);
    if (!YAML.isMap(doc.contents)) {
      doc = buildDocumentFromData(current.data);
    }
  } else {
    doc = buildDocumentFromData(current.data);
  }
  if (!doc.has('schema_version')) {
    doc.set('schema_version', CONFIG_SCHEMA_VERSION);
  }
  writeYamlDocument(yamlPath, doc, options);
  return {
    schemaCopyPath,
    configPath: yamlPath,
    updated: true,
    migrated: Boolean(current.migrated),
    schemaUpdated: Boolean(schemaCopyPath),
    schemaUrl: getSchemaUrl(options)
  };
}

/**
 * Locates `.scriptdeck.yaml` or `.scriptdeck.yml` inside a project directory.
 */
export function findProjectConfigFile(targetDir) {
  if (!targetDir) return null;
  const resolved = path.resolve(targetDir);
  for (const name of PROJECT_CONFIG_FILENAMES) {
    const candidate = path.join(resolved, name);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

/**
 * Finds an enclosing monorepo/workspace root directory above `targetDir` when present.
 */
export function findEnclosingWorkspaceRoot(targetDir) {
  if (!targetDir) return null;
  const start = path.resolve(targetDir);
  let dir = path.dirname(start);
  const visited = new Set();

  while (dir && !visited.has(dir)) {
    visited.add(dir);
    if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
      return dir;
    }
    const pkgJson = readJsonQuiet(path.join(dir, 'package.json'));
    if (pkgJson && pkgJson.workspaces) {
      return dir;
    }
    if (fs.existsSync(path.join(dir, '.git'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return null;
}

function mergePolicyDefaults(base, overlay) {
  if (!overlay || typeof overlay !== 'object') return base;
  const next = { ...base };
  for (const key of DEFAULTS_KEYS) {
    if (overlay[key] === undefined) continue;
    if (key === 'env') {
      next.env = { ...(base.env || {}), ...(overlay.env || {}) };
    } else if (key === 'args') {
      next.args = Array.isArray(overlay.args) ? [...overlay.args] : [...(base.args || [])];
    } else {
      next[key] = overlay[key];
    }
  }
  return next;
}

function mergeScriptEntry(base, overlay) {
  if (!overlay || typeof overlay !== 'object') return base;
  const next = mergePolicyDefaults(base || {}, overlay);
  if (typeof overlay.description === 'string') {
    next.description = overlay.description;
  }
  return next;
}

/**
 * Resolves the effective project and per-script configuration across:
 * built-in defaults -> global `~/.scriptdeck/config.yaml` -> enclosing monorepo root -> target `.scriptdeck.yaml`.
 */
export function resolveEffectiveProjectConfig(targetDir, options = {}) {
  const resolvedDir = path.resolve(targetDir || process.cwd());
  const globalCfg = readGlobalConfig(options);

  const enclosingRoot = options.includeEnclosingRoot === false ? null : findEnclosingWorkspaceRoot(resolvedDir);
  const rootConfigPath = enclosingRoot ? findProjectConfigFile(enclosingRoot) : null;
  const rootLayer = rootConfigPath ? parseYamlLayer(rootConfigPath) : { exists: false, filePath: null, data: {}, parseError: null };

  const targetExistingPath = findProjectConfigFile(resolvedDir);
  const targetConfigPath = targetExistingPath || path.join(resolvedDir, PROJECT_CONFIG_FILENAME);
  const targetLayer = targetExistingPath ? parseYamlLayer(targetExistingPath) : { exists: false, filePath: targetConfigPath, data: {}, parseError: null };

  let mergedDefaults = { ...DEFAULT_SCRIPT_DEFAULTS, env: {}, args: [] };
  mergedDefaults = mergePolicyDefaults(mergedDefaults, globalCfg.data?.defaults);
  mergedDefaults = mergePolicyDefaults(mergedDefaults, rootLayer.data?.defaults);
  mergedDefaults = mergePolicyDefaults(mergedDefaults, targetLayer.data?.defaults);

  let enabled = true;
  if (typeof rootLayer.data?.enabled === 'boolean') enabled = rootLayer.data.enabled;
  if (typeof targetLayer.data?.enabled === 'boolean') enabled = targetLayer.data.enabled;

  const mergedScripts = {};
  for (const layerScripts of [rootLayer.data?.scripts, targetLayer.data?.scripts]) {
    if (!layerScripts || typeof layerScripts !== 'object') continue;
    for (const [name, entry] of Object.entries(layerScripts)) {
      mergedScripts[name] = mergeScriptEntry(mergedScripts[name], entry);
    }
  }

  const resolveScriptPolicy = (scriptName) => {
    const scriptCfg = mergedScripts[scriptName] || {};
    const targetExplicitScript = targetLayer.data?.scripts?.[scriptName];
    const rootExplicitScript = rootLayer.data?.scripts?.[scriptName];
    const hasExplicitAllowed =
      typeof targetExplicitScript?.allowed === 'boolean' ||
      typeof rootExplicitScript?.allowed === 'boolean';

    const effective = mergePolicyDefaults(mergedDefaults, scriptCfg);
    return {
      script: scriptName,
      enabled,
      allowed: typeof effective.allowed === 'boolean' ? effective.allowed : true,
      allowedSource: hasExplicitAllowed ? 'explicit' : 'default',
      detach: Boolean(effective.detach),
      timeout_seconds: Number(effective.timeout_seconds) || DEFAULT_SCRIPT_DEFAULTS.timeout_seconds,
      pty: effective.pty !== false,
      lines: Number(effective.lines) || DEFAULT_SCRIPT_DEFAULTS.lines,
      strip_ansi: effective.strip_ansi !== false,
      args: Array.isArray(effective.args) ? [...effective.args] : [],
      allow_args: effective.allow_args !== false,
      env: effective.env && typeof effective.env === 'object' ? { ...effective.env } : {},
      cwd: typeof effective.cwd === 'string' && effective.cwd.trim() ? effective.cwd.trim() : null,
      description: typeof scriptCfg.description === 'string' ? scriptCfg.description : null
    };
  };

  return {
    dir: resolvedDir,
    configPath: targetConfigPath,
    hasConfigFile: Boolean(targetExistingPath),
    rootConfigPath: rootLayer.exists ? rootLayer.filePath : null,
    globalConfigPath: globalCfg.configPath,
    parseError: targetLayer.parseError || rootLayer.parseError || globalCfg.parseError || null,
    enabled,
    defaults: mergedDefaults,
    scripts: mergedScripts,
    rawTarget: targetLayer.data || {},
    globalData: globalCfg.data || {},
    schemaUrl: getSchemaUrl(options),
    resolveScriptPolicy
  };
}

/**
 * Updates `.scriptdeck.yaml` inside `targetDir` while preserving comments and syncing `$schema`.
 */
export function updateProjectConfigDocument(targetDir, mutator, options = {}) {
  const resolvedDir = path.resolve(targetDir || process.cwd());
  const existingPath = findProjectConfigFile(resolvedDir);
  const targetPath = existingPath || path.join(resolvedDir, PROJECT_CONFIG_FILENAME);

  let doc;
  if (existingPath && fs.existsSync(existingPath)) {
    const raw = fs.readFileSync(existingPath, 'utf8').replace(/^\uFEFF/, '');
    doc = YAML.parseDocument(raw);
    if (doc.errors && doc.errors.length > 0) {
      throw new Error(`Cannot parse ${existingPath}: ${doc.errors[0].message}`);
    }
    if (!YAML.isMap(doc.contents)) {
      doc = buildDocumentFromData({ schema_version: CONFIG_SCHEMA_VERSION });
    }
  } else {
    doc = buildDocumentFromData({ schema_version: CONFIG_SCHEMA_VERSION });
  }

  if (!doc.has('schema_version')) {
    doc.set('schema_version', CONFIG_SCHEMA_VERSION);
  }

  const helpers = {
    set(keyPath, value) {
      setDocValue(doc, keyPath, value);
    },
    unset(keyPath) {
      deleteDocValue(doc, keyPath);
      if (keyPath[0] === 'scripts' && keyPath[1]) {
        pruneEmptyScriptMap(doc, keyPath[1]);
      }
    },
    setScriptAllowed(scriptName, allowed) {
      if (allowed === null || allowed === undefined) {
        deleteDocValue(doc, ['scripts', scriptName, 'allowed']);
        pruneEmptyScriptMap(doc, scriptName);
      } else {
        setDocValue(doc, ['scripts', scriptName, 'allowed'], Boolean(allowed));
      }
    }
  };

  if (typeof mutator === 'function') {
    mutator(doc, helpers);
  }

  const candidate = migrateConfigData(doc.toJS() || {});
  const validation = validateConfigData(candidate);
  if (!validation.valid) {
    throw new Error(`Invalid project config: ${validation.errors.join('; ')}`);
  }

  writeYamlDocument(targetPath, doc, options);
  return resolveEffectiveProjectConfig(resolvedDir, options);
}

/**
 * Applies a partial or structured config patch onto `.scriptdeck.yaml` (used by API / MCP `scriptdeck_set_config`).
 */
export function applyProjectConfigPatch(targetDir, patch = {}, options = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('Config patch must be an object');
  }

  return updateProjectConfigDocument(targetDir, (doc, helpers) => {
    if (patch.enabled !== undefined) {
      if (patch.enabled === null) helpers.unset(['enabled']);
      else helpers.set(['enabled'], Boolean(patch.enabled));
    }

    if (patch.defaults && typeof patch.defaults === 'object' && !Array.isArray(patch.defaults)) {
      for (const [k, v] of Object.entries(patch.defaults)) {
        if (v === null) helpers.unset(['defaults', k]);
        else helpers.set(['defaults', k], v);
      }
    }

    if (patch.scripts && typeof patch.scripts === 'object' && !Array.isArray(patch.scripts)) {
      for (const [scriptName, scriptPatch] of Object.entries(patch.scripts)) {
        if (scriptPatch === null) {
          helpers.unset(['scripts', scriptName]);
          continue;
        }
        if (typeof scriptPatch !== 'object' || Array.isArray(scriptPatch)) {
          throw new Error(`scripts.${scriptName} must be an object or null`);
        }
        for (const [k, v] of Object.entries(scriptPatch)) {
          if (v === null) helpers.unset(['scripts', scriptName, k]);
          else helpers.set(['scripts', scriptName, k], v);
        }
      }
    }
  }, options);
}

/**
 * Sanitizes MCP caller arguments so only overridable operational defaults may be overridden,
 * while safety/policy fields (`enabled`, `allowed`, `env`, `cwd`, `allow_args`) remain locked.
 */
export function sanitizeMcpRunOptions(rawArgs = {}, policy = {}) {
  const argsList = Array.isArray(rawArgs.args)
    ? rawArgs.args.map((a) => String(a))
    : [];

  const allowArgs = policy.allow_args !== false;
  const baseArgs = Array.isArray(policy.args) ? policy.args : [];
  const mergedArgs = allowArgs ? [...baseArgs, ...argsList] : [...baseArgs];

  return {
    detach: typeof rawArgs.detach === 'boolean' ? rawArgs.detach : Boolean(policy.detach),
    timeout_seconds:
      typeof rawArgs.timeout_seconds === 'number' && Number.isFinite(rawArgs.timeout_seconds) && rawArgs.timeout_seconds >= 1
        ? rawArgs.timeout_seconds
        : (Number(policy.timeout_seconds) || DEFAULT_SCRIPT_DEFAULTS.timeout_seconds),
    usePty: typeof rawArgs.pty === 'boolean' ? rawArgs.pty : (policy.pty !== false),
    args: mergedArgs,
    rejectedRuntimeArgs: !allowArgs && argsList.length > 0
  };
}

/**
 * Sanitizes MCP `get_logs` arguments using resolved config defaults.
 */
export function sanitizeMcpLogOptions(rawArgs = {}, policy = {}) {
  const defaultLines = Number(policy.lines) || DEFAULT_SCRIPT_DEFAULTS.lines;
  const rawLines = typeof rawArgs.lines === 'number' && Number.isFinite(rawArgs.lines)
    ? rawArgs.lines
    : defaultLines;

  return {
    lines: Math.min(Math.max(1, Math.trunc(rawLines)), 200),
    strip_ansi: typeof rawArgs.strip_ansi === 'boolean'
      ? rawArgs.strip_ansi
      : (policy.strip_ansi !== false)
  };
}
