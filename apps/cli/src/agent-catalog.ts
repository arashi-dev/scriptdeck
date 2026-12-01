import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const WINDSURF_GLOBAL_RULES_MAX_BYTES = 6000;

export interface AgentCatalogOptions {
  homeDir?: string | undefined;
  platform?: string | undefined;
  appDataDir?: string | undefined;
}

export interface AgentMcpConfig {
  kind: 'json-mcpServers' | 'toml' | 'opencode-json' | 'zed-json';
  path: string;
  requireParentDir?: boolean | undefined;
  requireFileExists?: boolean | undefined;
}

export interface AgentRuleConfig {
  path: string;
  maxBytes: number | null;
  format: 'markdown' | 'mdc';
}

export interface AgentCatalogEntry {
  id: string;
  label: string;
  aliases: string[];
  detected: boolean;
  detectHint: string;
  hasPlugin?: boolean | undefined;
  mcp: AgentMcpConfig | null;
  skillRoots: string[];
  rule: AgentRuleConfig | null;
}

/**
 * Formats a concise capability summary for a cataloged AI client.
 */
export function formatClientCapabilities(entry: AgentCatalogEntry): string {
  const parts: string[] = [];
  if (entry.hasPlugin) {
    parts.push('IDE plugin', 'daemon sidecar');
  }
  if (entry.mcp) {
    parts.push('MCP');
  }
  if (entry.skillRoots.length > 0) {
    parts.push('skills');
  }
  if (entry.rule) {
    parts.push(entry.rule.format === 'mdc' ? '.mdc rule' : 'global rules');
  }
  return parts.join(', ') || 'none';
}

/**
 * Resolves the canonical 9-client AI agent catalog with detection state, MCP config targets,
 * skill install roots, and global rule paths.
 */
