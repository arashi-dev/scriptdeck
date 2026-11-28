import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';

export const SCRIPTDECK_MARKER_START = '<!-- scriptdeck:start -->';
export const SCRIPTDECK_MARKER_END = '<!-- scriptdeck:end -->';
export const WINDSURF_GLOBAL_RULES_MAX_BYTES = 6000;

export const SCRIPTDECK_RULE_BODY = [
  '# ScriptDeck (Package Scripts & Dev Servers)',
  '',
  'ALWAYS prefer `scriptdeck` MCP tools (`scriptdeck_list_scripts`, `scriptdeck_run_script`, `scriptdeck_get_logs`, `scriptdeck_stop_script`) over `run_command` (`IsDaemon: true`) or raw shell when managing package scripts or dev servers — including during coding and browser verification.',
  '',
  '- **Check first:** Call `scriptdeck_list_scripts` with `project: "<workspace-absolute-path>"` before starting a script; if already `running`, inspect `scriptdeck_get_logs` instead of spawning duplicates.',
  '- **Background servers (`dev`, `start`, `watch`, `serve`):** Use `scriptdeck_run_script` with `detach: true`.',
  '- **Builds, tests & checks (`build`, `test`, `lint`, `check`):** Use `scriptdeck_run_script` with `detach: false` when a matching package script exists.',
  '- **No shell-only subagent bypass:** NEVER delegate dev servers or discoverable scripts to raw-shell subagents (e.g. `infra-runner`); call `scriptdeck_*` directly (or use `scriptdeck run` CLI if inside a subagent without MCP).',
  '- **Monorepos & sub-packages:** Pass a sub-package path (e.g., `<root>/apps/edge`) as `project` to discover and run workspace package scripts or forward custom `args` directly.',
  '- **When to use raw shell instead:** Git, file inspection/edits, file-scoped tools (e.g., `biome check --write <files>`), and ad-hoc commands not defined as package scripts.'
].join('\n');

export const SCRIPTDECK_RULE_BLOCK = `${SCRIPTDECK_MARKER_START}\n${SCRIPTDECK_RULE_BODY}\n${SCRIPTDECK_MARKER_END}`;

const PROJECT_TARGET_DEFINITIONS = [
  { id: 'agents', filename: 'AGENTS.md', aliases: ['agents', 'agents.md'] },
  { id: 'gemini', filename: 'GEMINI.md', aliases: ['gemini', 'gemini.md', 'antigravity'] },
  { id: 'claude', filename: 'CLAUDE.md', aliases: ['claude', 'claude.md', 'claude-code'] }
];

function detectLineEnding(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function normalizeLineEndings(text, eol) {
  return text.replace(/\r?\n/g, eol);
}

function splitLeadingBom(text) {
  if (text.startsWith('\uFEFF')) {
    return { bom: '\uFEFF', body: text.slice(1) };
  }
  return { bom: '', body: text };
}

function findManagedRegion(body) {
  const startIdx = body.indexOf(SCRIPTDECK_MARKER_START);
  const endIdx = body.indexOf(SCRIPTDECK_MARKER_END);

  if (startIdx === -1 && endIdx === -1) {
    return { present: false };
  }
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error('Malformed ScriptDeck marker block (unmatched start/end comment)');
  }

  return {
    present: true,
    startIdx,
    endIdx: endIdx + SCRIPTDECK_MARKER_END.length
  };
}

