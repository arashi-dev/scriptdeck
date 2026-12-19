import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function transpileTsToJsFile(srcTs: string, outJs: string): Promise<void> {
  const transpiler = new Bun.Transpiler({ loader: 'ts', target: 'node' });
  const raw = fs.readFileSync(srcTs, 'utf8');
  const rewritten = raw.replace(/(\.\.?\/[^'"]+)\.ts(['"])/g, '$1.js$2');
  const js = transpiler.transformSync(rewritten);
  fs.mkdirSync(path.dirname(outJs), { recursive: true });
  fs.writeFileSync(outJs, js, 'utf8');
}

async function copyOrTranspileTree(srcDir: string, destDir: string): Promise<void> {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      await copyOrTranspileTree(srcPath, destPath);
    } else if (entry.name.endsWith('.ts')) {
      await transpileTsToJsFile(srcPath, destPath.replace(/\.ts$/, '.js'));
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

test('install.ps1 / install.sh: syntax checks and end-to-end install against local mock release server', async () => {
  const repoRoot = path.resolve(import.meta.dirname, '..', '..');
  const installPs1 = path.join(repoRoot, 'scripts', 'install.ps1');
  const installSh = path.join(repoRoot, 'scripts', 'install.sh');

  assert.ok(fs.existsSync(installPs1));
  assert.ok(fs.existsSync(installSh));

  const shContent = fs.readFileSync(installSh, 'utf8');
  assert.ok(shContent.includes('/dev/tty'));
  assert.ok(shContent.includes('SCRIPTDECK_INSTALLER_SOURCE="sh"'));

  if (process.platform !== 'win32') {
    await execFileAsync('sh', ['-n', installSh]);
    return;
  }

  await execFileAsync('powershell', [
    '-NoProfile',
    '-Command',
    `$e=$null;$t=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${installPs1.replace(/'/g, "''")}',[ref]$t,[ref]$e);if($e.Count -gt 0){throw $e[0].Message}`
  ]);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-ps1-e2e-'));
  const fakeHome = path.join(tmpRoot, 'home');
  const scriptdeckHome = path.join(fakeHome, '.scriptdeck');
  const payloadDir = path.join(tmpRoot, 'payload');

  let closeServer: (() => void) | undefined;
  try {
    fs.mkdirSync(path.join(fakeHome, '.gemini', 'config'), { recursive: true });
    fs.mkdirSync(path.join(payloadDir, 'apps', 'antigravity', 'assets'), { recursive: true });
    fs.mkdirSync(path.join(payloadDir, 'apps', 'antigravity', 'skills', 'scriptdeck'), { recursive: true });
    fs.mkdirSync(path.join(payloadDir, 'apps', 'antigravity', 'skills', 'scriptdeck-setup'), { recursive: true });
    fs.mkdirSync(path.join(payloadDir, 'apps', 'antigravity', 'dist', 'sidecar-ui'), { recursive: true });
    fs.mkdirSync(path.join(payloadDir, 'apps', 'core', 'dist'), { recursive: true });
    fs.mkdirSync(path.join(payloadDir, 'apps', 'cli', 'dist', 'bin'), { recursive: true });
    fs.mkdirSync(path.join(payloadDir, 'apps', 'cli', 'dist', 'src'), { recursive: true });
    fs.mkdirSync(path.join(payloadDir, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(payloadDir, 'node_modules', '@scriptdeck', 'shared', 'schemas'), { recursive: true });

    fs.writeFileSync(
      path.join(payloadDir, 'package.json'),
      JSON.stringify({ name: 'scriptdeck-runtime', version: '1.9.0', private: true, type: 'module' }, null, 2),
      'utf8'
    );

    const sharedDest = path.join(payloadDir, 'node_modules', '@scriptdeck', 'shared');
    await copyOrTranspileTree(path.join(repoRoot, 'packages', 'shared', 'src'), sharedDest);
    fs.writeFileSync(
      path.join(sharedDest, 'package.json'),
      JSON.stringify({
        name: '@scriptdeck/shared',
        version: '1.9.0',
        type: 'module',
        main: './index.js',
        exports: {
          '.': './index.js',
          './browser': './browser.js',
          './package.json': './package.json'
        }
      }, null, 2),
      'utf8'
    );
    fs.cpSync(path.join(repoRoot, 'packages', 'shared', 'schemas'), path.join(sharedDest, 'schemas'), { recursive: true });

    const yamlCand = [
      path.join(repoRoot, 'packages', 'shared', 'node_modules', 'yaml'),
      path.join(repoRoot, 'node_modules', 'yaml')
    ].find((p) => fs.existsSync(p));
    assert.ok(yamlCand, 'yaml dependency must exist in workspace node_modules');
    fs.cpSync(fs.realpathSync(yamlCand), path.join(payloadDir, 'node_modules', 'yaml'), { recursive: true });

    await transpileTsToJsFile(
      path.join(repoRoot, 'scripts', 'setup-agent.ts'),
      path.join(payloadDir, 'scripts', 'setup-agent.js')
    );
    await transpileTsToJsFile(
      path.join(repoRoot, 'apps', 'cli', 'src', 'agent-rules.ts'),
      path.join(payloadDir, 'apps', 'cli', 'dist', 'src', 'agent-rules.js')
    );
    await transpileTsToJsFile(
      path.join(repoRoot, 'apps', 'cli', 'src', 'agent-catalog.ts'),
      path.join(payloadDir, 'apps', 'cli', 'dist', 'src', 'agent-catalog.js')
    );
    await transpileTsToJsFile(
      path.join(repoRoot, 'apps', 'cli', 'src', 'inline-prompts.ts'),
      path.join(payloadDir, 'apps', 'cli', 'dist', 'src', 'inline-prompts.js')
    );

    fs.writeFileSync(path.join(payloadDir, 'apps', 'antigravity', 'plugin.json'), JSON.stringify({ name: 'scriptdeck', version: '1.9.0' }), 'utf8');
    fs.writeFileSync(path.join(payloadDir, 'apps', 'antigravity', 'assets', 'logo.svg'), '<svg></svg>', 'utf8');
    fs.writeFileSync(path.join(payloadDir, 'apps', 'antigravity', 'skills', 'scriptdeck', 'SKILL.md'), '# Skill', 'utf8');
    fs.writeFileSync(path.join(payloadDir, 'apps', 'antigravity', 'skills', 'scriptdeck-setup', 'SKILL.md'), '# Setup Skill', 'utf8');
    fs.writeFileSync(path.join(payloadDir, 'apps', 'antigravity', 'dist', 'sidecar-ui', 'index.html'), '<!doctype html>', 'utf8');
    fs.writeFileSync(path.join(payloadDir, 'apps', 'antigravity', 'dist', 'mcp-app.html'), '<!doctype html>', 'utf8');
    fs.writeFileSync(path.join(payloadDir, 'apps', 'core', 'dist', 'index.js'), '// core', 'utf8');
    fs.writeFileSync(path.join(payloadDir, 'apps', 'cli', 'dist', 'bin', 'scriptdeck.js'), '// cli', 'utf8');

    const zipPath = path.join(tmpRoot, 'scriptdeck-1.9.0-win32-x64.zip');
    await execFileAsync('powershell', [
      '-NoProfile',
      '-Command',
      `Compress-Archive -Path '${path.join(payloadDir, '*').replace(/'/g, "''")}' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`
    ]);

    const zipBuf = fs.readFileSync(zipPath);
    const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');

    const server = http.createServer((req, res) => {
      if (req.url === '/latest.json') {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        const manifest = {
          version: '1.9.0',
          platforms: {
            'win32-x64': { url: `http://127.0.0.1:${port}/archive.zip`, sha256 },
            'win32-arm64': { url: `http://127.0.0.1:${port}/archive.zip`, sha256 }
          }
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(manifest));
        return;
      }
      if (req.url === '/archive.zip') {
        res.writeHead(200, { 'Content-Type': 'application/zip' });
        res.end(zipBuf);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });

    closeServer = () => server.close();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    const { stdout } = await execFileAsync('powershell', [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      installPs1,
      '--yes',
      '--agents',
      'antigravity',
      '--default-allowed',
      '--no-global-rule'
    ], {
      env: {
        ...process.env,
        USERPROFILE: fakeHome,
        HOME: fakeHome,
        APPDATA: path.join(fakeHome, 'AppData', 'Roaming'),
        SCRIPTDECK_HOME: scriptdeckHome,
        SCRIPTDECK_MANIFEST_URL: `http://127.0.0.1:${port}/latest.json`,
        SCRIPTDECK_SKIP_PATH_UPDATE: '1'
      }
    });

    assert.ok(stdout.includes('Verified v1.9.0 archive (SHA-256)'));
    assert.ok(stdout.includes('ScriptDeck v1.9.0 setup complete!'));
    assert.ok(!stdout.includes('Installed v1.9.0 at'));

    assert.ok(fs.existsSync(path.join(scriptdeckHome, 'versions', '1.9.0', 'runtime-manifest.json')));
    assert.strictEqual((JSON.parse(fs.readFileSync(path.join(scriptdeckHome, 'current.json'), 'utf8')) as { version: string }).version, '1.9.0');
    assert.ok(fs.existsSync(path.join(scriptdeckHome, 'config.schema.json')));
    assert.ok(fs.existsSync(path.join(scriptdeckHome, 'config.yaml')));
    assert.ok(fs.existsSync(path.join(scriptdeckHome, 'bin', 'scriptdeck.cmd')));
    assert.ok(fs.existsSync(path.join(fakeHome, '.gemini', 'config', 'plugins', 'scriptdeck', 'plugin.json')));
    assert.ok(fs.existsSync(path.join(fakeHome, '.gemini', 'config', 'plugins', 'scriptdeck', 'assets', 'logo.svg')));
    assert.ok(fs.existsSync(path.join(fakeHome, '.gemini', 'config', 'plugins', 'scriptdeck', 'skills', 'scriptdeck-setup', 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(fakeHome, '.gemini', 'config', 'sidecars', 'scriptdeck', 'sidecar.json')));
    assert.strictEqual(fs.existsSync(path.join(fakeHome, '.gemini', 'skills', 'scriptdeck-setup', 'SKILL.md')), false);
  } finally {
    if (closeServer) closeServer();
    try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  }
}, 30000);
