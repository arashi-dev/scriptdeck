import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import {
  RELEASE_MANIFEST_URL,
  compareSemver,
  getArchiveExtension,
  getInstallMode,
  getPlatformKey,
  getRuntimeVersion,
  getScriptDeckHome,
  pruneStagedVersions,
  writeCurrentManifest,
  writeFileAtomic,
  ensureStagedLaunchers,
  syncGlobalConfigOnUpdate,
  type ConfigOptions,
  type SharedPathOptions
} from '@scriptdeck/shared';

const execFileAsyncRaw = promisify(execFile);
const execFileAsync = (file: string, args: string[]) => execFileAsyncRaw(file, args, { windowsHide: true });

export const UPDATE_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export interface PlatformArchiveAsset {
  url: string;
  sha256: string;
}

export interface ReleaseManifest {
  version: string;
  notesUrl?: string | null | undefined;
  publishedAt?: string | null | undefined;
  platforms?: Record<string, PlatformArchiveAsset> | undefined;
  [key: string]: unknown;
}

export interface UpdateCachePayload {
  checkedAt?: number | undefined;
  latestVersion?: string | undefined;
  notesUrl?: string | null | undefined;
  publishedAt?: string | null | undefined;
  manifest?: ReleaseManifest | null | undefined;
}

export interface UpdateCheckStatus {
  currentVersion: string;
  installMode: 'staged' | 'dev';
  latestVersion: string | null;
  updateAvailable: boolean;
  checkedAt: number | null;
  cacheFresh: boolean;
  notesUrl: string | null;
  publishedAt: string | null;
  manifest: ReleaseManifest | null;
  fromCache?: boolean | undefined;
  error?: string | null | undefined;
}

export interface SelectedPlatformAsset {
  platformKey: string;
  url: string;
  sha256: string;
  ext: 'zip' | 'tar.gz';
}

export interface SyncReport {
  ok: boolean;
  dryRun: boolean;
  steps: string[];
  rulesResults: unknown[];
  rulesChanges: unknown[];
  configMigrated: boolean;
  schemaUpdated: boolean;
  newlyDetectedClients: unknown[];
  warnings: string[];
  errors: string[];
  hasImpactfulChanges: boolean;
}

export interface UpdaterOptions extends SharedPathOptions, ConfigOptions {
  manifestUrl?: string | undefined;
  ttlMs?: number | undefined;
  nowFn?: (() => number) | undefined;
  refresh?: boolean | undefined;
  force?: boolean | undefined;
  fetchImpl?: typeof fetch | ((url: string, init?: RequestInit) => Promise<Response>) | undefined;
  timeoutMs?: number | undefined;
  execFileFn?: ((file: string, args: string[]) => Promise<unknown>) | undefined;
  platform?: string | undefined;
  arch?: string | undefined;
  appDataDir?: string | undefined;
  updateCurrentManifest?: boolean | undefined;
  silent?: boolean | undefined;
  allowDevOverride?: boolean | undefined;
  manifest?: ReleaseManifest | undefined;
  viaDaemon?: boolean | undefined;
  daemonRunning?: boolean | undefined;
  daemonPort?: number | null | undefined;
  daemonPid?: number | null | undefined;
  restartDaemon?: boolean | undefined;
  spawnFn?: typeof spawn | ((command: string, args: string[], options: Record<string, unknown>) => Partial<ChildProcess>) | undefined;
  swapDelayMs?: number | undefined;
}

export interface PreparedUpdateSuccess {
  ok: true;
  alreadyUpToDate: false;
  prepared: true;
  currentVersion: string;
  targetVersion: string;
  stagingDir: string;
  targetDir: string;
  installMode: 'staged' | 'dev';
  sameVersionRepair: boolean;
  notesUrl: string | null;
  syncPlan: SyncReport;
}

export interface UpToDateResult {
  ok: true;
  alreadyUpToDate: true;
  currentVersion: string;
  latestVersion: string;
  installMode: 'staged' | 'dev';
}

export interface DevModeRejectedResult {
  ok: false;
  code: 'DEV_MODE';
  installMode: 'staged' | 'dev';
  message: string;
}

