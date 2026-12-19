import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkgRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(pkgRoot, '..', '..');
const outBase = path.join(repoRoot, 'dist', 'apps', 'antigravity');

const MAX_MCP_APP_HTML_BYTES = 10 * 1024 * 1024;

function buildSelfContainedHtml({
  entryFile,
  outFile,
  title,
  maxBytes
}: {
  entryFile: string;
  outFile: string;
  title: string;
  maxBytes?: number;
}): void {
  const tempJs = path.join(path.dirname(outFile), `.tmp-${path.basename(outFile, '.html')}.js`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  execFileSync('bun', ['build', entryFile, '--outfile', tempJs, '--target', 'browser', '--minify'], {
    cwd: pkgRoot,
    stdio: 'pipe'
  });
  const jsCode = fs.readFileSync(tempJs, 'utf8').replace(/<\/script>/gi, '<\\/script>');
  fs.rmSync(tempJs, { force: true });

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module">${jsCode}</script>
  </body>
</html>
`;

  if (maxBytes !== undefined && Buffer.byteLength(html, 'utf8') >= maxBytes) {
    throw new Error(`Built HTML ${outFile} exceeds ${maxBytes} bytes`);
  }
  fs.writeFileSync(outFile, html, 'utf8');
}

buildSelfContainedHtml({
  entryFile: path.join(pkgRoot, 'src', 'sidecar-ui', 'main.ts'),
  outFile: path.join(outBase, 'sidecar-ui', 'index.html'),
  title: 'ScriptDeck'
});

buildSelfContainedHtml({
  entryFile: path.join(pkgRoot, 'src', 'mcp-app', 'main.ts'),
  outFile: path.join(outBase, 'mcp-app.html'),
  title: 'ScriptDeck',
  maxBytes: MAX_MCP_APP_HTML_BYTES
});

console.log('Built Antigravity Sidecar Web UI and MCP App HTML bundles cleanly.');
