import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function readJsonQuiet(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/**
 * Resolves the ScriptDeck hook module (`hook.js`) or fallback CLI entry from
 * `hooks/cli-path.json`, staged `~/.scriptdeck/current.json`, or repo paths.
 */
export function resolveHookTarget(options = {}) {
  const hookDir = options.hookDir || __dirname;
  const homeDir = options.homeDir || os.homedir();
  const env = options.env || process.env;
  const scriptdeckHome = options.scriptdeckHome
    || (env.SCRIPTDECK_HOME && env.SCRIPTDECK_HOME.trim() ? path.resolve(env.SCRIPTDECK_HOME.trim()) : path.join(homeDir, '.scriptdeck'));

  // 1. Setup-recorded cli-path.json inside ~/.gemini/config/plugins/scriptdeck/hooks/
  const recorded = readJsonQuiet(path.join(hookDir, 'cli-path.json'));
  if (recorded) {
    if (recorded.hookModule && fs.existsSync(recorded.hookModule)) {
      return { kind: 'module', path: recorded.hookModule };
    }
    if (recorded.cliEntry) {
      const siblingHook = path.resolve(path.dirname(recorded.cliEntry), '../src/hook.js');
      if (fs.existsSync(siblingHook)) {
        return { kind: 'module', path: siblingHook };
      }
    }
  }

  // 2. Staged ~/.scriptdeck/current.json -> versions/<version>/apps/cli/src/hook.js
  const current = readJsonQuiet(path.join(scriptdeckHome, 'current.json'));
  if (current?.version) {
    const stagedHook = path.join(scriptdeckHome, 'versions', String(current.version), 'apps', 'cli', 'src', 'hook.js');
    if (fs.existsSync(stagedHook)) {
      return { kind: 'module', path: stagedHook };
    }
  }

  if (recorded?.cliEntry && fs.existsSync(recorded.cliEntry)) {
    return { kind: 'cli-script', path: recorded.cliEntry };
  }

  const launchCli = path.join(scriptdeckHome, 'launch-cli.mjs');
  if (fs.existsSync(launchCli)) {
    return { kind: 'cli-script', path: launchCli };
  }

  // 3. Source-checkout fallback (when running directly from monorepo apps/antigravity/hooks)
  const devHook = path.resolve(hookDir, '../../cli/src/hook.js');
  if (fs.existsSync(devHook)) {
    return { kind: 'module', path: devHook };
  }

  return { kind: 'path-bin', command: options.pathBin || 'scriptdeck' };
}

/**
 * Executes the Antigravity PreToolUse hook, failing open on any missing runtime or error.
 */
export async function runPluginHook(options = {}) {
  const readStdin = options.readStdin || (() => fs.readFileSync(0, 'utf8'));
  const writeStdout = options.writeStdout || ((text) => process.stdout.write(text));
  const env = options.env || process.env;

  try {
    const raw = await readStdin();
    const target = resolveHookTarget(options);

    if (target.kind === 'module') {
      const mod = await import(pathToFileURL(target.path).href);
      await mod.runHookCommand({
        client: 'antigravity',
        homeDir: options.homeDir,
        configPath: options.configPath,
        env,
        readStdin: () => raw,
        writeStdout
      });
      return;
    }

    const spawnFn = options.spawnSyncFn || spawnSync;
    const nodeExec = options.nodePath || process.execPath;
    const res = target.kind === 'cli-script'
      ? spawnFn(nodeExec, [target.path, 'hook', 'antigravity'], { input: raw, encoding: 'utf8', env, timeout: 4000 })
      : spawnFn(target.command, ['hook', 'antigravity'], { input: raw, encoding: 'utf8', env, timeout: 4000, shell: process.platform === 'win32' });

    if (res && res.status === 0 && typeof res.stdout === 'string' && res.stdout.trim()) {
      JSON.parse(res.stdout);
      writeStdout(res.stdout.endsWith('\n') ? res.stdout : `${res.stdout}\n`);
      return;
    }
  } catch {}

  writeStdout('{"decision":"allow"}\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  runPluginHook().catch(() => {
    process.stdout.write('{"decision":"allow"}\n');
  });
}