export type PrepareUpdateResult =
  | PreparedUpdateSuccess
  | UpToDateResult
  | DevModeRejectedResult;

export interface CommitUpdateResult {
  ok: boolean;
  alreadyUpToDate: boolean;
  code?: string | undefined;
  currentVersion?: string | undefined;
  targetVersion?: string | undefined;
  latestVersion?: string | undefined;
  targetDir?: string | undefined;
  installMode: 'staged' | 'dev';
  notesUrl?: string | null | undefined;
  restarting?: boolean | undefined;
  swapperPath?: string | undefined;
  keptVersions?: string[] | undefined;
  removedVersions?: string[] | undefined;
  syncReport?: SyncReport | undefined;
  warnings?: string[] | undefined;
  errors?: string[] | undefined;
  message?: string | undefined;
}

export function getUpdateCachePath(options: SharedPathOptions = {}): string {
  return path.join(getScriptDeckHome(options), 'state', 'update-check.json');
}

export function getManifestUrl(options: UpdaterOptions = {}): string {
  const env = options.env || process.env;
  return options.manifestUrl || env.SCRIPTDECK_MANIFEST_URL || RELEASE_MANIFEST_URL;
}

function readJsonSafe<T = Record<string, unknown>>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

/**
 * Reads the cached update check status synchronously without any network calls.
 */
export function getCachedUpdateStatus(options: UpdaterOptions = {}): UpdateCheckStatus {
  const currentVersion = getRuntimeVersion(options);
  const installMode = getInstallMode(options);
  const cachePath = getUpdateCachePath(options);
  const cache = readJsonSafe<UpdateCachePayload>(cachePath);
  const ttlMs = options.ttlMs ?? UPDATE_CACHE_TTL_MS;
  const now = (options.nowFn || Date.now)();

  if (!cache || typeof cache.latestVersion !== 'string') {
    return {
      currentVersion,
      installMode,
      latestVersion: null,
      updateAvailable: false,
      checkedAt: null,
      cacheFresh: false,
      notesUrl: null,
      publishedAt: null,
      manifest: null
    };
  }

  const cleanLatest = cache.latestVersion.trim().replace(/^v/i, '');
  const updateAvailable = compareSemver(cleanLatest, currentVersion) > 0;
  const cacheFresh = typeof cache.checkedAt === 'number' && (now - cache.checkedAt) < ttlMs;

  return {
    currentVersion,
    installMode,
    latestVersion: cleanLatest,
    updateAvailable,
    checkedAt: cache.checkedAt || null,
    cacheFresh,
    notesUrl: cache.notesUrl || null,
    publishedAt: cache.publishedAt || null,
    manifest: cache.manifest || null
  };
}

/**
 * Checks for updates against the static GitHub Releases CDN `latest.json`,
 * caching results for `ttlMs` (default 6 hours) and failing safe when offline.
 */
export async function checkForUpdates(options: UpdaterOptions = {}): Promise<UpdateCheckStatus> {
  const now = (options.nowFn || Date.now)();
  const ttlMs = options.ttlMs ?? UPDATE_CACHE_TTL_MS;
  const cached = getCachedUpdateStatus({ ...options, ttlMs, nowFn: () => now });

  if (!options.refresh && !options.force && cached.cacheFresh && cached.latestVersion) {
    return {
      ...cached,
      fromCache: true,
      error: null
    };
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const manifestUrl = getManifestUrl(options);

  try {
    const reqInit: RequestInit = {
      headers: { Accept: 'application/json' }
    };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      reqInit.signal = AbortSignal.timeout(options.timeoutMs ?? 5000);
    }
    const res = await fetchImpl(manifestUrl, reqInit);

    if (!res || !res.ok) {
      throw new Error(`HTTP ${res?.status || 'error'} fetching update manifest`);
    }

    const manifest = (await res.json()) as ReleaseManifest | null;
    if (!manifest || typeof manifest.version !== 'string' || !manifest.version.trim()) {
      throw new Error('Invalid update manifest: missing version field');
    }

    const latestVersion = manifest.version.trim().replace(/^v/i, '');
    const cachePayload: UpdateCachePayload = {
      checkedAt: now,
      latestVersion,
      notesUrl: manifest.notesUrl || null,
      publishedAt: manifest.publishedAt || null,
      manifest
    };

    try {
      writeFileAtomic(getUpdateCachePath(options), JSON.stringify(cachePayload, null, 2));
    } catch {}

    return {
      currentVersion: cached.currentVersion,
      installMode: cached.installMode,
      latestVersion,
      updateAvailable: compareSemver(latestVersion, cached.currentVersion) > 0,
      checkedAt: now,
      cacheFresh: true,
      fromCache: false,
      notesUrl: manifest.notesUrl || null,
      publishedAt: manifest.publishedAt || null,
      manifest,
      error: null
    };
  } catch (err) {
    return {
      ...cached,
      fromCache: Boolean(cached.latestVersion),
      error: (err as Error).message
    };
  }
}

