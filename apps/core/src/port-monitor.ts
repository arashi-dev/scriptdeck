import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import {
  formatExposedEndpoint,
  type EndpointProtocol,
  type ExposedEndpoint
} from '@scriptdeck/shared';

export interface PortLogEntry {
  text: string;
}

export interface MonitoredScriptInput {
  key: string;
  pid: number;
  activeRunId: number;
  logEntries: readonly PortLogEntry[];
  currentPorts: readonly ExposedEndpoint[];
}

export interface RawListeningSocket {
  ip: string;
  port: number;
  pid: number;
  processName?: string | null | undefined;
}

export interface ProcessNode {
  pid: number;
  ppid: number;
  pgid?: number | undefined;
  name?: string | null | undefined;
}

export interface PortMonitorCollectorDeps {
  platform?: NodeJS.Platform | undefined;
  endianness?: 'BE' | 'LE' | undefined;
  execFileAsync?: ((
    file: string,
    args: string[],
    opts: { windowsHide?: boolean; timeout?: number }
  ) => Promise<string>) | undefined;
  readFileFn?: ((filePath: string, encoding: BufferEncoding) => string) | undefined;
  readdirFn?: ((dirPath: string) => string[]) | undefined;
  readlinkFn?: ((linkPath: string) => string) | undefined;
  networkInterfacesFn?: (() => NodeJS.Dict<os.NetworkInterfaceInfo[]>) | undefined;
  steadyIntervalMs?: number | undefined;
  burstDelaysMs?: number[] | undefined;
}

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const CSI_C1 = String.fromCharCode(0x9b);
const OSC_RE = new RegExp(`${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)`, 'g');
const CSI_RE = new RegExp(
  `[${ESC}${CSI_C1}][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><~]|${ESC}(?:[@-Z\\\\-_]|\\[[0-?]*[ -/]*[@-~])`,
  'g'
);
const CTRL_RE = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(8)}${String.fromCharCode(11)}${String.fromCharCode(12)}${String.fromCharCode(14)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`,
  'g'
);

const LOG_URL_RE = /\b(https?|wss?):\/\/(\[[^\]]+\]|[^\s/:?#]+):(\d{1,5})\b/gi;

function defaultExecFileAsync(
  file: string,
  args: string[],
  opts: { windowsHide?: boolean; timeout?: number }
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        windowsHide: opts.windowsHide ?? true,
        timeout: opts.timeout ?? 4000,
        maxBuffer: 8 * 1024 * 1024
      },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(typeof stdout === 'string' ? stdout : String(stdout || ''));
      }
    );
  });
}

function stripLogAnsi(text: string): string {
  return text.replace(OSC_RE, '').replace(CSI_RE, '').replace(CTRL_RE, '');
}

function normalizeBoundIp(rawIp: string): string {
  let clean = String(rawIp || '').trim().replace(/^\[|\]$/g, '');
  const pctIdx = clean.indexOf('%');
  if (pctIdx !== -1) {
    clean = clean.slice(0, pctIdx);
  }
  if (clean === '*') return '0.0.0.0';
  if (/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.test(clean)) {
    return clean.replace(/^::ffff:/i, '');
  }
  return clean;
}

function parseAddressToken(token: string): { ip: string; port: number } | null {
  const trimmed = String(token || '').trim();
  if (!trimmed) return null;

  let rawIp = '';
  let rawPort = '';
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx === -1 || trimmed[closeIdx + 1] !== ':') return null;
    rawIp = trimmed.slice(1, closeIdx);
    rawPort = trimmed.slice(closeIdx + 2);
  } else {
    const lastColon = trimmed.lastIndexOf(':');
    if (lastColon === -1) return null;
    rawIp = trimmed.slice(0, lastColon);
    rawPort = trimmed.slice(lastColon + 1);
  }

  const port = Number(rawPort);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  const ip = normalizeBoundIp(rawIp);
  if (!ip) return null;
  return { ip, port };
}

/**
 * Parses `netstat -ano` output on Windows for TCP sockets in LISTENING state.
 */
export function parseWindowsNetstatOutput(output: string): RawListeningSocket[] {
  const sockets: RawListeningSocket[] = [];
  for (const rawLine of String(output || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 5) continue;
    const proto = (parts[0] || '').toUpperCase();
    if (proto !== 'TCP') continue;

    const localToken = parts[1] || '';
    const foreignToken = parts[2] || '';
    const stateToken = (parts[3] || '').toUpperCase();
    const pid = Number(parts[4]);

    if (!Number.isInteger(pid) || pid <= 0) continue;
    // Standard English Windows emits LISTENING; fallback check handles localized builds where foreign port is :0
    const isListening = stateToken === 'LISTENING' || foreignToken.endsWith(':0');
    if (!isListening) continue;

    const parsed = parseAddressToken(localToken);
    if (!parsed) continue;

    sockets.push({
      ip: parsed.ip,
      port: parsed.port,
      pid
    });
  }
  return sockets;
}

/**
 * Parses `Get-CimInstance Win32_Process` pipe-delimited `pid|ppid|name` lines.
 */
export function parseWindowsCimProcessOutput(output: string): ProcessNode[] {
  const nodes: ProcessNode[] = [];
  for (const rawLine of String(output || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const firstSep = line.indexOf('|');
    if (firstSep === -1) continue;
    const secondSep = line.indexOf('|', firstSep + 1);
    if (secondSep === -1) continue;

    const pid = Number(line.slice(0, firstSep));
    const ppid = Number(line.slice(firstSep + 1, secondSep));
    const name = line.slice(secondSep + 1).trim() || null;
    if (!Number.isInteger(pid) || pid <= 0) continue;
    nodes.push({
      pid,
      ppid: Number.isInteger(ppid) ? ppid : 0,
      name
    });
  }
  return nodes;
}

/**
 * Parses POSIX `ps -axo pid=,ppid=,pgid=,comm=` output.
 */
export function parsePosixPsOutput(output: string): ProcessNode[] {
  const nodes: ProcessNode[] = [];
  for (const rawLine of String(output || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    const ppid = Number(match[2]);
    const pgid = Number(match[3]);
    const rawComm = (match[4] || '').trim();
    const name = rawComm ? path.basename(rawComm) : null;
    if (!Number.isInteger(pid) || pid <= 0) continue;
    nodes.push({ pid, ppid, pgid, name });
  }
  return nodes;
}

/**
 * Parses `lsof -nP -iTCP -sTCP:LISTEN -F pcn` machine-readable output on macOS/POSIX.
 */
export function parseLsofOutput(output: string): RawListeningSocket[] {
  const sockets: RawListeningSocket[] = [];
  let currentPid = 0;
  let currentName: string | null = null;

  for (const rawLine of String(output || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const tag = line[0];
    const value = line.slice(1);
    if (tag === 'p') {
      currentPid = Number(value);
      currentName = null;
    } else if (tag === 'c') {
      currentName = value || null;
    } else if (tag === 'n' && currentPid > 0) {
      const parsed = parseAddressToken(value);
      if (parsed) {
        sockets.push({
          ip: parsed.ip,
          port: parsed.port,
          pid: currentPid,
          processName: currentName
        });
      }
    }
  }
  return sockets;
}

function decodeProcHexIpv4(hex: string, endianness: 'BE' | 'LE'): string | null {
  if (!/^[0-9a-fA-F]{8}$/.test(hex)) return null;
  const bytes = [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
    parseInt(hex.slice(6, 8), 16)
  ];
  const ordered = endianness === 'LE' ? bytes.reverse() : bytes;
  return ordered.join('.');
}

function compressIpv6Groups(groups: string[]): string {
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;

  for (let i = 0; i < groups.length; i++) {
    if (groups[i] === '0') {
      if (curStart === -1) curStart = i;
      curLen++;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }

  if (bestLen < 2) {
    return groups.join(':');
  }
  const before = groups.slice(0, bestStart).join(':');
  const after = groups.slice(bestStart + bestLen).join(':');
  return `${before}::${after}`;
}

function decodeProcHexIpv6(hex: string, endianness: 'BE' | 'LE'): string | null {
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) return null;
  const bytes: number[] = [];
  for (let w = 0; w < 4; w++) {
    const word = hex.slice(w * 8, w * 8 + 8);
    const wordBytes = [
      parseInt(word.slice(0, 2), 16),
      parseInt(word.slice(2, 4), 16),
      parseInt(word.slice(4, 6), 16),
      parseInt(word.slice(6, 8), 16)
    ];
    if (endianness === 'LE') wordBytes.reverse();
    bytes.push(...wordBytes);
  }

  // IPv4-mapped IPv6 (::ffff:a.b.c.d)
  const isV4Mapped =
    bytes.slice(0, 10).every((b) => b === 0) &&
    bytes[10] === 0xff &&
    bytes[11] === 0xff;
  if (isV4Mapped) {
    return `${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`;
  }

  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) {
    const val = ((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0);
    groups.push(val.toString(16));
  }
  return compressIpv6Groups(groups);
}

/**
 * Parses Linux `/proc/net/tcp` or `/proc/net/tcp6` entries in `TCP_LISTEN` (`0A`) state.
 */
export function parseLinuxProcNetTcp(
  content: string,
  isIpv6: boolean,
  endianness: 'BE' | 'LE' = os.endianness()
): Array<{ ip: string; port: number; inode: string }> {
  const results: Array<{ ip: string; port: number; inode: string }> = [];
  const lines = String(content || '').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('sl')) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 10) continue;

    const localAddr = parts[1] || '';
    const state = (parts[3] || '').toUpperCase();
    const inode = parts[9] || '';
    if (state !== '0A' || !inode || inode === '0') continue;

    const colonIdx = localAddr.indexOf(':');
    if (colonIdx === -1) continue;
    const hexIp = localAddr.slice(0, colonIdx);
    const hexPort = localAddr.slice(colonIdx + 1);
    const port = parseInt(hexPort, 16);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) continue;

    const ip = isIpv6
      ? decodeProcHexIpv6(hexIp, endianness)
      : decodeProcHexIpv4(hexIp, endianness);
    if (!ip) continue;

    results.push({ ip, port, inode });
  }

  return results;
}

/**
 * Parses `/proc/<pid>/stat` into a ProcessNode.
 */
export function parseLinuxProcStat(statLine: string): ProcessNode | null {
  const trimmed = String(statLine || '').trim();
  const openParen = trimmed.indexOf('(');
  const closeParen = trimmed.lastIndexOf(')');
  if (openParen === -1 || closeParen <= openParen) return null;

  const pid = Number(trimmed.slice(0, openParen).trim());
  const name = trimmed.slice(openParen + 1, closeParen).trim() || null;
  const rest = trimmed.slice(closeParen + 1).trim().split(/\s+/);
  // rest[0] = state, rest[1] = ppid, rest[2] = pgrp
  const ppid = Number(rest[1]);
  const pgid = Number(rest[2]);
  if (!Number.isInteger(pid) || pid <= 0) return null;

  return {
    pid,
    ppid: Number.isInteger(ppid) ? ppid : 0,
    pgid: Number.isInteger(pgid) ? pgid : 0,
    name
  };
}

/**
 * Collects all descendant PIDs from `rootPid` using parent-child edges (and POSIX PGID match when enabled).
 */
export function collectDescendantPids(
  rootPid: number,
  processes: readonly ProcessNode[],
  matchProcessGroup = false
): Map<number, string | null> {
  const childrenMap = new Map<number, ProcessNode[]>();
  const pidNameMap = new Map<number, string | null>();
  const result = new Map<number, string | null>();

  for (const proc of processes) {
    pidNameMap.set(proc.pid, proc.name ?? null);
    const list = childrenMap.get(proc.ppid);
    if (list) list.push(proc);
    else childrenMap.set(proc.ppid, [proc]);

    if (matchProcessGroup && proc.pgid === rootPid) {
      result.set(proc.pid, proc.name ?? null);
    }
  }

  const queue: number[] = [rootPid];
  result.set(rootPid, pidNameMap.get(rootPid) ?? null);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const children = childrenMap.get(cur) || [];
    for (const child of children) {
      if (!result.has(child.pid)) {
        result.set(child.pid, child.name ?? null);
        queue.push(child.pid);
      }
    }
  }

  return result;
}

/**
 * Builds the set of local host aliases allowed when matching log URLs to OS listening sockets.
 */
export function buildLocalHostSet(
  boundIps: readonly string[] = [],
  interfacesDict: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()
): Set<string> {
  const hosts = new Set<string>(['localhost', '127.0.0.1', '0.0.0.0', '::', '::1']);
  for (const ip of boundIps) {
    const norm = normalizeBoundIp(ip).toLowerCase();
    if (norm) hosts.add(norm);
  }
  for (const entries of Object.values(interfacesDict || {})) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (entry?.address) {
        hosts.add(normalizeBoundIp(entry.address).toLowerCase());
      }
    }
  }
  return hosts;
}

/**
 * Scans recent ANSI-stripped stdout/stderr logs for local URLs matching verified listening ports.
 * Prefers `http`/`https` over `ws`/`wss` when both are logged for the exact same port.
 */
export function extractLocalLogSchemes(
  logEntries: readonly PortLogEntry[],
  boundPorts: ReadonlySet<number>,
  localHosts: ReadonlySet<string>,
  maxTailEntries = 200
): Map<number, EndpointProtocol> {
  const perPort = new Map<number, { http?: 'http' | 'https'; ws?: 'ws' | 'wss' }>();
  if (boundPorts.size === 0 || !Array.isArray(logEntries) || logEntries.length === 0) {
    return new Map();
  }

  const tail = logEntries.slice(-maxTailEntries);
  for (const entry of tail) {
    if (!entry?.text) continue;
    const clean = stripLogAnsi(entry.text);
    LOG_URL_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = LOG_URL_RE.exec(clean)) !== null) {
      const scheme = (match[1] || '').toLowerCase() as EndpointProtocol;
      const rawHost = (match[2] || '').replace(/^\[|\]$/g, '').toLowerCase();
      const port = Number(match[3]);
      if (!boundPorts.has(port)) continue;
      if (!localHosts.has(rawHost)) continue;

      const cur = perPort.get(port) || {};
      if (scheme === 'http' || scheme === 'https') {
        cur.http = scheme;
      } else if (scheme === 'ws' || scheme === 'wss') {
        cur.ws = scheme;
      }
      perPort.set(port, cur);
    }
  }

  const resolved = new Map<number, EndpointProtocol>();
  for (const [port, found] of perPort.entries()) {
    if (found.http) resolved.set(port, found.http);
    else if (found.ws) resolved.set(port, found.ws);
  }
  return resolved;
}

export function sortAndDeduplicateEndpoints(endpoints: readonly ExposedEndpoint[]): ExposedEndpoint[] {
  const seen = new Set<string>();
  const deduped: ExposedEndpoint[] = [];

  for (const ep of endpoints) {
    const key = `${ep.ip}|${ep.port}|${ep.protocol ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(ep);
  }

  deduped.sort((a, b) => {
    if (a.port !== b.port) return a.port - b.port;
    const aV6 = a.ip.includes(':') ? 1 : 0;
    const bV6 = b.ip.includes(':') ? 1 : 0;
    if (aV6 !== bV6) return aV6 - bV6;
    return a.ip.localeCompare(b.ip);
  });

  return deduped;
}

export function endpointsEqual(
  a: readonly ExposedEndpoint[] | null | undefined,
  b: readonly ExposedEndpoint[] | null | undefined
): boolean {
  const listA = Array.isArray(a) ? a : [];
  const listB = Array.isArray(b) ? b : [];
  if (listA.length !== listB.length) return false;
  for (let i = 0; i < listA.length; i++) {
    const itemA = listA[i];
    const itemB = listB[i];
    if (!itemA || !itemB) return false;
    if (
      itemA.ip !== itemB.ip ||
      itemA.port !== itemB.port ||
      itemA.protocol !== itemB.protocol ||
      itemA.display !== itemB.display ||
      (itemA.pid ?? null) !== (itemB.pid ?? null)
    ) {
      return false;
    }
  }
  return true;
}

interface WindowsRunCache {
  runId: number;
  rootPid: number;
  descendants: Map<number, string | null>;
  nonDescendants: Set<number>;
}

export class PortMonitor {
  private readonly getActiveScripts: () => MonitoredScriptInput[];
  private readonly onPortsChanged: (key: string, ports: ExposedEndpoint[]) => void;
  private readonly platform: NodeJS.Platform;
  private readonly endianness: 'BE' | 'LE';
  private readonly execFileAsync: NonNullable<PortMonitorCollectorDeps['execFileAsync']>;
  private readonly readFileFn: NonNullable<PortMonitorCollectorDeps['readFileFn']>;
  private readonly readdirFn: NonNullable<PortMonitorCollectorDeps['readdirFn']>;
  private readonly readlinkFn: NonNullable<PortMonitorCollectorDeps['readlinkFn']>;
  private readonly networkInterfacesFn: NonNullable<PortMonitorCollectorDeps['networkInterfacesFn']>;
  private readonly steadyIntervalMs: number;
  private readonly burstDelaysMs: number[];

  private steadyTimer: ReturnType<typeof setInterval> | null = null;
  private burstTimers = new Set<ReturnType<typeof setTimeout>>();
  private pollInFlight: Promise<void> | null = null;
  private winCaches = new Map<string, WindowsRunCache>();

  constructor(
    getActiveScripts: () => MonitoredScriptInput[],
    onPortsChanged: (key: string, ports: ExposedEndpoint[]) => void,
    deps: PortMonitorCollectorDeps = {}
  ) {
    this.getActiveScripts = getActiveScripts;
    this.onPortsChanged = onPortsChanged;
    this.platform = deps.platform ?? process.platform;
    this.endianness = deps.endianness ?? os.endianness();
    this.execFileAsync = deps.execFileAsync ?? defaultExecFileAsync;
    this.readFileFn = deps.readFileFn ?? ((p, enc) => fs.readFileSync(p, enc));
    this.readdirFn = deps.readdirFn ?? ((p) => fs.readdirSync(p));
    this.readlinkFn = deps.readlinkFn ?? ((p) => fs.readlinkSync(p));
    this.networkInterfacesFn = deps.networkInterfacesFn ?? (() => os.networkInterfaces());
    this.steadyIntervalMs = deps.steadyIntervalMs ?? 2500;
    this.burstDelaysMs = deps.burstDelaysMs ?? [250, 750, 1500];
  }

  notifyScriptStarted(): void {
    this.ensureSteadyPolling();
    for (const delay of this.burstDelaysMs) {
      const timer = setTimeout(() => {
        this.burstTimers.delete(timer);
        void this.pollOnce();
      }, delay);
      timer.unref?.();
      this.burstTimers.add(timer);
    }
  }

  notifyScriptEnded(key?: string): void {
    if (key) {
      this.winCaches.delete(key);
    }
    const active = this.getActiveScripts();
    if (active.length === 0) {
      this.stopTimers();
      this.winCaches.clear();
    }
  }

  stop(): void {
    this.stopTimers();
    this.winCaches.clear();
  }

  private ensureSteadyPolling(): void {
    if (this.steadyTimer) return;
    this.steadyTimer = setInterval(() => {
      void this.pollOnce();
    }, this.steadyIntervalMs);
    this.steadyTimer.unref?.();
  }

  private stopTimers(): void {
    if (this.steadyTimer) {
      clearInterval(this.steadyTimer);
      this.steadyTimer = null;
    }
    for (const t of this.burstTimers) {
      clearTimeout(t);
    }
    this.burstTimers.clear();
  }

  async pollOnce(): Promise<void> {
    if (this.pollInFlight) {
      return this.pollInFlight;
    }

    const active = this.getActiveScripts().filter((s) => Number.isInteger(s.pid) && s.pid > 0);
    if (active.length === 0) {
      this.stopTimers();
      this.winCaches.clear();
      return;
    }

    this.pollInFlight = this.executePoll(active).finally(() => {
      this.pollInFlight = null;
    });
    return this.pollInFlight;
  }

  private async executePoll(active: MonitoredScriptInput[]): Promise<void> {
    let perScriptSockets: Map<string, RawListeningSocket[]>;
    try {
      if (this.platform === 'win32') {
        perScriptSockets = await this.collectWindows(active);
      } else if (this.platform === 'darwin') {
        perScriptSockets = await this.collectDarwin(active);
      } else {
        perScriptSockets = this.collectLinux(active);
      }
    } catch {
      return;
    }

    const interfaces = this.networkInterfacesFn();
    for (const script of active) {
      const rawSockets = perScriptSockets.get(script.key) || [];
      const boundPorts = new Set<number>(rawSockets.map((s) => s.port));
      const localHosts = buildLocalHostSet(rawSockets.map((s) => s.ip), interfaces);
      const schemeByPort = extractLocalLogSchemes(script.logEntries, boundPorts, localHosts);

      const endpoints: ExposedEndpoint[] = rawSockets.map((sock) => {
        const protocol = schemeByPort.get(sock.port) ?? null;
        const base: ExposedEndpoint = {
          ip: sock.ip,
          port: sock.port,
          transport: 'tcp',
          protocol,
          display: formatExposedEndpoint({ ip: sock.ip, port: sock.port, protocol }),
          pid: sock.pid,
          processName: sock.processName ?? null
        };
        return base;
      });

      const sorted = sortAndDeduplicateEndpoints(endpoints);
      if (!endpointsEqual(script.currentPorts, sorted)) {
        this.onPortsChanged(script.key, sorted);
      }
    }
  }

  private async collectWindows(active: MonitoredScriptInput[]): Promise<Map<string, RawListeningSocket[]>> {
    const result = new Map<string, RawListeningSocket[]>();
    const netstatOut = await this.execFileAsync('netstat', ['-ano'], { windowsHide: true });
    const listening = parseWindowsNetstatOutput(netstatOut);
    if (listening.length === 0) {
      return result;
    }

    const listeningPids = new Set<number>(listening.map((s) => s.pid));

    // Sync cache per active run & check whether any listening PID is unclassified
    let needsProcessTreeRefresh = false;
    for (const script of active) {
      let cache = this.winCaches.get(script.key);
      if (!cache || cache.runId !== script.activeRunId || cache.rootPid !== script.pid) {
        cache = {
          runId: script.activeRunId,
          rootPid: script.pid,
          descendants: new Map([[script.pid, null]]),
          nonDescendants: new Set()
        };
        this.winCaches.set(script.key, cache);
      }

      for (const pid of listeningPids) {
        if (!cache.descendants.has(pid) && !cache.nonDescendants.has(pid)) {
          needsProcessTreeRefresh = true;
          break;
        }
      }
    }

    if (needsProcessTreeRefresh) {
      const cimCmd =
        'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId)|$($_.ParentProcessId)|$($_.Name)" }';
      const cimOut = await this.execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', cimCmd],
        { windowsHide: true }
      );
      const nodes = parseWindowsCimProcessOutput(cimOut);
      const nodeByPid = new Map<number, ProcessNode>(nodes.map((n) => [n.pid, n]));

      for (const script of active) {
        const cache = this.winCaches.get(script.key)!;
        // Prune dead PIDs to avoid PID-reuse false positives
        for (const cachedPid of Array.from(cache.descendants.keys())) {
          if (cachedPid !== script.pid && !nodeByPid.has(cachedPid)) {
            cache.descendants.delete(cachedPid);
          }
        }
        for (const nonPid of Array.from(cache.nonDescendants)) {
          if (!nodeByPid.has(nonPid)) {
            cache.nonDescendants.delete(nonPid);
          }
        }

        const freshTree = collectDescendantPids(script.pid, nodes, false);
        for (const [pid, name] of freshTree.entries()) {
          cache.descendants.set(pid, name);
        }

        // Also rescue descendants whose intermediate wrapper exited by checking parent chain against cached descendants
        for (const lpid of listeningPids) {
          if (cache.descendants.has(lpid)) continue;
          const chain: ProcessNode[] = [];
          let cursor = nodeByPid.get(lpid);
          const visited = new Set<number>();
          let belongs = false;
          while (cursor && !visited.has(cursor.pid)) {
            visited.add(cursor.pid);
            chain.push(cursor);
            if (cache.descendants.has(cursor.pid) || cache.descendants.has(cursor.ppid)) {
              belongs = true;
              break;
            }
            if (cursor.ppid <= 0) break;
            cursor = nodeByPid.get(cursor.ppid);
          }
          if (belongs) {
            for (const member of chain) {
              cache.descendants.set(member.pid, member.name ?? null);
            }
          } else {
            cache.nonDescendants.add(lpid);
          }
        }
      }
    }

    for (const script of active) {
      const cache = this.winCaches.get(script.key);
      if (!cache) continue;
      const owned = listening
        .filter((sock) => cache.descendants.has(sock.pid))
        .map((sock) => ({
          ...sock,
          processName: cache.descendants.get(sock.pid) ?? sock.processName ?? null
        }));
      result.set(script.key, owned);
    }

    return result;
  }

  private async collectDarwin(active: MonitoredScriptInput[]): Promise<Map<string, RawListeningSocket[]>> {
    const result = new Map<string, RawListeningSocket[]>();
    const [psOut, lsofOut] = await Promise.all([
      this.execFileAsync('ps', ['-axo', 'pid=,ppid=,pgid=,comm='], { windowsHide: true }),
      this.execFileAsync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pcn'], { windowsHide: true })
    ]);

    const processes = parsePosixPsOutput(psOut);
    const listening = parseLsofOutput(lsofOut);
    if (listening.length === 0) return result;

    for (const script of active) {
      const tree = collectDescendantPids(script.pid, processes, true);
      const owned = listening
        .filter((sock) => tree.has(sock.pid))
        .map((sock) => ({
          ...sock,
          processName: sock.processName ?? tree.get(sock.pid) ?? null
        }));
      result.set(script.key, owned);
    }
    return result;
  }

  private collectLinux(active: MonitoredScriptInput[]): Map<string, RawListeningSocket[]> {
    const result = new Map<string, RawListeningSocket[]>();
    const tcpRaw = this.safeReadFile('/proc/net/tcp');
    const tcp6Raw = this.safeReadFile('/proc/net/tcp6');
    const tcpSockets = [
      ...parseLinuxProcNetTcp(tcpRaw, false, this.endianness),
      ...parseLinuxProcNetTcp(tcp6Raw, true, this.endianness)
    ];
    if (tcpSockets.length === 0) return result;

    const socketByInode = new Map<string, Array<{ ip: string; port: number }>>();
    for (const sock of tcpSockets) {
      const list = socketByInode.get(sock.inode);
      if (list) list.push({ ip: sock.ip, port: sock.port });
      else socketByInode.set(sock.inode, [{ ip: sock.ip, port: sock.port }]);
    }

    const procEntries = this.safeReaddir('/proc');
    const processes: ProcessNode[] = [];
    for (const entry of procEntries) {
      if (!/^\d+$/.test(entry)) continue;
      const stat = this.safeReadFile(`/proc/${entry}/stat`);
      const node = parseLinuxProcStat(stat);
      if (node) processes.push(node);
    }

    for (const script of active) {
      const tree = collectDescendantPids(script.pid, processes, true);
      const owned: RawListeningSocket[] = [];
      for (const [pid, processName] of tree.entries()) {
        const fdDir = `/proc/${pid}/fd`;
        const fds = this.safeReaddir(fdDir);
        for (const fd of fds) {
          const target = this.safeReadlink(`${fdDir}/${fd}`);
          const match = target.match(/^socket:\[(\d+)\]$/);
          if (!match || !match[1]) continue;
          const matches = socketByInode.get(match[1]);
          if (!matches) continue;
          for (const m of matches) {
            owned.push({
              ip: m.ip,
              port: m.port,
              pid,
              processName
            });
          }
        }
      }
      result.set(script.key, owned);
    }

    return result;
  }

  private safeReadFile(filePath: string): string {
    try {
      return this.readFileFn(filePath, 'utf8');
    } catch {
      return '';
    }
  }

  private safeReaddir(dirPath: string): string[] {
    try {
      return this.readdirFn(dirPath);
    } catch {
      return [];
    }
  }

  private safeReadlink(linkPath: string): string {
    try {
      return this.readlinkFn(linkPath);
    } catch {
      return '';
    }
  }
}
