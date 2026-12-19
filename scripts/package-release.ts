import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getArchiveExtension, getPlatformKey, getRuntimeVersion } from '@scriptdeck/shared';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const monorepoRoot = path.resolve(__dirname, '..');

function copyDirRecursive(src: string, dest: string, exclude: Set<string> = new Set()): void {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (exclude.has(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath, exclude);
    } else if (entry.isSymbolicLink()) {
      const resolved = fs.realpathSync(srcPath);
      const stat = fs.statSync(resolved);
      if (stat.isDirectory()) copyDirRecursive(resolved, destPath, exclude);
      else fs.copyFileSync(resolved, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

export function stageAntigravityPluginFiles(
  srcAgy: string,
  destAgy: string,
  options: { sidecarUiHtmlPath?: string; mcpAppHtmlPath?: string } = {}
): void {
  fs.mkdirSync(destAgy, { recursive: true });

  const pluginJson = path.join(srcAgy, 'plugin.json');
  if (fs.existsSync(pluginJson)) {
    fs.copyFileSync(pluginJson, path.join(destAgy, 'plugin.json'));
  }

  for (const sub of ['assets', 'rules', 'skills']) {
    const srcSub = path.join(srcAgy, sub);
    if (fs.existsSync(srcSub)) {
      copyDirRecursive(srcSub, path.join(destAgy, sub));
    }
  }

  const sidecarUiSrc =
    options.sidecarUiHtmlPath ||
    path.join(monorepoRoot, 'dist', 'apps', 'antigravity', 'sidecar-ui', 'index.html');
  if (fs.existsSync(sidecarUiSrc)) {
    copyDirRecursive(path.dirname(sidecarUiSrc), path.join(destAgy, 'dist', 'sidecar-ui'));
  }

  const mcpAppSrc =
    options.mcpAppHtmlPath || path.join(monorepoRoot, 'dist', 'apps', 'antigravity', 'mcp-app.html');
  if (fs.existsSync(mcpAppSrc)) {
    const distDest = path.join(destAgy, 'dist');
    fs.mkdirSync(distDest, { recursive: true });
    fs.copyFileSync(mcpAppSrc, path.join(distDest, 'mcp-app.html'));
  }
}

function findPackageInWorkspace(pkgName: string): string | null {
  const candidates = [
    path.join(monorepoRoot, 'node_modules', pkgName),
    path.join(monorepoRoot, 'apps', 'core', 'node_modules', pkgName),
    path.join(monorepoRoot, 'apps', 'cli', 'node_modules', pkgName),
    path.join(monorepoRoot, 'packages', 'shared', 'node_modules', pkgName)
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) return fs.realpathSync(cand);
  }
  return null;
}

function copyRuntimePackage(pkgName: string, stageNodeModules: string, visited: Set<string> = new Set()): void {
  if (visited.has(pkgName)) return;
  visited.add(pkgName);

  const realPkgDir = findPackageInWorkspace(pkgName);
  if (!realPkgDir) {
    throw new Error(`Could not resolve runtime dependency '${pkgName}' inside workspace node_modules.`);
  }

  const targetDir = path.join(stageNodeModules, ...pkgName.split('/'));
  copyDirRecursive(realPkgDir, targetDir, new Set(['.github', '.vscode', 'tests', '__tests__', 'test']));

  const pkgJsonPath = path.join(realPkgDir, 'package.json');
  if (fs.existsSync(pkgJsonPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as { dependencies?: Record<string, string> };
      for (const depName of Object.keys(pkg.dependencies || {})) {
        if (depName === '@scriptdeck/shared') continue;
        copyRuntimePackage(depName, stageNodeModules, visited);
      }
    } catch {}
  }
}

/**
 * Strips host-compiled `build/` artifacts when cross-packaging `node-pty` and removes non-target prebuilds.
 */
export function pruneNodePtyForTarget(
  nodePtyDir: string,
  target: string,
  hostTarget: string = getPlatformKey()
): void {
  if (!fs.existsSync(nodePtyDir)) return;
  const isCrossTarget = target !== hostTarget;
  const prebuildsDir = path.join(nodePtyDir, 'prebuilds');
  const targetPrebuildDir = path.join(prebuildsDir, target);

  if (isCrossTarget) {
    if (!fs.existsSync(targetPrebuildDir)) {
      throw new Error(
        `Cannot cross-package node-pty for '${target}' from '${hostTarget}': missing ${targetPrebuildDir}`
      );
    }
    fs.rmSync(path.join(nodePtyDir, 'build'), { recursive: true, force: true });
  }

  if (fs.existsSync(prebuildsDir)) {
    for (const entry of fs.readdirSync(prebuildsDir, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== target) {
        fs.rmSync(path.join(prebuildsDir, entry.name), { recursive: true, force: true });
      }
    }
  }
}

export function parseArgs(argv: string[] = []): {
  target: string;
  outDir: string;
  skipBuild: boolean;
  skipSmoke: boolean;
} {
  let target = getPlatformKey();
  let outDir = path.join(monorepoRoot, 'dist', 'releases');
  let skipBuild = false;
  let skipSmoke = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--target' && i + 1 < argv.length) {
      target = argv[++i] ?? target;
    } else if (arg === '--out-dir' && i + 1 < argv.length) {
      outDir = path.resolve(argv[++i] ?? outDir);
    } else if (arg === '--skip-build') skipBuild = true;
    else if (arg === '--skip-smoke') skipSmoke = true;
  }

  return { target, outDir, skipBuild, skipSmoke };
}

