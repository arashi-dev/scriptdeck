import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsyncRaw = promisify(execFile);
const execFileAsync = (file: string, args: string[]) => execFileAsyncRaw(file, args, { windowsHide: true });

export const DEFAULT_MANIFEST_URL = 'https://github.com/arashi-dev/scriptdeck/releases/latest/download/latest.json';

export interface BootstrapOptions {
  env?: Record<string, string | undefined> | undefined;
  scriptdeckHome?: string | undefined;
  homeDir?: string | undefined;
  nodeVersion?: string | undefined;
  manifestUrl?: string | undefined;
  fetchImpl?: typeof globalThis.fetch | undefined;
  platform?: string | undefined;
  arch?: string | undefined;
  nodePath?: string | undefined;
  log?: ((...args: unknown[]) => void) | undefined;
  setupArgs?: string[] | undefined;
  execFileFn?: ((file: string, args: string[]) => Promise<unknown>) | undefined;
  runSetupFn?: ((info: { setupScript: string; targetDir: string; version: string; setupArgs: string[] }) => Promise<void>) | undefined;
  delegateFn?: ((info: { launchCli: string; argv: string[] }) => Promise<unknown>) | undefined;
}

export interface ReleaseAssetInfo {
  url: string;
  sha256: string;
}

export interface ReleaseManifest {
  version: string;
  platforms?: Record<string, ReleaseAssetInfo> | undefined;
}

export interface SelectedAsset {
  platformKey: string;
  url: string;
  sha256: string;
  ext: 'zip' | 'tar.gz';
}

export function assertSupportedNodeVersion(nodeVersion: string = process.versions.node): number {
  const major = Number(String(nodeVersion || '0').split('.')[0]);
  if (!Number.isFinite(major) || major < 18) {
    throw new Error(`Node.js >= 18 is required (detected v${nodeVersion}). Install Node.js 18+ and retry.`);
  }
  return major;
}

export function getScriptDeckHome(options: BootstrapOptions = {}): string {
  const env = options.env || process.env;
  if (options.scriptdeckHome) return path.resolve(options.scriptdeckHome);
  if (env.SCRIPTDECK_HOME && env.SCRIPTDECK_HOME.trim()) return path.resolve(env.SCRIPTDECK_HOME.trim());
  return path.join(options.homeDir || os.homedir(), '.scriptdeck');
}

export function selectPlatformAsset(
  manifest: ReleaseManifest,
  platform: string = process.platform,
  arch: string = process.arch
): SelectedAsset {
  const platforms = manifest?.platforms;
  if (!platforms || typeof platforms !== 'object') {
    throw new Error('Release manifest is missing platforms metadata.');
  }
  const key = `${platform}-${arch}`;
  let asset = platforms[key];
  if (!asset && platform === 'win32' && arch === 'arm64' && platforms['win32-x64']) {
    asset = platforms['win32-x64'];
  }
  if (!asset || !asset.url || !asset.sha256) {
    throw new Error(`No ScriptDeck release archive available for '${key}'.`);
  }
  return {
    platformKey: key,
    url: asset.url,
    sha256: String(asset.sha256).trim().toLowerCase(),
    ext: asset.url.toLowerCase().endsWith('.zip') ? 'zip' : 'tar.gz'
  };
}

export function verifySha256(filePath: string, expectedHex: string): string {
  const expected = String(expectedHex || '').trim().toLowerCase();
  const actual = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').toLowerCase();
  if (actual !== expected) {
    throw new Error(`SHA-256 verification failed! Expected ${expected}, got ${actual}`);
  }
  return actual;
}

async function downloadToFile(
  url: string,
  destPath: string,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch
): Promise<void> {
  const dir = path.dirname(destPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const init: RequestInit = {};
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    init.signal = AbortSignal.timeout(120000);
  }
  const res = await fetchImpl(url, init);
  if (!res || !res.ok) {
    throw new Error(`Download failed (${res?.status || 'network error'}): ${url}`);
  }
  fs.writeFileSync(destPath, Buffer.from(await res.arrayBuffer()));
}

