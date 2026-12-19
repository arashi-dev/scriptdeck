import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import readline from 'node:readline/promises';
import { execFileSync, execSync } from 'node:child_process';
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
  removeRuleBlock: (
    filePath: string,
    opts?: { dryRun?: boolean; deleteIfEmpty?: boolean; format?: 'markdown' | 'mdc' }
  ) => { path: string; action: string; status: string };
  writeGlobalInstallerPrefs: (prefs: Record<string, unknown>, opts: Record<string, unknown>) => void;
}

interface AgentCatalogEntry {
  id: string;
  label: string;
  detected: boolean;
  detectHint?: string;
  hasPlugin?: boolean;
  aliases?: string[];
  skillRoots?: string[];
  mcp?: {
    path?: string | null;
    kind?: string;
    requireFileExists?: boolean;
  } | null;
  rule?: {
    path?: string;
    maxBytes?: number | null;
    format?: string;
  } | null;
}

interface AgentCatalogModuleLike {
  buildAgentCatalog: (opts?: Record<string, unknown>) => AgentCatalogEntry[];
  parseAgentSelectionTokens: (tokens: string, catalog: AgentCatalogEntry[]) => Set<string>;
  formatClientCapabilities: (entry: AgentCatalogEntry) => string;
}

interface InlinePromptsModuleLike {
  runMultiSelectPrompt: (
    config: Record<string, unknown>,
    io?: Record<string, unknown>
  ) => Promise<{ action: 'submit'; value: string[] } | { action: 'back' } | { action: 'cancel' }>;
  runSingleSelectPrompt: <T>(
    config: Record<string, unknown>,
    io?: Record<string, unknown>
  ) => Promise<{ action: 'submit'; value: T } | { action: 'back' } | { action: 'cancel' }>;
  resolveInteractiveInputStream: (
    inStream?: NodeJS.ReadStream,
    outStream?: NodeJS.WriteStream,
    platform?: NodeJS.Platform
  ) => { stream: NodeJS.ReadStream; cleanup: () => void } | null;
  shouldUseColor: (
    outStream?: { isTTY?: boolean } | null,
    env?: Record<string, string | undefined>,
    explicitNoColor?: boolean
  ) => boolean;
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

async function loadInlinePromptsModule(): Promise<InlinePromptsModuleLike> {
  const mod = await importFirstAvailable<InlinePromptsModuleLike>([
    '../apps/cli/src/inline-prompts.ts',
    '../apps/cli/src/inline-prompts.js',
    '../apps/cli/dist/src/inline-prompts.js'
  ]);
  if (!mod) throw new Error('Could not resolve ScriptDeck inline-prompts module');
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
  removeRuleBlock,
  writeGlobalInstallerPrefs
} = await loadAgentRulesModule();

const {
  buildAgentCatalog,
  parseAgentSelectionTokens,
  formatClientCapabilities
} = await loadAgentCatalogModule();

const {
  runMultiSelectPrompt,
  runSingleSelectPrompt,
  resolveInteractiveInputStream,
  shouldUseColor
} = await loadInlinePromptsModule();

/**
 * Resolves the effective runtime or repository root from a script directory,
 * stepping past `dist/` when executed from `<repo>/dist/scripts/`.
 */
export function resolveWorkspaceRoot(fromDir: string = __dirname): string {
  const parent = path.resolve(fromDir, '..');
  if (
    fs.existsSync(path.join(parent, 'runtime-manifest.json')) ||
    fs.existsSync(path.join(parent, 'apps', 'antigravity', 'plugin.json'))
  ) {
    return parent;
  }
  if (path.basename(parent) === 'dist') {
    const repoCandidate = path.resolve(parent, '..');
    if (
      fs.existsSync(path.join(repoCandidate, 'apps', 'antigravity', 'plugin.json')) ||
      fs.existsSync(path.join(repoCandidate, 'pnpm-workspace.yaml'))
    ) {
      return repoCandidate;
    }
  }
  return parent;
}

export const monorepoRoot = resolveWorkspaceRoot(__dirname);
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
  stdin?: NodeJS.ReadStream;
  stdout?: NodeJS.WriteStream;
  noColor?: boolean;
  installerSource?: 'ps1' | 'sh' | 'npm' | 'cli';
  pathUpdated?: boolean;
  selectAgentsFn?: (detected: AgentCatalogEntry[]) => Promise<string[]>;
  defaultAllowed?: boolean;
  promptFn?: (q: string) => Promise<boolean>;
  globalRule?: boolean | null;
  dryRun?: boolean;
  silent?: boolean;
  skipRulesSync?: boolean;
  log?: (...args: unknown[]) => void;
  version?: string;
  updateCurrentManifest?: boolean;
  skipNpmLink?: boolean;
  skipSidecarNotify?: boolean;
  registerAumidFn?: (() => boolean) | undefined;
}