function createArchive(stageDir: string, archivePath: string, ext: 'zip' | 'tar.gz'): void {
  fs.mkdirSync(path.dirname(archivePath), { recursive: true });
  if (fs.existsSync(archivePath)) fs.unlinkSync(archivePath);

  if (ext === 'zip') {
    if (process.platform === 'win32') {
      const psCmd = `Compress-Archive -Path '${path.join(stageDir, '*').replace(/'/g, "''")}' -DestinationPath '${archivePath.replace(/'/g, "''")}' -Force`;
      execFileSync('powershell', ['-NoProfile', '-Command', psCmd], { stdio: 'inherit' });
    } else {
      execFileSync('zip', ['-r', '-q', archivePath, '.'], { cwd: stageDir, stdio: 'inherit' });
    }
  } else {
    execFileSync('tar', ['-czf', archivePath, '-C', stageDir, '.'], { stdio: 'inherit' });
  }
}

function extractArchive(archivePath: string, destDir: string, ext: 'zip' | 'tar.gz'): void {
  fs.mkdirSync(destDir, { recursive: true });
  if (ext === 'zip') {
    if (process.platform === 'win32') {
      const psCmd = `Expand-Archive -Path '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`;
      execFileSync('powershell', ['-NoProfile', '-Command', psCmd], { stdio: 'inherit' });
    } else {
      execFileSync('unzip', ['-q', '-o', archivePath, '-d', destDir], { stdio: 'inherit' });
    }
  } else {
    execFileSync('tar', ['-xzf', archivePath, '-C', destDir], { stdio: 'inherit' });
  }
}