/**
 * Selects the matching platform artifact entry from `latest.json`.
 */
export function selectPlatformAsset(
  manifest: ReleaseManifest | null | undefined,
  platform: string = process.platform,
  arch: string = process.arch
): SelectedPlatformAsset {
  const platforms = manifest?.platforms;
  if (!platforms || typeof platforms !== 'object') {
    throw new Error('Release manifest does not define platform archives');
  }

  const key = getPlatformKey(platform, arch);
  let asset = platforms[key];

  // Windows ARM64 can execute win32-x64 cleanly if dedicated arm64 archive is absent
  if (!asset && platform === 'win32' && arch === 'arm64' && platforms['win32-x64']) {
    asset = platforms['win32-x64'];
  }

  if (!asset || !asset.url || !asset.sha256) {
    throw new Error(`No release archive available for platform '${key}'`);
  }

  return {
    platformKey: key,
    url: asset.url,
    sha256: String(asset.sha256).trim().toLowerCase(),
    ext: asset.url.toLowerCase().endsWith('.zip') ? 'zip' : getArchiveExtension(platform)
  };
}

/**
 * Computes and validates SHA-256 hex digest of a downloaded archive.
 */
export function verifyFileSha256(filePath: string, expectedSha256: string): string {
  const expected = String(expectedSha256 || '').trim().toLowerCase();
  if (!expected) {
    throw new Error('Missing expected SHA-256 digest');
  }
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  const actual = hash.digest('hex').toLowerCase();
  if (actual !== expected) {
    throw new Error(`SHA-256 verification failed: expected ${expected}, got ${actual}`);
  }
  return actual;
}

/**
 * Extracts a `.tar.gz` or `.zip` archive into `destDir`.
 */
export async function extractArchive(
  archivePath: string,
  destDir: string,
  options: UpdaterOptions = {}
): Promise<void> {
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  const execFn = options.execFileFn || execFileAsync;
  const isZip = archivePath.toLowerCase().endsWith('.zip');
  const platform = options.platform || process.platform;

  if (!isZip) {
    await execFn('tar', ['-xzf', archivePath, '-C', destDir]);
    return;
  }

  try {
    await execFn('tar', ['-xf', archivePath, '-C', destDir]);
  } catch (tarErr) {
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
    try {
      await execFn('unzip', ['-oq', archivePath, '-d', destDir]);
      return;
    } catch {
      throw tarErr;
    }
  }
}