function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = path.join(
    dir,
    `.scriptdeck-tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`
  );
  fs.writeFileSync(tmpPath, content, 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

function buildSplicedRemoval(body, startIdx, endIdx, eol) {
  let before = body.slice(0, startIdx);
  let after = body.slice(endIdx);

  // Strip trailing horizontal whitespace/newlines immediately before the block
  before = before.replace(/[ \t]*(\r?\n)*$/, '');
  // Strip leading horizontal whitespace/newlines immediately after the block
  after = after.replace(/^[ \t]*(\r?\n)*/, '');

  if (!before && !after) {
    return '';
  }
  if (!before) {
    return after.endsWith('\n') ? after : `${after}${eol}`;
  }
  if (!after) {
    return `${before}${eol}`;
  }
  const combined = `${before}${eol}${eol}${after}`;
  return combined.endsWith('\n') ? combined : `${combined}${eol}`;
}

/**
 * Inserts or updates the marker-delimited ScriptDeck rule block inside filePath.
 * Preserves surrounding user content and enforces optional maxBytes ceilings.
 */
export function upsertRuleBlock(filePath, options = {}) {
  const block = options.block || SCRIPTDECK_RULE_BLOCK;
  const maxBytes = typeof options.maxBytes === 'number' ? options.maxBytes : null;
  const dryRun = Boolean(options.dryRun);

  const exists = fs.existsSync(filePath);
  const raw = exists ? fs.readFileSync(filePath, 'utf8') : '';
  const { bom, body } = splitLeadingBom(raw);
  const eol = exists ? detectLineEnding(body) : '\n';
  const normalizedBlock = normalizeLineEndings(block, eol);

  const region = findManagedRegion(body);
  let nextBody;

  if (region.present) {
    const existingBlock = body.slice(region.startIdx, region.endIdx);
    if (existingBlock === normalizedBlock) {
      return { path: filePath, action: 'unchanged', status: 'installed' };
    }
    nextBody = `${body.slice(0, region.startIdx)}${normalizedBlock}${body.slice(region.endIdx)}`;
    if (!nextBody.endsWith('\n')) {
      nextBody += eol;
    }
  } else {
    const trimmedRight = body.replace(/[ \t\r\n]+$/, '');
    if (!trimmedRight) {
      nextBody = `${normalizedBlock}${eol}`;
    } else {
      nextBody = `${trimmedRight}${eol}${eol}${normalizedBlock}${eol}`;
    }
  }

  const nextContent = `${bom}${nextBody}`;
  if (maxBytes !== null && Buffer.byteLength(nextContent, 'utf8') > maxBytes) {
    return {
      path: filePath,
      action: 'skipped_size_limit',
      status: region.present ? 'installed' : 'not_installed',
      warning: `Skipping ${filePath}: updating exceeds ${maxBytes}-byte limit`
    };
  }

  if (!dryRun) {
    writeFileAtomic(filePath, nextContent);
  }

  return {
    path: filePath,
    action: exists ? 'updated' : 'created',
    status: 'installed'
  };
}

/**
 * Strips the marker-delimited ScriptDeck rule block from filePath.
 * Deletes the file when deleteIfEmpty is true and no non-whitespace user content remains.
 */
export function removeRuleBlock(filePath, options = {}) {
  const dryRun = Boolean(options.dryRun);
  const deleteIfEmpty = options.deleteIfEmpty !== false;

  if (!fs.existsSync(filePath)) {
    return { path: filePath, action: 'unchanged', status: 'not_installed' };
  }

  const raw = fs.readFileSync(filePath, 'utf8');
  const { bom, body } = splitLeadingBom(raw);
  const region = findManagedRegion(body);
  if (!region.present) {
    return { path: filePath, action: 'unchanged', status: 'not_installed' };
  }

  const eol = detectLineEnding(body);
  const nextBody = buildSplicedRemoval(body, region.startIdx, region.endIdx, eol);

  if (deleteIfEmpty && nextBody.trim().length === 0) {
    if (!dryRun) {
      fs.unlinkSync(filePath);
    }
    return { path: filePath, action: 'deleted', status: 'not_installed' };
  }

  if (!dryRun) {
    writeFileAtomic(filePath, `${bom}${nextBody}`);
  }

  return { path: filePath, action: 'removed', status: 'not_installed' };
}

/**
 * Inspects whether a rule file exists and currently contains the ScriptDeck marker block.
 */
export function inspectRuleFile(filePath, clientDetected = true) {
  if (!clientDetected) {
    return { path: filePath, exists: fs.existsSync(filePath), status: 'client_not_detected' };
  }
  if (!fs.existsSync(filePath)) {
    return { path: filePath, exists: false, status: 'not_installed' };
  }

  const raw = fs.readFileSync(filePath, 'utf8');
  const { body } = splitLeadingBom(raw);
  const region = findManagedRegion(body);
  return {
    path: filePath,
    exists: true,
    status: region.present ? 'installed' : 'not_installed'
  };
}

/**
 * Resolves the user-global ScriptDeck preferences file (~/.scriptdeck/config.json).
 */
export function getScriptDeckConfigPath(options = {}) {
  if (options.configPath) {
    return options.configPath;
  }
  if (process.env.SCRIPTDECK_CONFIG_DIR) {
    return path.join(process.env.SCRIPTDECK_CONFIG_DIR, 'config.json');
  }
  const homeDir = options.homeDir || os.homedir();
  return path.join(homeDir, '.scriptdeck', 'config.json');
}

/**
 * Reads persisted agent rules and hook enforcement preferences from ~/.scriptdeck/config.json.
 */
export function readAgentRulesConfig(options = {}) {
  const cfgPath = getScriptDeckConfigPath(options);
  if (!fs.existsSync(cfgPath)) {
    return { configPath: cfgPath, globalRulesEnabled: null, hookEnforcement: null, updatedAt: null };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {};
    return {
      configPath: cfgPath,
      globalRulesEnabled: typeof parsed.globalRulesEnabled === 'boolean' ? parsed.globalRulesEnabled : null,
      hookEnforcement: typeof parsed.hookEnforcement === 'boolean' ? parsed.hookEnforcement : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null
    };
  } catch {
    return { configPath: cfgPath, globalRulesEnabled: null, hookEnforcement: null, updatedAt: null };
  }
}

function updateScriptDeckConfig(mutator, options = {}) {
  const cfgPath = getScriptDeckConfigPath(options);
  let data = {};
  if (fs.existsSync(cfgPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed;
      }
    } catch {}
  }

  mutator(data);
  data.updatedAt = new Date().toISOString();

  if (!options.dryRun) {
    writeFileAtomic(cfgPath, `${JSON.stringify(data, null, 2)}\n`);
  }

  return {
    configPath: cfgPath,
    globalRulesEnabled: typeof data.globalRulesEnabled === 'boolean' ? data.globalRulesEnabled : null,
    hookEnforcement: typeof data.hookEnforcement === 'boolean' ? data.hookEnforcement : null,
    updatedAt: data.updatedAt
  };
}

