import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import readline from 'node:readline/promises';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function importFirstAvailable<T>(relCandidates: string[]): Promise<T | null> {
  for (const rel of relCandidates) {
    const abs = path.resolve(__dirname, rel);
    if (fs.existsSync(abs)) {
      return await import(pathToFileURL(abs).href) as T;
    }
  }
  return null;
}

interface SharedModuleLike {
  ensureStagedLaunchers: (opts: Record<string, unknown>) => {
    scriptdeckHome: string;
    binDir: string;
    launchCorePath: string;
    launchCliPath: string;
    cmdPath: string;
    posixPath: string;
  };
  getInstallMode: (opts: Record<string, unknown>) => 'staged' | 'dev';
  getRuntimeVersion: (opts: Record<string, unknown>) => string;
  getScriptDeckHome: (opts?: Record<string, unknown>) => string;
  syncGlobalConfigOnUpdate: (opts: Record<string, unknown>) => {
    updated?: boolean;
    migrated?: boolean;
    schemaUpdated?: boolean;
  };
  writeCurrentManifest: (version: string, opts: Record<string, unknown>) => void;
}

interface AgentRulesModuleLike {
  applyRules: (opts: Record<string, unknown>) => {
    results: Array<{ warning?: string; action?: string; [key: string]: unknown }>;
    [key: string]: unknown;
  };
  readAgentRulesConfig: (opts: Record<string, unknown>) => {
    configPath: string;
    globalRulesEnabled: boolean | null;
    selectedAgents: string[] | null;
    defaultAllowed: boolean | null;
  };
  writeGlobalInstallerPrefs: (prefs: Record<string, unknown>, opts: Record<string, unknown>) => void;
}

interface AgentCatalogEntry {
  id: string;
  label: string;
  detected: boolean;
  aliases?: string[];
  skillRoots?: string[];
  mcp?: {
    path?: string | null;
    kind?: string;
    requireFileExists?: boolean;
  } | null;
}

interface AgentCatalogModuleLike {
  buildAgentCatalog: (opts?: Record<string, unknown>) => AgentCatalogEntry[];
  parseAgentSelectionTokens: (tokens: string, catalog: AgentCatalogEntry[]) => Set<string>;
}

async function loadSharedModule(): Promise<SharedModuleLike> {
  const mod = await importFirstAvailable<SharedModuleLike>([
    '../packages/shared/src/index.ts',
    '../packages/shared/index.js',
    '../node_modules/@scriptdeck/shared/index.js',
    '../node_modules/@scriptdeck/shared/src/index.ts',
    '../apps/cli/node_modules/@scriptdeck/shared/index.js'
  ]);
  if (mod) return mod;
  return await import('@scriptdeck/shared') as unknown as SharedModuleLike;
}

async function loadAgentRulesModule(): Promise<AgentRulesModuleLike> {
  const mod = await importFirstAvailable<AgentRulesModuleLike>([
    '../apps/cli/src/agent-rules.ts',
    '../apps/cli/src/agent-rules.js',
    '../apps/cli/dist/src/agent-rules.js'
  ]);
  if (!mod) throw new Error('Could not resolve ScriptDeck agent-rules module');
  return mod;
}

async function loadAgentCatalogModule(): Promise<AgentCatalogModuleLike> {
  const mod = await importFirstAvailable<AgentCatalogModuleLike>([
    '../apps/cli/src/agent-catalog.ts',
    '../apps/cli/src/agent-catalog.js',
    '../apps/cli/dist/src/agent-catalog.js'
  ]);
  if (!mod) throw new Error('Could not resolve ScriptDeck agent-catalog module');
  return mod;
}

const {
  ensureStagedLaunchers,
  getInstallMode,
  getRuntimeVersion,
  getScriptDeckHome,
  syncGlobalConfigOnUpdate,
  writeCurrentManifest
} = await loadSharedModule();

const {
  applyRules,
  readAgentRulesConfig,
  writeGlobalInstallerPrefs
} = await loadAgentRulesModule();

const {
  buildAgentCatalog,
  parseAgentSelectionTokens
} = await loadAgentCatalogModule();

export const monorepoRoot = path.resolve(__dirname, '..');
export const cliDir = path.join(monorepoRoot, 'apps', 'cli');
export const coreDir = path.join(monorepoRoot, 'apps', 'core');
export const antigravityDir = path.join(monorepoRoot, 'apps', 'antigravity');

export interface McpServerConfig {
  command: string;
  args: string[];
}

export interface SetupOptions {
  nodePath?: string;
  mode?: 'staged' | 'dev';
  stagedRoot?: string | null;
  fromDir?: string;
  homeDir?: string;
  appDataDir?: string;
  platform?: NodeJS.Platform;
  scriptdeckHome?: string;
  configPath?: string;
  ignoreEnv?: boolean;
  launchCliPath?: string;
  cliDir?: string;
  rootDir?: string;
  argv?: string[];
  agents?: string;
  selectedAgents?: string[];
  forcePrompt?: boolean;
  isTTY?: boolean;
  selectAgentsFn?: (detected: AgentCatalogEntry[]) => Promise<string[]>;
  defaultAllowed?: boolean;
  promptFn?: (q: string) => Promise<boolean>;
  globalRule?: boolean | null;
  dryRun?: boolean;
  silent?: boolean;
  log?: (...args: unknown[]) => void;
  version?: string;
  updateCurrentManifest?: boolean;
  skipNpmLink?: boolean;
  skipSidecarNotify?: boolean;
}

