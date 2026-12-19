import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket, type RawData } from 'ws';

function rawDataToString(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}
import {
  DEFAULT_PORT,
  WS_EVENT_TYPES,
  getRuntimeVersion,
  getInstallMode,
  resolveEffectiveProjectConfig,
  applyProjectConfigPatch,
  updateProjectConfigDocument,
  type ConfigOptions,
  type EffectiveProjectConfig,
  type ProjectConfigPatch,
  type ResolvedScriptPolicy,
  type SharedPathOptions
} from '@scriptdeck/shared';
import { ProjectResolver, type ProjectInfo } from './project-resolver.ts';
import { FavoritesStore, normalizeProjectKey } from './favorites-store.ts';
import { ScriptDiscoveryRegistry } from './discovery/registry.ts';
import type { PackageWatcher } from './package-watcher.ts';
import type { ProcessManager, ScriptStatusSummary } from './process-manager.ts';
import type { NotificationService } from './notification-service.ts';
import {
  checkForUpdates,
  getCachedUpdateStatus,
  applyUpdate,
  type UpdateCheckStatus,
  type UpdaterOptions,
  type CommitUpdateResult,
  type PrepareUpdateResult
} from './updater.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface UpdateServiceInterface {
  checkForUpdates: (options?: UpdaterOptions) => Promise<UpdateCheckStatus>;
  getCachedUpdateStatus: (options?: UpdaterOptions) => UpdateCheckStatus;
  applyUpdate: (options?: UpdaterOptions) => Promise<CommitUpdateResult | PrepareUpdateResult | null | undefined>;
}

export interface ScriptRunnerServerOptions {
  packageWatcher: PackageWatcher;
  processManager: ProcessManager;
  notificationService: NotificationService;
  projectResolver?: ProjectResolver | null | undefined;
  favoritesStore?: FavoritesStore | null | undefined;
  discoveryRegistry?: ScriptDiscoveryRegistry | null | undefined;
  updateService?: Partial<UpdateServiceInterface> | null | undefined;
  runtimeOptions?: UpdaterOptions & ConfigOptions & SharedPathOptions | undefined;
  port?: number | undefined;
  role?: string | undefined;
  wsHeartbeatIntervalMs?: number | undefined;
  onDaemonStop?: (() => void | Promise<void>) | null | undefined;
}

interface RunGateOk {
  ok: true;
  cfg: EffectiveProjectConfig;
  policy: ResolvedScriptPolicy;
}

interface RunGateBlocked {
  ok: false;
  status: number;
  code: 'PROJECT_DISABLED' | 'SCRIPT_DISALLOWED';
  error: string;
  cfg: EffectiveProjectConfig;
  policy: ResolvedScriptPolicy;
}

export class ScriptRunnerServer {
  packageWatcher: PackageWatcher;
  processManager: ProcessManager;
  notificationService: NotificationService;
  projectResolver: ProjectResolver;
  favoritesStore: FavoritesStore;
  discoveryRegistry: ScriptDiscoveryRegistry;
  runtimeOptions: UpdaterOptions & ConfigOptions & SharedPathOptions;
  updateService: UpdateServiceInterface;
  latestUpdateInfo: UpdateCheckStatus;
  _updateInFlight: Promise<void> | null;
  desiredPort: number;
  role: string;
  wsHeartbeatIntervalMs: number;
  onDaemonStop: (() => void | Promise<void>) | null;
  actualPort: number | null;
  httpServer: http.Server | null;
  wss: WebSocketServer | null;
  wsHeartbeatTimer: ReturnType<typeof setInterval> | null;
  sseClients: Set<http.ServerResponse>;
  sseHeartbeatTimer: ReturnType<typeof setInterval> | null;
  lastActiveProject: { dir: string; labels: string[]; updatedAt: number } | null;
  private aliveClients: WeakMap<WebSocket, boolean>;

  constructor({
    packageWatcher,
    processManager,
    notificationService,
    projectResolver = null,
    favoritesStore = null,
    discoveryRegistry = null,
    updateService = null,
    runtimeOptions = {},
    port = DEFAULT_PORT,
    role = 'singleton',
    wsHeartbeatIntervalMs = 25000,
    onDaemonStop = null
  }: ScriptRunnerServerOptions) {
    this.packageWatcher = packageWatcher;
    this.processManager = processManager;
    this.notificationService = notificationService;
    this.projectResolver = projectResolver || new ProjectResolver(packageWatcher.workspaceDir);
    this.favoritesStore = favoritesStore || new FavoritesStore();
    this.discoveryRegistry = discoveryRegistry || new ScriptDiscoveryRegistry();
    this.runtimeOptions = { fromDir: __dirname, ...runtimeOptions };
    this.updateService = {
      checkForUpdates,
      getCachedUpdateStatus,
      applyUpdate,
      ...updateService
    };
    this.latestUpdateInfo = this.updateService.getCachedUpdateStatus(this.runtimeOptions);
    this._updateInFlight = null;
    this.desiredPort = port;
    this.role = role;
    this.wsHeartbeatIntervalMs = wsHeartbeatIntervalMs;
    this.onDaemonStop = onDaemonStop;
    this.actualPort = null;
    this.httpServer = null;
    this.wss = null;
    this.wsHeartbeatTimer = null;
    this.sseClients = new Set();
    this.sseHeartbeatTimer = null;
    this.lastActiveProject = null;
    this.aliveClients = new WeakMap();

    this.setupListeners();
  }

