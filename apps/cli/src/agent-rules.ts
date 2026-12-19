import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  getGlobalConfigPath,
  readGlobalConfig,
  writeGlobalConfig,
  type ConfigOptions,
  type ScriptDeckConfigData
} from '@scriptdeck/shared';
import {
  WINDSURF_GLOBAL_RULES_MAX_BYTES,
  buildAgentCatalog,
  parseAgentSelectionTokens,
  type AgentCatalogOptions
} from './agent-catalog.ts';

export { WINDSURF_GLOBAL_RULES_MAX_BYTES };

export const SCRIPTDECK_MARKER_START = '<!-- scriptdeck:start -->';
export const SCRIPTDECK_MARKER_END = '<!-- scriptdeck:end -->';

export const SCRIPTDECK_RULE_BODY = [
  '# ScriptDeck (Package Scripts & Dev Servers)',
  '',
  'ALWAYS prefer `scriptdeck` MCP tools (`scriptdeck_list_scripts`, `scriptdeck_run_script`, `scriptdeck_restart_script`, `scriptdeck_get_logs`, `scriptdeck_stop_script`, `scriptdeck_send_input`, `scriptdeck_list_projects`) over `run_command` (`IsDaemon: true`) or raw shell when managing allowed package scripts or dev servers — including during coding and browser verification.',
  '',
  '- **MCP only (no CLI):** Interact with ScriptDeck strictly through `scriptdeck_*` MCP tools; never run `scriptdeck` CLI commands as a fallback.',
  "- **Check policy & status first:** Call `scriptdeck_list_scripts` with `project: \"<workspace-absolute-path>\"`. If `enabled: false`, use standard shell tools. If `allowed: false` (excluded from ScriptDeck's 1-at-a-time runner), do NOT run via ScriptDeck or edit `.scriptdeck.yaml` autonomously — run directly in shell when needed. `allowed: true` selects ScriptDeck as the runner, not permission to skip user confirmation on side-effecting scripts (e.g. `deploy`, `db:reset`). If already `running`, use `scriptdeck_get_logs`.",
  '- **Config defaults & overrides:** `scriptdeck_run_script` inherits `.scriptdeck.yaml` defaults (`detach`, `timeout_seconds`, `pty`, `args`); override `detach` when needed. Never call `scriptdeck_set_config` outside user-approved setup (such as `/scriptdeck-setup`).',
  '- **Monorepos & sub-packages:** Pass a sub-package path (e.g., `<root>/apps/dashboard`) as `project` to target sub-package scripts directly.',
  '- **When to use raw shell instead:** Git, file inspection/edits, file-scoped tools, ad-hoc commands, and `enabled: false` or `allowed: false` scripts.'
].join('\n');

export const SCRIPTDECK_RULE_BLOCK = `${SCRIPTDECK_MARKER_START}\n${SCRIPTDECK_RULE_BODY}\n${SCRIPTDECK_MARKER_END}`;
const CURSOR_MDC_HEADER = '---\ndescription: ScriptDeck MCP usage rules\nalwaysApply: true\n---';