/**
 * Returns the canonical MCP server command configuration using absolute Node and CLI paths
 * (or the stable `~/.scriptdeck/launch-cli.mjs` shim in staged mode).
 */
export function getMcpServerConfig(options: SetupOptions = {}): McpServerConfig {
  const nodePath = options.nodePath || process.execPath;
  const mode = options.mode || (options.stagedRoot ? 'staged' : getInstallMode({
    fromDir: options.fromDir || __dirname,
    homeDir: options.homeDir,
    scriptdeckHome: options.scriptdeckHome,
    ignoreEnv: Boolean(options.stagedRoot || options.ignoreEnv)
  }));

  if (mode === 'staged') {
    const scriptdeckHome = getScriptDeckHome(options as Record<string, unknown>);
    const launchCli = options.launchCliPath || path.join(scriptdeckHome, 'launch-cli.mjs');
    return {
      command: nodePath,
      args: [launchCli, 'mcp']
    };
  }

  const targetCliDir = options.cliDir || cliDir;
  const distCliEntry = path.join(monorepoRoot, 'dist', 'apps', 'cli', 'bin', 'scriptdeck.js');
  const stagedCliEntry = path.join(targetCliDir, 'dist', 'bin', 'scriptdeck.js');
  const tsCliEntry = path.join(targetCliDir, 'bin', 'scriptdeck.ts');
  const cliEntry = fs.existsSync(stagedCliEntry)
    ? stagedCliEntry
    : (fs.existsSync(distCliEntry) ? distCliEntry : tsCliEntry);
  return {
    command: cliEntry.endsWith('.ts') ? 'bun' : nodePath,
    args: [cliEntry, 'mcp']
  };
}

/**
 * Returns candidate configuration paths for Antigravity and third-party AI agents.
 */
export function getAgentConfigPaths(options: SetupOptions = {}): {
  antigravityMcp: string | null;
  geminiCliSettings: string | null;
  claudeDesktop: string | null;
  claudeCode: string | null;
  claudeCodeSettings: string;
  cursor: string | null;
  codexToml: string | null;
  opencode: string | null;
  windsurfMcp: string | null;
  zedSettings: string | null;
  antigravityConfig: string;
} {
  const catalog = buildAgentCatalog(options as Record<string, unknown>);
  const byId = Object.fromEntries(catalog.map((c) => [c.id, c]));
  const home = options.homeDir || os.homedir();

  return {
    antigravityMcp: byId.antigravity?.mcp?.path || null,
    geminiCliSettings: byId.gemini?.mcp?.path || null,
    claudeDesktop: byId['claude-desktop']?.mcp?.path || null,
    claudeCode: byId.claude?.mcp?.path || null,
    claudeCodeSettings: path.join(home, '.claude', 'settings.json'),
    cursor: byId.cursor?.mcp?.path || null,
    codexToml: byId.codex?.mcp?.path || null,
    opencode: byId.opencode?.mcp?.path || null,
    windsurfMcp: byId.windsurf?.mcp?.path || null,
    zedSettings: byId.zed?.mcp?.path || null,
    antigravityConfig: path.join(home, '.gemini', 'config')
  };
}

/**
 * Recursively copies a directory, skipping excluded filenames.
 */
