import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { readAgentRulesConfig } from './agent-rules.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CORE_PROVIDERS_CACHE = { loaded: false, providers: null };

async function loadCoreProviders() {
  if (CORE_PROVIDERS_CACHE.loaded) {
    return CORE_PROVIDERS_CACHE.providers;
  }
  CORE_PROVIDERS_CACHE.loaded = true;

  const baseCandidates = [
    path.resolve(__dirname, '../../core/src/discovery/providers'),
    path.resolve(__dirname, '../../../apps/core/src/discovery/providers')
  ];

  for (const dir of baseCandidates) {
    const nodeFile = path.join(dir, 'node-provider.js');
    const cargoFile = path.join(dir, 'cargo-provider.js');
    const pythonFile = path.join(dir, 'python-provider.js');
    if (fs.existsSync(nodeFile) && fs.existsSync(cargoFile) && fs.existsSync(pythonFile)) {
      try {
        const [{ NodeProvider }, { CargoProvider }, { PythonProvider }] = await Promise.all([
          import(pathToFileURL(nodeFile).href),
          import(pathToFileURL(cargoFile).href),
          import(pathToFileURL(pythonFile).href)
        ]);
        CORE_PROVIDERS_CACHE.providers = {
          node: new NodeProvider(),
          cargo: new CargoProvider(),
          python: new PythonProvider()
        };
        return CORE_PROVIDERS_CACHE.providers;
      } catch {}
    }
  }

  return null;
}

const NODE_RUNNERS = new Set(['pnpm', 'npm', 'yarn', 'bun']);
const NODE_EXEC_RUNNERS = new Set(['npx', 'pnpx', 'bunx']);
const NODE_EXEC_SUBCOMMANDS = new Set(['exec', 'dlx', 'create', 'x']);
const NODE_BUILTIN_SUBCOMMANDS = new Set([
  'install', 'i', 'ci', 'add', 'remove', 'rm', 'uninstall', 'update', 'up', 'upgrade',
  'audit', 'outdated', 'init', 'login', 'logout', 'publish', 'pack', 'link', 'unlink',
  'store', 'cache', 'config', 'why', 'ls', 'list', 'info', 'view', 'whoami', 'doctor',
  'prune', 'rebuild', 'dedupe', 'patch', 'patch-commit', 'env', 'setup', 'self-update',
  'help', 'bin', 'root', 'prefix', 'exec', 'dlx', 'create'
]);

const CARGO_ALLOWED_SUBCOMMANDS = new Set([
  'fmt', 'clippy', 'install', 'uninstall', 'add', 'remove', 'rm', 'update', 'doc',
  'clean', 'metadata', 'tree', 'fetch', 'vendor', 'login', 'logout', 'publish',
  'search', 'package', 'verify-project', 'version', 'help', 'init', 'new'
]);

const PYTHON_RUNNERS = new Set(['uv', 'poetry', 'pipenv']);
const PYTHON_EXECUTABLES = new Set(['python', 'python3', 'py']);

const SHELL_TOOL_NAMES = {
  antigravity: new Set(['run_command']),
  gemini: new Set(['run_shell_command']),
  claude: new Set(['Bash'])
};

/**
 * Normalizes a command token name across Windows/POSIX executable suffixes.
 */
function normalizeBinName(token) {
  if (!token) return '';
  const base = path.basename(String(token)).toLowerCase();
  return base.replace(/\.(cmd|bat|exe|ps1)$/i, '');
}

/**
 * Tokenizes a single shell command segment respecting single/double quotes and backslashes.
 */
export function tokenizeSegment(segment) {
  const tokens = [];
  let current = '';
  let quote = null;
  let hasToken = false;

  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && (segment[i + 1] === '"' || segment[i + 1] === '\\')) {
        current += segment[++i];
        hasToken = true;
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
        hasToken = true;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(current);
  }
  return tokens;
}

/**
 * Splits a command string into sequential command segments outside quotes and braces,
 * stripping pure PowerShell `$LASTEXITCODE` guard statements.
 */
