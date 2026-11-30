import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  getGlobalConfigPath,
  readGlobalConfig,
  writeGlobalConfig
} from '@scriptdeck/shared';
import {
  WINDSURF_GLOBAL_RULES_MAX_BYTES,
  buildAgentCatalog,
  parseAgentSelectionTokens
} from './agent-catalog.js';

export { WINDSURF_GLOBAL_RULES_MAX_BYTES };

export const SCRIPTDECK_MARKER_START = '<!-- scriptdeck:start -->';
export const SCRIPTDECK_MARKER_END = '<!-- scriptdeck:end -->';

export const SCRIPTDECK_RULE_BODY = [
  '# ScriptDeck (Package Scripts & Dev Servers)',
  '',
  'ALWAYS prefer `scriptdeck` MCP tools (`scriptdeck_list_scripts`, `scriptdeck_run_script`, `scriptdeck_restart_script`, `scriptdeck_get_logs`, `scriptdeck_stop_script`) over `run_command` (`IsDaemon: true`) or raw shell when managing allowed package scripts or dev servers — including during coding and browser verification.',
  '',
  '- **MCP only (no CLI):** Interact with ScriptDeck strictly through `scriptdeck_*` MCP tools; never run `scriptdeck` CLI commands as a fallback.',
  '- **Check policy & status first:** Call `scriptdeck_list_scripts` with `project: "<workspace-absolute-path>"`. If `enabled: false`, use standard shell tools instead. If a script has `allowed: false`, do NOT run it via ScriptDeck or call `scriptdeck_set_config` autonomously. If already `running`, inspect `scriptdeck_get_logs` instead of spawning duplicates.',
  '- **Config defaults & overrides:** `scriptdeck_run_script` inherits per-script `.scriptdeck.yaml` defaults (`detach`, `timeout_seconds`, `pty`, `args`); override `detach: true` for dev servers/watchers and `detach: false` for builds/tests when needed.',
  '- **Monorepos & sub-packages:** Pass a sub-package path (e.g., `<root>/apps/edge`) as `project` to target workspace sub-package scripts directly.',
  '- **When to use raw shell instead:** Git, file inspection/edits, file-scoped tools, ad-hoc non-manifest commands, and projects or scripts marked `enabled: false` / `allowed: false`.'
].join('\n');