async function downloadToFile(
  url: string,
  destPath: string,
  fetchImpl: NonNullable<UpdaterOptions['fetchImpl']> = globalThis.fetch
): Promise<string> {
  const dir = path.dirname(destPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  if (url.startsWith('file://')) {
    const localSrc = path.resolve(
      decodeURIComponent(url.replace(/^file:\/\/\/?/, process.platform === 'win32' ? '' : '/'))
    );
    fs.copyFileSync(localSrc, destPath);
    return destPath;
  }

  const reqInit: RequestInit = {};
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    reqInit.signal = AbortSignal.timeout(120000);
  }
  const res = await fetchImpl(url, reqInit);
  if (!res || !res.ok) {
    throw new Error(`Failed to download update archive (${res?.status || 'network error'}): ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPath, buf);
  return destPath;
}

async function refreshPluginAndIntegrations(
  stagedVersionDir: string,
  targetVersion: string,
  options: UpdaterOptions = {}
): Promise<SyncReport> {
  const setupScriptPath = path.join(stagedVersionDir, 'scripts', 'setup-agent.js');
  if (fs.existsSync(setupScriptPath)) {
    const mod = (await import(`${pathToFileURL(setupScriptPath).href}?t=${Date.now()}`)) as {
      syncStagedIntegrations?: (opts: Record<string, unknown>) => Promise<SyncReport | null>;
    };
    if (typeof mod.syncStagedIntegrations === 'function') {
      const report = await mod.syncStagedIntegrations({
        stagedRoot: stagedVersionDir,
        scriptdeckHome: getScriptDeckHome(options),
        homeDir: options.homeDir || os.homedir(),
        appDataDir: options.appDataDir,
        configPath: options.configPath,
        platform: options.platform,
        nodePath: options.nodePath || process.execPath,
        version: targetVersion,
        dryRun: Boolean(options.dryRun),
        updateCurrentManifest: options.updateCurrentManifest,
        silent: options.silent ?? true
      });
      return report || {
        ok: true,
        dryRun: Boolean(options.dryRun),
        steps: [],
        rulesResults: [],
        rulesChanges: [],
        configMigrated: false,
        schemaUpdated: false,
        newlyDetectedClients: [],
        warnings: [],
        errors: [],
        hasImpactfulChanges: false
      };
    }
  }

  const stagedSchema = path.join(stagedVersionDir, 'packages', 'shared', 'schemas', 'config.schema.json');
  const syncOpts: ConfigOptions = {
    ...options,
    version: targetVersion,
    fromDir: stagedVersionDir,
    dryRun: Boolean(options.dryRun)
  };
  if (fs.existsSync(stagedSchema)) {
    syncOpts.schemaPath = stagedSchema;
  }
  const cfgRes = syncGlobalConfigOnUpdate(syncOpts);
  const configMigrated = Boolean(cfgRes?.migrated);
  const schemaUpdated = Boolean(cfgRes?.schemaUpdated);

  // Fallback minimal plugin copy when setup helper is absent in minimal test fixtures
  const homeDir = options.homeDir || os.homedir();
  const srcPluginDir = path.join(stagedVersionDir, 'apps', 'antigravity');
  const steps: string[] = [];
  if (schemaUpdated || cfgRes?.updated) steps.push('config_schema');
  if (!options.dryRun && fs.existsSync(srcPluginDir)) {
    const destPluginDir = path.join(homeDir, '.gemini', 'config', 'plugins', 'scriptdeck');
    if (fs.existsSync(destPluginDir)) {
      fs.rmSync(destPluginDir, { recursive: true, force: true });
    }
    fs.cpSync(srcPluginDir, destPluginDir, { recursive: true });
    steps.push('antigravity_plugin');
  }

  return {
    ok: true,
    dryRun: Boolean(options.dryRun),
    steps,
    rulesResults: [],
    rulesChanges: [],
    configMigrated,
    schemaUpdated,
    newlyDetectedClients: [],
    warnings: [],
    errors: [],
    hasImpactfulChanges: configMigrated
  };
}

function updateCachedLatestVersion(targetVersion: string, options: UpdaterOptions = {}): void {
  const cachePath = getUpdateCachePath(options);
  const existingCache = readJsonSafe<UpdateCachePayload>(cachePath);
  if (!existingCache) return;
  try {
    writeFileAtomic(
      cachePath,
      JSON.stringify(
        {
          ...existingCache,
          checkedAt: Date.now(),
          latestVersion: targetVersion
        },
        null,
        2
      )
    );
  } catch {}
}

/**
 * Phase 1 of two-phase self-update: downloads, verifies, and stages into an isolated
 * `.staging-*` directory and computes a dry-run integration sync plan without altering live state.
 */
export async function prepareUpdate(options: UpdaterOptions = {}): Promise<PrepareUpdateResult> {
  const installMode = getInstallMode(options);
  if (installMode !== 'staged' && !options.allowDevOverride) {
    return {
      ok: false,
      code: 'DEV_MODE',
      installMode,
      message: 'Self-update is disabled in dev checkout mode. Pull changes with git and run `pnpm install && pnpm run build`.'
    };
  }

  const currentVersion = getRuntimeVersion(options);
  const check = options.manifest
    ? {
        currentVersion,
        installMode,
        latestVersion: String(options.manifest.version).trim().replace(/^v/i, ''),
        manifest: options.manifest,
        error: null
      }
    : await checkForUpdates({ ...options, refresh: true });

  if (!check.manifest || !check.latestVersion) {
    throw new Error(check.error || 'Could not retrieve latest release manifest');
  }

  const targetVersion = check.latestVersion;
  if (!options.force && compareSemver(targetVersion, currentVersion) <= 0) {
    return {
      ok: true,
      alreadyUpToDate: true,
      currentVersion,
      latestVersion: targetVersion,
      installMode
    };
  }

  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const asset = selectPlatformAsset(check.manifest, platform, arch);
  const home = getScriptDeckHome(options);
  const tmpDir = path.join(home, 'tmp');
  const versionsDir = path.join(home, 'versions');
  if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
  if (!fs.existsSync(versionsDir)) fs.mkdirSync(versionsDir, { recursive: true });

  const archivePath = path.join(tmpDir, `scriptdeck-${targetVersion}-${asset.platformKey}.${asset.ext}`);
  const stagingDir = path.join(versionsDir, `.staging-${targetVersion}-${process.pid}-${Date.now()}`);
  const targetDir = path.join(versionsDir, targetVersion);

  try {
    await downloadToFile(asset.url, archivePath, options.fetchImpl || globalThis.fetch);
    verifyFileSha256(archivePath, asset.sha256);
    await extractArchive(archivePath, stagingDir, options);

    const manifestPath = path.join(stagingDir, 'runtime-manifest.json');
    if (!fs.existsSync(manifestPath)) {
      writeFileAtomic(
        manifestPath,
        JSON.stringify(
          {
            version: targetVersion,
            installedAt: new Date().toISOString()
          },
          null,
          2
        )
      );
    }

    const syncPlan = await refreshPluginAndIntegrations(stagingDir, targetVersion, {
      ...options,
      dryRun: true
    });

    return {
      ok: true,
      alreadyUpToDate: false,
      prepared: true,
      currentVersion,
      targetVersion,
      stagingDir,
      targetDir,
      installMode,
      sameVersionRepair: compareSemver(targetVersion, currentVersion) === 0,
      notesUrl: check.manifest.notesUrl || null,
      syncPlan
    };
  } catch (err) {
    try {
      if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
    } catch {}
    throw err;
  } finally {
    try {
      if (fs.existsSync(archivePath)) fs.unlinkSync(archivePath);
    } catch {}
  }
}

/**
 * Cleans up an unused prepared staging directory when an update is declined or aborted.
 */
export function cancelPreparedUpdate(
  prepared: { stagingDir?: string | undefined } | null | undefined
): { ok: true; cancelled: true } {
  if (prepared?.stagingDir && fs.existsSync(prepared.stagingDir)) {
    try {
      fs.rmSync(prepared.stagingDir, { recursive: true, force: true });
    } catch {}
  }
  return { ok: true, cancelled: true };
}

/**
 * Phase 2 of two-phase self-update: finalizes the staged version directory, runs live integration sync,
 * and swaps/restarts the daemon cleanly (deferring same-version directory swap when daemon holds locks).
 */
export async function commitPreparedUpdate(
  prepared: PrepareUpdateResult | null | undefined,
  options: UpdaterOptions = {}
): Promise<CommitUpdateResult | PrepareUpdateResult | null | undefined> {
  if (!prepared || !prepared.ok || prepared.alreadyUpToDate) {
    return prepared;
  }

  const home = getScriptDeckHome(options);
  const { currentVersion, targetVersion, stagingDir, targetDir, installMode, notesUrl } = prepared;
  const shouldUseDetachedSwapper = Boolean(options.viaDaemon || options.daemonRunning);
  const deferSwapToSwapper = Boolean(shouldUseDetachedSwapper && prepared.sameVersionRepair);

  let syncRoot = targetDir;
  try {
    if (deferSwapToSwapper) {
      syncRoot = stagingDir;
    } else {
      if (fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
      }
      fs.renameSync(stagingDir, targetDir);
      syncRoot = targetDir;
    }

    ensureStagedLaunchers({ ...options, scriptdeckHome: home });
    const syncReport = await refreshPluginAndIntegrations(syncRoot, targetVersion, {
      ...options,
      dryRun: false,
      updateCurrentManifest: !deferSwapToSwapper
    });

    updateCachedLatestVersion(targetVersion, options);

    const warnings = [...(syncReport?.warnings || [])];
    const errors = [...(syncReport?.errors || [])];
    const ok = errors.length === 0;

    if (shouldUseDetachedSwapper) {
      const swapInfo = spawnDetachedSwapper({
        targetVersion,
        daemonPort: options.daemonPort || null,
        daemonPid: options.daemonPid || null,
        restartDaemon: options.restartDaemon !== false,
        stagingDir: deferSwapToSwapper ? stagingDir : null,
        targetDir: deferSwapToSwapper ? targetDir : null,
        scriptdeckHome: home,
        homeDir: options.homeDir || os.homedir(),
        nodePath: options.nodePath || process.execPath,
        spawnFn: options.spawnFn || spawn,
        delayMs: options.swapDelayMs ?? 200
      });

      const res: CommitUpdateResult = {
        ok,
        alreadyUpToDate: false,
        currentVersion,
        targetVersion,
        targetDir,
        installMode,
        notesUrl,
        restarting: options.restartDaemon !== false,
        swapperPath: swapInfo.swapperPath,
        syncReport,
        warnings,
        errors
      };
      if (!ok) {
        res.message = errors.join('; ');
      }
      return res;
    }

    writeCurrentManifest(targetVersion, { scriptdeckHome: home, homeDir: options.homeDir });
    const pruned = pruneStagedVersions(targetVersion, {
      scriptdeckHome: home,
      homeDir: options.homeDir,
      keepRollbackCount: options.keepRollbackCount ?? 1
    });

    const res: CommitUpdateResult = {
      ok,
      alreadyUpToDate: false,
      currentVersion,
      targetVersion,
      targetDir,
      installMode,
      notesUrl,
      restarting: false,
      keptVersions: pruned.kept,
      removedVersions: pruned.removed,
      syncReport,
      warnings,
      errors
    };
    if (!ok) {
      res.message = errors.join('; ');
    }
    return res;
  } catch (err) {
    cancelPreparedUpdate({ stagingDir });
    throw err;
  }
}

/**
 * Downloads, verifies, and stages a new ScriptDeck version into `~/.scriptdeck/versions/<ver>/`
 * without altering the running version directory.
 */
export async function stageUpdateVersion(
  options: UpdaterOptions = {}
): Promise<CommitUpdateResult | PrepareUpdateResult> {
  const prepared = await prepareUpdate(options);
  if (!prepared.ok || prepared.alreadyUpToDate) {
    return prepared;
  }

  const { stagingDir, targetDir, currentVersion, targetVersion, installMode, notesUrl } = prepared;
  const home = getScriptDeckHome(options);

  try {
    if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
    fs.renameSync(stagingDir, targetDir);

    ensureStagedLaunchers({ ...options, scriptdeckHome: home });
    const syncReport = await refreshPluginAndIntegrations(targetDir, targetVersion, {
      ...options,
      dryRun: false
    });

    const warnings = syncReport?.warnings || [];
    const errors = syncReport?.errors || [];
    const res: CommitUpdateResult = {
      ok: errors.length === 0,
      alreadyUpToDate: false,
      currentVersion,
      targetVersion,
      targetDir,
      installMode,
      notesUrl,
      syncReport,
      warnings,
      errors
    };
    if (errors.length > 0) {
      res.message = errors.join('; ');
    }
    return res;
  } finally {
    cancelPreparedUpdate({ stagingDir });
  }
}

export interface SpawnDetachedSwapperOptions {
  targetVersion: string;
  daemonPort?: number | null | undefined;
  daemonPid?: number | null | undefined;
  restartDaemon?: boolean | undefined;
  stagingDir?: string | null | undefined;
  targetDir?: string | null | undefined;
  scriptdeckHome?: string | null | undefined;
  homeDir?: string | undefined;
  nodePath?: string | undefined;
  spawnFn?: typeof spawn | ((command: string, args: string[], options: Record<string, unknown>) => Partial<ChildProcess>) | undefined;
  delayMs?: number | undefined;
}

/**
 * Spawns a detached Node worker that stops the old daemon cleanly (releasing Windows
 * `node-pty` file locks), swaps any deferred same-version staging dir, prunes old versions,
 * and restarts the sidecar/daemon on `newVersion`.
 */
export function spawnDetachedSwapper({
  targetVersion,
  daemonPort = null,
  daemonPid = null,
  restartDaemon = true,
  stagingDir = null,
  targetDir = null,
  scriptdeckHome = null,
  homeDir = os.homedir(),
  nodePath = process.execPath,
  spawnFn = spawn,
  delayMs = 200
}: SpawnDetachedSwapperOptions): { swapperPath: string; targetVersion: string } {
  const home = getScriptDeckHome({ scriptdeckHome: scriptdeckHome ?? undefined, homeDir });
  const tmpDir = path.join(home, 'tmp');
  if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

  // Flip current.json immediately BEFORE stopping the old daemon so Antigravity's
  // restart_policy: 'always' supervisor boots the new version if it restarts immediately.
  writeCurrentManifest(targetVersion, { scriptdeckHome: home, homeDir });

  const swapperPath = path.join(tmpDir, `swap-${process.pid}-${Date.now()}.mjs`);
  const payload = {
    targetVersion,
    daemonPort,
    daemonPid,
    restartDaemon,
    stagingDir,
    targetDir,
    scriptdeckHome: home,
    homeDir,
    nodePath,
    delayMs
  };

  const scriptBody = `
import fs from 'fs';
import path from 'path';
import http from 'http';
import { spawn } from 'child_process';

const cfg = ${JSON.stringify(payload)};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function isPidAlive(pid) {
  if (!pid || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function httpPostJson(port, urlPath, bodyObj, headers = {}) {
  return new Promise((resolve) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: urlPath,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      timeout: 2000
    }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode >= 200 && res.statusCode < 300));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { try { req.destroy(); } catch {} resolve(false); });
    if (bodyObj !== undefined) req.write(JSON.stringify(bodyObj));
    req.end();
  });
}