export function splitShellSegments(command) {
  if (typeof command !== 'string' || !command.trim()) return [];
  const rawSegments = [];
  let current = '';
  let quote = null;
  let braceDepth = 0;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    const next = command[i + 1];

    if (quote) {
      current += ch;
      if (ch === '\\' && quote === '"' && (command[i + 1] === '"' || command[i + 1] === '\\')) {
        current += command[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === '{') {
      braceDepth++;
      current += ch;
      continue;
    }
    if (ch === '}' && braceDepth > 0) {
      braceDepth--;
      current += ch;
      continue;
    }

    if (braceDepth === 0) {
      if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
        rawSegments.push(current);
        current = '';
        i++;
        continue;
      }
      if (ch === ';' || ch === '\n' || ch === '\r') {
        rawSegments.push(current);
        current = '';
        continue;
      }
      if (ch === '&') {
        const prev = i > 0 ? command[i - 1] : '';
        const isRedirection = prev === '>' || prev === '<' || next === '>';
        const isPwshCallOp = current.trim() === '';
        if (!isRedirection && !isPwshCallOp) {
          rawSegments.push(current);
          current = '';
          continue;
        }
      }
    }

    current += ch;
  }

  if (current) {
    rawSegments.push(current);
  }

  return rawSegments
    .map(s => s.trim())
    .filter(Boolean)
    .filter(s => !/^if\s*\(\s*\$LASTEXITCODE\b[\s\S]*\)\s*\{\s*exit\b[\s\S]*\}$/i.test(s));
}

function stripLeadingWrappers(tokens) {
  let idx = 0;
  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (tok === '&' || tok === 'env') {
      idx++;
      continue;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      idx++;
      continue;
    }
    break;
  }
  return tokens.slice(idx);
}

function isScriptDeckCliTokens(tokens) {
  if (tokens.length === 0) return false;
  const bin = normalizeBinName(tokens[0]);
  if (bin === 'scriptdeck') return true;
  if (bin === 'node' && tokens.length >= 2) {
    const target = tokens[1].replace(/\\/g, '/').toLowerCase();
    if (target.endsWith('/scriptdeck.js') || target.endsWith('/launch-cli.mjs') || target === 'scriptdeck.js') {
      return true;
    }
  }
  return false;
}

function resolveDirectorySafely(baseDir, rawTarget) {
  if (!rawTarget) return baseDir;
  const cleaned = String(rawTarget).replace(/^["']|["']$/g, '');
  const resolved = path.isAbsolute(cleaned) ? path.resolve(cleaned) : path.resolve(baseDir, cleaned);
  return fs.existsSync(resolved) && fs.statSync(resolved).isDirectory() ? resolved : null;
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function parseWorkspaceGlobs(rootDir) {
  const globs = [];
  const pnpmWsPath = path.join(rootDir, 'pnpm-workspace.yaml');
  if (fs.existsSync(pnpmWsPath)) {
    try {
      const lines = fs.readFileSync(pnpmWsPath, 'utf8').split(/\r?\n/);
      let inPackages = false;
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        if (/^packages\s*:/.test(trimmed)) {
          inPackages = true;
          continue;
        }
        if (inPackages) {
          if (/^[a-zA-Z0-9_-]+\s*:/.test(trimmed) && !trimmed.startsWith('-')) {
            inPackages = false;
            continue;
          }
          const match = trimmed.match(/^-\s+['"]?([^'"]+)['"]?$/);
          if (match) {
            globs.push(match[1].trim());
          }
        }
      }
    } catch {}
  }

  const rootPkg = readJsonSafe(path.join(rootDir, 'package.json'));
  if (rootPkg?.workspaces) {
    const wsList = Array.isArray(rootPkg.workspaces)
      ? rootPkg.workspaces
      : (Array.isArray(rootPkg.workspaces.packages) ? rootPkg.workspaces.packages : []);
    for (const item of wsList) {
      if (typeof item === 'string') globs.push(item.trim());
    }
  }

  return globs;
}

function expandWorkspacePattern(rootDir, pattern) {
  const normalized = pattern.replace(/\\/g, '/').replace(/\/+$/, '').replace(/^\.\//, '');
  if (!normalized || normalized.startsWith('!')) return [];

  const parts = normalized.split('/');
  let dirs = [rootDir];

  for (const part of parts) {
    const nextDirs = [];
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue;
      if (part === '*' || part === '**') {
        try {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name === '.git') continue;
            nextDirs.push(path.join(dir, entry.name));
          }
        } catch {}
      } else {
        const candidate = path.join(dir, part);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
          nextDirs.push(candidate);
        }
      }
    }
    dirs = nextDirs;
  }

  return dirs.filter(d => fs.existsSync(path.join(d, 'package.json')));
}