  getRuntimeMeta(): { version: string; installMode: 'staged' | 'dev' } {
    return {
      version: getRuntimeVersion(this.runtimeOptions),
      installMode: getInstallMode(this.runtimeOptions)
    };
  }

  async refreshUpdateStatus({ refresh = false }: { refresh?: boolean | undefined } = {}): Promise<UpdateCheckStatus> {
    const info = await this.updateService.checkForUpdates({
      ...this.runtimeOptions,
      refresh
    });
    const prevAvailable = this.latestUpdateInfo?.updateAvailable;
    const prevLatest = this.latestUpdateInfo?.latestVersion;
    this.latestUpdateInfo = info;
    if (info && (info.updateAvailable !== prevAvailable || info.latestVersion !== prevLatest)) {
      this.broadcast({
        type: WS_EVENT_TYPES.UPDATE_STATUS,
        updateInfo: info
      });
    }
    return info;
  }

  _resolveProjectMeta(project: string | null = null, explicitDir: string | null = null): ProjectInfo | { dir: string; labels: string[] } {
    if (typeof this.projectResolver.resolveProjectMeta === 'function') {
      return this.projectResolver.resolveProjectMeta(project, explicitDir);
    }
    const dir = explicitDir || this.projectResolver.resolveProject(project);
    const labels = dir ? [path.basename(dir)] : [];
    return { dir, labels };
  }

  _enrichStatusInfo(info: ScriptStatusSummary, projectOverride: string | null = null): ScriptStatusSummary & { labels: string[] } {
    const meta = this._resolveProjectMeta(projectOverride ?? info?.project ?? null, info?.dir || null);
    return {
      ...info,
      dir: meta.dir || info?.dir || null,
      labels: meta.labels || []
    };
  }

  setupListeners(): void {
    // Forward logs to WebSocket clients
    this.processManager.on('log', (scriptName: string, entry: unknown, project: string | null) => {
      this.broadcast({
        type: WS_EVENT_TYPES.LOG,
        scriptName,
        project,
        entry
      });
    });

    // Forward raw PTY data to WebSocket clients for live terminal attach
    this.processManager.on('pty_data', (scriptName: string, data: string, project: string | null) => {
      this.broadcast({
        type: WS_EVENT_TYPES.PTY_DATA,
        scriptName,
        project,
        data
      });
    });

    // Forward status changes to WebSocket clients
    this.processManager.on('status', (scriptName: string, statusInfo: ScriptStatusSummary, project: string | null) => {
      const enriched = this._enrichStatusInfo(statusInfo, project);
      this.broadcast({
        type: WS_EVENT_TYPES.STATUS,
        scriptName,
        project,
        dir: enriched.dir,
        labels: enriched.labels,
        statusInfo: enriched
      });
    });

    // Forward stdin input echo to WebSocket clients
    this.processManager.on('input', (scriptName: string, inputEvent: { raw: string }, project: string | null) => {
      this.broadcast({
        type: WS_EVENT_TYPES.INPUT_ECHO,
        scriptName,
        project,
        data: inputEvent.raw
      });
    });

    // Handle process exits & trigger smart notifications
    this.processManager.on('exit', (scriptName: string, exitInfo: { status: string | null; durationMs: number | null; exitCode: number | null }, project: string | null) => {
      this.notificationService.notify(scriptName, { ...exitInfo, project });
    });

    // Forward manifest/script updates
    this.packageWatcher.on('change', (updated: { scripts: Record<string, string>; packageManager: unknown }, _oldScripts: unknown, dir: string) => {
      const meta = this._resolveProjectMeta(null, dir);
      this.broadcast({
        type: WS_EVENT_TYPES.SCRIPTS_CHANGED,
        dir: meta.dir || dir,
        labels: meta.labels || [],
        scripts: updated.scripts,
        packageManager: updated.packageManager
      });
    });

    // Forward YAML config changes
    this.packageWatcher.on('config_changed', (evt: { dir?: string | undefined; global?: boolean | undefined; file?: string | undefined } | null | undefined) => {
      const meta = evt?.dir ? this._resolveProjectMeta(null, evt.dir) : { dir: null, labels: [] };
      this.broadcast({
        type: WS_EVENT_TYPES.CONFIG_CHANGED,
        dir: meta.dir || evt?.dir || null,
        labels: meta.labels || [],
        global: Boolean(evt?.global),
        file: evt?.file || null
      });
    });

    // Forward Antigravity project registry updates
    if (typeof this.projectResolver.on === 'function') {
      this.projectResolver.on('projects_changed', (projects: ProjectInfo[]) => {
        const list = Array.isArray(projects) ? projects : this.projectResolver.listProjects();
        this.packageWatcher.watchProjects(list.map((p) => p.dir));
        this.broadcast({
          type: WS_EVENT_TYPES.PROJECTS_CHANGED,
          projects: list
        });
      });
    }
  }

  _getProjectConfig(targetDir: string): EffectiveProjectConfig {
    return resolveEffectiveProjectConfig(targetDir, this.runtimeOptions);
  }