export function ensureWindowsToastAumid(
  options: {
    platform?: NodeJS.Platform | undefined;
    dryRun?: boolean | undefined;
    homeDir?: string | undefined;
    registerAumidFn?: (() => boolean) | undefined;
    execFileSyncFn?: ((file: string, args: string[], opts: Record<string, unknown>) => unknown) | undefined;
  } = {}
): boolean {
  const platform = options.platform || process.platform;
  if (platform !== 'win32' || options.dryRun) return false;
  if (typeof options.registerAumidFn === 'function') {
    return Boolean(options.registerAumidFn());
  }
  const hasCustomHome = Boolean(options.homeDir && path.resolve(options.homeDir) !== path.resolve(os.homedir()));
  const isTestEnv = process.env.NODE_ENV === 'test' || process.env.BUN_ENV === 'test';
  if ((hasCustomHome || isTestEnv) && typeof options.execFileSyncFn !== 'function') {
    return false;
  }
  const execFn = options.execFileSyncFn || execFileSync;
  try {
    execFn(
      'reg',
      [
        'add',
        'HKCU\\Software\\Classes\\AppUserModelId\\ScriptDeck',
        '/v',
        'DisplayName',
        '/t',
        'REG_SZ',
        '/d',
        'ScriptDeck',
        '/f'
      ],
      { windowsHide: true, stdio: 'ignore' }
    );
    return true;
  } catch {
    return false;
  }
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
  yes: boolean;
  globalRule: boolean | null;
  defaultAllowed: boolean | null;
  agents: string | null;
} {
  let sawYes = false;
  let sawGlobalRule = false;
  let sawNoGlobalRule = false;
  let sawDefaultAllowed = false;
  let sawNoDefaultAllowed = false;
  let agents: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg || arg === '--') continue;
    if (arg === '-y' || arg === '--yes') {
      sawYes = true;
    } else if (arg === '--global-rule') {
      sawGlobalRule = true;
    } else if (arg === '--no-global-rule' || arg === '-n' || arg === '--no') {
      sawNoGlobalRule = true;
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

  if (sawGlobalRule && sawNoGlobalRule) {
    throw new Error('Cannot combine --global-rule with --no-global-rule/-n/--no.');
  }
  if (sawDefaultAllowed && sawNoDefaultAllowed) {
    throw new Error('Cannot combine --default-allowed with --no-default-allowed.');
  }

  return {
    yes: sawYes,
    globalRule: sawGlobalRule ? true : (sawNoGlobalRule ? false : (sawYes ? true : null)),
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
      log(`  +  Staged runtime v${version} launchers (${launcherPathsLabel(launcherPathsOrBin(launcherPaths))})`);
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
          const rootUiDist = path.join(rootDir, 'dist', 'apps', 'antigravity');
          const rootSidecarUiDir = path.join(rootUiDist, 'sidecar-ui');
          const rootMcpAppHtml = path.join(rootUiDist, 'mcp-app.html');
          if (fs.existsSync(rootSidecarUiDir)) {
            copyDirRecursive(rootSidecarUiDir, path.join(targetPluginDir, 'dist', 'sidecar-ui'));
          }
          if (fs.existsSync(rootMcpAppHtml)) {
            const targetDistDir = path.join(targetPluginDir, 'dist');
            fs.mkdirSync(targetDistDir, { recursive: true });
            fs.copyFileSync(rootMcpAppHtml, path.join(targetDistDir, 'mcp-app.html'));
          }
          steps.push('antigravity_plugin');
          log('  +  Antigravity IDE plugin installed (~/.gemini/config/plugins/scriptdeck)');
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
          has_web_ui: true,
          ui_config: {
            display_name: 'ScriptDeck',
            views: [
              {
                title: 'ScriptDeck',
                path: '/',
                entrypoint: 'SIDECAR_UI_ENTRYPOINT_AUX_PANE',
                show_in_toolbar: true,
                hide_floating_composer: true
              }
            ]
          }
        };
        fs.writeFileSync(path.join(targetSidecarDir, 'sidecar.json'), JSON.stringify(sidecarConfig, null, 2), 'utf8');
        steps.push('antigravity_sidecar');
        log('  +  Antigravity daemon sidecar configured');
      } catch (err) {
        errors.push(`Antigravity plugin/sidecar sync failed: ${(err as Error).message}`);
        log(`  !  Antigravity plugin configuration error: ${(err as Error).message}`);
      }
    }
  }

  const mcpClientsUpdated: string[] = [];
  for (const client of catalog) {
    if (!chosenIds.has(client.id) || !client.detected) continue;
    if (dryRun) {
      if (client.mcp?.path) mcpClientsUpdated.push(client.id);
      continue;
    }
    if (registerClientMcp(client, mcpServerConfig)) {
      mcpClientsUpdated.push(client.id);
      log(`  +  MCP registered for ${client.label} (${client.mcp?.path ?? ''})`);
    }
  }
  if (mcpClientsUpdated.length > 0) {
    steps.push(`mcp:${mcpClientsUpdated.join(',')}`);
  } else if (!dryRun) {
    log('  -  MCP registration: no selected client configs updated');
  }

  if (!dryRun) {
    const removedHooks = cleanupLegacyHooks(options);
    if (removedHooks.length > 0) {
      steps.push(`hooks_cleaned:${removedHooks.length}`);
    }
    for (const hookCfg of removedHooks) {
      log(`  +  Removed legacy ScriptDeck hook from ${hookCfg}`);
    }
  }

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
          log(`  +  Skill /${sk.name} installed (${path.join(root, sk.rel, 'SKILL.md')})`);
        }
      }
    }
  }
  if (skillsInstalled > 0) {
    steps.push(`skills:${skillsInstalled}`);
  }

  if (!dryRun) {
    const pruneSkillRoot = (rootDirPath: string): void => {
      for (const sk of skillSources) {
        const dirToDelete = path.join(rootDirPath, sk.rel);
        if (fs.existsSync(dirToDelete)) {
          fs.rmSync(dirToDelete, { recursive: true, force: true });
        }
      }
      const skillsContainer = path.join(rootDirPath, 'skills');
      if (fs.existsSync(skillsContainer)) {
        try {
          if (fs.readdirSync(skillsContainer).length === 0) {
            fs.rmdirSync(skillsContainer);
          }
        } catch {
          // ignore
        }
      }
    };

    const geminiEntry = catalog.find((c) => c.id === 'gemini');
    const geminiSelected = Boolean(geminiEntry?.detected && chosenIds.has('gemini'));
    if (!geminiSelected) {
      pruneSkillRoot(path.join(home, '.gemini'));
      removeRuleBlock(path.join(home, '.gemini', 'GEMINI.md'), { deleteIfEmpty: true });
    }
    pruneSkillRoot(path.join(home, '.agents'));
  }

  if (
    ensureWindowsToastAumid({
      platform: options.platform,
      dryRun,
      homeDir: home,
      registerAumidFn: options.registerAumidFn
    })
  ) {
    steps.push('windows_toast_aumid');
  }

  let rulesResults: Array<{ warning?: string; action?: string }> = [];
  if (options.skipRulesSync !== true && savedCfg.globalRulesEnabled === true && chosenIds.size > 0) {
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

function probeInteractiveTty(options: SetupOptions): boolean {
  if (options.isTTY !== undefined) {
    return Boolean(options.isTTY);
  }
  const resolved = resolveInteractiveInputStream(
    options.stdin || process.stdin,
    options.stdout || process.stdout,
    options.platform || process.platform
  );
  if (!resolved) return false;
  resolved.cleanup();
  return true;
}

export async function setupAgent(options: SetupOptions = {}): Promise<boolean> {
  const silent = Boolean(options.silent);
  const outStream = options.stdout || process.stdout;
  const noColor = !shouldUseColor(outStream, process.env, Boolean(options.noColor));
  const paint = (code: string, text: string) => (noColor ? text : `${code}${text}\x1b[0m`);
  const log = options.log || ((...args: unknown[]) => { if (!silent) console.log(...args); });
  const argv = options.argv || process.argv.slice(2);
  const parsed = parseSetupArgs(argv);

  const home = options.homeDir || os.homedir();
  const rootDir = options.stagedRoot || options.rootDir || monorepoRoot;
  const scriptdeckHome = getScriptDeckHome({ homeDir: home, scriptdeckHome: options.scriptdeckHome });
  const mode = options.mode || (options.stagedRoot
    ? 'staged'
    : getInstallMode({ fromDir: rootDir, homeDir: home, scriptdeckHome, ignoreEnv: Boolean(options.ignoreEnv) }));

  const version = options.version || getRuntimeVersion({ fromDir: rootDir, ignoreEnv: true });
  const catalog = buildAgentCatalog({
    homeDir: home,
    appDataDir: options.appDataDir,
    platform: options.platform
  });
  const detectedClients = catalog.filter((c) => c.detected);
  const undetectedClients = catalog.filter((c) => !c.detected);
  const saved = readAgentRulesConfig({
    homeDir: home,
    scriptdeckHome,
    configPath: options.configPath
  });
  const hasSavedConfig = fs.existsSync(saved.configPath);

  const explicitAgentsArg = options.agents ?? parsed.agents;
  let explicitSelectedAgents: string[] | null = null;
  if (Array.isArray(options.selectedAgents)) {
    explicitSelectedAgents = options.selectedAgents;
  } else if (explicitAgentsArg) {
    const selectedSet = parseAgentSelectionTokens(explicitAgentsArg, catalog);
    explicitSelectedAgents = detectedClients.filter((c) => selectedSet.has(c.id)).map((c) => c.id);
  }

  const explicitDefaultAllowed: boolean | null =
    typeof options.defaultAllowed === 'boolean' ? options.defaultAllowed : parsed.defaultAllowed;
  const explicitGlobalRule: boolean | null =
    typeof options.globalRule === 'boolean' ? options.globalRule : parsed.globalRule;

  const isTTY = probeInteractiveTty(options);
  const useWizard = isTTY && !parsed.yes;

  let selectedAgents = explicitSelectedAgents !== null
    ? explicitSelectedAgents
    : (Array.isArray(saved.selectedAgents)
      ? detectedClients.filter((c) => saved.selectedAgents?.includes(c.id)).map((c) => c.id)
      : detectedClients.map((c) => c.id));

  let defaultAllowed = explicitDefaultAllowed !== null
    ? explicitDefaultAllowed
    : (parsed.yes ? true : (hasSavedConfig ? saved.defaultAllowed : true));

  let globalRule = explicitGlobalRule !== null
    ? explicitGlobalRule
    : (parsed.yes ? true : (saved.globalRulesEnabled !== null ? saved.globalRulesEnabled : true));

  log('');
  log(paint('\x1b[1m\x1b[36m', `  ScriptDeck Setup  v${version}`));
  log(paint('\x1b[90m', '  |'));

  const needsStep1 = explicitSelectedAgents === null;
  const needsStep2 = explicitDefaultAllowed === null;
  const needsStep3Flag = explicitGlobalRule === null;
  let skipRulesApply = false;

  const selectedSupportsRules = (ids: string[]): boolean => {
    const chosen = new Set(ids);
    return catalog.some((c) => c.detected && chosen.has(c.id) && Boolean(c.rule));
  };

  if (useWizard && (needsStep1 || needsStep2 || needsStep3Flag)) {
    const promptIo = {
      stdin: options.stdin,
      stdout: outStream,
      noColor,
      platform: options.platform
    };
    const steps: number[] = [];
    if (needsStep1) steps.push(0);
    if (needsStep2) steps.push(1);
    if (needsStep3Flag) steps.push(2);
    let idx = 0;

    while (idx < steps.length) {
      const step = steps[idx];
      if (step === 0) {
        if (options.selectAgentsFn) {
          selectedAgents = await options.selectAgentsFn(detectedClients);
          idx++;
          continue;
        }
        const totalLabel = needsStep2 || (needsStep3Flag && detectedClients.some((c) => Boolean(c.rule))) ? 3 : (needsStep2 ? 2 : 1);
        const outcome = await runMultiSelectPrompt(
          {
            stepLabel: `Step 1 of ${totalLabel}`,
            title: 'Which AI coding tools should ScriptDeck configure?',
            description: 'Selected tools receive the ScriptDeck MCP server, global skills, and IDE plugin or rules where supported.',
            items: detectedClients.map((c) => ({
              id: c.id,
              label: c.label,
              hint: formatClientCapabilities(c),
              checked: selectedAgents.includes(c.id)
            })),
            initialSelectedIds: selectedAgents,
            readOnlyTitle: 'Not detected',
            readOnlyItems: undetectedClients.map((c) => ({
              id: c.id,
              label: c.label,
              hint: c.detectHint
            })),
            allowBack: idx > 0,
            emptyNotice: 'No supported AI coding tools were detected on this machine. CLI & runtime will still be installed; open an AI tool once and re-run `scriptdeck setup` later.',
            confirmVerb: needsStep2 || needsStep3Flag ? 'continue' : 'install'
          },
          promptIo
        );
        if (outcome.action === 'cancel') {
          log(paint('\x1b[90m', '  No changes were written.\n'));
          return false;
        }
        if (outcome.action === 'back') {
          idx = Math.max(0, idx - 1);
          continue;
        }
        selectedAgents = outcome.value;
        idx++;
      } else if (step === 1) {
        if (options.promptFn) {
          defaultAllowed = await options.promptFn(
            '   Allow discovered scripts by default unless overridden in .scriptdeck.yaml (defaults.allowed)? [Y/n] '
          );
          idx++;
          continue;
        }
        const hasStep3 = needsStep3Flag && selectedSupportsRules(selectedAgents);
        const totalSteps = (needsStep1 ? 1 : 0) + 1 + (hasStep3 ? 1 : 0);
        const stepPos = (needsStep1 ? 1 : 0) + 1;
        const outcome = await runSingleSelectPrompt<boolean>(
          {
            stepLabel: totalSteps > 1 ? `Step ${stepPos} of ${totalSteps}` : undefined,
            title: 'Default ScriptDeck routing for discovered project scripts',
            description: 'Sets defaults.allowed in ~/.scriptdeck/config.yaml (for 1-at-a-time singleton execution).',
            note: 'Note: Manual runs in the Antigravity UI and `scriptdeck` TUI always work.',
            initialValue: defaultAllowed,
            allowBack: idx > 0,
            confirmVerb: hasStep3 ? 'continue' : 'install',
            options: [
              {
                value: true,
                label: 'Run via ScriptDeck by default',
                badge: 'Recommended',
                description: 'Route discovered scripts through ScriptDeck unless marked allowed: false (e.g. non-deterministic generators).'
              },
              {
                value: false,
                label: 'Require explicit opt-in',
                badge: 'Opt-in',
                description: 'Only run scripts via ScriptDeck when explicitly marked allowed: true; run others directly in shell.'
              }
            ]
          },
          promptIo
        );
        if (outcome.action === 'cancel') {
          log(paint('\x1b[90m', '  No changes were written.\n'));
          return false;
        }
        if (outcome.action === 'back') {
          idx = Math.max(0, idx - 1);
          continue;
        }
        defaultAllowed = outcome.value;
        idx++;
      } else if (step === 2) {
        if (!selectedSupportsRules(selectedAgents)) {
          skipRulesApply = true;
          log(paint('\x1b[90m', '  i  Global AI rules: skipped (no selected tool uses global instruction files)'));
          log(paint('\x1b[90m', '  |'));
          idx++;
          continue;
        }
        if (options.promptFn) {
          globalRule = await options.promptFn(
            '   Install global ScriptDeck agent rule so selected AI tools prefer ScriptDeck MCP across projects? [Y/n] '
          );
          idx++;
          continue;
        }
        const totalSteps = (needsStep1 ? 1 : 0) + (needsStep2 ? 1 : 0) + 1;
        const outcome = await runSingleSelectPrompt<boolean>(
          {
            stepLabel: totalSteps > 1 ? `Step ${totalSteps} of ${totalSteps}` : undefined,
            title: 'Add global MCP-first rules to selected AI tools?',
            description: 'Adds a managed <!-- scriptdeck:start --> block to user-global instruction files (e.g. ~/.gemini/GEMINI.md). Never modifies project repositories.',
            initialValue: globalRule,
            allowBack: idx > 0,
            confirmVerb: 'install',
            options: [
              {
                value: true,
                label: 'Enable global rules',
                badge: 'Recommended',
                description: 'Guides AI agents to use ScriptDeck MCP instead of raw background shell commands.'
              },
              {
                value: false,
                label: 'Skip global rules',
                description: 'Configure MCP & /scriptdeck skills only (enable anytime via `scriptdeck rules enable`).'
              }
            ]
          },
          promptIo
        );
        if (outcome.action === 'cancel') {
          log(paint('\x1b[90m', '  No changes were written.\n'));
          return false;
        }
        if (outcome.action === 'back') {
          idx = Math.max(0, idx - 1);
          continue;
        }
        globalRule = outcome.value;
        idx++;
      }
    }
  } else if (!selectedSupportsRules(selectedAgents) && explicitGlobalRule === null) {
    skipRulesApply = true;
  }

  log(paint('\x1b[1m\x1b[36m', `  *  Applying ScriptDeck v${version} setup...`));

  if (mode !== 'staged' && !options.skipNpmLink) {
    try {
      execSync('npm link', { cwd: path.join(rootDir, 'apps', 'cli'), stdio: 'pipe' });
      log('  +  Linked `scriptdeck` CLI globally into PATH');
    } catch (err) {
      log(`  !  Could not link CLI globally: ${(err as Error).message}`);
    }
  }

  writeGlobalInstallerPrefs(
    { selectedAgents, defaultAllowed },
    { homeDir: home, scriptdeckHome, configPath: options.configPath, version }
  );
  log(`  +  Saved global preferences (${saved.configPath}, defaults.allowed=${defaultAllowed})`);

  const syncRes = await syncStagedIntegrations({
    ...options,
    mode,
    stagedRoot: mode === 'staged' ? rootDir : null,
    rootDir,
    homeDir: home,
    ...(options.scriptdeckHome ? { scriptdeckHome: options.scriptdeckHome } : {}),
    selectedAgents,
    version,
    skipRulesSync: true,
    log
  });

  if (!skipRulesApply) {
    const res = applyRules({
      homeDir: home,
      appDataDir: options.appDataDir,
      configPath: options.configPath,
      platform: options.platform,
      target: selectedAgents,
      dryRun: Boolean(options.dryRun),
      action: globalRule ? 'enable' : 'disable',
      persistConfig: true
    });
    if (globalRule) {
      log(`  +  Global AI agent rules enabled (${res.results.length} client rule file(s))`);
    } else {
      log('  -  Global AI agent rules disabled (enable later via `scriptdeck rules enable`)');
    }
  }

  if (!options.skipSidecarNotify && selectedAgents.includes('antigravity')) {
    try {
      const daemonDir = path.join(home, '.gemini', 'antigravity', 'daemon');
      if (fs.existsSync(daemonDir)) {
        const hubFiles = fs.readdirSync(daemonDir).filter((f) => f.startsWith('hub_') && f.endsWith('.json'));
        for (const file of hubFiles) {
          try {
            const hub = JSON.parse(fs.readFileSync(path.join(daemonDir, file), 'utf8')) as {
              pid?: number;
              httpPort?: number;
              csrfToken?: string;
            };
            let pidAlive = false;
            if (typeof hub.pid === 'number' && Number.isInteger(hub.pid) && hub.pid > 0) {
              try {
                process.kill(hub.pid, 0);
                pidAlive = true;
              } catch {
                pidAlive = false;
              }
            }
            if (pidAlive && hub.httpPort && hub.csrfToken) {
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

  const installerSource = options.installerSource || (process.env.SCRIPTDECK_INSTALLER_SOURCE as SetupOptions['installerSource']);
  const pathUpdated = options.pathUpdated ?? process.env.SCRIPTDECK_PATH_UPDATED === '1';
  const configuredLabels = catalog
    .filter((c) => c.detected && selectedAgents.includes(c.id))
    .map((c) => c.label);

  log('');
  log(paint('\x1b[1m\x1b[32m', `  +  ScriptDeck v${version} setup complete!`));
  log(`     Tools:      ${configuredLabels.length > 0 ? configuredLabels.join(', ') : 'none (CLI & runtime only)'}`);
  log(`     Policy:     defaults.allowed=${defaultAllowed}, global_rules=${skipRulesApply ? 'skipped' : String(globalRule)}`);
  log(`     Runtime:    ${mode === 'staged' ? scriptdeckHome : rootDir}`);
  log('     Next:       Run `scriptdeck` in any project to open the TUI, or `scriptdeck setup` to reconfigure.');
  if (installerSource === 'ps1' && pathUpdated) {
    log('     Note:       Open a new terminal tab so the updated Windows User PATH takes effect.');
  } else if (installerSource === 'sh' && pathUpdated) {
    const binDir = syncRes.launcherPaths?.binDir || path.join(scriptdeckHome, 'bin');
    log(`     Note:       Restart your shell or run: export PATH="${binDir}:$PATH"`);
  } else if (installerSource === 'npm') {
    const binDir = syncRes.launcherPaths?.binDir || path.join(scriptdeckHome, 'bin');
    log(`     Note:       CLI shims were written to ${binDir} (add to PATH if not already set).`);
  }
  if (configuredLabels.length > 0) {
    log('     Note:       Restart any open AI editors to load updated MCP servers and skills.');
  }
  log('');
  return true;
}

function launcherPathsOrBin(launchers: { binDir?: string } | null): string {
  return launchers?.binDir || '';
}

function launcherPathsLabel(binDir: string): string {
  return binDir || '~/.scriptdeck/bin';
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  setupAgent()
    .then((ok) => {
      if (!ok) process.exit(130);
    })
    .catch((err) => {
      console.error('Setup failed:', err);
      process.exit(1);
    });
}