function findNearestNodeRoot(startDir) {
  let dir = path.resolve(startDir);
  const visited = new Set();
  while (dir && !visited.has(dir)) {
    visited.add(dir);
    if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml')) || fs.existsSync(path.join(dir, 'package.json'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(startDir);
}

/**
 * Resolves a monorepo package selector (`--filter`, `-F`, `--workspace`, `-w`, or directory)
 * to a concrete sub-package directory containing `package.json`.
 */
export function resolveMonorepoTarget(baseDir, selector, isExplicitDir = false) {
  if (!selector) return baseDir;

  if (isExplicitDir) {
    return resolveDirectorySafely(baseDir, selector) || baseDir;
  }

  // Handle selector expressions like "./apps/dashboard", "@scope/pkg...", "{apps/dashboard}"
  const cleaned = String(selector).trim().replace(/^\{|\}$/g, '').replace(/\.\.\.$/, '');
  const direct = resolveDirectorySafely(baseDir, cleaned);
  if (direct && fs.existsSync(path.join(direct, 'package.json'))) {
    return direct;
  }

  const workspaceRoot = findNearestNodeRoot(baseDir);
  const patterns = parseWorkspaceGlobs(workspaceRoot);
  const candidateDirs = [];
  const seen = new Set();

  for (const pat of patterns) {
    for (const dir of expandWorkspacePattern(workspaceRoot, pat)) {
      const key = dir.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        candidateDirs.push(dir);
      }
    }
  }

  for (const dir of candidateDirs) {
    const pkg = readJsonSafe(path.join(dir, 'package.json'));
    if (pkg?.name === cleaned || path.basename(dir) === cleaned) {
      return dir;
    }
  }

  return baseDir;
}

function inferDetach(scriptName, rawCommand = '', isBackground = false) {
  if (isBackground) return true;
  if (/^(dev|start|serve|watch|preview|runserver)(:|$)/i.test(scriptName)) return true;
  if (/\b(vite\s+dev|next\s+dev|manage\.py\s+runserver|nodemon)\b/i.test(rawCommand)) return true;
  return false;
}

function discoverNodeScripts(dir, coreProviders) {
  if (coreProviders?.node) {
    return coreProviders.node.discover(dir);
  }
  const pkg = readJsonSafe(path.join(dir, 'package.json'));
  if (!pkg?.scripts || typeof pkg.scripts !== 'object') return [];
  return Object.entries(pkg.scripts).map(([name, rawCommand]) => ({
    name,
    rawCommand: String(rawCommand),
    source: 'package.json',
    cwd: dir
  }));
}

function discoverCargoScripts(dir, coreProviders) {
  if (coreProviders?.cargo) {
    return coreProviders.cargo.discover(dir);
  }
  if (!fs.existsSync(path.join(dir, 'Cargo.toml'))) return [];
  return ['run', 'test', 'build', 'check'].map(name => ({
    name,
    rawCommand: `cargo ${name}`,
    source: 'Cargo.toml',
    cwd: dir,
    metadata: {}
  }));
}

function discoverPythonScripts(dir, coreProviders) {
  if (coreProviders?.python) {
    return coreProviders.python.discover(dir);
  }
  return [];
}