/**
 * Non-destructively writes globalRulesEnabled to ~/.scriptdeck/config.json.
 */
export function writeAgentRulesConfig(globalRulesEnabled, options = {}) {
  return updateScriptDeckConfig((data) => {
    data.globalRulesEnabled = Boolean(globalRulesEnabled);
  }, options);
}

/**
 * Non-destructively writes hookEnforcement to ~/.scriptdeck/config.json.
 */
export function writeHookEnforcementConfig(hookEnforcement, options = {}) {
  return updateScriptDeckConfig((data) => {
    data.hookEnforcement = Boolean(hookEnforcement);
  }, options);
}

function buildGlobalClientCatalog(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const platform = options.platform || process.platform;
  const appDataDir =
    options.appDataDir !== undefined
      ? options.appDataDir
      : (process.env.APPDATA || (platform === 'win32' ? path.join(homeDir, 'AppData', 'Roaming') : ''));

  const zedDir = platform === 'win32' && appDataDir
    ? path.join(appDataDir, 'Zed')
    : path.join(homeDir, '.config', 'zed');

  return [
    {
      id: 'gemini',
      label: 'Antigravity / Gemini CLI',
      aliases: ['gemini', 'antigravity', 'gemini-cli'],
      detected: fs.existsSync(path.join(homeDir, '.gemini')),
      path: path.join(homeDir, '.gemini', 'GEMINI.md'),
      maxBytes: null
    },
    {
      id: 'claude',
      label: 'Claude Code',
      aliases: ['claude', 'claude-code'],
      detected:
        fs.existsSync(path.join(homeDir, '.claude')) ||
        fs.existsSync(path.join(homeDir, '.claude.json')),
      path: path.join(homeDir, '.claude', 'CLAUDE.md'),
      maxBytes: null
    },
    {
      id: 'codex',
      label: 'OpenAI Codex',
      aliases: ['codex', 'openai-codex'],
      detected: fs.existsSync(path.join(homeDir, '.codex')),
      path: path.join(homeDir, '.codex', 'AGENTS.md'),
      maxBytes: null
    },
    {
      id: 'opencode',
      label: 'OpenCode',
      aliases: ['opencode'],
      detected: fs.existsSync(path.join(homeDir, '.config', 'opencode')),
      path: path.join(homeDir, '.config', 'opencode', 'AGENTS.md'),
      maxBytes: null
    },
    {
      id: 'windsurf',
      label: 'Windsurf',
      aliases: ['windsurf'],
      detected: fs.existsSync(path.join(homeDir, '.codeium', 'windsurf')),
      path: path.join(homeDir, '.codeium', 'windsurf', 'memories', 'global_rules.md'),
      maxBytes: WINDSURF_GLOBAL_RULES_MAX_BYTES
    },
    {
      id: 'zed',
      label: 'Zed',
      aliases: ['zed'],
      detected: fs.existsSync(zedDir),
      path: path.join(zedDir, 'AGENTS.md'),
      maxBytes: null
    }
  ];
}

function parseTargetTokens(target, validDefs, allowAll = true) {
  if (!target) return null;
  const rawTokens = Array.isArray(target)
    ? target
    : String(target).split(',').map(t => t.trim()).filter(Boolean);

  if (rawTokens.length === 0) return null;

  const selectedIds = new Set();
  const validNames = validDefs.map(d => d.id);

  for (const token of rawTokens) {
    const lower = token.toLowerCase();
    if (allowAll && lower === 'all') {
      for (const id of validNames) selectedIds.add(id);
      continue;
    }
    const matched = validDefs.find(d => d.id === lower || d.aliases.includes(lower));
    if (!matched) {
      throw new Error(
        `Unknown rule target '${token}'. Valid targets: ${validNames.join(', ')}${allowAll ? ', all' : ''}`
      );
    }
    selectedIds.add(matched.id);
  }

  return selectedIds;
}

