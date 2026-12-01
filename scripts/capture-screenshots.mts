import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const monorepoRoot = path.resolve(__dirname, '..');
const outDir = path.join(monorepoRoot, 'docs', 'screenshots');

interface FormatterModuleLike {
  formatLsTable: (scripts: unknown[]) => string;
  formatPsTable: (scripts: unknown[], showAll?: boolean, showTime?: boolean) => string;
}

async function loadFormatter(): Promise<FormatterModuleLike> {
  const candidates = [
    path.join(monorepoRoot, 'apps', 'cli', 'src', 'formatter.ts'),
    path.join(monorepoRoot, 'dist', 'apps', 'cli', 'src', 'formatter.js')
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return await import(pathToFileURL(cand).href) as FormatterModuleLike;
    }
  }
  throw new Error('Could not resolve formatter module');
}

interface WsServerConstructor {
  new (opts: { server: http.Server; path: string }): {
    on: (event: string, cb: (ws: { send: (data: string) => void }) => void) => void;
    close: () => void;
  };
}

async function loadWebSocketServer(): Promise<WsServerConstructor> {
  const candidates = [
    path.join(monorepoRoot, 'node_modules', 'ws', 'index.js'),
    path.join(monorepoRoot, 'apps', 'core', 'node_modules', 'ws', 'index.js'),
    path.join(monorepoRoot, 'apps', 'cli', 'node_modules', 'ws', 'index.js')
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      const mod = await import(pathToFileURL(cand).href) as {
        WebSocketServer?: WsServerConstructor;
        default?: { WebSocketServer?: WsServerConstructor };
        Server?: WsServerConstructor;
      };
      const ctor = mod.WebSocketServer || mod.default?.WebSocketServer || mod.Server;
      if (ctor) return ctor;
    }
  }
  throw new Error('Could not resolve ws package');
}

function findBrowserExecutable(): string | null {
  const candidates: string[] = [];
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const pwCacheDirs = [
    path.join(localAppData, 'ms-playwright'),
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
  ];

  for (const cacheDir of pwCacheDirs) {
    if (!fs.existsSync(cacheDir)) continue;
    const dirs = fs.readdirSync(cacheDir).filter((d) => d.startsWith('chromium-')).sort().reverse();
    for (const d of dirs) {
      candidates.push(
        path.join(cacheDir, d, 'chrome-win64', 'chrome.exe'),
        path.join(cacheDir, d, 'chrome-win', 'chrome.exe'),
        path.join(cacheDir, d, 'chrome-linux', 'chrome'),
        path.join(cacheDir, d, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium')
      );
    }
  }

  if (process.platform === 'win32') {
    candidates.push(
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
    );
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser');
  }

  return candidates.find((p) => fs.existsSync(p)) || null;
}

function ansiToHtml(ansiStr: string): string {
  const esc = (s: string): string => s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const colorMap: Record<string, string> = {
    '31': 'color:#f87171',
    '32': 'color:#4ade80',
    '33': 'color:#facc15',
    '36': 'color:#38bdf8',
    '90': 'color:#64748b',
    '1': 'font-weight:700'
  };

  let out = '';
  let openSpans = 0;
  const escChar = String.fromCharCode(0x1b);
  const regex = new RegExp(`${escChar}\\[([0-9;]*)m`, 'g');
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(ansiStr)) !== null) {
    out += esc(ansiStr.slice(lastIndex, match.index));
    lastIndex = regex.lastIndex;
    const codes = (match[1] ?? '').split(';').filter(Boolean);
    if (codes.length === 0 || codes.includes('0')) {
      while (openSpans > 0) {
        out += '</span>';
        openSpans--;
      }
    } else {
      const styles = codes.map((c) => colorMap[c]).filter(Boolean).join(';');
      if (styles) {
        out += `<span style="${styles}">`;
        openSpans++;
      }
    }
  }
  out += esc(ansiStr.slice(lastIndex));
  while (openSpans > 0) {
    out += '</span>';
    openSpans--;
  }
  return out;
}