function matchNodeSegment(tokens, effectiveDir, isBackground, coreProviders) {
  const runner = normalizeBinName(tokens[0]);
  if (NODE_EXEC_RUNNERS.has(runner)) return null;
  if (!NODE_RUNNERS.has(runner)) return null;

  let targetDir = effectiveDir;
  const positional = [];

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === '--') {
      // Stop parsing runner flags; remaining tokens belong to the script
      break;
    }
    if ((tok === '--filter' || tok === '-F' || tok === '--workspace' || tok === '-w') && i + 1 < tokens.length) {
      targetDir = resolveMonorepoTarget(effectiveDir, tokens[++i], false);
      continue;
    }
    if (tok.startsWith('--filter=')) {
      targetDir = resolveMonorepoTarget(effectiveDir, tok.slice(9), false);
      continue;
    }
    if (tok.startsWith('--workspace=')) {
      targetDir = resolveMonorepoTarget(effectiveDir, tok.slice(12), false);
      continue;
    }
    if ((tok === '-C' || tok === '--dir' || tok === '--cwd' || tok === '--prefix') && i + 1 < tokens.length) {
      targetDir = resolveMonorepoTarget(effectiveDir, tokens[++i], true);
      continue;
    }
    if (tok.startsWith('--dir=') || tok.startsWith('--cwd=')) {
      targetDir = resolveMonorepoTarget(effectiveDir, tok.split('=')[1], true);
      continue;
    }
    if (tok.startsWith('--prefix=')) {
      targetDir = resolveMonorepoTarget(effectiveDir, tok.slice(9), true);
      continue;
    }
    if (tok === 'workspace' && runner === 'yarn' && i + 1 < tokens.length && positional.length === 0) {
      targetDir = resolveMonorepoTarget(effectiveDir, tokens[++i], false);
      continue;
    }
    if (tok.startsWith('-')) {
      continue;
    }
    positional.push({ token: tok, index: i });
  }

  if (positional.length === 0) return null;

  const firstPos = positional[0];
  if (NODE_EXEC_SUBCOMMANDS.has(firstPos.token)) {
    return null;
  }

  let explicitRun = false;
  let scriptName = firstPos.token;
  let scriptIndex = firstPos.index;

  if (scriptName === 'run' || scriptName === 'run-script') {
    if (positional.length < 2) return null;
    explicitRun = true;
    scriptName = positional[1].token;
    scriptIndex = positional[1].index;
  } else if (NODE_BUILTIN_SUBCOMMANDS.has(scriptName)) {
    return null;
  }

  const scripts = discoverNodeScripts(targetDir, coreProviders);
  const matched = scripts.find(s => s.name === scriptName);
  if (!matched && !explicitRun) return null;
  if (!matched) return null;

  const trailingArgs = tokens.slice(scriptIndex + 1).filter(a => a !== '--');
  const detach = inferDetach(matched.name, matched.rawCommand || '', isBackground);
  return {
    ecosystem: 'node',
    script: matched.name,
    project: targetDir,
    source: path.join(targetDir, matched.source || 'package.json'),
    detach,
    args: trailingArgs
  };
}

function matchCargoSegment(tokens, effectiveDir, isBackground, coreProviders) {
  if (normalizeBinName(tokens[0]) !== 'cargo') return null;

  let targetDir = effectiveDir;
  const positional = [];

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === '--') break;
    if (tok === '--manifest-path' && i + 1 < tokens.length) {
      const mp = path.resolve(effectiveDir, tokens[++i]);
      const mpDir = path.dirname(mp);
      if (fs.existsSync(mpDir)) targetDir = mpDir;
      continue;
    }
    if (tok.startsWith('--manifest-path=')) {
      const mp = path.resolve(effectiveDir, tok.slice(16));
      const mpDir = path.dirname(mp);
      if (fs.existsSync(mpDir)) targetDir = mpDir;
      continue;
    }
    if ((tok === '-p' || tok === '--package' || tok === '--target' || tok === '--features') && i + 1 < tokens.length) {
      i++;
      continue;
    }
    if (tok.startsWith('-')) continue;
    positional.push({ token: tok, index: i });
  }

  if (positional.length === 0) return null;
  const sub = positional[0].token;
  if (CARGO_ALLOWED_SUBCOMMANDS.has(sub)) return null;

  const scripts = discoverCargoScripts(targetDir, coreProviders);
  const matched = scripts.find(s => s.name === sub);
  if (!matched) return null;

  const isAlias = Boolean(matched.metadata?.isAlias);
  if (sub === 'test' && !isAlias) {
    // Allow targeted single-test filter runs like `cargo test should_parse_token`
    const restAfterSub = tokens.slice(positional[0].index + 1);
    const hasPositionalFilter = restAfterSub.some((t, idx) => {
      if (t === '--' || t.startsWith('-')) return false;
      const prev = idx > 0 ? restAfterSub[idx - 1] : '';
      return !['-p', '--package', '--bin', '--test', '--example', '--features', '--target'].includes(prev);
    });
    if (hasPositionalFilter) return null;
  }

  const detach = sub === 'run' ? Boolean(isBackground) : inferDetach(matched.name, matched.rawCommand || '', isBackground);
  return {
    ecosystem: 'cargo',
    script: matched.name,
    project: targetDir,
    source: path.join(targetDir, matched.source || 'Cargo.toml'),
    detach,
    args: []
  };
}