async function extractArchive(
  archivePath: string,
  destDir: string,
  platform: string = process.platform,
  execFn: (file: string, args: string[]) => Promise<unknown> = execFileAsync
): Promise<void> {
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
  const isZip = archivePath.toLowerCase().endsWith('.zip');
  if (!isZip) {
    await execFn('tar', ['-xzf', archivePath, '-C', destDir]);
    return;
  }
  try {
    await execFn('tar', ['-xf', archivePath, '-C', destDir]);
  } catch {
    if (platform === 'win32') {
      const escapedSrc = archivePath.replace(/'/g, "''");
      const escapedDest = destDir.replace(/'/g, "''");
      await execFn('powershell', [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        `Expand-Archive -LiteralPath '${escapedSrc}' -DestinationPath '${escapedDest}' -Force`
      ]);
      return;
    }
    await execFn('unzip', ['-oq', archivePath, '-d', destDir]);
  }
}

export async function installFromManifest(options: BootstrapOptions = {}): Promise<{
  ok: true;
  version: string;
  targetDir: string;
  scriptdeckHome: string;
}> {
  assertSupportedNodeVersion(options.nodeVersion || process.versions.node);

  const env = options.env || process.env;
  const manifestUrl = options.manifestUrl || env.SCRIPTDECK_MANIFEST_URL || DEFAULT_MANIFEST_URL;
  const homeDir = options.homeDir || os.homedir();
  const scriptdeckHome = getScriptDeckHome({ ...options, homeDir, env });
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const nodePath = options.nodePath || process.execPath;
  const log = options.log || ((...args: unknown[]) => console.log(...args));

  log(`[scriptdeck] Checking latest release metadata...`);
  const res = await fetchImpl(manifestUrl, {
    headers: { Accept: 'application/json' },
    ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? { signal: AbortSignal.timeout(10000) }
      : {})
  });
  if (!res || !res.ok) {
    throw new Error(`Failed to fetch manifest (${res?.status || 'network error'}) from ${manifestUrl}`);
  }

  const manifest = (await res.json()) as ReleaseManifest;
  if (!manifest || !manifest.version) {
    throw new Error('Invalid release manifest: missing version');
  }

  const version = String(manifest.version).trim().replace(/^v/i, '');
  const asset = selectPlatformAsset(manifest, platform, arch);

  const tmpDir = path.join(scriptdeckHome, 'tmp');
  const versionsDir = path.join(scriptdeckHome, 'versions');
  const stagingDir = path.join(versionsDir, `.staging-${version}-${process.pid}`);
  const targetDir = path.join(versionsDir, version);
  const archivePath = path.join(tmpDir, `scriptdeck-${version}-${asset.platformKey}.${asset.ext}`);

  try {
    log(`[scriptdeck] Downloading v${version} (${asset.platformKey})...`);
    await downloadToFile(asset.url, archivePath, fetchImpl);
    verifySha256(archivePath, asset.sha256);
    log(`[scriptdeck] Verified v${version} archive (SHA-256).`);

    await extractArchive(archivePath, stagingDir, platform, options.execFileFn || execFileAsync);

    const runtimeManifestPath = path.join(stagingDir, 'runtime-manifest.json');
    if (!fs.existsSync(runtimeManifestPath)) {
      fs.writeFileSync(runtimeManifestPath, JSON.stringify({
        version,
        installedAt: new Date().toISOString()
      }, null, 2), 'utf8');
    }

    if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
    fs.renameSync(stagingDir, targetDir);

    const setupScript = path.join(targetDir, 'scripts', 'setup-agent.js');
    if (!fs.existsSync(setupScript)) {
      throw new Error(`Staged setup script missing at ${setupScript}`);
    }

    if (typeof options.runSetupFn === 'function') {
      await options.runSetupFn({ setupScript, targetDir, version, setupArgs: options.setupArgs || [] });
    } else {
      const child = spawnSync(nodePath, [setupScript, ...(options.setupArgs || [])], {
        stdio: 'inherit',
        env: {
          ...process.env,
          ...options.env,
          SCRIPTDECK_HOME: scriptdeckHome,
          SCRIPTDECK_INSTALL_MODE: 'staged',
          SCRIPTDECK_INSTALLER_SOURCE: 'npm'
        }
      });
      if (child.status !== 0) {
        throw new Error(`Setup exited with code ${child.status}`);
      }
    }

    return { ok: true, version, targetDir, scriptdeckHome };
  } finally {
    try { if (fs.existsSync(archivePath)) fs.unlinkSync(archivePath); } catch {}
    try { if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
  }
}

export async function runBootstrap(argv: string[] = [], options: BootstrapOptions = {}): Promise<unknown> {
  assertSupportedNodeVersion(options.nodeVersion || process.versions.node);

  const scriptdeckHome = getScriptDeckHome(options);
  const launchCli = path.join(scriptdeckHome, 'launch-cli.mjs');
  const currentJson = path.join(scriptdeckHome, 'current.json');
  const isInstalled = fs.existsSync(launchCli) && fs.existsSync(currentJson);

  const first = argv[0];

  // Setup / install mode (or bare `npx scriptdeck` when not yet installed)
  if (first === 'setup' || first === 'install' || (!first && !isInstalled)) {
    const forwarded = (first === 'setup' || first === 'install') ? argv.slice(1) : argv;
    return await installFromManifest({ ...options, setupArgs: forwarded });
  }

  // `npx scriptdeck update` when not installed yet -> perform fresh install
  if ((first === 'update' || first === 'upgrade') && !isInstalled) {
    return await installFromManifest({ ...options, setupArgs: argv.slice(1) });
  }

  // `npx scriptdeck uninstall` when nothing installed
  if (first === 'uninstall' && !isInstalled) {
    if (fs.existsSync(scriptdeckHome)) {
      fs.rmSync(scriptdeckHome, { recursive: true, force: true });
    }
    return { ok: true, uninstalled: true };
  }

  if (!isInstalled) {
    throw new Error('ScriptDeck is not installed yet. Run `npx -y scriptdeck setup` first.');
  }

  // Forward directly to installed staged CLI
  if (typeof options.delegateFn === 'function') {
    return await options.delegateFn({ launchCli, argv });
  }

  const child = spawnSync(options.nodePath || process.execPath, [launchCli, ...argv], {
    stdio: 'inherit',
    env: { ...process.env, ...options.env, SCRIPTDECK_HOME: scriptdeckHome }
  });
  process.exit(child.status ?? 0);
}
