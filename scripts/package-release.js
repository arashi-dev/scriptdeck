import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { execFileSync, execSync } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const monorepoRoot = path.resolve(__dirname, '..');

function parseArgs(argv = []) {
  const opts = {
    target: `${process.platform}-${process.arch}`,
    version: null,
    outDir: path.join(monorepoRoot, 'dist', 'releases'),
    skipBuild: false,
    skipSmoke: false
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--target' && i + 1 < argv.length) opts.target = argv[++i];
    else if (a.startsWith('--target=')) opts.target = a.slice(9);
    else if (a === '--version' && i + 1 < argv.length) opts.version = argv[++i];
    else if (a.startsWith('--version=')) opts.version = a.slice(10);
    else if (a === '--out-dir' && i + 1 < argv.length) opts.outDir = path.resolve(argv[++i]);
    else if (a.startsWith('--out-dir=')) opts.outDir = path.resolve(a.slice(10));
    else if (a === '--skip-build') opts.skipBuild = true;
    else if (a === '--skip-smoke') opts.skipSmoke = true;
  }

  return opts;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function writeCleanPackageJson(srcPkgPath, destPkgPath) {
  const pkg = readJson(srcPkgPath);
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    if (pkg[field] && typeof pkg[field] === 'object') {
      const cleaned = {};
      for (const [k, v] of Object.entries(pkg[field])) {
        if (String(v).startsWith('workspace:')) continue;
        cleaned[k] = v;
      }
      if (Object.keys(cleaned).length > 0) pkg[field] = cleaned;
      else delete pkg[field];
    }
  }
  fs.mkdirSync(path.dirname(destPkgPath), { recursive: true });
  fs.writeFileSync(destPkgPath, JSON.stringify(pkg, null, 2), 'utf8');
}

/**
 * Copies Antigravity plugin runtime files, skills, and rules into a staged directory.
 */
export function stageAntigravityPluginFiles(srcAgyDir, destAgyDir) {
  fs.mkdirSync(destAgyDir, { recursive: true });
  writeCleanPackageJson(
    path.join(srcAgyDir, 'package.json'),
    path.join(destAgyDir, 'package.json')
  );
  fs.copyFileSync(path.join(srcAgyDir, 'plugin.json'), path.join(destAgyDir, 'plugin.json'));

  for (const dirName of ['assets', 'skills', 'rules']) {
    const srcSub = path.join(srcAgyDir, dirName);
    if (fs.existsSync(srcSub)) {
      fs.cpSync(srcSub, path.join(destAgyDir, dirName), { recursive: true });
    }
  }

  const uiBundlePath = path.join(srcAgyDir, 'dist', 'ui-bundle.js');
  if (fs.existsSync(uiBundlePath)) {
    fs.mkdirSync(path.join(destAgyDir, 'dist'), { recursive: true });
    fs.copyFileSync(uiBundlePath, path.join(destAgyDir, 'dist', 'ui-bundle.js'));
  }
}

function resolveDepDir(depName) {
  const candidates = [
    path.join(monorepoRoot, 'apps', 'core', 'node_modules', depName),
    path.join(monorepoRoot, 'apps', 'cli', 'node_modules', depName),
    path.join(monorepoRoot, 'packages', 'shared', 'node_modules', depName),
    path.join(monorepoRoot, 'node_modules', depName)
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return fs.realpathSync(cand);
    }
  }
  return null;
}

function copyNodePtyForTarget(srcDir, destDir, targetKey) {
  fs.mkdirSync(destDir, { recursive: true });

  for (const baseFile of ['package.json', 'LICENSE']) {
    const srcFile = path.join(srcDir, baseFile);
    if (fs.existsSync(srcFile)) {
      fs.copyFileSync(srcFile, path.join(destDir, baseFile));
    }
  }

  const libSrc = path.join(srcDir, 'lib');
  if (fs.existsSync(libSrc)) {
    fs.cpSync(libSrc, path.join(destDir, 'lib'), { recursive: true });
  }

  // Copy compiled Release binary if built on host (e.g. Linux CI)
  const releaseSrc = path.join(srcDir, 'build', 'Release');
  if (fs.existsSync(releaseSrc)) {
    fs.cpSync(releaseSrc, path.join(destDir, 'build', 'Release'), { recursive: true });
    // Also mirror pty.node into prebuilds/<targetKey>/pty.node when building on Linux
    const builtPty = path.join(releaseSrc, 'pty.node');
    if (fs.existsSync(builtPty)) {
      fs.mkdirSync(path.join(destDir, 'prebuilds', targetKey), { recursive: true });
      fs.copyFileSync(builtPty, path.join(destDir, 'prebuilds', targetKey, 'pty.node'));
    }
  }

  // Copy matching prebuild directory if available
  const prebuildTargetSrc = path.join(srcDir, 'prebuilds', targetKey);
  if (fs.existsSync(prebuildTargetSrc)) {
    fs.cpSync(prebuildTargetSrc, path.join(destDir, 'prebuilds', targetKey), { recursive: true });
  }
}