function matchPythonSegment(tokens, effectiveDir, isBackground, coreProviders) {
  const bin = normalizeBinName(tokens[0]);
  const scripts = discoverPythonScripts(effectiveDir, coreProviders);
  if (scripts.length === 0) return null;

  const matchByName = (name, forceDetach = false) => {
    const matched = scripts.find(s => s.name === name);
    if (!matched) return null;
    return {
      ecosystem: 'python',
      script: matched.name,
      project: effectiveDir,
      source: path.join(effectiveDir, matched.source || 'pyproject.toml'),
      detach: forceDetach || inferDetach(matched.name, matched.rawCommand || '', isBackground),
      args: []
    };
  };

  if (PYTHON_RUNNERS.has(bin)) {
    if (tokens[1] !== 'run' || tokens.length < 3) return null;
    const target = tokens[2];
    if (target === 'pytest') {
      const hasFileArg = tokens.slice(3).some(t => !t.startsWith('-'));
      return hasFileArg ? null : matchByName('test');
    }
    if (path.basename(target) === 'manage.py' && tokens[3]) {
      return matchByName(tokens[3], tokens[3] === 'runserver');
    }
    return matchByName(target);
  }

  if (PYTHON_EXECUTABLES.has(bin)) {
    if (tokens[1] === '-m' && tokens[2] === 'pytest') {
      const hasFileArg = tokens.slice(3).some(t => !t.startsWith('-'));
      return hasFileArg ? null : matchByName('test');
    }
    if (tokens[1] && path.basename(tokens[1]) === 'manage.py' && tokens[2]) {
      return matchByName(tokens[2], tokens[2] === 'runserver');
    }
  }

  if (bin === 'pytest') {
    const hasFileArg = tokens.slice(1).some(t => !t.startsWith('-'));
    return hasFileArg ? null : matchByName('test');
  }

  return null;
}

function formatDenialReason(matches, segments) {
  const uniqueMatches = [];
  const seen = new Set();
  for (const m of matches) {
    const k = `${m.project.toLowerCase()}::${m.script}`;
    if (!seen.has(k)) {
      seen.add(k);
      uniqueMatches.push(m);
    }
  }

  const lines = [];
  const primary = uniqueMatches[0];
  if (uniqueMatches.length === 1) {
    lines.push(`Blocked by ScriptDeck: '${primary.source}' defines script '${primary.script}'.`);
  } else {
    const names = uniqueMatches.map(m => `'${m.script}' (${m.project})`).join(', ');
    lines.push(`Blocked by ScriptDeck: command invokes discoverable scripts: ${names}.`);
  }

  for (const m of uniqueMatches) {
    const argsPart = m.args.length > 0 ? `, args: ${JSON.stringify(m.args)}` : '';
    lines.push(
      `- MCP: call scriptdeck_run_script({ script: ${JSON.stringify(m.script)}, project: ${JSON.stringify(m.project)}, detach: ${m.detach}${argsPart} })`
    );
    const cliFlags = m.detach ? '-d ' : '';
    const cliExtra = m.args.length > 0 ? ` ${m.args.join(' ')}` : '';
    lines.push(
      `  CLI fallback (MCP-less subagent): scriptdeck run ${cliFlags}${m.script} --project ${JSON.stringify(m.project)}${cliExtra}`
    );
  }

  const adHocSegments = segments.filter(s => !s.match && !s.isDirChange).map(s => s.raw);
  if (adHocSegments.length > 0) {
    lines.push(`- Run non-script commands separately in shell: ${adHocSegments.join(' ; ')}`);
  }
  lines.push('Check scriptdeck_list_scripts first; if already running, inspect scriptdeck_get_logs instead of restarting.');
  return lines.join('\n');
}

/**
 * Evaluates a hook payload for `antigravity`, `gemini`, or `claude`.
 * Never throws; internal errors fail open so shell tools are never bricked.
 */