  _evaluateRunGate(
    targetDir: string,
    scriptName: string,
    runOptions: { forceManual?: boolean | undefined; manualOverride?: boolean | undefined } = {}
  ): RunGateOk | RunGateBlocked {
    const cfg = this._getProjectConfig(targetDir);
    const policy = cfg.resolveScriptPolicy(scriptName);
    const forceManual = Boolean(runOptions.forceManual || runOptions.manualOverride);

    if (!forceManual && cfg.enabled === false) {
      return {
        ok: false,
        status: 403,
        code: 'PROJECT_DISABLED',
        error: `ScriptDeck is disabled for this project (${cfg.configPath}).`,
        cfg,
        policy
      };
    }

    if (!forceManual && policy.allowed === false) {
      return {
        ok: false,
        status: 403,
        code: 'SCRIPT_DISALLOWED',
        error: `Script '${scriptName}' is not allowed by ScriptDeck configuration (${cfg.configPath}).`,
        cfg,
        policy
      };
    }

    return { ok: true, cfg, policy };
  }

  private _buildSyncPayload(): Record<string, unknown> {
    const projects = typeof this.projectResolver.listProjects === 'function'
      ? this.projectResolver.listProjects()
      : [];
    const activeStatuses = this.processManager.getAllScriptStatuses();
    const statuses = Object.values(activeStatuses)
      .filter((info) => info && info.status && info.status !== 'idle')
      .map((info) => this._enrichStatusInfo(info));
    const runtimeMeta = this.getRuntimeMeta();
    return {
      type: WS_EVENT_TYPES.SYNC,
      projects,
      lastActiveProject: this.lastActiveProject,
      statuses,
      version: runtimeMeta.version,
      installMode: runtimeMeta.installMode,
      updateInfo: this.latestUpdateInfo
    };
  }