function getDemoDataset() {
  const now = Date.now();
  const projects = [
    { label: 'acme-web', dir: '/workspace/acme-web', labels: ['acme-web'], hasPackageJson: true },
    { label: 'api-gateway', dir: '/workspace/api-gateway', labels: ['api-gateway'], hasPackageJson: true },
    { label: 'worker-rs', dir: '/workspace/worker-rs', labels: ['worker-rs'], hasPackageJson: true }
  ];

  const scriptsByProject: Record<string, {
    project: string;
    dir: string;
    labels: string[];
    packageManager: { name: string };
    scripts: Array<Record<string, unknown>>;
  }> = {
    'acme-web': {
      project: 'acme-web',
      dir: '/workspace/acme-web',
      labels: ['acme-web'],
      packageManager: { name: 'pnpm' },
      scripts: [
        { name: 'dev', command: 'pnpm run dev', runner: 'pnpm', source: 'package.json', status: 'running', pid: 18420, startedAt: now - 134000, isFavorite: true },
        { name: 'build', command: 'pnpm run build', runner: 'pnpm', source: 'package.json', status: 'idle', isFavorite: true },
        { name: 'db:migrate', command: 'pnpm run db:migrate', runner: 'pnpm', source: 'package.json', status: 'needs_interaction', pid: 19204, startedAt: now - 18000, prompt: 'Apply 3 pending SQL migrations? [y/N]', isFavorite: false },
        { name: 'test', command: 'pnpm run test', runner: 'pnpm', source: 'package.json', status: 'success', exitCode: 0, durationMs: 4200, isFavorite: false },
        { name: 'lint', command: 'pnpm run lint', runner: 'pnpm', source: 'package.json', status: 'idle', isFavorite: false }
      ]
    },
    'api-gateway': {
      project: 'api-gateway',
      dir: '/workspace/api-gateway',
      labels: ['api-gateway'],
      packageManager: { name: 'uv' },
      scripts: [
        { name: 'serve', command: 'uv run uvicorn app.main:app --reload', runner: 'uv', source: 'pyproject.toml', status: 'running', pid: 21044, startedAt: now - 310000, isFavorite: true },
        { name: 'pytest', command: 'uv run pytest -q', runner: 'uv', source: 'pyproject.toml', status: 'idle', isFavorite: false },
        { name: 'typecheck', command: 'uv run mypy src', runner: 'uv', source: 'pyproject.toml', status: 'idle', isFavorite: false }
      ]
    },
    'worker-rs': {
      project: 'worker-rs',
      dir: '/workspace/worker-rs',
      labels: ['worker-rs'],
      packageManager: { name: 'cargo' },
      scripts: [
        { name: 'check', command: 'cargo check --all-targets', runner: 'cargo', source: 'Cargo.toml', status: 'failed', exitCode: 101, durationMs: 2800, isFavorite: true },
        { name: 'run', command: 'cargo run --release', runner: 'cargo', source: 'Cargo.toml', status: 'idle', isFavorite: false },
        { name: 'test', command: 'cargo test', runner: 'cargo', source: 'Cargo.toml', status: 'idle', isFavorite: false }
      ]
    }
  };

  const psScripts = [
    { ...scriptsByProject['acme-web']!.scripts[0], project: 'acme-web', dir: '/workspace/acme-web', labels: ['acme-web'] },
    { ...scriptsByProject['acme-web']!.scripts[2], project: 'acme-web', dir: '/workspace/acme-web', labels: ['acme-web'] },
    { ...scriptsByProject['acme-web']!.scripts[3], project: 'acme-web', dir: '/workspace/acme-web', labels: ['acme-web'], endedAt: now - 45000 },
    { ...scriptsByProject['api-gateway']!.scripts[0], project: 'api-gateway', dir: '/workspace/api-gateway', labels: ['api-gateway'] },
    { ...scriptsByProject['worker-rs']!.scripts[0], project: 'worker-rs', dir: '/workspace/worker-rs', labels: ['worker-rs'], endedAt: now - 15000 }
  ];

  const updateInfo = {
    currentVersion: '1.1.0',
    installMode: 'staged',
    latestVersion: '1.2.0',
    updateAvailable: true,
    checkedAt: now,
    notesUrl: 'https://github.com/arashi-dev/scriptdeck/releases/tag/v1.2.0'
  };

  return { projects, scriptsByProject, psScripts, updateInfo };
}