/**
 * Discovers user-global agent instruction file targets for installed AI clients.
 */
export function getGlobalRuleTargets(options = {}) {
  const catalog = buildGlobalClientCatalog(options);
  const selectedIds = parseTargetTokens(options.target, catalog);
  const filtered = selectedIds ? catalog.filter(c => selectedIds.has(c.id)) : catalog;

  if (options.includeUndetected) {
    return filtered;
  }
  return filtered.filter(c => c.detected);
}

/**
 * Resolves project-level instruction file targets in projectDir.
 * Defaults to AGENTS.md on enable, and checks AGENTS.md/GEMINI.md/CLAUDE.md on disable.
 */
export function getProjectRuleTargets(projectDir = process.cwd(), options = {}) {
  const rootDir = path.resolve(projectDir);
  const action = options.action || 'status';
  const selectedIds = parseTargetTokens(options.target, PROJECT_TARGET_DEFINITIONS);

  if (selectedIds) {
    return PROJECT_TARGET_DEFINITIONS
      .filter(def => selectedIds.has(def.id))
      .map(def => ({
        id: def.id,
        label: def.filename,
        path: path.join(rootDir, def.filename),
        detected: true,
        maxBytes: null
      }));
  }

  if (action === 'enable') {
    return [
      {
        id: 'agents',
        label: 'AGENTS.md',
        path: path.join(rootDir, 'AGENTS.md'),
        detected: true,
        maxBytes: null
      }
    ];
  }

  if (action === 'disable') {
    return PROJECT_TARGET_DEFINITIONS.map(def => ({
      id: def.id,
      label: def.filename,
      path: path.join(rootDir, def.filename),
      detected: true,
      maxBytes: null
    }));
  }

  // Status: always include AGENTS.md, plus GEMINI.md/CLAUDE.md if they exist on disk
  return PROJECT_TARGET_DEFINITIONS
    .filter(def => def.id === 'agents' || fs.existsSync(path.join(rootDir, def.filename)))
    .map(def => ({
      id: def.id,
      label: def.filename,
      path: path.join(rootDir, def.filename),
      detected: true,
      maxBytes: null
    }));
}

/**
 * Executes enable, disable, or status across global or project scope.
 */
export function applyRules(options = {}) {
  const scope = options.scope === 'global' ? 'global' : 'project';
  const action = options.action || 'status';
  const dryRun = Boolean(options.dryRun);
  const projectDir = options.projectDir || process.cwd();

  if (scope === 'global') {
    const allTargets = getGlobalRuleTargets({ ...options, includeUndetected: true });
    const detectedTargets = allTargets.filter(t => t.detected);

    if (action === 'status') {
      const config = readAgentRulesConfig(options);
      return {
        scope: 'global',
        action: 'status',
        globalRulesEnabled: config.globalRulesEnabled,
        configPath: config.configPath,
        targets: allTargets.map(t => ({
          id: t.id,
          label: t.label,
          ...inspectRuleFile(t.path, t.detected)
        }))
      };
    }

    const enabled = action === 'enable';
    const results = detectedTargets.map((t) => {
      const res = enabled
        ? upsertRuleBlock(t.path, { maxBytes: t.maxBytes, dryRun })
        : removeRuleBlock(t.path, { dryRun, deleteIfEmpty: true });
      return { id: t.id, label: t.label, ...res };
    });

    const persistConfig = options.persistConfig !== false;
    let config = readAgentRulesConfig(options);
    if (persistConfig && !dryRun) {
      config = writeAgentRulesConfig(enabled, options);
    }

    return {
      scope: 'global',
      action,
      dryRun,
      globalRulesEnabled: dryRun ? enabled : config.globalRulesEnabled,
      configPath: config.configPath,
      results
    };
  }

  const projectTargets = getProjectRuleTargets(projectDir, { target: options.target, action });
  if (action === 'status') {
    return {
      scope: 'project',
      action: 'status',
      projectDir: path.resolve(projectDir),
      targets: projectTargets.map(t => ({
        id: t.id,
        label: t.label,
        ...inspectRuleFile(t.path, true)
      }))
    };
  }

  const enabled = action === 'enable';
  const results = projectTargets.map((t) => {
    const res = enabled
      ? upsertRuleBlock(t.path, { maxBytes: t.maxBytes, dryRun })
      : removeRuleBlock(t.path, { dryRun, deleteIfEmpty: true });
    return { id: t.id, label: t.label, ...res };
  });

  return {
    scope: 'project',
    action,
    dryRun,
    projectDir: path.resolve(projectDir),
    results
  };
}