export function buildAgentCatalog(options: AgentCatalogOptions = {}): AgentCatalogEntry[] {
  const home = options.homeDir || os.homedir();
  const platform = options.platform || process.platform;
  const isWin = platform === 'win32';
  const isMac = platform === 'darwin';
  const appDataDir =
    options.appDataDir !== undefined
      ? options.appDataDir
      : process.env.APPDATA || (isWin ? path.join(home, 'AppData', 'Roaming') : '');

  const claudeDesktopPath = isWin
    ? appDataDir
      ? path.join(appDataDir, 'Claude', 'claude_desktop_config.json')
      : null
    : isMac
      ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
      : path.join(home, '.config', 'Claude', 'claude_desktop_config.json');

  const zedDir =
    isWin && appDataDir ? path.join(appDataDir, 'Zed') : path.join(home, '.config', 'zed');

  const geminiDir = path.join(home, '.gemini');
  const geminiConfigDir = path.join(geminiDir, 'config');
  const geminiCliSettings = path.join(geminiDir, 'settings.json');
  const claudeDir = path.join(home, '.claude');
  const claudeCodeJson = path.join(home, '.claude.json');
  const cursorDir = path.join(home, '.cursor');
  const codexDir = path.join(home, '.codex');
  const openCodeDir = path.join(home, '.config', 'opencode');
  const windsurfDir = path.join(home, '.codeium', 'windsurf');

  const claudeDesktopHint = isWin
    ? 'checked %APPDATA%/Claude'
    : isMac
      ? 'checked ~/Library/Application Support/Claude'
      : 'checked ~/.config/Claude';
  const zedHint = isWin && appDataDir ? 'checked %APPDATA%/Zed' : 'checked ~/.config/zed';

  return [
    {
      id: 'antigravity',
      label: 'Antigravity',
      aliases: ['antigravity', 'agy'],
      detected: fs.existsSync(geminiConfigDir) || fs.existsSync(geminiDir),
      detectHint: 'checked ~/.gemini',
      hasPlugin: true,
      mcp: {
        kind: 'json-mcpServers',
        path: path.join(geminiConfigDir, 'mcp_config.json'),
        requireParentDir: true
      },
      skillRoots: [geminiDir, path.join(home, '.agents')],
      rule: {
        path: path.join(geminiDir, 'GEMINI.md'),
        maxBytes: null,
        format: 'markdown'
      }
    },
    {
      id: 'gemini',
      label: 'Gemini CLI',
      aliases: ['gemini', 'gemini-cli'],
      detected: fs.existsSync(geminiCliSettings) || fs.existsSync(geminiDir),
      detectHint: 'checked ~/.gemini/settings.json',
      mcp: {
        kind: 'json-mcpServers',
        path: geminiCliSettings,
        requireFileExists: true
      },
      skillRoots: [geminiDir],
      rule: {
        path: path.join(geminiDir, 'GEMINI.md'),
        maxBytes: null,
        format: 'markdown'
      }
    },
    {
      id: 'claude',
      label: 'Claude Code',
      aliases: ['claude', 'claude-code'],
      detected: fs.existsSync(claudeDir) || fs.existsSync(claudeCodeJson),
      detectHint: 'checked ~/.claude or ~/.claude.json',
      mcp: {
        kind: 'json-mcpServers',
        path: claudeCodeJson,
        requireParentDir: false
      },
      skillRoots: [claudeDir],
      rule: {
        path: path.join(claudeDir, 'CLAUDE.md'),
        maxBytes: null,
        format: 'markdown'
      }
    },
    {
      id: 'claude-desktop',
      label: 'Claude Desktop',
      aliases: ['claude-desktop'],
      detected: Boolean(claudeDesktopPath && fs.existsSync(path.dirname(claudeDesktopPath))),
      detectHint: claudeDesktopHint,
      mcp: claudeDesktopPath
        ? {
            kind: 'json-mcpServers',
            path: claudeDesktopPath,
            requireParentDir: true
          }
        : null,
      skillRoots: [],
      rule: null
    },
    {
      id: 'cursor',
      label: 'Cursor',
      aliases: ['cursor'],
      detected: fs.existsSync(cursorDir),
      detectHint: 'checked ~/.cursor',
      mcp: {
        kind: 'json-mcpServers',
        path: path.join(cursorDir, 'mcp.json'),
        requireParentDir: true
      },
      skillRoots: [cursorDir],
      rule: {
        path: path.join(cursorDir, 'rules', 'scriptdeck.mdc'),
        maxBytes: null,
        format: 'mdc'
      }
    },
    {
      id: 'codex',
      label: 'OpenAI Codex',
      aliases: ['codex', 'openai-codex'],
      detected: fs.existsSync(codexDir),
      detectHint: 'checked ~/.codex',
      mcp: {
        kind: 'toml',
        path: path.join(codexDir, 'config.toml')
      },
      skillRoots: [codexDir],
      rule: {
        path: path.join(codexDir, 'AGENTS.md'),
        maxBytes: null,
        format: 'markdown'
      }
    },
    {
      id: 'opencode',
      label: 'OpenCode',
      aliases: ['opencode'],
      detected: fs.existsSync(openCodeDir),
      detectHint: 'checked ~/.config/opencode',
      mcp: {
        kind: 'opencode-json',
        path: path.join(openCodeDir, 'opencode.json')
      },
      skillRoots: [openCodeDir],
      rule: {
        path: path.join(openCodeDir, 'AGENTS.md'),
        maxBytes: null,
        format: 'markdown'
      }
    },
    {
      id: 'windsurf',
      label: 'Windsurf',
      aliases: ['windsurf'],
      detected: fs.existsSync(windsurfDir),
      detectHint: 'checked ~/.codeium/windsurf',
      mcp: {
        kind: 'json-mcpServers',
        path: path.join(windsurfDir, 'mcp_config.json'),
        requireParentDir: true
      },
      skillRoots: [windsurfDir],
      rule: {
        path: path.join(windsurfDir, 'memories', 'global_rules.md'),
        maxBytes: WINDSURF_GLOBAL_RULES_MAX_BYTES,
        format: 'markdown'
      }
    },
    {
      id: 'zed',
      label: 'Zed',
      aliases: ['zed'],
      detected: fs.existsSync(zedDir),
      detectHint: zedHint,
      mcp: {
        kind: 'zed-json',
        path: path.join(zedDir, 'settings.json')
      },
      skillRoots: [],
      rule: {
        path: path.join(zedDir, 'AGENTS.md'),
        maxBytes: null,
        format: 'markdown'
      }
    }
  ];
}

/**
 * Parses comma-separated or array agent target tokens (supporting `'all'`).
 */
export function parseAgentSelectionTokens(
  target: string | string[] | null | undefined,
  catalog: AgentCatalogEntry[] = buildAgentCatalog()
): Set<string> | null {
  if (!target) return null;
  const rawTokens = Array.isArray(target)
    ? target
    : String(target)
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

  if (rawTokens.length === 0) return null;

  const selected = new Set<string>();
  const validIds = catalog.map((c) => c.id);

  for (const token of rawTokens) {
    const lower = token.toLowerCase();
    if (lower === 'all') {
      for (const id of validIds) selected.add(id);
      continue;
    }
    const matched = catalog.find((c) => c.id === lower || (c.aliases || []).includes(lower));
    if (!matched) {
      throw new Error(`Unknown agent target '${token}'. Valid targets: ${validIds.join(', ')}, all`);
    }
    selected.add(matched.id);
  }

  return selected;
}