async function startShowcaseServer(WebSocketServer: WsServerConstructor) {
  const dataset = getDemoDataset();

  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const sendJson = (obj: unknown, code = 200) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };

    if (url.pathname === '/api/health') { sendJson({ status: 'ok', version: '1.1.0', installMode: 'staged' }); return; }
    if (url.pathname === '/api/projects') { sendJson({ projects: dataset.projects }); return; }
    if (url.pathname === '/api/ps') { sendJson({ scripts: dataset.psScripts }); return; }
    if (url.pathname === '/api/update/status') { sendJson(dataset.updateInfo); return; }
    if (url.pathname === '/api/scripts') {
      const proj = url.searchParams.get('project') || 'acme-web';
      const entry = dataset.scriptsByProject[proj] || dataset.scriptsByProject['acme-web'];
      sendJson(entry);
      return;
    }
    if (url.pathname === '/api/favorites') { sendJson({ favorites: ['dev', 'build'] }); return; }

    res.writeHead(404);
    res.end('Not Found');
  });

  const wss = new WebSocketServer({ server, path: '/api/stream' });
  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({
      type: 'sync',
      projects: dataset.projects,
      statuses: dataset.psScripts,
      version: '1.1.0',
      installMode: 'staged',
      updateInfo: dataset.updateInfo
    }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 54321;
  return { server, wss, port, dataset };
}