export const SCRIPTDECK_RULE_BLOCK = `${SCRIPTDECK_MARKER_START}\n${SCRIPTDECK_RULE_BODY}\n${SCRIPTDECK_MARKER_END}`;
const CURSOR_MDC_HEADER = '---\ndescription: ScriptDeck MCP usage rules\nalwaysApply: true\n---';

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

  before = before.replace(/[ \t]*(\r?\n)*$/, '');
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
  const isMdc = options.format === 'mdc';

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
      nextBody = isMdc
        ? `${normalizeLineEndings(CURSOR_MDC_HEADER, eol)}${eol}${eol}${normalizedBlock}${eol}`
        : `${normalizedBlock}${eol}`;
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
 * Deletes the file when deleteIfEmpty is true and no non-whitespace content (or MDC header only) remains.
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
  const normalizedRemaining = nextBody.replace(/\r?\n/g, '\n').trim();
  const onlyMdcHeader = options.format === 'mdc' && normalizedRemaining === CURSOR_MDC_HEADER;

  if (deleteIfEmpty && (normalizedRemaining.length === 0 || onlyMdcHeader)) {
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
 * Resolves `~/.scriptdeck/config.yaml`.
 */
export function getScriptDeckConfigPath(options = {}) {
  return getGlobalConfigPath(options);
}

/**
 * Reads persisted global agent rules and installer preferences from `~/.scriptdeck/config.yaml`.
 */
export function readAgentRulesConfig(options = {}) {
  const res = readGlobalConfig(options);
  const g = res.data?.global || {};
  const d = res.data?.defaults || {};
  return {
    configPath: res.configPath,
    globalRulesEnabled: typeof g.global_rules_enabled === 'boolean' ? g.global_rules_enabled : null,
    selectedAgents: Array.isArray(g.selected_agents) ? g.selected_agents : null,
    defaultAllowed: typeof d.allowed === 'boolean' ? d.allowed : true,
    updatedAt: typeof g.updated_at === 'string' ? g.updated_at : null
  };
}

/**
 * Non-destructively writes `global.global_rules_enabled` into `~/.scriptdeck/config.yaml`.
 */
export function writeAgentRulesConfig(globalRulesEnabled, options = {}) {
  const updated = writeGlobalConfig((_doc, helpers) => {
    helpers.set(['global', 'global_rules_enabled'], Boolean(globalRulesEnabled));
  }, options);
  const g = updated.data?.global || {};
  const d = updated.data?.defaults || {};
  return {
    configPath: updated.configPath,
    globalRulesEnabled: typeof g.global_rules_enabled === 'boolean' ? g.global_rules_enabled : null,
    selectedAgents: Array.isArray(g.selected_agents) ? g.selected_agents : null,
    defaultAllowed: typeof d.allowed === 'boolean' ? d.allowed : true,
    updatedAt: typeof g.updated_at === 'string' ? g.updated_at : null
  };
}

/**
 * Writes installer-selected agents and `defaults.allowed` into `~/.scriptdeck/config.yaml`.
 */
export function writeGlobalInstallerPrefs({ selectedAgents, defaultAllowed, globalRulesEnabled }, options = {}) {
  const updated = writeGlobalConfig((_doc, helpers) => {
    if (Array.isArray(selectedAgents)) {
      helpers.set(['global', 'selected_agents'], selectedAgents);
    }
    if (typeof defaultAllowed === 'boolean') {
      helpers.set(['defaults', 'allowed'], defaultAllowed);
    }
    if (typeof globalRulesEnabled === 'boolean') {
      helpers.set(['global', 'global_rules_enabled'], globalRulesEnabled);
    }
  }, options);
  return {
    configPath: updated.configPath,
    data: updated.data
  };
}

/**
 * Discovers user-global rule targets for installed AI clients (deduplicating shared paths).
 */
export function getGlobalRuleTargets(options = {}) {
  const catalog = buildAgentCatalog(options).filter((c) => Boolean(c.rule));
  const selectedIds = parseAgentSelectionTokens(options.target, catalog);
  const filtered = selectedIds ? catalog.filter((c) => selectedIds.has(c.id)) : catalog;

  const deduped = [];
  const seenPaths = new Set();
  for (const client of filtered) {
    if (!options.includeUndetected && !client.detected) continue;
    const rulePathKey = path.resolve(client.rule.path).toLowerCase();
    if (seenPaths.has(rulePathKey)) {
      const existing = deduped.find((d) => path.resolve(d.path).toLowerCase() === rulePathKey);
      if (existing && client.detected) existing.detected = true;
      continue;
    }
    seenPaths.add(rulePathKey);
    deduped.push({
      id: client.id,
      label: client.label,
      detected: client.detected,
      path: client.rule.path,
      maxBytes: client.rule.maxBytes,
      format: client.rule.format
    });
  }
  return deduped;
}

/**
 * Executes enable, disable, or status across global user rule targets.
 */
export function applyRules(options = {}) {
  const action = options.action || 'status';
  const dryRun = Boolean(options.dryRun);
  const saved = readAgentRulesConfig(options);
  const effectiveTarget = options.target ?? (Array.isArray(saved.selectedAgents) ? saved.selectedAgents : null);

  const allTargets = getGlobalRuleTargets({
    ...options,
    target: effectiveTarget,
    includeUndetected: true
  });
  const detectedTargets = allTargets.filter((t) => t.detected);

  if (action === 'status') {
    return {
      scope: 'global',
      action: 'status',
      globalRulesEnabled: saved.globalRulesEnabled,
      selectedAgents: saved.selectedAgents,
      defaultAllowed: saved.defaultAllowed,
      configPath: saved.configPath,
      targets: allTargets.map((t) => ({
        id: t.id,
        label: t.label,
        ...inspectRuleFile(t.path, t.detected)
      }))
    };
  }

  const enabled = action === 'enable';
  const results = detectedTargets.map((t) => {
    const res = enabled
      ? upsertRuleBlock(t.path, { maxBytes: t.maxBytes, format: t.format, dryRun })
      : removeRuleBlock(t.path, { format: t.format, dryRun, deleteIfEmpty: true });
    return { id: t.id, label: t.label, ...res };
  });

  const persistConfig = options.persistConfig !== false;
  let config = saved;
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