  /**
   * Broadcasts JSON event to all connected WebSocket and SSE clients.
   */
  broadcast(msg: Record<string, unknown>): void {
    const data = JSON.stringify(msg);
    if (this.wss) {
      for (const client of this.wss.clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(data);
        }
      }
    }
    if (this.sseClients.size > 0) {
      const frame = `data: ${data}\n\n`;
      for (const clientRes of Array.from(this.sseClients)) {
        if (clientRes.writableEnded || clientRes.destroyed) {
          this.sseClients.delete(clientRes);
          continue;
        }
        try {
          clientRes.write(frame);
        } catch {
          this.sseClients.delete(clientRes);
        }
      }
    }
  }

  /**
   * Starts the HTTP & WebSocket server.
   */
  start(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        // Enable CORS for CDP injected script and Aux Pane iframe
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-ScriptDeck-Source');

        if (req.method === 'OPTIONS') {
          res.writeHead(204);
          res.end();
          return;
        }

        const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
        const projectParam = url.searchParams.get('project');

        // Resolve working directory and authority flag for this request
        const resolveTargetContext = (proj: string | null = projectParam): { targetDir: string; authoritativeDir: boolean } => {
          const ctx = this._resolveTargetContext(proj);
          this._recordLastActiveProject(req, proj, ctx.targetDir, ctx.authoritativeDir);
          return ctx;
        };
        const resolveTargetDir = () => resolveTargetContext().targetDir;

        // REST API: Health check
        if ((url.pathname === '/health' || url.pathname === '/api/health') && req.method === 'GET') {
          const runtimeMeta = this.getRuntimeMeta();
          const statuses = Object.values(this.processManager.getAllScriptStatuses());
          const activeScriptCount = statuses.filter(
            (s) => s && (s.status === 'running' || s.status === 'needs_interaction')
          ).length;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              status: 'ok',
              role: this.role,
              port: this.actualPort,
              pid: process.pid,
              uptime: process.uptime(),
              version: runtimeMeta.version,
              installMode: runtimeMeta.installMode,
              activeScriptCount
            })
          );
          return;
        }

        // REST API: Update availability status (with optional ?refresh=1)
        if (url.pathname === '/api/update/status' && req.method === 'GET') {
          const refreshParam = url.searchParams.get('refresh');
          const refresh = refreshParam === '1' || refreshParam === 'true';
          this.refreshUpdateStatus({ refresh })
            .then((info) => {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify(info));
            })
            .catch((err) => {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: (err as Error).message }));
            });
          return;
        }

        // REST API: Apply update & schedule lock-safe daemon restart
        if (url.pathname === '/api/update' && req.method === 'POST') {
          if (this._updateInFlight) {
            res.writeHead(409, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, code: 'UPDATE_IN_PROGRESS', message: 'An update is already in progress.' }));
            return;
          }

          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            let payload: { force?: unknown } = {};
            try {
              if (body && body.trim()) payload = JSON.parse(body) as { force?: unknown };
            } catch {}

            this._updateInFlight = (async () => {
              try {
                this.broadcast({
                  type: WS_EVENT_TYPES.UPDATE_STATUS,
                  upgrading: true,
                  updateInfo: this.latestUpdateInfo
                });

                const result = await this.updateService.applyUpdate({
                  ...this.runtimeOptions,
                  viaDaemon: true,
                  daemonPort: this.actualPort,
                  daemonPid: process.pid,
                  force: Boolean(payload.force)
                });

                if (!result || !result.ok) {
                  const errMsg = result && 'message' in result ? result.message : undefined;
                  const code = result && 'code' in result ? result.code : undefined;
                  this.broadcast({
                    type: WS_EVENT_TYPES.UPDATE_STATUS,
                    upgrading: false,
                    updateInfo: this.latestUpdateInfo,
                    error: errMsg
                  });
                  const statusCode = code === 'DEV_MODE' ? 409 : 400;
                  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
                  res.end(JSON.stringify(result || { ok: false }));
                  return;
                }

                if ('restarting' in result && result.restarting) {
                  this.broadcast({
                    type: WS_EVENT_TYPES.UPDATE_STATUS,
                    upgrading: true,
                    restarting: true,
                    targetVersion: result.targetVersion
                  });
                }

                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(result));
              } catch (err) {
                this.broadcast({
                  type: WS_EVENT_TYPES.UPDATE_STATUS,
                  upgrading: false,
                  updateInfo: this.latestUpdateInfo,
                  error: (err as Error).message
                });
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: false, message: (err as Error).message }));
              } finally {
                this._updateInFlight = null;
              }
            })();
          });
          return;
        }

        // REST API: Stop daemon
        if (url.pathname === '/api/daemon/stop' && req.method === 'POST') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, message: 'Daemon shutting down' }));
          setImmediate(() => {
            void (async () => {
              try {
                if (typeof this.onDaemonStop === 'function') {
                  await this.onDaemonStop();
                }
                await this.processManager.stopAll();
                await this.stop();
              } finally {
                if (process.env.NODE_ENV !== 'test') {
                  process.exit(0);
                }
              }
            })();
          });
          return;
        }

        // REST API: Discovered projects list
        if (url.pathname === '/api/projects' && req.method === 'GET') {
          const projects = this.projectResolver.listProjects();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ projects, lastActiveProject: this.lastActiveProject }));
          return;
        }

        // REST API: Active/tracked script statuses across all projects
        if (url.pathname === '/api/ps' && req.method === 'GET') {
          const statuses = this.processManager.getAllScriptStatuses();
          const enriched = Object.values(statuses).map((info) => this._enrichStatusInfo(info));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ scripts: enriched }));
          return;
        }

        // REST API: Stop all running scripts (optionally scoped by ?project=)
        if (url.pathname === '/api/stop-all' && req.method === 'POST') {
          const ctx = projectParam ? resolveTargetContext() : { targetDir: null, authoritativeDir: false };
          void this.processManager.stopAll(projectParam, ctx.targetDir, ctx.authoritativeDir).then((stoppedScripts) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                ok: true,
                project: projectParam || null,
                dir: ctx.targetDir,
                stoppedScripts
              })
            );
          });
          return;
        }

        // REST API: Scripts list (with optional ?project=)
        if (url.pathname === '/api/scripts' && req.method === 'GET') {
          const { targetDir, authoritativeDir } = resolveTargetContext();
          const pkgData = this.packageWatcher.getPackageDataForDir(targetDir);
          const pm = pkgData.packageManager;
          const statuses = this.processManager.getAllScriptStatuses(projectParam, targetDir, authoritativeDir);
          const favorites = this.favoritesStore.getFavorites(projectParam, targetDir);
          const projectCfg = this._getProjectConfig(targetDir);

          const scriptMap = new Map<string, Record<string, unknown>>();

          const attachPolicyFields = (entry: { name: string } & Record<string, unknown>) => {
            const policy = projectCfg.resolveScriptPolicy(entry.name);
            return {
              ...entry,
              allowed: policy.allowed,
              allowedSource: policy.allowedSource,
              description: policy.description,
              detach: policy.detach,
              timeout_seconds: policy.timeout_seconds,
              pty: policy.pty,
              lines: policy.lines,
              strip_ansi: policy.strip_ansi,
              args: policy.args,
              allow_args: policy.allow_args
            };
          };

          // 1. Multi-ecosystem discovered scripts (Node, Rust, Python, etc.)
          const discovered = this.discoveryRegistry.discover(targetDir);
          for (const item of discovered) {
            scriptMap.set(
              item.name,
              attachPolicyFields({
                name: item.name,
                command: item.command,
                rawCommand: item.rawCommand || item.command,
                runner: item.runner,
                source: item.source,
                status: statuses[item.name]?.status || 'idle',
                durationMs: statuses[item.name]?.durationMs || null,
                exitCode: statuses[item.name]?.exitCode ?? null,
                pid: statuses[item.name]?.pid || null,
                isFavorite: favorites.has(item.name),
                prompt: statuses[item.name]?.prompt || null,
                ports: statuses[item.name]?.ports || [],
                metadata: item.metadata || null
              })
            );
          }

          // 2. Fallback for mock or packageWatcher memory cache
          if (pkgData && pkgData.scripts) {
            for (const [name, command] of Object.entries(pkgData.scripts)) {
              if (!scriptMap.has(name)) {
                scriptMap.set(
                  name,
                  attachPolicyFields({
                    name,
                    command: `${pm?.command || 'npm'} ${[...(pm?.runArgs || ['run']), name].join(' ')}`.trim(),
                    rawCommand: command,
                    runner: pm?.name || 'npm',
                    source: 'package.json',
                    status: statuses[name]?.status || 'idle',
                    durationMs: statuses[name]?.durationMs || null,
                    exitCode: statuses[name]?.exitCode ?? null,
                    pid: statuses[name]?.pid || null,
                    isFavorite: favorites.has(name),
                    prompt: statuses[name]?.prompt || null,
                    ports: statuses[name]?.ports || [],
                    metadata: { packageManager: pm }
                  })
                );
              }
            }
          }

          const list = Array.from(scriptMap.values());
          const meta = this._resolveProjectMeta(projectParam, targetDir);

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              project: projectParam,
              dir: targetDir,
              labels: meta.labels,
              packageManager: pm,
              enabled: projectCfg.enabled,
              hasConfigFile: projectCfg.hasConfigFile,
              configPath: projectCfg.configPath,
              defaults: projectCfg.defaults,
              scripts: list
            })
          );
          return;
        }

        // REST API: Read resolved & raw project configuration
        if (url.pathname === '/api/config' && req.method === 'GET') {
          const targetDir = resolveTargetDir();
          const cfg = this._getProjectConfig(targetDir);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              project: projectParam,
              dir: cfg.dir,
              enabled: cfg.enabled,
              hasConfigFile: cfg.hasConfigFile,
              configPath: cfg.configPath,
              rootConfigPath: cfg.rootConfigPath,
              globalConfigPath: cfg.globalConfigPath,
              schemaUrl: cfg.schemaUrl,
              parseError: cfg.parseError,
              defaults: cfg.defaults,
              scripts: cfg.scripts,
              rawTarget: cfg.rawTarget,
              globalData: cfg.globalData
            })
          );
          return;
        }

        // REST API: Update project .scriptdeck.yaml configuration
        if (url.pathname === '/api/config' && req.method === 'POST') {
          const targetDir = resolveTargetDir();
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            try {
              const payload = (body && body.trim() ? JSON.parse(body) : {}) as {
                setAllowed?: { script?: string; allowed?: boolean | null } | undefined;
                patch?: ProjectConfigPatch | undefined;
              };
              let updated: EffectiveProjectConfig;
              if (payload.setAllowed && typeof payload.setAllowed === 'object') {
                const { script, allowed } = payload.setAllowed;
                if (!script) throw new Error('Missing script name for setAllowed');
                updated = updateProjectConfigDocument(
                  targetDir,
                  (_doc, helpers) => {
                    helpers.setScriptAllowed(script, allowed ?? null);
                  },
                  this.runtimeOptions
                );
              } else {
                const patch =
                  payload.patch && typeof payload.patch === 'object'
                    ? payload.patch
                    : (payload as ProjectConfigPatch);
                updated = applyProjectConfigPatch(targetDir, patch, this.runtimeOptions);
              }

              const meta = this._resolveProjectMeta(projectParam, targetDir);
              this.broadcast({
                type: WS_EVENT_TYPES.CONFIG_CHANGED,
                project: projectParam,
                dir: meta.dir || targetDir,
                labels: meta.labels || [],
                enabled: updated.enabled
              });

              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  ok: true,
                  project: projectParam,
                  dir: updated.dir,
                  enabled: updated.enabled,
                  hasConfigFile: updated.hasConfigFile,
                  configPath: updated.configPath,
                  schemaUrl: updated.schemaUrl,
                  defaults: updated.defaults,
                  scripts: updated.scripts,
                  rawTarget: updated.rawTarget
                })
              );
            } catch (err) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  ok: false,
                  error: (err as Error).message
                })
              );
            }
          });
          return;
        }

        // REST API: Get favorites list (with optional ?project=)
        if (url.pathname === '/api/favorites' && req.method === 'GET') {
          const targetDir = resolveTargetDir();
          const favorites = this.favoritesStore.getFavorites(projectParam, targetDir);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              project: projectParam,
              dir: targetDir,
              favorites: Array.from(favorites)
            })
          );
          return;
        }

        // REST API: Batch set favorites (with optional ?project=)
        if (url.pathname === '/api/favorites' && req.method === 'POST') {
          const targetDir = resolveTargetDir();
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            let scriptsArr: string[] = [];
            try {
              const parsed = JSON.parse(body) as { favorites?: unknown } | unknown[];
              if (!Array.isArray(parsed) && Array.isArray(parsed.favorites)) {
                scriptsArr = parsed.favorites.map(String);
              } else if (Array.isArray(parsed)) {
                scriptsArr = parsed.map(String);
              }
            } catch {}

            const updated = this.favoritesStore.setFavorites(scriptsArr, projectParam, targetDir);
            const meta = this._resolveProjectMeta(projectParam, targetDir);

            this.broadcast({
              type: WS_EVENT_TYPES.FAVORITES_CHANGED,
              project: projectParam,
              dir: meta.dir || targetDir,
              labels: meta.labels,
              favorites: updated
            });

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                ok: true,
                project: projectParam,
                dir: targetDir,
                favorites: updated
              })
            );
          });
          return;
        }

        // REST API: Toggle or set favorite for a script
        const favMatch = url.pathname.match(/^\/api\/scripts\/([^/]+)\/favorite$/);
        if (favMatch && favMatch[1] && req.method === 'POST') {
          const scriptName = decodeURIComponent(favMatch[1]);
          const targetDir = resolveTargetDir();

          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            let explicitIsFav: boolean | null = null;
            if (body && body.trim()) {
              try {
                const parsed = JSON.parse(body) as { isFavorite?: unknown };
                if (typeof parsed.isFavorite === 'boolean') {
                  explicitIsFav = parsed.isFavorite;
                }
              } catch {}
            }

            const result =
              explicitIsFav !== null
                ? this.favoritesStore.setFavorite(scriptName, explicitIsFav, projectParam, targetDir)
                : this.favoritesStore.toggleFavorite(scriptName, projectParam, targetDir);
            const meta = this._resolveProjectMeta(projectParam, targetDir);

            this.broadcast({
              type: WS_EVENT_TYPES.FAVORITES_CHANGED,
              project: projectParam,
              dir: meta.dir || targetDir,
              labels: meta.labels,
              scriptName,
              isFavorite: result.isFavorite,
              favorites: result.favorites
            });

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                ok: true,
                script: scriptName,
                project: projectParam,
                dir: targetDir,
                isFavorite: result.isFavorite,
                favorites: result.favorites
              })
            );
          });
          return;
        }

        // REST API: Run script
        const runMatch = url.pathname.match(/^\/api\/scripts\/([^/]+)\/run$/);
        if (runMatch && runMatch[1] && req.method === 'POST') {
          const scriptName = decodeURIComponent(runMatch[1]);
          const { targetDir, authoritativeDir } = resolveTargetContext();
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            let runOptions: Record<string, unknown> = {};
            try {
              if (body) runOptions = JSON.parse(body) as Record<string, unknown>;
            } catch {}

            const gate = this._evaluateRunGate(targetDir, scriptName, runOptions);
            if (!gate.ok) {
              res.writeHead(gate.status, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  ok: false,
                  code: gate.code,
                  script: scriptName,
                  project: projectParam,
                  dir: targetDir,
                  error: gate.error
                })
              );
              return;
            }

            const discoveredScript = this.discoveryRegistry.findScript(targetDir, scriptName) ?? undefined;
            const pkgData = this.packageWatcher.getPackageDataForDir(targetDir);
            const pm = discoveredScript?.metadata?.packageManager || pkgData?.packageManager;

            const existingState = this.processManager.findScriptState(scriptName, projectParam, targetDir, authoritativeDir);
            const alreadyRunning = Boolean(
              existingState &&
                (existingState.status === 'running' || existingState.status === 'needs_interaction') &&
                (existingState.childProcess || existingState.ptyProcess)
            );

            const state = this.processManager.runScript(scriptName, pm, targetDir, projectParam, {
              ...runOptions,
              authoritativeDir,
              discoveredScript,
              policy: gate.policy
            });

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                ok: true,
                script: scriptName,
                project: projectParam,
                dir: targetDir,
                status: state.status,
                pid: state.pid,
                alreadyRunning
              })
            );
          });
          return;
        }

        // REST API: Stop script
        const stopMatch = url.pathname.match(/^\/api\/scripts\/([^/]+)\/stop$/);
        if (stopMatch && stopMatch[1] && req.method === 'POST') {
          const scriptName = decodeURIComponent(stopMatch[1]);
          const { targetDir, authoritativeDir } = resolveTargetContext();
          void this.processManager.stopScript(scriptName, projectParam, targetDir, authoritativeDir).then((stopped) => {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                ok: true,
                script: scriptName,
                project: projectParam,
                stopped
              })
            );
          });
          return;
        }

        // REST API: Restart script (atomic stop + run)
        const restartMatch = url.pathname.match(/^\/api\/scripts\/([^/]+)\/restart$/);
        if (restartMatch && restartMatch[1] && req.method === 'POST') {
          const scriptName = decodeURIComponent(restartMatch[1]);
          const { targetDir, authoritativeDir } = resolveTargetContext();
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            void (async () => {
              let runOptions: Record<string, unknown> = {};
              try {
                if (body) runOptions = JSON.parse(body) as Record<string, unknown>;
              } catch {}

              const gate = this._evaluateRunGate(targetDir, scriptName, runOptions);
              if (!gate.ok) {
                res.writeHead(gate.status, { 'Content-Type': 'application/json' });
                res.end(
                  JSON.stringify({
                    ok: false,
                    code: gate.code,
                    script: scriptName,
                    project: projectParam,
                    dir: targetDir,
                    error: gate.error
                  })
                );
                return;
              }

              const discoveredScript = this.discoveryRegistry.findScript(targetDir, scriptName) ?? undefined;
              const pkgData = this.packageWatcher.getPackageDataForDir(targetDir);
              const pm = discoveredScript?.metadata?.packageManager || pkgData?.packageManager;

              const state = await this.processManager.restartScript(scriptName, pm, targetDir, projectParam, {
                ...runOptions,
                authoritativeDir,
                discoveredScript,
                policy: gate.policy
              });

              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  ok: true,
                  script: scriptName,
                  project: projectParam,
                  dir: targetDir,
                  status: state.status,
                  pid: state.pid
                })
              );
            })();
          });
          return;
        }

        // REST API: Reset non-running script status back to idle
        const resetMatch = url.pathname.match(/^\/api\/scripts\/([^/]+)\/reset$/);
        if (resetMatch && resetMatch[1] && req.method === 'POST') {
          const scriptName = decodeURIComponent(resetMatch[1]);
          const { targetDir, authoritativeDir } = resolveTargetContext();
          const reset = this.processManager.resetStatus(scriptName, projectParam, targetDir, authoritativeDir);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              script: scriptName,
              project: projectParam,
              dir: targetDir,
              reset
            })
          );
          return;
        }

        // REST API: Get logs
        const logsMatch = url.pathname.match(/^\/api\/scripts\/([^/]+)\/logs$/);
        if (logsMatch && logsMatch[1] && req.method === 'GET') {
          const scriptName = decodeURIComponent(logsMatch[1]);
          const { targetDir, authoritativeDir } = resolveTargetContext();
          const logs = this.processManager.getLogs(scriptName, projectParam, targetDir, authoritativeDir);
          const state = this.processManager.findScriptState(scriptName, projectParam, targetDir, authoritativeDir);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              script: scriptName,
              project: projectParam,
              isPty: Boolean(state?.isPty),
              status: state?.status || 'idle',
              logs
            })
          );
          return;
        }

        // REST API: Clear logs
        const clearMatch = url.pathname.match(/^\/api\/scripts\/([^/]+)\/clear$/);
        if (clearMatch && clearMatch[1] && req.method === 'POST') {
          const scriptName = decodeURIComponent(clearMatch[1]);
          const { targetDir, authoritativeDir } = resolveTargetContext();
          this.processManager.clearLogs(scriptName, projectParam, targetDir, authoritativeDir);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              script: scriptName,
              project: projectParam
            })
          );
          return;
        }

        // REST API: Send input to running script
        const inputMatch = url.pathname.match(/^\/api\/scripts\/([^/]+)\/input$/);
        if (inputMatch && inputMatch[1] && req.method === 'POST') {
          const scriptName = decodeURIComponent(inputMatch[1]);
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            try {
              const data = (body ? JSON.parse(body) : {}) as {
                input?: string | number | boolean | null | undefined;
                data?: string | number | boolean | null | undefined;
                project?: string | undefined;
              };
              const rawInput = data.input ?? data.data ?? '';
              const inputData = typeof rawInput === 'string' ? rawInput : String(rawInput);
              const targetProject = data.project || projectParam || null;
              const { targetDir, authoritativeDir } = resolveTargetContext(targetProject);
              this.processManager.sendInput(scriptName, inputData, targetProject, {
                projectDir: targetDir,
                authoritativeDir
              });
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  ok: true,
                  success: true,
                  script: scriptName,
                  project: targetProject
                })
              );
            } catch (err) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  ok: false,
                  success: false,
                  error: (err as Error).message
                })
              );
            }
          });
          return;
        }

        // SSE API: Live event stream
        if (url.pathname === '/api/events' && req.method === 'GET') {
          req.socket?.setTimeout?.(0);
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'Connection': 'keep-alive',
            'X-Accel-Buffering': 'no'
          });
          res.write(': connected\n\n');
          this.sseClients.add(res);
          try {
            res.write(`data: ${JSON.stringify(this._buildSyncPayload())}\n\n`);
          } catch {}

          const cleanup = () => {
            this.sseClients.delete(res);
          };
          req.once('close', cleanup);
          res.once('close', cleanup);
          return;
        }

        // REST API: View state reporting
        if (url.pathname === '/api/view-state' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            try {
              const data = JSON.parse(body) as {
                activeScript?: string | null | undefined;
                project?: string | null | undefined;
                isFocused?: boolean | undefined;
              };
              if (data.activeScript !== undefined) {
                this.notificationService.setActiveViewedScript(data.activeScript, data.project || null);
              }
              if (data.isFocused !== undefined) {
                this.notificationService.setWindowFocused(data.isFocused);
              }
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true }));
            } catch {
              res.writeHead(400);
              res.end('Invalid JSON');
            }
          });
          return;
        }

        res.writeHead(404);
        res.end('Not Found');
      });
      this.httpServer = server;

      // WebSocket setup
      this.wss = new WebSocketServer({ server, path: '/api/stream' });
      this.wss.on('connection', (ws) => {
        this.aliveClients.set(ws, true);
        ws.on('pong', () => {
          this.aliveClients.set(ws, true);
        });

        // Send initial project catalog and active/non-idle script statuses snapshot
        try {
          ws.send(JSON.stringify(this._buildSyncPayload()));
        } catch {}

        ws.on('message', (msg) => {
          this.aliveClients.set(ws, true);
          try {
            const data = JSON.parse(rawDataToString(msg)) as {
              action?: string | undefined;
              type?: string | undefined;
              scriptName?: string | undefined;
              project?: string | null | undefined;
              focused?: boolean | undefined;
              data?: string | undefined;
              input?: string | undefined;
              cols?: number | string | undefined;
              rows?: number | string | undefined;
            };
            if (data.type === 'ping' || data.action === 'ping') {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
              }
              return;
            }
            if (data.action === 'set_active_script') {
              this.notificationService.setActiveViewedScript(data.scriptName ?? null, data.project || null);
            }
            if (data.action === 'set_focus') {
              this.notificationService.setWindowFocused(Boolean(data.focused));
            }
            if (data.type === 'input' || data.action === 'input' || data.type === 'pty_input') {
              const scriptName = data.scriptName;
              const inputData = data.data ?? data.input ?? '';
              const project = data.project || null;
              const isRaw = data.type === 'pty_input';
              if (scriptName) {
                try {
                  const { targetDir, authoritativeDir } = this._resolveTargetContext(project);
                  this.processManager.sendInput(scriptName, inputData, project, {
                    raw: isRaw,
                    projectDir: targetDir,
                    authoritativeDir
                  });
                } catch (err) {
                  ws.send(
                    JSON.stringify({
                      type: 'error',
                      scriptName,
                      error: (err as Error).message
                    })
                  );
                }
              }
            }
            if (data.type === 'pty_resize' || data.action === 'resize') {
              const scriptName = data.scriptName;
              const cols = Number(data.cols) || 80;
              const rows = Number(data.rows) || 24;
              const project = data.project || null;
              if (scriptName) {
                this.processManager.resizePty(scriptName, cols, rows, project);
              }
            }
          } catch {}
        });
      });

      if (this.wsHeartbeatIntervalMs > 0) {
        if (this.wsHeartbeatTimer) clearInterval(this.wsHeartbeatTimer);
        this.wsHeartbeatTimer = setInterval(() => {
          if (!this.wss) return;
          for (const client of this.wss.clients) {
            if (client.readyState !== WebSocket.OPEN) continue;
            if (this.aliveClients.get(client) === false) {
              try { client.terminate(); } catch {}
              continue;
            }
            this.aliveClients.set(client, false);
            try { client.ping(); } catch {}
          }
        }, this.wsHeartbeatIntervalMs);
        if (typeof this.wsHeartbeatTimer.unref === 'function') {
          this.wsHeartbeatTimer.unref();
        }

        if (this.sseHeartbeatTimer) clearInterval(this.sseHeartbeatTimer);
        this.sseHeartbeatTimer = setInterval(() => {
          for (const clientRes of Array.from(this.sseClients)) {
            if (clientRes.writableEnded || clientRes.destroyed) {
              this.sseClients.delete(clientRes);
              continue;
            }
            try {
              clientRes.write(': keepalive\n\n');
            } catch {
              this.sseClients.delete(clientRes);
            }
          }
        }, this.wsHeartbeatIntervalMs);
        if (typeof this.sseHeartbeatTimer.unref === 'function') {
          this.sseHeartbeatTimer.unref();
        }
      }

      const tryListen = (portToTry: number) => {
        const onError = (err: NodeJS.ErrnoException) => {
          if (err.code === 'EADDRINUSE') {
            tryListen(portToTry + 1);
          } else {
            reject(err);
          }
        };
        server.once('error', onError);
        try {
          server.listen(portToTry, '127.0.0.1', () => {
            server.off('error', onError);
            const addr = server.address() as AddressInfo | null;
            this.actualPort = addr ? addr.port : portToTry;
            resolve(this.actualPort);
          });
        } catch (err) {
          server.off('error', onError);
          onError(err as NodeJS.ErrnoException);
        }
      };

      tryListen(this.desiredPort);
    });
  }

  private _recordLastActiveProject(
    req: http.IncomingMessage,
    projectParam: string | null,
    targetDir: string,
    authoritativeDir: boolean
  ): void {
    if (!authoritativeDir || !targetDir) return;
    const source = String(req.headers['x-scriptdeck-source'] || '').trim().toLowerCase();
    if (source === 'ui-browse') return;
    const meta = this._resolveProjectMeta(projectParam, targetDir);
    this.lastActiveProject = {
      dir: meta.dir || targetDir,
      labels: meta.labels || [],
      updatedAt: Date.now()
    };
  }

  private _resolveTargetContext(proj: string | null): { targetDir: string; authoritativeDir: boolean } {
    if (!proj) {
      return { targetDir: this.packageWatcher.workspaceDir, authoritativeDir: false };
    }
    const targetDir = this.projectResolver.resolveProject(proj);
    const trimmed = proj.trim();
    const lower = trimmed.toLowerCase();
    const normTarget = this.projectResolver.normalizeDiskPath(targetDir);
    const normDefault = this.projectResolver.normalizeDiskPath(this.packageWatcher.workspaceDir);
    let dirExists = false;
    try {
      const decoded = trimmed.startsWith('file://')
        ? this.projectResolver.normalizeDiskPath(trimmed)
        : trimmed;
      const resolved = decoded ? path.resolve(decoded) : '';
      dirExists = Boolean(resolved) && fs.existsSync(resolved) && fs.statSync(resolved).isDirectory();
    } catch {}
    const isKnown =
      this.projectResolver.projectMap.has(lower) ||
      dirExists ||
      normalizeProjectKey(normTarget) !== normalizeProjectKey(normDefault);
    return { targetDir, authoritativeDir: isKnown };
  }

  stop(): Promise<void> {
    this.processManager.portMonitor?.stop();
    this.projectResolver.stopWatching?.();
    if (this.wsHeartbeatTimer) {
      clearInterval(this.wsHeartbeatTimer);
      this.wsHeartbeatTimer = null;
    }
    if (this.sseHeartbeatTimer) {
      clearInterval(this.sseHeartbeatTimer);
      this.sseHeartbeatTimer = null;
    }
    for (const clientRes of Array.from(this.sseClients)) {
      try { clientRes.end(); } catch {}
    }
    this.sseClients.clear();
    return new Promise((resolve) => {
      if (this.wss) {
        for (const client of this.wss.clients) {
          try { client.terminate(); } catch {}
        }
        this.wss.close();
      }
      if (this.httpServer) {
        this.httpServer.close(() => resolve());
        if (typeof this.httpServer.closeAllConnections === 'function') {
          this.httpServer.closeAllConnections();
        }
      } else {
        resolve();
      }
    });
  }
}