function buildIdeShellHtml(port: number): string {
  const rows = [
    { name: 'acme-web', color: '#60a5fa', subtitle: 'pnpm workspace · 5 scripts' },
    { name: 'api-gateway', color: '#34d399', subtitle: 'uv Python · 3 scripts' },
    { name: 'worker-rs', color: '#fb923c', subtitle: 'cargo · 3 scripts' }
  ];

  const rowsHtml = rows.map((r, idx) => `
    <div class="group/header sidebar-row ${idx === 0 ? 'is-active-row' : ''}">
      <div class="project-row-btn" data-testid="project-header" data-project-label="${r.name}">
        <div class="proj-icon-wrap" style="color:${r.color};">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
          </svg>
        </div>
        <span class="truncate proj-name">${r.name}</span>
      </div>
      <div class="absolute right-1 row-actions">
        <button class="native-icon-btn" title="Project options" type="button">⋯</button>
        <button class="native-icon-btn" title="New conversation" type="button">+</button>
      </div>
    </div>
    <div class="sub-meta">${r.subtitle}</div>
  `).join('');

  return `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="utf-8" />
  <style>
    :root {
      --agy-bg: rgba(16, 18, 24, 0.94);
      --agy-border: rgba(255, 255, 255, 0.09);
      --agy-text-main: #f1f5f9;
      --agy-text-muted: #94a3b8;
      --agy-card-bg: rgba(255, 255, 255, 0.04);
      --agy-card-hover: rgba(255, 255, 255, 0.08);
      --agy-btn-bg: rgba(255, 255, 255, 0.06);
      --agy-btn-hover: rgba(255, 255, 255, 0.14);
      --agy-shadow: 0 24px 60px -12px rgba(0, 0, 0, 0.72);
      --agy-specular: inset 0 1px 0 rgba(255, 255, 255, 0.12);
      --primary: #3b82f6;
      --warning: #eab308;
      --destructive: #ef4444;
    }
    * { box-sizing: border-box; }
    body { margin: 0; height: 100vh; background: #0b0d12; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; overflow: hidden; }
    .sidebar { width: 270px; height: 100vh; background: #10131a; border-right: 1px solid rgba(255, 255, 255, 0.08); display: flex; flex-direction: column; justify-content: space-between; padding: 12px 8px 6px; }
    .sidebar-brand { display: flex; align-items: center; justify-content: space-between; padding: 4px 10px 12px; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #64748b; }
    .sidebar-row { position: relative; display: flex; align-items: center; border-radius: 8px; padding: 6px 8px; transition: background 0.15s; }
    .sidebar-row.is-active-row, .sidebar-row:hover { background: rgba(255, 255, 255, 0.06); }
    .project-row-btn { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; }
    .proj-icon-wrap { width: 22px; height: 22px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .proj-name { font-size: 13px; font-weight: 600; color: #f1f5f9; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sub-meta { font-size: 11px; color: #64748b; padding: 2px 10px 10px 38px; }
    .row-actions { position: absolute; right: 4px; display: flex; align-items: center; gap: 2px; }
    .native-icon-btn, .agy-button { width: 24px; height: 24px; border-radius: 6px; border: none; background: transparent; color: #94a3b8; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
    .sidebar-row.is-active-row .agy-scripts-trigger-btn { background: rgba(59, 130, 246, 0.18); color: #60a5fa; }
    .editor-pane { flex: 1; display: flex; flex-direction: column; background: radial-gradient(circle at 75% 20%, rgba(59, 130, 246, 0.07), transparent 45%), #0b0d12; }
    .editor-tabs { height: 38px; border-bottom: 1px solid rgba(255, 255, 255, 0.07); display: flex; align-items: center; padding: 0 14px; gap: 8px; font-size: 12px; color: #94a3b8; }
    .editor-tab.active { color: #f8fafc; background: rgba(255, 255, 255, 0.06); padding: 5px 12px; border-radius: 6px; }
    .editor-code { padding: 24px 32px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; line-height: 1.65; color: #64748b; user-select: none; }
    .kw { color: #c084fc; }
    .fn { color: #60a5fa; }
    .str { color: #34d399; }
    .cm { color: #475569; }
  </style>
</head>
<body>
  <aside class="sidebar" data-testid="conversation-list-sidebar">
    <div>
      <div class="sidebar-brand">
        <span>Workspaces</span>
        <span>v1.1.0</span>
      </div>
      ${rowsHtml}
    </div>
  </aside>
  <main class="editor-pane">
    <div class="editor-tabs">
      <div class="editor-tab active">server.ts</div>
      <div class="editor-tab">package.json</div>
      <div class="editor-tab">Cargo.toml</div>
    </div>
    <pre class="editor-code"><span class="cm">// Antigravity Workspace — ScriptDeck active</span>
<span class="kw">import</span> { createServer } <span class="kw">from</span> <span class="str">'./http'</span>;

<span class="kw">export async function</span> <span class="fn">bootstrap</span>() {
  <span class="kw">const</span> app = <span class="kw">await</span> <span class="fn">createServer</span>({ port: 5173 });
  console.<span class="fn">log</span>(<span class="str">'API gateway ready'</span>);
  <span class="kw">return</span> app;
}</pre>
  </main>
  <script>
    window.__AGY_SCRIPTS_PORT__ = ${port};
    window.__SCRIPTDECK_VERSION__ = "1.1.0";
    window.__SCRIPTDECK_INSTALL_MODE__ = "staged";
  </script>
</body>
</html>`;
}