function detectLineEnding(text: string): string {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function normalizeLineEndings(text: string, eol: string): string {
  return text.replace(/\r?\n/g, eol);
}

function splitLeadingBom(text: string): { bom: string; body: string } {
  if (text.startsWith('\uFEFF')) {
    return { bom: '\uFEFF', body: text.slice(1) };
  }
  return { bom: '', body: text };
}

interface ManagedRegion {
  present: boolean;
  startIdx?: number | undefined;
  endIdx?: number | undefined;
}

function findManagedRegion(body: string): ManagedRegion {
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

function writeFileAtomic(filePath: string, content: string): void {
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

function buildSplicedRemoval(body: string, startIdx: number, endIdx: number, eol: string): string {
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

export interface UpsertRuleOptions {
  block?: string | undefined;
  maxBytes?: number | null | undefined;
  dryRun?: boolean | undefined;
  format?: 'markdown' | 'mdc' | undefined;
}

export interface RuleMutationResult {
  path: string;
  action: 'unchanged' | 'created' | 'updated' | 'skipped_size_limit' | 'removed' | 'deleted';
  status: 'installed' | 'not_installed';
  warning?: string | undefined;
}

/**
 * Inserts or updates the marker-delimited ScriptDeck rule block inside filePath.
 * Preserves surrounding user content and enforces optional maxBytes ceilings.
 */
export function upsertRuleBlock(filePath: string, options: UpsertRuleOptions = {}): RuleMutationResult {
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
  let nextBody: string;

  if (region.present && region.startIdx !== undefined && region.endIdx !== undefined) {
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

export interface RemoveRuleOptions {
  dryRun?: boolean | undefined;
  deleteIfEmpty?: boolean | undefined;
  format?: 'markdown' | 'mdc' | undefined;
}

/**
 * Strips the marker-delimited ScriptDeck rule block from filePath.
 * Deletes the file when deleteIfEmpty is true and no non-whitespace content (or MDC header only) remains.
 */
export function removeRuleBlock(filePath: string, options: RemoveRuleOptions = {}): RuleMutationResult {
  const dryRun = Boolean(options.dryRun);
  const deleteIfEmpty = options.deleteIfEmpty !== false;

  if (!fs.existsSync(filePath)) {
    return { path: filePath, action: 'unchanged', status: 'not_installed' };
  }

  const raw = fs.readFileSync(filePath, 'utf8');
  const { bom, body } = splitLeadingBom(raw);
  const region = findManagedRegion(body);
  if (!region.present || region.startIdx === undefined || region.endIdx === undefined) {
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

export interface RuleInspectionResult {
  path: string;
  exists: boolean;
  status: 'installed' | 'not_installed' | 'client_not_detected';
}

/**
 * Inspects whether a rule file exists and currently contains the ScriptDeck marker block.
 */
export function inspectRuleFile(filePath: string, clientDetected = true): RuleInspectionResult {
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
export function getScriptDeckConfigPath(options: ConfigOptions = {}): string {
  return getGlobalConfigPath(options);
}

export interface AgentRulesConfigSummary {
  configPath: string;
  globalRulesEnabled: boolean | null;
  selectedAgents: string[] | null;
  defaultAllowed: boolean;
  updatedAt: string | null;
}

/**
 * Reads persisted global agent rules and installer preferences from `~/.scriptdeck/config.yaml`.
 */
export function readAgentRulesConfig(options: ConfigOptions = {}): AgentRulesConfigSummary {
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
export function writeAgentRulesConfig(
  globalRulesEnabled: boolean,
  options: ConfigOptions = {}
): AgentRulesConfigSummary {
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

export interface GlobalInstallerPrefsInput {
  selectedAgents?: string[] | null | undefined;
  defaultAllowed?: boolean | null | undefined;
  globalRulesEnabled?: boolean | null | undefined;
}

/**
 * Writes installer-selected agents and `defaults.allowed` into `~/.scriptdeck/config.yaml`.
 */
export function writeGlobalInstallerPrefs(
  { selectedAgents, defaultAllowed, globalRulesEnabled }: GlobalInstallerPrefsInput,
  options: ConfigOptions = {}
): { configPath: string; data: ScriptDeckConfigData } {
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

export interface RuleTargetDescriptor {
  id: string;
  label: string;
  detected: boolean;
  path: string;
  maxBytes: number | null;
  format: 'markdown' | 'mdc';
}

export interface GetGlobalRuleTargetsOptions extends AgentCatalogOptions {
  target?: string | string[] | null | undefined;
  includeUndetected?: boolean | undefined;
}

/**
 * Discovers user-global rule targets for installed AI clients (deduplicating shared paths).
 */
export function getGlobalRuleTargets(options: GetGlobalRuleTargetsOptions = {}): RuleTargetDescriptor[] {
  const fullCatalog = buildAgentCatalog(options);
  const selectedIds = parseAgentSelectionTokens(options.target, fullCatalog);
  const catalog = fullCatalog.filter(
    (c): c is typeof c & { rule: NonNullable<typeof c.rule> } => Boolean(c.rule)
  );
  const filtered = selectedIds ? catalog.filter((c) => selectedIds.has(c.id)) : catalog;

  const deduped: RuleTargetDescriptor[] = [];
  const seenPaths = new Set<string>();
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

export interface ApplyRulesOptions extends ConfigOptions, AgentCatalogOptions {
  action?: 'enable' | 'disable' | 'status' | undefined;
  dryRun?: boolean | undefined;
  target?: string | string[] | null | undefined;
  persistConfig?: boolean | undefined;
}

export interface ApplyRulesStatusReport {
  scope: 'global';
  action: 'status';
  dryRun?: boolean | undefined;
  globalRulesEnabled: boolean | null;
  selectedAgents: string[] | null;
  defaultAllowed: boolean;
  configPath: string;
  targets: Array<{ id: string; label: string } & RuleInspectionResult>;
  results?: undefined;
}

export interface ApplyRulesActionReport {
  scope: 'global';
  action: 'enable' | 'disable';
  dryRun: boolean;
  globalRulesEnabled: boolean | null;
  configPath: string;
  results: Array<{ id: string; label: string } & RuleMutationResult>;
  targets?: undefined;
}

export type ApplyRulesReport = ApplyRulesStatusReport | ApplyRulesActionReport;

/**
 * Executes enable, disable, or status across global user rule targets.
 */
export function applyRules(options: ApplyRulesOptions = {}): ApplyRulesReport {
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