export async function evaluateHookPayload(payload, options = {}) {
  const client = String(options.client || 'antigravity').toLowerCase();
  const env = options.env || process.env;

  const envFlag = String(env.SCRIPTDECK_ENFORCE ?? '').trim().toLowerCase();
  if (envFlag === '0' || envFlag === 'false' || envFlag === 'off') {
    return { decision: 'allow', reason: null };
  }

  const cfg = readAgentRulesConfig(options);
  if (cfg.hookEnforcement === false) {
    return { decision: 'allow', reason: null };
  }

  if (!payload || typeof payload !== 'object') {
    return { decision: 'allow', reason: null };
  }

  const toolName = payload.toolCall?.name || payload.tool_name || '';
  const allowedTools = SHELL_TOOL_NAMES[client];
  if (toolName && allowedTools && !allowedTools.has(toolName)) {
    return { decision: 'allow', reason: null };
  }

  const command = String(
    payload.toolCall?.args?.CommandLine ??
    payload.toolCall?.args?.command ??
    payload.tool_input?.command ??
    payload.tool_input?.CommandLine ??
    ''
  ).trim();

  if (!command) {
    return { decision: 'allow', reason: null };
  }

  const isBackground = Boolean(
    payload.toolCall?.args?.IsDaemon ||
    payload.tool_input?.is_background ||
    payload.tool_input?.run_in_background
  );

  const rawBaseDir =
    payload.tool_input?.dir_path ||
    payload.tool_input?.directory ||
    payload.toolCall?.args?.Cwd ||
    payload.cwd ||
    (Array.isArray(payload.workspacePaths) ? payload.workspacePaths[0] : null) ||
    options.cwd ||
    process.cwd();

  const baseDir = resolveDirectorySafely(process.cwd(), rawBaseDir) || path.resolve(process.cwd());
  const rawSegments = splitShellSegments(command);
  if (rawSegments.length === 0) {
    return { decision: 'allow', reason: null };
  }

  const coreProviders = options.coreProviders !== undefined ? options.coreProviders : await loadCoreProviders();
  let effectiveDir = baseDir;
  const evaluated = [];
  const matches = [];

  for (const raw of rawSegments) {
    const tokens = stripLeadingWrappers(tokenizeSegment(raw));
    if (tokens.length === 0) continue;

    if (isScriptDeckCliTokens(tokens)) {
      evaluated.push({ raw, match: null, isDirChange: false, isCli: true });
      continue;
    }

    const head = normalizeBinName(tokens[0]);
    if ((head === 'cd' || head === 'pushd' || head === 'set-location' || head === 'sl') && tokens[1]) {
      const idx = tokens[1] === '/d' && tokens[2] ? 2 : 1;
      const nextDir = resolveDirectorySafely(effectiveDir, tokens[idx]);
      if (nextDir) effectiveDir = nextDir;
      evaluated.push({ raw, match: null, isDirChange: true });
      continue;
    }

    const match =
      matchNodeSegment(tokens, effectiveDir, isBackground, coreProviders) ||
      matchCargoSegment(tokens, effectiveDir, isBackground, coreProviders) ||
      matchPythonSegment(tokens, effectiveDir, isBackground, coreProviders);

    if (match) {
      matches.push(match);
    }
    evaluated.push({ raw, match, isDirChange: false });
  }

  if (matches.length === 0) {
    return { decision: 'allow', reason: null };
  }

  return {
    decision: 'deny',
    reason: formatDenialReason(matches, evaluated),
    matches
  };
}

/**
 * Formats an evaluation decision into the wire JSON schema expected by each AI client.
 */
export function formatHookOutput(client, evaluation) {
  const target = String(client || 'antigravity').toLowerCase();
  if (!evaluation || evaluation.decision !== 'deny') {
    return target === 'antigravity' ? { decision: 'allow' } : {};
  }

  if (target === 'claude') {
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: evaluation.reason
      }
    };
  }

  return {
    decision: 'deny',
    reason: evaluation.reason
  };
}

/**
 * Reads stdin JSON, evaluates against manifest-aware rules, and writes a valid JSON response.
 */
export async function runHookCommand(options = {}) {
  const client = String(options.client || 'antigravity').toLowerCase();
  const readStdin = options.readStdin || (() => fs.readFileSync(0, 'utf8'));
  const writeStdout = options.writeStdout || ((text) => process.stdout.write(text));

  try {
    const raw = await readStdin();
    const payload = raw && String(raw).trim() ? JSON.parse(String(raw)) : null;
    const evaluation = await evaluateHookPayload(payload, { ...options, client });
    writeStdout(`${JSON.stringify(formatHookOutput(client, evaluation))}\n`);
  } catch {
    // Strictly fail open on malformed stdin or unexpected runtime failures
    writeStdout(`${JSON.stringify(formatHookOutput(client, { decision: 'allow' }))}\n`);
  }
}