function buildTerminalHtml({
  title,
  blocks
}: {
  title: string;
  blocks: Array<{ cwd: string; cmd: string; stderr?: string; stdout: string }>;
}): string {
  const blocksHtml = blocks.map((b) => `
    <div class="cmd-block">
      <div class="prompt-line"><span class="prompt-user">arash@dev</span><span class="prompt-sep">:</span><span class="prompt-dir">${b.cwd}</span><span class="prompt-dollar">$</span> <span class="cmd-text">${b.cmd}</span></div>
      ${b.stderr ? `<pre class="term-out term-err">${b.stderr}</pre>` : ''}
      <pre class="term-out">${b.stdout}</pre>
    </div>
  `).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; background: linear-gradient(135deg, #090c12 0%, #111827 100%); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .term-window { border-radius: 12px; background: #0d1117; border: 1px solid rgba(255, 255, 255, 0.12); box-shadow: 0 28px 64px rgba(0, 0, 0, 0.65); overflow: hidden; }
    .term-titlebar { height: 36px; background: #161b22; border-bottom: 1px solid rgba(255, 255, 255, 0.08); display: flex; align-items: center; padding: 0 14px; gap: 8px; }
    .dot { width: 11px; height: 11px; border-radius: 50%; }
    .dot.r { background: #ff5f56; }
    .dot.y { background: #ffbd2e; }
    .dot.g { background: #27c93f; }
    .term-title { margin-left: 8px; font-size: 12px; font-weight: 600; color: #94a3b8; }
    .term-body { padding: 16px 20px 18px; font-family: "Cascadia Code", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; line-height: 1.5; color: #e6edf3; }
    .cmd-block + .cmd-block { margin-top: 16px; padding-top: 14px; border-top: 1px dashed rgba(255, 255, 255, 0.08); }
    .prompt-line { margin-bottom: 6px; }
    .prompt-user { color: #34d399; font-weight: 700; }
    .prompt-sep { color: #64748b; }
    .prompt-dir { color: #60a5fa; font-weight: 600; }
    .prompt-dollar { color: #94a3b8; margin-left: 2px; }
    .cmd-text { color: #f8fafc; font-weight: 600; }
    .term-out { margin: 0; white-space: pre-wrap; font-family: inherit; font-size: inherit; line-height: inherit; }
    .term-err { margin-bottom: 4px; }
    .term-statusbar { background: #161b22; border-top: 1px solid rgba(255, 255, 255, 0.08); padding: 6px 16px; display: flex; justify-content: space-between; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; color: #94a3b8; }
    .badge-ok { color: #4ade80; font-weight: 600; }
  </style>
</head>
<body>
  <div class="term-window">
    <div class="term-titlebar">
      <span class="dot r"></span>
      <span class="dot y"></span>
      <span class="dot g"></span>
      <span class="term-title">${title}</span>
    </div>
    <div class="term-body">${blocksHtml}</div>
    <div class="term-statusbar">
      <span><span class="badge-ok">●</span> scriptdeck daemon · port 54321</span>
      <span>PTY 120×30 · Ctrl+P, Ctrl+Q detach</span>
    </div>
  </div>
</body>
</html>`;
}

async function captureAll(): Promise<void> {
  fs.mkdirSync(outDir, { recursive: true });
  const { formatLsTable, formatPsTable } = await loadFormatter();

  console.log('[screenshots] Building UI bundle...');
  execSync('pnpm --filter @scriptdeck/antigravity build', { cwd: monorepoRoot, stdio: 'inherit' });
  const uiBundleCode = fs.readFileSync(path.join(monorepoRoot, 'dist', 'apps', 'antigravity', 'ui-bundle.js'), 'utf8');

  const exePath = findBrowserExecutable();
  if (!exePath) {
    throw new Error('Could not find Chromium, Google Chrome, or Microsoft Edge executable for Playwright');
  }
  console.log(`[screenshots] Using browser: ${exePath}`);

  const WebSocketServer = await loadWebSocketServer();
  const { server, wss, port, dataset } = await startShowcaseServer(WebSocketServer);

  const browser = await chromium.launch({
    executablePath: exePath,
    headless: true
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1020, height: 640 },
      deviceScaleFactor: 2
    });
    const page = await context.newPage();
    await page.setContent(buildIdeShellHtml(port));
    await page.addScriptTag({ content: uiBundleCode });

    await page.waitForSelector('.agy-scripts-trigger-btn[data-project="acme-web"]', { timeout: 5000 });
    await page.waitForSelector('.agy-project-task-badge[data-project="acme-web"]', { timeout: 5000 });
    await page.waitForSelector('#agy-global-deck-pill.has-update', { timeout: 5000 });

    await page.click('.agy-scripts-trigger-btn[data-project="acme-web"]');
    await page.waitForSelector('#agy-scripts-popover .agy-script-item', { timeout: 5000 });
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(outDir, 'sidebar-popover.png') });
    console.log('[screenshots] Saved docs/screenshots/sidebar-popover.png');

    await page.evaluate(() => {
      const win = window as unknown as { __AGY_SCRIPTS__?: { openCommandDeck: () => void } };
      win.__AGY_SCRIPTS__?.openCommandDeck();
    });
    await page.waitForSelector('#agy-command-deck-overlay .agy-deck-section-title', { timeout: 5000 });
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(outDir, 'command-deck.png') });
    console.log('[screenshots] Saved docs/screenshots/command-deck.png');
    await context.close();

    const origIsTTY = process.stdout.isTTY;
    let lsAnsi = '';
    let psAnsi = '';
    try {
      process.stdout.isTTY = true;
      lsAnsi = formatLsTable(dataset.scriptsByProject['acme-web']!.scripts);
      psAnsi = formatPsTable(dataset.psScripts, true, false);
    } finally {
      process.stdout.isTTY = origIsTTY;
    }

    const escChar = String.fromCharCode(0x1b);
    const cliHtml = buildTerminalHtml({
      title: 'scriptdeck — CLI Overview (ls / ps -a / update)',
      blocks: [
        {
          cwd: '~/workspace/acme-web',
          cmd: 'scriptdeck ls',
          stdout: ansiToHtml(lsAnsi)
        },
        {
          cwd: '~/workspace/acme-web',
          cmd: 'scriptdeck ps -a',
          stdout: ansiToHtml(psAnsi)
        },
        {
          cwd: '~/workspace/acme-web',
          cmd: 'scriptdeck update',
          stderr: ansiToHtml(`${escChar}[33m[scriptdeck]${escChar}[0m Update available: v1.1.0 -> v1.2.0. Downloading win32-x64 bundle...`),
          stdout: ansiToHtml(`${escChar}[32m[scriptdeck]${escChar}[0m SHA-256 verified. Updated ScriptDeck from v1.1.0 to v1.2.0.\n${escChar}[36m[scriptdeck]${escChar}[0m Restarting background daemon...`)
        }
      ]
    });

    const termCtx = await browser.newContext({
      viewport: { width: 980, height: 600 },
      deviceScaleFactor: 2
    });
    const termPage = await termCtx.newPage();
    await termPage.setContent(cliHtml);
    const termWin = termPage.locator('body');
    await termWin.screenshot({ path: path.join(outDir, 'cli-terminal.png') });
    console.log('[screenshots] Saved docs/screenshots/cli-terminal.png');

    const attachStdout = ansiToHtml([
      `${escChar}[36m[scriptdeck]${escChar}[0m Attaching to 'dev' [acme-web] (Press Ctrl+P, Ctrl+Q to detach)...`,
      `${escChar}[90m[antigravity-runner] Starting 'dev' (acme-web) via 'pnpm run dev' in /workspace/acme-web${escChar}[0m`,
      '',
      `  ${escChar}[32m${escChar}[1mVITE v6.2.1${escChar}[0m  ${escChar}[90mready in${escChar}[0m ${escChar}[1m248 ms${escChar}[0m`,
      '',
      `  ${escChar}[32m➜${escChar}[0m  ${escChar}[1mLocal:${escChar}[0m   ${escChar}[36mhttp://localhost:5173/${escChar}[0m`,
      `  ${escChar}[32m➜${escChar}[0m  ${escChar}[1mNetwork:${escChar}[0m ${escChar}[90muse --host to expose${escChar}[0m`,
      `  ${escChar}[32m➜${escChar}[0m  ${escChar}[90mhmr update /src/components/DeckPanel.tsx (14ms)${escChar}[0m`,
      '',
      `${escChar}[33m${escChar}[1m[db:migrate]${escChar}[0m Apply 3 pending SQL migrations? [y/N] ${escChar}[32my${escChar}[0m`,
      `${escChar}[32m✓${escChar}[0m Applied 20261126_add_tasks_index.sql (38ms)`,
      `${escChar}[32m✓${escChar}[0m Seeded local workspace fixtures`
    ].join('\n'));

    const attachHtml = buildTerminalHtml({
      title: 'scriptdeck attach dev --project acme-web',
      blocks: [
        {
          cwd: '~/workspace/acme-web',
          cmd: 'scriptdeck attach dev --project acme-web',
          stdout: attachStdout
        }
      ]
    });

    await termPage.setViewportSize({ width: 920, height: 420 });
    await termPage.setContent(attachHtml);
    await termPage.locator('body').screenshot({ path: path.join(outDir, 'terminal-attach.png') });
    console.log('[screenshots] Saved docs/screenshots/terminal-attach.png');
    await termCtx.close();
  } finally {
    await browser.close();
    wss.close();
    server.close();
  }
}

captureAll().catch((err) => {
  console.error('❌ capture-screenshots failed:', err);
  process.exit(1);
});