function createArchive(stageDir, outDir, archiveBaseName, isWinTarget) {
  fs.mkdirSync(outDir, { recursive: true });
  const ext = isWinTarget ? 'zip' : 'tar.gz';
  const archivePath = path.join(outDir, `${archiveBaseName}.${ext}`);
  if (fs.existsSync(archivePath)) fs.unlinkSync(archivePath);

  if (isWinTarget) {
    if (process.platform === 'win32') {
      execFileSync('powershell', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Compress-Archive -Path '${path.join(stageDir, '*').replace(/'/g, "''")}' -DestinationPath '${archivePath.replace(/'/g, "''")}' -Force`
      ], { stdio: 'inherit' });
    } else {
      execFileSync('zip', ['-qr', archivePath, '.'], { cwd: stageDir, stdio: 'inherit' });
    }
  } else {
    execFileSync('tar', ['-czf', archivePath, '-C', stageDir, '.'], { stdio: 'inherit' });
  }

  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(archivePath)).digest('hex');
  return { archivePath, archiveName: `${archiveBaseName}.${ext}`, sha256 };
}

function extractForSmoke(archivePath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  if (archivePath.endsWith('.zip')) {
    if (process.platform === 'win32') {
      execFileSync('powershell', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`
      ], { stdio: 'pipe' });
    } else {
      execFileSync('unzip', ['-oq', archivePath, '-d', destDir], { stdio: 'pipe' });
    }
  } else {
    execFileSync('tar', ['-xzf', archivePath, '-C', destDir], { stdio: 'pipe' });
  }
}