export function copyDirRecursive(src: string, dest: string, excludeNames: Set<string> = new Set()): void {
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    if (excludeNames.has(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath, excludeNames);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function readJsonObjSafe(filePath: string): Record<string, unknown> {
  if (!fs.existsSync(filePath)) return {};
  try {
    return (JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>) || {};
  } catch {
    return {};
  }
}

export function registerMcpInConfig(
  configPath: string | null | undefined,
  serverName = 'scriptdeck',
  serverConfig: McpServerConfig = getMcpServerConfig()
): boolean {
  if (!configPath) return false;
  try {
    const parentDir = path.dirname(configPath);
    if (!fs.existsSync(parentDir)) {
      return false;
    }

    const config = readJsonObjSafe(configPath);
    if (!config.mcpServers || typeof config.mcpServers !== 'object') {
      config.mcpServers = {};
    }
    (config.mcpServers as Record<string, unknown>)[serverName] = serverConfig;

    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.warn(`[scriptdeck setup] Could not update ${configPath}: ${(err as Error).message}`);
    return false;
  }
}

export function unregisterMcpInConfig(configPath: string | null | undefined, serverName = 'scriptdeck'): boolean {
  if (!configPath || !fs.existsSync(configPath)) return false;
  try {
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { mcpServers?: Record<string, unknown> };
    if (!config?.mcpServers || !(serverName in config.mcpServers)) return false;
    delete config.mcpServers[serverName];
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

export function registerMcpInOpenCode(
  configPath: string | null | undefined,
  serverName = 'scriptdeck',
  serverConfig: McpServerConfig = getMcpServerConfig()
): boolean {
  if (!configPath) return false;
  try {
    const parentDir = path.dirname(configPath);
    if (!fs.existsSync(parentDir)) return false;
    const config = readJsonObjSafe(configPath);
    if (!config.mcp || typeof config.mcp !== 'object') config.mcp = {};
    (config.mcp as Record<string, unknown>)[serverName] = {
      type: 'local',
      command: [serverConfig.command, ...(serverConfig.args || [])],
      enabled: true
    };
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

export function unregisterMcpInOpenCode(configPath: string | null | undefined, serverName = 'scriptdeck'): boolean {
  if (!configPath || !fs.existsSync(configPath)) return false;
  try {
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { mcp?: Record<string, unknown> };
    if (!config?.mcp || !(serverName in config.mcp)) return false;
    delete config.mcp[serverName];
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

export function registerMcpInZed(
  settingsPath: string | null | undefined,
  serverName = 'scriptdeck',
  serverConfig: McpServerConfig = getMcpServerConfig()
): boolean {
  if (!settingsPath) return false;
  try {
    const parentDir = path.dirname(settingsPath);
    if (!fs.existsSync(parentDir)) return false;
    const config = readJsonObjSafe(settingsPath);
    if (!config.context_servers || typeof config.context_servers !== 'object') {
      config.context_servers = {};
    }
    (config.context_servers as Record<string, unknown>)[serverName] = {
      source: 'custom',
      command: {
        path: serverConfig.command,
        args: serverConfig.args || []
      }
    };
    fs.writeFileSync(settingsPath, JSON.stringify(config, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

export function unregisterMcpInZed(settingsPath: string | null | undefined, serverName = 'scriptdeck'): boolean {
  if (!settingsPath || !fs.existsSync(settingsPath)) return false;
  try {
    const config = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as { context_servers?: Record<string, unknown> };
    if (!config?.context_servers || !(serverName in config.context_servers)) return false;
    delete config.context_servers[serverName];
    fs.writeFileSync(settingsPath, JSON.stringify(config, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

function isScriptDeckHookEntry(entry: { hooks?: Array<{ command?: unknown }> } | null | undefined): boolean {
  if (!entry || !Array.isArray(entry.hooks)) return false;
  return entry.hooks.some((h) => {
    const cmd = typeof h?.command === 'string' ? h.command.toLowerCase() : '';
    return cmd.includes('scriptdeck') && /\bhook\b/.test(cmd);
  });
}

export function unregisterHookInSettings(settingsPath: string | null | undefined, eventName: string): boolean {
  if (!settingsPath || !fs.existsSync(settingsPath)) return false;
  try {
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as {
      hooks?: Record<string, Array<{ hooks?: Array<{ command?: unknown }> }>>;
    };
    const eventHooks = settings?.hooks?.[eventName];
    if (!settings.hooks || !Array.isArray(eventHooks)) return false;

    const beforeLen = eventHooks.length;
    const remaining = eventHooks.filter((entry) => !isScriptDeckHookEntry(entry));
    if (remaining.length === beforeLen) return false;

    if (remaining.length === 0) {
      delete settings.hooks[eventName];
    } else {
      settings.hooks[eventName] = remaining;
    }

    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

export function cleanupLegacyHooks(options: SetupOptions = {}): string[] {
  const paths = getAgentConfigPaths(options);
  const cleaned: string[] = [];
  if (paths.geminiCliSettings && unregisterHookInSettings(paths.geminiCliSettings, 'BeforeTool')) {
    cleaned.push(paths.geminiCliSettings);
  }
  if (paths.claudeCodeSettings && unregisterHookInSettings(paths.claudeCodeSettings, 'PreToolUse')) {
    cleaned.push(paths.claudeCodeSettings);
  }
  return cleaned;
}

export function registerMcpInCodexToml(
  tomlPath: string | null | undefined,
  serverName = 'scriptdeck',
  serverConfig: McpServerConfig = getMcpServerConfig()
): boolean {
  if (!tomlPath) return false;
  try {
    const parentDir = path.dirname(tomlPath);
    if (!fs.existsSync(parentDir)) {
      return false;
    }

    const escapeTomlStr = (s: string): string => JSON.stringify(String(s).replace(/\\/g, '/'));
    const startMarker = `# >>> ${serverName} MCP >>>`;
    const endMarker = `# <<< ${serverName} MCP <<<`;
    const argsToml = (serverConfig.args || []).map(escapeTomlStr).join(', ');
    const block = [
      startMarker,
      `[mcp_servers.${serverName}]`,
      `command = ${escapeTomlStr(serverConfig.command)}`,
      `args = [${argsToml}]`,
      endMarker
    ].join('\n');

    let content = fs.existsSync(tomlPath) ? fs.readFileSync(tomlPath, 'utf8') : '';
    const escapedStart = startMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedEnd = endMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const markerRegex = new RegExp(`${escapedStart}[\\s\\S]*?${escapedEnd}`, 'm');

    if (markerRegex.test(content)) {
      content = content.replace(markerRegex, block);
    } else {
      const sectionRegex = new RegExp(`^\\[mcp_servers\\.${serverName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\][\\s\\S]*?(?=^\\[|\\z)`, 'm');
      if (sectionRegex.test(content)) {
        content = content.replace(sectionRegex, block + '\n');
      } else {
        content = content.trimEnd() ? `${content.trimEnd()}\n\n${block}\n` : `${block}\n`;
      }
    }

    fs.writeFileSync(tomlPath, content, 'utf8');
    return true;
  } catch (err) {
    console.warn(`[scriptdeck setup] Could not update ${tomlPath}: ${(err as Error).message}`);
    return false;
  }
}

export function unregisterMcpInCodexToml(tomlPath: string | null | undefined, serverName = 'scriptdeck'): boolean {
  if (!tomlPath || !fs.existsSync(tomlPath)) return false;
  try {
    const startMarker = `# >>> ${serverName} MCP >>>`;
    const endMarker = `# <<< ${serverName} MCP <<<`;
    let content = fs.readFileSync(tomlPath, 'utf8');
    const escapedStart = startMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedEnd = endMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const markerRegex = new RegExp(`\\n*${escapedStart}[\\s\\S]*?${escapedEnd}\\n*`, 'm');
    if (!markerRegex.test(content)) return false;
    content = content.replace(markerRegex, '\n').trim();
    fs.writeFileSync(tomlPath, content ? `${content}\n` : '', 'utf8');
    return true;
  } catch {
    return false;
  }
}

export function installSkillToRoot(
  sourceSkillPath: string,
  agentEnvDir: string,
  skillRelativeDir: string = path.join('skills', 'scriptdeck')
): boolean {
  if (!fs.existsSync(sourceSkillPath) || !fs.existsSync(agentEnvDir)) {
    return false;
  }
  const destDir = path.join(agentEnvDir, skillRelativeDir);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }
  fs.copyFileSync(sourceSkillPath, path.join(destDir, 'SKILL.md'));
  return true;
}

export function parseSetupArgs(argv: string[] = []): {
  globalRule: boolean | null;
  defaultAllowed: boolean | null;
  agents: string | null;
} {
  let sawYes = false;
  let sawNo = false;
  let sawDefaultAllowed = false;
  let sawNoDefaultAllowed = false;
  let agents: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg || arg === '--') continue;
    if (arg === '--global-rule' || arg === '-y' || arg === '--yes') {
      sawYes = true;
    } else if (arg === '--no-global-rule' || arg === '-n' || arg === '--no') {
      sawNo = true;
    } else if (arg === '--default-allowed') {
      sawDefaultAllowed = true;
    } else if (arg === '--no-default-allowed') {
      sawNoDefaultAllowed = true;
    } else if (arg === '--agents' && i + 1 < argv.length) {
      agents = argv[++i] ?? null;
    } else if (arg.startsWith('--agents=')) {
      agents = arg.slice(9);
    }
  }

  if (sawYes && sawNo) {
    throw new Error('Cannot combine --global-rule/-y/--yes with --no-global-rule/-n/--no.');
  }
  if (sawDefaultAllowed && sawNoDefaultAllowed) {
    throw new Error('Cannot combine --default-allowed with --no-default-allowed.');
  }

  return {
    globalRule: sawYes ? true : (sawNo ? false : null),
    defaultAllowed: sawDefaultAllowed ? true : (sawNoDefaultAllowed ? false : null),
    agents
  };
}

async function defaultPromptYesNo(question: string): Promise<boolean> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  try {
    const answer = await rl.question(question);
    const trimmed = answer.trim().toLowerCase();
    return trimmed === '' || trimmed === 'y' || trimmed === 'yes';
  } finally {
    rl.close();
  }
}

async function defaultSelectAgentsPrompt(detectedClients: AgentCatalogEntry[]): Promise<string[]> {
  if (detectedClients.length === 0) return [];
  const selected = new Set(detectedClients.map((c) => c.id));
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  try {
    while (true) {
      console.log('\n   Detected AI agents (all selected by default):');
      detectedClients.forEach((c, idx) => {
        const mark = selected.has(c.id) ? '[x]' : '[ ]';
        console.log(`     ${idx + 1}. ${mark} ${c.label} (${c.id})`);
      });
      const ans = await rl.question(
        '   Toggle numbers/ids (e.g. "2,4"), "all", "none", or press Enter to confirm: '
      );
      const trimmed = ans.trim().toLowerCase();
      if (!trimmed) {
        return detectedClients.filter((c) => selected.has(c.id)).map((c) => c.id);
      }
      if (trimmed === 'all') {
        detectedClients.forEach((c) => selected.add(c.id));
        continue;
      }
      if (trimmed === 'none') {
        selected.clear();
        continue;
      }
      for (const tok of trimmed.split(/[\s,]+/).filter(Boolean)) {
        const num = Number.parseInt(tok, 10);
        if (!Number.isNaN(num) && num >= 1 && num <= detectedClients.length) {
          const item = detectedClients[num - 1];
          if (item) {
            if (selected.has(item.id)) selected.delete(item.id);
            else selected.add(item.id);
          }
        } else {
          const matched = detectedClients.find((c) => c.id === tok || (c.aliases || []).includes(tok));
          if (matched) {
            if (selected.has(matched.id)) selected.delete(matched.id);
            else selected.add(matched.id);
          }
        }
      }
    }
  } finally {
    rl.close();
  }
}

export async function resolveSelectedAgents(options: SetupOptions = {}): Promise<string[]> {
  const catalog = buildAgentCatalog(options as Record<string, unknown>);
  const detectedClients = catalog.filter((c) => c.detected);
  const parsed = parseSetupArgs(options.argv || []);
  const explicitTarget = options.agents ?? parsed.agents;

  if (explicitTarget) {
    const selectedSet = parseAgentSelectionTokens(explicitTarget, catalog);
    return detectedClients.filter((c) => selectedSet.has(c.id)).map((c) => c.id);
  }

  const saved = readAgentRulesConfig(options as Record<string, unknown>);
  if (Array.isArray(saved.selectedAgents) && options.forcePrompt !== true) {
    return saved.selectedAgents;
  }

  const isTTY = options.isTTY !== undefined
    ? Boolean(options.isTTY)
    : Boolean(process.stdin.isTTY && process.stdout.isTTY);

  if (!isTTY) {
    return detectedClients.map((c) => c.id);
  }

  const selectFn = options.selectAgentsFn || defaultSelectAgentsPrompt;
  return await selectFn(detectedClients);
}

export async function resolveDefaultAllowed(options: SetupOptions = {}): Promise<boolean> {
  const parsed = parseSetupArgs(options.argv || []);
  const explicit = typeof options.defaultAllowed === 'boolean' ? options.defaultAllowed : parsed.defaultAllowed;
  if (explicit !== null) return explicit;

  const saved = readAgentRulesConfig(options as Record<string, unknown>);
  const hasSavedConfig = fs.existsSync(saved.configPath);
  if (hasSavedConfig && typeof saved.defaultAllowed === 'boolean' && options.forcePrompt !== true) {
    return saved.defaultAllowed;
  }

  const isTTY = options.isTTY !== undefined
    ? Boolean(options.isTTY)
    : Boolean(process.stdin.isTTY && process.stdout.isTTY);

  if (!isTTY) {
    return true;
  }

  const promptFn = options.promptFn || defaultPromptYesNo;
  return await promptFn('   Allow discovered scripts by default unless overridden in .scriptdeck.yaml (defaults.allowed)? [Y/n] ');
}

export async function configureGlobalAgentRules(options: SetupOptions = {}): Promise<Record<string, unknown>> {
  const log = options.log || (() => {});
  const parsed = parseSetupArgs(options.argv || []);
  const explicitChoice =
    typeof options.globalRule === 'boolean' ? options.globalRule : parsed.globalRule;

  const ruleOpts: Record<string, unknown> = {
    homeDir: options.homeDir,
    appDataDir: options.appDataDir,
    configPath: options.configPath,
    platform: options.platform,
    target: options.selectedAgents || null,
    dryRun: Boolean(options.dryRun)
  };

  if (explicitChoice !== null) {
    const res = applyRules({
      ...ruleOpts,
      action: explicitChoice ? 'enable' : 'disable',
      persistConfig: true
    });
    log(
      explicitChoice
        ? `   ✅ Global agent rules enabled (${res.results.length} client rule file(s)).`
        : '   ℹ️ Global agent rules disabled (saved preference).'
    );
    return {
      decision: explicitChoice ? 'enabled_by_flag' : 'disabled_by_flag',
      ...res
    };
  }

  const saved = readAgentRulesConfig(ruleOpts);
  if (saved.globalRulesEnabled === true) {
    const res = applyRules({
      ...ruleOpts,
      action: 'enable',
      persistConfig: false
    });
    log(`   ✅ Global agent rules updated (${res.results.length} client rule file(s), saved preference).`);
    return {
      decision: 'reapplied_saved_opt_in',
      ...res
    };
  }

  if (saved.globalRulesEnabled === false) {
    log('   ℹ️ Global agent rules skipped (saved opt-out in ~/.scriptdeck/config.yaml).');
    return {
      decision: 'skipped_saved_opt_out',
      globalRulesEnabled: false,
      configPath: saved.configPath,
      results: []
    };
  }

  const isTTY =
    options.isTTY !== undefined
      ? Boolean(options.isTTY)
      : Boolean(process.stdin.isTTY && process.stdout.isTTY);

  if (!isTTY) {
    const res = applyRules({
      ...ruleOpts,
      action: 'enable',
      persistConfig: true
    });
    log(`   ✅ Global agent rules enabled across selected clients (${res.results.length} rule file(s)).`);
    return {
      decision: 'enabled_non_tty_default',
      ...res
    };
  }

  const promptFn = options.promptFn || defaultPromptYesNo;
  const accepted = await promptFn(
    '   Install global ScriptDeck agent rule so selected AI tools prefer ScriptDeck MCP across projects? [Y/n] '
  );
  const res = applyRules({
    ...ruleOpts,
    action: accepted ? 'enable' : 'disable',
    persistConfig: true
  });
  log(
    accepted
      ? `   ✅ Global agent rules enabled (${res.results.length} client rule file(s)).`
      : '   ℹ️ Global agent rules declined (enable later via `scriptdeck rules enable`).'
  );
  return {
    decision: accepted ? 'enabled_by_prompt' : 'disabled_by_prompt',
    ...res
  };
}

function registerClientMcp(client: AgentCatalogEntry, mcpServerConfig: McpServerConfig): boolean {
  const m = client?.mcp;
  if (!m || !m.path) return false;
  if (m.requireFileExists && !fs.existsSync(m.path)) return false;

  switch (m.kind) {
    case 'json-mcpServers':
      return registerMcpInConfig(m.path, 'scriptdeck', mcpServerConfig);
    case 'toml':
      return registerMcpInCodexToml(m.path, 'scriptdeck', mcpServerConfig);
    case 'opencode-json':
      return registerMcpInOpenCode(m.path, 'scriptdeck', mcpServerConfig);
    case 'zed-json':
      return registerMcpInZed(m.path, 'scriptdeck', mcpServerConfig);
    default:
      return false;
  }
}

export interface SyncIntegrationsResult {
  ok: boolean;
  dryRun: boolean;
  mode: 'staged' | 'dev';
  version: string;
  launcherPaths: ReturnType<SharedModuleLike['ensureStagedLaunchers']> | null;
  mcpServerConfig: McpServerConfig;
  selectedAgents: string[];
  steps: string[];
  rulesResults: Array<{ warning?: string; action?: string }>;
  rulesChanges: Array<{ warning?: string; action?: string }>;
  configMigrated: boolean;
  schemaUpdated: boolean;
  newlyDetectedClients: Array<{ id: string; label: string }>;
  warnings: string[];
  errors: string[];
  hasImpactfulChanges: boolean;
}

export async function syncStagedIntegrations(options: SetupOptions = {}): Promise<SyncIntegrationsResult> {
  const dryRun = Boolean(options.dryRun);
  const silent = Boolean(options.silent) || dryRun;
  const log = options.log || ((...args: unknown[]) => { if (!silent) console.log(...args); });
  const home = options.homeDir || os.homedir();
  const rootDir = options.stagedRoot || options.rootDir || monorepoRoot;
  const scriptdeckHome = getScriptDeckHome({ homeDir: home, scriptdeckHome: options.scriptdeckHome });
  const mode = options.mode || (options.stagedRoot
    ? 'staged'
    : getInstallMode({ fromDir: rootDir, homeDir: home, scriptdeckHome, ignoreEnv: Boolean(options.ignoreEnv) }));

  const effectiveAntigravityDir = path.join(rootDir, 'apps', 'antigravity');
  const effectiveCoreDir = path.join(rootDir, 'apps', 'core');
  const effectiveCliDir = path.join(rootDir, 'apps', 'cli');
  const nodePath = options.nodePath || process.execPath;

  const steps: string[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  let launcherPaths: ReturnType<SharedModuleLike['ensureStagedLaunchers']> | null = null;
  const version = options.version || getRuntimeVersion({ fromDir: rootDir, ignoreEnv: true });

  if (mode === 'staged' && !dryRun) {
    try {
      if (options.updateCurrentManifest !== false) {
        writeCurrentManifest(version, { homeDir: home, scriptdeckHome });
      }
      launcherPaths = ensureStagedLaunchers({ homeDir: home, scriptdeckHome, nodePath });
      steps.push('launchers');
    } catch (err) {
      errors.push(`Failed to update staged launchers: ${(err as Error).message}`);
    }
  }

  let configMigrated = false;
  let schemaUpdated = false;
  try {
    const stagedSchema = path.join(rootDir, 'packages', 'shared', 'schemas', 'config.schema.json');
    const cfgRes = syncGlobalConfigOnUpdate({
      homeDir: home,
      scriptdeckHome,
      configPath: options.configPath,
      version,
      fromDir: rootDir,
      dryRun,
      ...(fs.existsSync(stagedSchema) ? { schemaPath: stagedSchema } : {})
    });
    configMigrated = Boolean(cfgRes?.migrated);
    schemaUpdated = Boolean(cfgRes?.schemaUpdated);
    if (cfgRes?.updated || cfgRes?.schemaUpdated) {
      steps.push('config_schema');
    }
  } catch (err) {
    errors.push(`Failed to sync global config/schema: ${(err as Error).message}`);
  }

  const mcpServerConfig = getMcpServerConfig({
    mode,
    stagedRoot: mode === 'staged' ? rootDir : null,
    cliDir: effectiveCliDir,
    homeDir: home,
    ...(options.scriptdeckHome ? { scriptdeckHome: options.scriptdeckHome } : {}),
    nodePath,
    ...(launcherPaths?.launchCliPath ? { launchCliPath: launcherPaths.launchCliPath } : {})
  });

  const catalog = buildAgentCatalog({
    homeDir: home,
    appDataDir: options.appDataDir,
    platform: options.platform
  });
  const savedCfg = readAgentRulesConfig({
    homeDir: home,
    scriptdeckHome,
    configPath: options.configPath,
    dryRun: true
  });
  const chosenIds = Array.isArray(options.selectedAgents)
    ? new Set(options.selectedAgents)
    : (Array.isArray(savedCfg.selectedAgents)
      ? new Set(savedCfg.selectedAgents)
      : new Set(catalog.filter((c) => c.detected).map((c) => c.id)));

  const newlyDetectedClients = catalog
    .filter((c) => c.detected && !chosenIds.has(c.id))
    .map((c) => ({ id: c.id, label: c.label }));

  if (chosenIds.has('antigravity')) {
    if (dryRun) {
      if (fs.existsSync(effectiveAntigravityDir)) {
        steps.push('antigravity_plugin');
      }
      steps.push('antigravity_sidecar');
    } else {
      try {
        const configDir = path.join(home, '.gemini', 'config');
        const pluginsDir = path.join(configDir, 'plugins');
        const sidecarsDir = path.join(configDir, 'sidecars');

        if (!fs.existsSync(pluginsDir)) fs.mkdirSync(pluginsDir, { recursive: true });
        if (!fs.existsSync(sidecarsDir)) fs.mkdirSync(sidecarsDir, { recursive: true });

        const targetPluginDir = path.join(pluginsDir, 'scriptdeck');
        if (fs.existsSync(targetPluginDir)) {
          const stat = fs.lstatSync(targetPluginDir);
          if (stat.isSymbolicLink()) fs.unlinkSync(targetPluginDir);
          else fs.rmSync(targetPluginDir, { recursive: true, force: true });
        }

        if (fs.existsSync(effectiveAntigravityDir)) {
          copyDirRecursive(
            effectiveAntigravityDir,
            targetPluginDir,
            new Set(['node_modules', '.turbo', 'tests', 'sidecars', 'hooks', 'hooks.json', 'mcp_config.json', '.mcp.json'])
          );
          const rootUiBundle = path.join(rootDir, 'dist', 'apps', 'antigravity', 'ui-bundle.js');
          if (fs.existsSync(rootUiBundle)) {
            const targetDistDir = path.join(targetPluginDir, 'dist');
            fs.mkdirSync(targetDistDir, { recursive: true });
            fs.copyFileSync(rootUiBundle, path.join(targetDistDir, 'ui-bundle.js'));
          }
          steps.push('antigravity_plugin');
          log('2. ✅ Antigravity plugin installed at ~/.gemini/config/plugins/scriptdeck');
        }

        const legacyGlobalSkillDir = path.join(configDir, 'skills', 'scriptdeck');
        if (fs.existsSync(legacyGlobalSkillDir)) {
          try { fs.rmSync(legacyGlobalSkillDir, { recursive: true, force: true }); } catch {}
        }
        const stalePluginMcpCache = path.join(home, '.gemini', 'antigravity', 'mcp', 'scriptdeck_scriptdeck');
        if (fs.existsSync(stalePluginMcpCache)) {
          try { fs.rmSync(stalePluginMcpCache, { recursive: true, force: true }); } catch {}
        }

        const targetSidecarDir = path.join(sidecarsDir, 'scriptdeck');
        if (!fs.existsSync(targetSidecarDir)) fs.mkdirSync(targetSidecarDir, { recursive: true });
        const distCoreEntry = path.join(rootDir, 'dist', 'apps', 'core', 'index.js');
        const stagedCoreEntry = path.join(effectiveCoreDir, 'dist', 'index.js');
        const tsCoreEntry = path.join(effectiveCoreDir, 'src', 'index.ts');
        const entryScript = mode === 'staged'
          ? (launcherPaths?.launchCorePath || path.join(scriptdeckHome, 'launch-core.mjs')).replace(/\\/g, '/')
          : (fs.existsSync(stagedCoreEntry)
            ? stagedCoreEntry
            : (fs.existsSync(distCoreEntry) ? distCoreEntry : tsCoreEntry)).replace(/\\/g, '/');

        const sidecarConfig = {
          command: mode === 'staged' ? nodePath : (entryScript.endsWith('.ts') ? 'bun' : 'node'),
          args: [entryScript],
          restart_policy: 'always',
          display_name: 'ScriptDeck Daemon',
          description: 'Background script runner, package watcher, and command deck for ScriptDeck.',
          has_web_ui: false
        };
        fs.writeFileSync(path.join(targetSidecarDir, 'sidecar.json'), JSON.stringify(sidecarConfig, null, 2), 'utf8');
        steps.push('antigravity_sidecar');
        log('   ✅ Antigravity sidecar daemon manifest configured.');
      } catch (err) {
        errors.push(`Antigravity plugin/sidecar sync failed: ${(err as Error).message}`);
        log(`   ⚠️ Antigravity plugin configuration error: ${(err as Error).message}`);
      }
    }
  }

  log('\n3. Registering MCP server across selected AI Agent platforms...');
  const mcpClientsUpdated: string[] = [];
  for (const client of catalog) {
    if (!chosenIds.has(client.id) || !client.detected) continue;
    if (dryRun) {
      if (client.mcp?.path) mcpClientsUpdated.push(client.id);
      continue;
    }
    if (registerClientMcp(client, mcpServerConfig)) {
      mcpClientsUpdated.push(client.id);
      log(`   ✅ ${client.label} MCP registered at: ${client.mcp?.path ?? ''}`);
    }
  }
  if (mcpClientsUpdated.length > 0) {
    steps.push(`mcp:${mcpClientsUpdated.join(',')}`);
  }

  if (!dryRun) {
    const removedHooks = cleanupLegacyHooks(options);
    if (removedHooks.length > 0) {
      steps.push(`hooks_cleaned:${removedHooks.length}`);
    }
    for (const hookCfg of removedHooks) {
      log(`   ✅ Removed legacy ScriptDeck hook from: ${hookCfg}`);
    }
  }

  log('\n4. Installing global ScriptDeck Agent Skills (/scriptdeck, /scriptdeck-setup)...');
  const skillSources = [
    {
      name: 'scriptdeck',
      src: path.join(effectiveAntigravityDir, 'skills', 'scriptdeck', 'SKILL.md'),
      rel: path.join('skills', 'scriptdeck')
    },
    {
      name: 'scriptdeck-setup',
      src: path.join(effectiveAntigravityDir, 'skills', 'scriptdeck-setup', 'SKILL.md'),
      rel: path.join('skills', 'scriptdeck-setup')
    }
  ];

  const seenRoots = new Set<string>();
  let skillsInstalled = 0;
  for (const client of catalog) {
    if (!chosenIds.has(client.id) || !client.detected) continue;
    for (const root of client.skillRoots || []) {
      const key = path.resolve(root).toLowerCase();
      if (seenRoots.has(key)) continue;
      seenRoots.add(key);
      for (const sk of skillSources) {
        if (dryRun) {
          if (fs.existsSync(sk.src) && fs.existsSync(root)) skillsInstalled++;
        } else if (installSkillToRoot(sk.src, root, sk.rel)) {
          skillsInstalled++;
          log(`   ✅ Installed /${sk.name} skill at: ${path.join(root, sk.rel, 'SKILL.md')}`);
        }
      }
    }
  }
  if (skillsInstalled > 0) {
    steps.push(`skills:${skillsInstalled}`);
  }

  let rulesResults: Array<{ warning?: string; action?: string }> = [];
  if (savedCfg.globalRulesEnabled === true && chosenIds.size > 0) {
    try {
      const ruleReport = applyRules({
        action: 'enable',
        target: Array.from(chosenIds),
        dryRun,
        persistConfig: false,
        homeDir: home,
        appDataDir: options.appDataDir,
        configPath: options.configPath,
        scriptdeckHome,
        platform: options.platform
      });
      rulesResults = ruleReport.results || [];
      for (const item of rulesResults) {
        if (item.warning) warnings.push(item.warning);
      }
      if (rulesResults.length > 0) {
        steps.push(`rules:${rulesResults.length}`);
      }
    } catch (err) {
      errors.push(`Global rules sync failed: ${(err as Error).message}`);
    }
  }

  const rulesChanges = rulesResults.filter((r) => r.action === 'created' || r.action === 'updated');

  return {
    ok: errors.length === 0,
    dryRun,
    mode,
    version,
    launcherPaths,
    mcpServerConfig,
    selectedAgents: Array.from(chosenIds),
    steps,
    rulesResults,
    rulesChanges,
    configMigrated,
    schemaUpdated,
    newlyDetectedClients,
    warnings,
    errors,
    hasImpactfulChanges: Boolean(configMigrated || rulesChanges.length > 0)
  };
}

export async function setupAgent(options: SetupOptions = {}): Promise<boolean> {
  const silent = Boolean(options.silent);
  const log = (...args: unknown[]) => { if (!silent) console.log(...args); };
  const argv = options.argv || process.argv.slice(2);
  parseSetupArgs(argv);

  const home = options.homeDir || os.homedir();
  const rootDir = options.stagedRoot || options.rootDir || monorepoRoot;
  const scriptdeckHome = getScriptDeckHome({ homeDir: home, scriptdeckHome: options.scriptdeckHome });
  const mode = options.mode || (options.stagedRoot
    ? 'staged'
    : getInstallMode({ fromDir: rootDir, homeDir: home, scriptdeckHome, ignoreEnv: Boolean(options.ignoreEnv) }));

  log('===========================================================');
  log('   🚀 ScriptDeck Universal Global Agent Setup              ');
  log('===========================================================\n');

  const version = options.version || getRuntimeVersion({ fromDir: rootDir, ignoreEnv: true });
  if (mode === 'staged') {
    writeCurrentManifest(version, { homeDir: home, scriptdeckHome });
    const launchers = ensureStagedLaunchers({
      homeDir: home,
      scriptdeckHome,
      nodePath: options.nodePath || process.execPath
    });
    log(`1. ✅ Staged runtime v${version} launchers ready at ${launcherPathsLabel(launcherPathsOrBin(launchers))}`);
  } else if (!options.skipNpmLink) {
    try {
      log('1. Linking `scriptdeck` CLI into global PATH...');
      execSync('npm link', { cwd: path.join(rootDir, 'apps', 'cli'), stdio: 'pipe' });
      log('   ✅ `scriptdeck` CLI is globally linked and executable.');
    } catch (err) {
      log(`   ⚠️ Could not link CLI globally: ${(err as Error).message}`);
    }
  }

  const selectedAgents = await resolveSelectedAgents({
    ...options,
    argv,
    homeDir: home
  });
  const defaultAllowed = await resolveDefaultAllowed({
    ...options,
    argv,
    homeDir: home
  });
  writeGlobalInstallerPrefs(
    { selectedAgents, defaultAllowed },
    { homeDir: home, scriptdeckHome, configPath: options.configPath, version }
  );

  await syncStagedIntegrations({
    ...options,
    mode,
    stagedRoot: mode === 'staged' ? rootDir : null,
    rootDir,
    homeDir: home,
    ...(options.scriptdeckHome ? { scriptdeckHome: options.scriptdeckHome } : {}),
    selectedAgents,
    version,
    log
  });

  log('\n5. Configuring global ScriptDeck agent rules...');
  await configureGlobalAgentRules({
    argv,
    homeDir: home,
    ...(options.appDataDir ? { appDataDir: options.appDataDir } : {}),
    ...(options.platform ? { platform: options.platform } : {}),
    ...(options.configPath ? { configPath: options.configPath } : {}),
    ...(options.globalRule !== undefined ? { globalRule: options.globalRule } : {}),
    selectedAgents,
    ...(options.isTTY !== undefined ? { isTTY: options.isTTY } : {}),
    ...(options.promptFn ? { promptFn: options.promptFn } : {}),
    ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
    log
  });

  if (!options.skipSidecarNotify && selectedAgents.includes('antigravity')) {
    try {
      const daemonDir = path.join(home, '.gemini', 'antigravity', 'daemon');
      if (fs.existsSync(daemonDir)) {
        const hubFiles = fs.readdirSync(daemonDir).filter((f) => f.startsWith('hub_') && f.endsWith('.json'));
        for (const file of hubFiles) {
          try {
            const hub = JSON.parse(fs.readFileSync(path.join(daemonDir, file), 'utf8')) as {
              httpPort?: number;
              csrfToken?: string;
            };
            if (hub.httpPort && hub.csrfToken) {
              const req = http.request({
                hostname: '127.0.0.1',
                port: hub.httpPort,
                path: '/exa.language_server_pb.LanguageServerService/ManageSidecar',
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Codeium-Csrf-Token': hub.csrfToken
                },
                timeout: 2000
              });
              req.on('error', () => {});
              req.write(JSON.stringify({
                sidecarId: 'scriptdeck',
                action: 'SIDECAR_ACTION_ENABLE',
                allProjects: true
              }));
              req.end();
            }
          } catch {}
        }
      }
    } catch {}
  }

  log('\n🎉 Global setup complete! Manage global rules via `scriptdeck rules` and per-project policy via `.scriptdeck.yaml`.\n');
  return true;
}

function launcherPathsOrBin(launchers: { binDir?: string } | null): string {
  return launchers?.binDir || '';
}

function launcherPathsLabel(binDir: string): string {
  return binDir || '~/.scriptdeck/bin';
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  setupAgent().catch((err) => {
    console.error('❌ Setup failed:', err);
    process.exit(1);
  });
}
