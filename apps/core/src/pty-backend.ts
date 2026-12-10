export interface PtySpawnOptions {
  name: string;
  cols: number;
  rows: number;
  cwd: string;
  useConpty?: boolean | undefined;
  useConptyDll?: boolean | undefined;
  env: Record<string, string | undefined>;
}

export interface PtyHandle {
  pid: number;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  onData(cb: (data: string) => void): void;
  onExit(cb: (event: { exitCode: number }) => void): void;
}

interface NodePtyModule {
  spawn(
    file: string,
    args: string[] | string,
    options: {
      name?: string;
      cols?: number;
      rows?: number;
      cwd?: string;
      useConpty?: boolean;
      useConptyDll?: boolean;
      env?: Record<string, string | undefined>;
    }
  ): {
    pid: number;
    write(data: string): void;
    resize(cols: number, rows: number): void;
    kill(signal?: string): void;
    onData(listener: (data: string) => void): void;
    onExit(listener: (e: { exitCode: number; signal?: number }) => void): void;
  };
}

interface BunTerminalInstance {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  close(): void;
}

interface BunSubprocessWithTerminal {
  pid: number;
  terminal?: BunTerminalInstance | undefined;
  exited: Promise<number>;
  kill(signal?: number | string): void;
}

interface BunGlobalLike {
  spawn?: (
    cmd: string[],
    options: {
      cwd?: string;
      env?: Record<string, string | undefined>;
      terminal: {
        cols: number;
        rows: number;
        name: string;
        data: (terminal: BunTerminalInstance, chunk: Uint8Array | string) => void;
      };
    }
  ) => BunSubprocessWithTerminal;
  Terminal?: unknown;
}

function getBunRuntime(): BunGlobalLike | null {
  const g = globalThis as { Bun?: BunGlobalLike };
  if (g.Bun && typeof g.Bun.spawn === 'function' && typeof g.Bun.Terminal === 'function') {
    return g.Bun;
  }
  return null;
}

let cachedNodePty: NodePtyModule | null = null;
let nodePtyLoadAttempted = false;

if (!getBunRuntime()) {
  nodePtyLoadAttempted = true;
  try {
    const mod = (await import('node-pty')) as { default?: NodePtyModule } & Partial<NodePtyModule>;
    const resolved = mod.default || mod;
    if (typeof resolved.spawn === 'function') {
      cachedNodePty = resolved as NodePtyModule;
    }
  } catch {}
}

export async function ensurePtyBackendReady(): Promise<boolean> {
  if (getBunRuntime()) return true;
  if (cachedNodePty) return true;
  if (nodePtyLoadAttempted) return false;
  nodePtyLoadAttempted = true;
  try {
    const mod = (await import('node-pty')) as { default?: NodePtyModule } & Partial<NodePtyModule>;
    const resolved = mod.default || mod;
    if (typeof resolved.spawn === 'function') {
      cachedNodePty = resolved as NodePtyModule;
      return true;
    }
  } catch {}
  return false;
}

export function isPtyBackendAvailable(): boolean {
  return Boolean(getBunRuntime() || cachedNodePty);
}

export function spawnPtyProcess(file: string, args: string[], options: PtySpawnOptions): PtyHandle {
  const bun = getBunRuntime();
  if (bun && typeof bun.spawn === 'function') {
    const decoder = new TextDecoder();
    const dataListeners: Array<(data: string) => void> = [];
    const exitListeners: Array<(event: { exitCode: number }) => void> = [];
    const bufferedData: string[] = [];
    let settledExit: { exitCode: number } | null = null;

    const proc = bun.spawn([file, ...args], {
      cwd: options.cwd,
      env: options.env,
      terminal: {
        cols: options.cols,
        rows: options.rows,
        name: options.name,
        data(_term, chunk) {
          const text = typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
          if (!text) return;
          if (dataListeners.length === 0) {
            bufferedData.push(text);
          } else {
            for (const cb of dataListeners) cb(text);
          }
        }
      }
    });

    void proc.exited.then((exitCode) => {
      const tail = decoder.decode();
      if (tail) {
        if (dataListeners.length === 0) bufferedData.push(tail);
        else for (const cb of dataListeners) cb(tail);
      }
      try { proc.terminal?.close(); } catch {}
      settledExit = { exitCode };
      for (const cb of exitListeners) cb(settledExit);
    });

    return {
      pid: proc.pid,
      write(data: string) {
        proc.terminal?.write(data);
      },
      resize(cols: number, rows: number) {
        proc.terminal?.resize(cols, rows);
      },
      kill() {
        try { proc.terminal?.close(); } catch {}
        try { proc.kill(); } catch {}
      },
      onData(cb) {
        dataListeners.push(cb);
        while (bufferedData.length > 0) {
          const next = bufferedData.shift();
          if (next) cb(next);
        }
      },
      onExit(cb) {
        exitListeners.push(cb);
        if (settledExit) {
          cb(settledExit);
        }
      }
    };
  }

  if (!cachedNodePty) {
    throw new Error('No PTY backend available');
  }

  const ptyOptions: {
    name?: string;
    cols?: number;
    rows?: number;
    cwd?: string;
    useConpty?: boolean;
    useConptyDll?: boolean;
    env?: Record<string, string | undefined>;
  } = {
    name: options.name,
    cols: options.cols,
    rows: options.rows,
    cwd: options.cwd,
    env: options.env
  };
  if (options.useConpty !== undefined) {
    ptyOptions.useConpty = options.useConpty;
  }
  if (options.useConptyDll !== undefined) {
    ptyOptions.useConptyDll = options.useConptyDll;
  } else if (process.platform === 'win32' && options.useConpty !== false) {
    ptyOptions.useConptyDll = true;
  }

  const ptyProcess = cachedNodePty.spawn(file, args, ptyOptions);
  const disposeWindowsConoutWorker = () => {
    try {
      const worker = (
        ptyProcess as unknown as { _agent?: { _conoutSocketWorker?: { dispose?: () => void } } }
      )._agent?._conoutSocketWorker;
      worker?.dispose?.();
    } catch {}
  };

  return {
    pid: ptyProcess.pid,
    write(data: string) {
      ptyProcess.write(data);
    },
    resize(cols: number, rows: number) {
      ptyProcess.resize(cols, rows);
    },
    kill() {
      ptyProcess.kill();
    },
    onData(cb) {
      ptyProcess.onData(cb);
    },
    onExit(cb) {
      ptyProcess.onExit(({ exitCode }) => {
        if (process.platform === 'win32') {
          disposeWindowsConoutWorker();
        }
        cb({ exitCode });
      });
    }
  };
}