export async function packageRelease(rawOptions = {}) {
  const opts = {
    ...parseArgs([]),
    ...rawOptions
  };

  const rootPkg = readJson(path.join(monorepoRoot, 'package.json'));
  const version = String(opts.version || rootPkg.version).trim().replace(/^v/i, '');
  const target = opts.target;
  const isWinTarget = target.startsWith('win32-');

  if (!opts.skipBuild) {
    console.log('[package-release] Building @scriptdeck/antigravity browser bundle...');
    execSync('pnpm --filter @scriptdeck/antigravity build', { cwd: monorepoRoot, stdio: 'inherit' });
  }

  const uiBundlePath = path.join(monorepoRoot, 'apps', 'antigravity', 'dist', 'ui-bundle.js');
  if (!fs.existsSync(uiBundlePath)) {
    throw new Error(`Missing built UI bundle at ${uiBundlePath}`);
  }

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-pkg-stage-'));
  const smokeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-pkg-smoke-'));

  try {
    // 1. Root runtime manifest & clean package.json
    fs.writeFileSync(
      path.join(stageDir, 'runtime-manifest.json'),
      JSON.stringify({ version, target, builtAt: new Date().toISOString() }, null, 2),
      'utf8'
    );
    fs.writeFileSync(
      path.join(stageDir, 'package.json'),
      JSON.stringify({
        name: 'scriptdeck-runtime',
        version,
        private: true,
        type: 'module',
        dependencies: { ws: '^8.18.0', 'node-pty': '^1.1.0', yaml: '^2.7.1' }
      }, null, 2),
      'utf8'
    );

    // 2. Copy core, cli, antigravity plugin assets, and scripts
    fs.cpSync(path.join(monorepoRoot, 'apps', 'core', 'src'), path.join(stageDir, 'apps', 'core', 'src'), { recursive: true });
    writeCleanPackageJson(
      path.join(monorepoRoot, 'apps', 'core', 'package.json'),
      path.join(stageDir, 'apps', 'core', 'package.json')
    );

    fs.cpSync(path.join(monorepoRoot, 'apps', 'cli', 'bin'), path.join(stageDir, 'apps', 'cli', 'bin'), { recursive: true });
    fs.cpSync(path.join(monorepoRoot, 'apps', 'cli', 'src'), path.join(stageDir, 'apps', 'cli', 'src'), { recursive: true });
    writeCleanPackageJson(
      path.join(monorepoRoot, 'apps', 'cli', 'package.json'),
      path.join(stageDir, 'apps', 'cli', 'package.json')
    );

    const agyDest = path.join(stageDir, 'apps', 'antigravity');
    stageAntigravityPluginFiles(path.join(monorepoRoot, 'apps', 'antigravity'), agyDest);

    fs.mkdirSync(path.join(stageDir, 'scripts'), { recursive: true });
    fs.copyFileSync(path.join(monorepoRoot, 'scripts', 'setup-agent.js'), path.join(stageDir, 'scripts', 'setup-agent.js'));
    fs.copyFileSync(path.join(monorepoRoot, 'scripts', 'uninstall-plugin.js'), path.join(stageDir, 'scripts', 'uninstall-plugin.js'));

    // 3. Stage concrete @scriptdeck/shared + ws + yaml + node-pty dependencies
    const sharedDest = path.join(stageDir, 'node_modules', '@scriptdeck', 'shared');
    const sharedSchemasSrc = path.join(monorepoRoot, 'packages', 'shared', 'schemas');
    fs.mkdirSync(sharedDest, { recursive: true });
    fs.copyFileSync(path.join(monorepoRoot, 'packages', 'shared', 'package.json'), path.join(sharedDest, 'package.json'));
    fs.cpSync(path.join(monorepoRoot, 'packages', 'shared', 'src'), path.join(sharedDest, 'src'), { recursive: true });
    fs.cpSync(sharedSchemasSrc, path.join(sharedDest, 'schemas'), { recursive: true });
    fs.cpSync(sharedSchemasSrc, path.join(stageDir, 'packages', 'shared', 'schemas'), { recursive: true });

    const yamlSrc = resolveDepDir('yaml');
    if (!yamlSrc) throw new Error('Could not resolve dependency yaml from node_modules');
    fs.cpSync(yamlSrc, path.join(stageDir, 'node_modules', 'yaml'), { recursive: true });

    const wsSrc = resolveDepDir('ws');
    if (!wsSrc) throw new Error('Could not resolve dependency ws from node_modules');
    fs.cpSync(wsSrc, path.join(stageDir, 'node_modules', 'ws'), { recursive: true });

    const ptySrc = resolveDepDir('node-pty');
    if (!ptySrc) throw new Error('Could not resolve dependency node-pty from node_modules');
    copyNodePtyForTarget(ptySrc, path.join(stageDir, 'node_modules', 'node-pty'), target);

    // 4. Create compressed archive & SHA-256 checksum + stage versioned config schema asset
    const baseName = `scriptdeck-v${version}-${target}`;
    const { archivePath, archiveName, sha256 } = createArchive(stageDir, opts.outDir, baseName, isWinTarget);
    fs.copyFileSync(path.join(sharedSchemasSrc, 'config.schema.json'), path.join(opts.outDir, 'config.schema.json'));
    console.log(`[package-release] Created ${archivePath} (sha256: ${sha256})`);

    // 5. Smoke check outside the monorepo
    if (!opts.skipSmoke) {
      extractForSmoke(archivePath, smokeDir);
      const cliBin = path.join(smokeDir, 'apps', 'cli', 'bin', 'scriptdeck.js');
      const cliOut = execFileSync(process.execPath, [cliBin, '--version'], {
        cwd: smokeDir,
        encoding: 'utf8',
        env: { ...process.env, SCRIPTDECK_HOME: path.join(smokeDir, '.fake-home') }
      }).trim();
      if (cliOut !== `scriptdeck v${version}`) {
        throw new Error(`Smoke check failed: expected 'scriptdeck v${version}', got '${cliOut}'`);
      }

      const sharedConfigUrl = pathToFileURL(path.join(smokeDir, 'node_modules', '@scriptdeck', 'shared', 'src', 'config.js')).href;
      const coreServerUrl = pathToFileURL(path.join(smokeDir, 'apps', 'core', 'src', 'server.js')).href;
      const coreUpdaterUrl = pathToFileURL(path.join(smokeDir, 'apps', 'core', 'src', 'updater.js')).href;
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `const cfg = await import(${JSON.stringify(sharedConfigUrl)}); if (!cfg.getBundledSchemaPath()) throw new Error('Missing bundled schema'); await import(${JSON.stringify(coreServerUrl)}); await import(${JSON.stringify(coreUpdaterUrl)});`
        ],
        { cwd: smokeDir, stdio: 'pipe' }
      );
      for (const relRequired of [
        path.join('apps', 'antigravity', 'rules', 'AGENTS.md'),
        path.join('apps', 'antigravity', 'skills', 'scriptdeck', 'SKILL.md'),
        path.join('apps', 'antigravity', 'skills', 'scriptdeck-setup', 'SKILL.md'),
        path.join('node_modules', '@scriptdeck', 'shared', 'schemas', 'config.schema.json'),
        path.join('packages', 'shared', 'schemas', 'config.schema.json')
      ]) {
        if (!fs.existsSync(path.join(smokeDir, relRequired))) {
          throw new Error(`Smoke check failed: missing ${relRequired} in staged archive`);
        }
      }
      if (fs.existsSync(path.join(smokeDir, 'apps', 'antigravity', 'hooks.json'))) {
        throw new Error('Smoke check failed: legacy hooks.json must not be staged');
      }
      console.log(`[package-release] Smoke check passed outside monorepo: ${cliOut}`);
    }

    return { archivePath, archiveName, target, version, sha256 };
  } finally {
    try { fs.rmSync(stageDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
    try { fs.rmSync(smokeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const opts = parseArgs(process.argv.slice(2));
  packageRelease(opts).catch((err) => {
    console.error('❌ package-release failed:', err.message);
    process.exit(1);
  });
}