export async function packageRelease({
  target = getPlatformKey(),
  outDir = path.join(monorepoRoot, 'dist', 'releases'),
  skipBuild = false,
  skipSmoke = false
}: {
  target?: string;
  outDir?: string;
  skipBuild?: boolean;
  skipSmoke?: boolean;
} = {}): Promise<{
  archivePath: string;
  archiveName: string;
  target: string;
  version: string;
  sha256: string;
}> {
  const version = getRuntimeVersion({ fromDir: monorepoRoot, ignoreEnv: true });
  const platform = target.split('-')[0] || process.platform;
  const ext = getArchiveExtension(platform);
  const archiveName = `scriptdeck-v${version}-${target}.${ext}`;
  const archivePath = path.join(outDir, archiveName);

  if (!skipBuild) {
    console.log('[package-release] Running root TypeScript build & UI bundle (`pnpm run build`)...');
    const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    execFileSync(pnpmCmd, ['run', 'build'], {
      cwd: monorepoRoot,
      stdio: 'inherit',
      shell: process.platform === 'win32'
    });
  }

  const distRoot = path.join(monorepoRoot, 'dist');
  const compiledCoreDir = path.join(distRoot, 'apps', 'core');
  const compiledCliDir = path.join(distRoot, 'apps', 'cli');
  const compiledSharedDir = path.join(distRoot, 'packages', 'shared');
  const compiledScriptsDir = path.join(distRoot, 'scripts');
  const compiledSidecarUiHtml = path.join(distRoot, 'apps', 'antigravity', 'sidecar-ui', 'index.html');
  const compiledMcpAppHtml = path.join(distRoot, 'apps', 'antigravity', 'mcp-app.html');
  const stagedNpmPkg = path.join(distRoot, 'packages', 'scriptdeck-npm', 'package.json');

  if (!fs.existsSync(path.join(compiledCoreDir, 'index.js'))) {
    throw new Error(`Missing compiled core entry at ${path.join(compiledCoreDir, 'index.js')}`);
  }
  if (!fs.existsSync(path.join(compiledCliDir, 'bin', 'scriptdeck.js'))) {
    throw new Error(`Missing compiled CLI entry at ${path.join(compiledCliDir, 'bin', 'scriptdeck.js')}`);
  }
  if (!fs.existsSync(compiledSidecarUiHtml)) {
    throw new Error(`Missing compiled Sidecar Web UI at ${compiledSidecarUiHtml}`);
  }
  if (!fs.existsSync(compiledMcpAppHtml)) {
    throw new Error(`Missing compiled MCP App HTML at ${compiledMcpAppHtml}`);
  }
  if (!fs.existsSync(stagedNpmPkg)) {
    throw new Error(`Missing staged npm wrapper package at ${stagedNpmPkg}`);
  }

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-stage-'));
  const smokeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-smoke-'));

  try {
    console.log(`[package-release] Staging runtime v${version} for ${target}...`);

    fs.writeFileSync(
      path.join(stageDir, 'package.json'),
      JSON.stringify({ name: 'scriptdeck-runtime', version, private: true, type: 'module' }, null, 2) + '\n',
      'utf8'
    );

    const stageNodeModules = path.join(stageDir, 'node_modules');
    fs.mkdirSync(stageNodeModules, { recursive: true });
    copyDirRecursive(compiledSharedDir, path.join(stageNodeModules, '@scriptdeck', 'shared'));
    copyDirRecursive(
      path.join(monorepoRoot, 'packages', 'shared', 'schemas'),
      path.join(stageDir, 'packages', 'shared', 'schemas')
    );

    for (const dep of ['ws', 'yaml', 'node-pty']) {
      copyRuntimePackage(dep, stageNodeModules);
    }
    pruneNodePtyForTarget(path.join(stageNodeModules, 'node-pty'), target);

    copyDirRecursive(compiledCoreDir, path.join(stageDir, 'apps', 'core', 'dist'));
    fs.copyFileSync(
      path.join(monorepoRoot, 'apps', 'core', 'package.json'),
      path.join(stageDir, 'apps', 'core', 'package.json')
    );

    copyDirRecursive(compiledCliDir, path.join(stageDir, 'apps', 'cli', 'dist'));
    fs.copyFileSync(
      path.join(monorepoRoot, 'apps', 'cli', 'package.json'),
      path.join(stageDir, 'apps', 'cli', 'package.json')
    );

    stageAntigravityPluginFiles(
      path.join(monorepoRoot, 'apps', 'antigravity'),
      path.join(stageDir, 'apps', 'antigravity'),
      { sidecarUiHtmlPath: compiledSidecarUiHtml, mcpAppHtmlPath: compiledMcpAppHtml }
    );

    fs.mkdirSync(path.join(stageDir, 'scripts'), { recursive: true });
    fs.copyFileSync(path.join(compiledScriptsDir, 'setup-agent.js'), path.join(stageDir, 'scripts', 'setup-agent.js'));
    fs.copyFileSync(path.join(compiledScriptsDir, 'uninstall-plugin.js'), path.join(stageDir, 'scripts', 'uninstall-plugin.js'));

    fs.writeFileSync(
      path.join(stageDir, 'runtime-manifest.json'),
      JSON.stringify({
        version,
        target,
        builtAt: new Date().toISOString()
      }, null, 2) + '\n',
      'utf8'
    );

    console.log(`[package-release] Creating archive ${archivePath}...`);
    createArchive(stageDir, archivePath, ext);

    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(archivePath)).digest('hex').toLowerCase();
    fs.writeFileSync(`${archivePath}.sha256`, `${sha256}  ${archiveName}\n`, 'utf8');
    console.log(`[package-release] Packed ${archiveName} (sha256: ${sha256})`);

    if (!skipSmoke) {
      console.log('[package-release] Running out-of-repo Node smoke check on extracted archive...');
      extractArchive(archivePath, smokeDir, ext);
      const cliEntry = path.join(smokeDir, 'apps', 'cli', 'dist', 'bin', 'scriptdeck.js');
      const cliOut = execFileSync(process.execPath, [cliEntry, '--version'], {
        cwd: smokeDir,
        encoding: 'utf8'
      }).trim();
      if (!cliOut.includes(version)) {
        throw new Error(`Smoke check failed: expected version '${version}' in '${cliOut}'`);
      }

      const setupEntry = path.join(smokeDir, 'scripts', 'setup-agent.js').replace(/\\/g, '/');
      const uninstallEntry = path.join(smokeDir, 'scripts', 'uninstall-plugin.js').replace(/\\/g, '/');
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `await import('file://${setupEntry}'); await import('file://${uninstallEntry}');`
        ],
        { cwd: smokeDir, encoding: 'utf8' }
      );

      const smokeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'scriptdeck-smoke-home-'));
      try {
        const smokeEnv = {
          ...process.env,
          HOME: smokeHome,
          USERPROFILE: smokeHome,
          APPDATA: smokeHome,
          SCRIPTDECK_HOME: path.join(smokeHome, '.scriptdeck'),
          NODE_ENV: 'test'
        };
        execFileSync(
          process.execPath,
          [cliEntry, 'setup', '--yes', '--no-global-rule', '--no-default-allowed'],
          { cwd: smokeDir, env: smokeEnv, encoding: 'utf8' }
        );
        const uninstallOut = execFileSync(
          process.execPath,
          [cliEntry, '--port', '1', 'uninstall', '--purge', '--json'],
          { cwd: smokeDir, env: smokeEnv, encoding: 'utf8' }
        );
        const parsedUninstall = JSON.parse(uninstallOut) as { ok?: boolean };
        if (!parsedUninstall.ok) {
          throw new Error(`Smoke check failed: CLI uninstall returned non-ok payload: ${uninstallOut}`);
        }
      } finally {
        try { fs.rmSync(smokeHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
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
    console.error('❌ package-release failed:', (err as Error).message);
    process.exit(1);
  });
}