function checkHealth(port) {
  return new Promise((resolve) => {
    const req = http.get(\`http://127.0.0.1:\${port}/api/health\`, { timeout: 1000 }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { try { req.destroy(); } catch {} resolve(null); });
  });
}

async function restartViaAntigravity() {
  const daemonDir = path.join(cfg.homeDir, '.gemini', 'antigravity', 'daemon');
  if (!fs.existsSync(daemonDir)) return false;
  let triggered = false;
  for (const file of fs.readdirSync(daemonDir).filter(f => f.startsWith('hub_') && f.endsWith('.json'))) {
    try {
      const hub = JSON.parse(fs.readFileSync(path.join(daemonDir, file), 'utf8'));
      if (hub.httpPort && hub.csrfToken) {
        const ok = await httpPostJson(
          hub.httpPort,
          '/exa.language_server_pb.LanguageServerService/ManageSidecar',
          { sidecarId: 'scriptdeck', action: 'SIDECAR_ACTION_RESTART', allProjects: true },
          { 'X-Codeium-Csrf-Token': hub.csrfToken }
        );
        if (ok) triggered = true;
      }
    } catch {}
  }
  return triggered;
}

function pruneOldVersions() {
  try {
    const versionsDir = path.join(cfg.scriptdeckHome, 'versions');
    if (!fs.existsSync(versionsDir)) return;
    const dirs = fs.readdirSync(versionsDir, { withFileTypes: true })
      .filter(d => d.isDirectory() && !d.name.startsWith('.') && d.name !== cfg.targetVersion)
      .map(d => ({ name: d.name, mtime: fs.statSync(path.join(versionsDir, d.name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const old of dirs.slice(1)) {
      try { fs.rmSync(path.join(versionsDir, old.name), { recursive: true, force: true }); } catch {}
    }
  } catch {}
}

async function main() {
  await sleep(cfg.delayMs);

  if (cfg.daemonPort) {
    await httpPostJson(cfg.daemonPort, '/api/daemon/stop', {});
  }

  if (cfg.daemonPid) {
    for (let i = 0; i < 35; i++) {
      if (!isPidAlive(cfg.daemonPid)) break;
      await sleep(150);
    }
    if (isPidAlive(cfg.daemonPid)) {
      try { process.kill(cfg.daemonPid, 'SIGKILL'); } catch {}
      await sleep(250);
    }
  }

  if (cfg.stagingDir && cfg.targetDir && fs.existsSync(cfg.stagingDir)) {
    try {
      if (fs.existsSync(cfg.targetDir)) {
        fs.rmSync(cfg.targetDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
      fs.renameSync(cfg.stagingDir, cfg.targetDir);
    } catch {}
  }

  pruneOldVersions();

  if (cfg.restartDaemon) {
    const sidecarRestarted = await restartViaAntigravity();
    let healthy = false;
    if (sidecarRestarted) {
      for (let i = 0; i < 20; i++) {
        await sleep(200);
        const primaryFile = path.join(cfg.scriptdeckHome, 'daemon.json');
        const sidecarFile = path.join(cfg.homeDir, '.gemini', 'config', 'sidecars', 'scriptdeck', 'daemon.json');
        let checkPort = cfg.daemonPort || 54321;
        for (const f of [primaryFile, sidecarFile]) {
          try {
            const info = JSON.parse(fs.readFileSync(f, 'utf8'));
            if (info?.port) {
              checkPort = info.port;
              break;
            }
          } catch {}
        }
        const h = await checkHealth(checkPort);
        if (h && h.version === cfg.targetVersion) {
          healthy = true;
          break;
        }
      }
    }

    if (!healthy) {
      const launchCore = path.join(cfg.scriptdeckHome, 'launch-core.mjs');
      const childEnv = { ...process.env, SCRIPTDECK_ROLE: 'singleton', FORCE_COLOR: '1' };
      delete childEnv.ANTIGRAVITY_SIDECAR_WEB_PORT;
      const child = spawn(cfg.nodePath, [launchCore, '--singleton'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: childEnv
      });
      child.unref();
    }
  }

  try { fs.unlinkSync(new URL(import.meta.url)); } catch {}
}

main().catch(() => {});
`;

  writeFileAtomic(swapperPath, scriptBody);
  const child = (spawnFn as (cmd: string, args: string[], opts: Record<string, unknown>) => Partial<ChildProcess>)(
    nodePath,
    [swapperPath],
    {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    }
  );
  if (typeof child?.unref === 'function') {
    child.unref();
  }
  return { swapperPath, targetVersion };
}

/**
 * Full self-update orchestrator used by `POST /api/update` and non-interactive callers.
 */
export async function applyUpdate(
  options: UpdaterOptions = {}
): Promise<CommitUpdateResult | PrepareUpdateResult | null | undefined> {
  const prepared = await prepareUpdate(options);
  if (!prepared.ok || prepared.alreadyUpToDate) {
    return prepared;
  }
  return await commitPreparedUpdate(prepared, options);
}

/**
 * Formats a concise CLI stderr update notice when a cached newer version exists.
 */
export function formatCliUpdateNotice(
  status: Pick<UpdateCheckStatus, 'updateAvailable' | 'latestVersion' | 'installMode' | 'currentVersion'> | null | undefined
): string | null {
  if (!status || !status.updateAvailable || !status.latestVersion) return null;
  if (status.installMode === 'dev') return null;
  return `\x1b[33m[scriptdeck]\x1b[0m Update available: v${status.currentVersion} -> v${status.latestVersion}. Run \`scriptdeck update\` to upgrade.`;
}
