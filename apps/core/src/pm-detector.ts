import fs from 'node:fs';
import path from 'node:path';

export interface PackageManagerInfo {
  name: string;
  command: string;
  runArgs: string[];
  detectedBy?: string | undefined;
}

export interface PackageJsonLike {
  name?: string | undefined;
  packageManager?: string | null | undefined;
  scripts?: Record<string, unknown> | null | undefined;
}

/**
 * Supported package managers and their run argument conventions
 */
export const PACKAGE_MANAGERS: Record<string, PackageManagerInfo> = {
  pnpm: { name: 'pnpm', command: 'pnpm', runArgs: ['run'] },
  yarn: { name: 'yarn', command: 'yarn', runArgs: [] },
  bun: { name: 'bun', command: 'bun', runArgs: ['run'] },
  npm: { name: 'npm', command: 'npm', runArgs: ['run'] }
};

/**
 * Detects the preferred package manager for a given directory and package.json content.
 *
 * Precedence:
 * 1. package.json "packageManager" field (e.g. "pnpm@9.1.0")
 * 2. Workspace root lockfile:
 *    - pnpm-lock.yaml -> pnpm
 *    - yarn.lock -> yarn
 *    - bun.lockb or bun.lock -> bun
 *    - package-lock.json -> npm
 * 3. Default fallback -> npm
 */
export function detectPackageManager(
  workspaceDir: string,
  packageJsonObj: PackageJsonLike | null = null
): PackageManagerInfo & { detectedBy: string } {
  // 1. Check package.json "packageManager" field
  if (packageJsonObj && typeof packageJsonObj.packageManager === 'string') {
    const pmField = packageJsonObj.packageManager.trim().toLowerCase();
    for (const key of Object.keys(PACKAGE_MANAGERS)) {
      const entry = PACKAGE_MANAGERS[key];
      if (entry && pmField.startsWith(key)) {
        return {
          ...entry,
          detectedBy: `package.json packageManager (${packageJsonObj.packageManager})`
        };
      }
    }
  }

  // 2. Check lockfiles
  if (workspaceDir && fs.existsSync(workspaceDir)) {
    if (fs.existsSync(path.join(workspaceDir, 'pnpm-lock.yaml'))) {
      return { ...PACKAGE_MANAGERS.pnpm!, detectedBy: 'pnpm-lock.yaml' };
    }
    if (fs.existsSync(path.join(workspaceDir, 'yarn.lock'))) {
      return { ...PACKAGE_MANAGERS.yarn!, detectedBy: 'yarn.lock' };
    }
    if (fs.existsSync(path.join(workspaceDir, 'bun.lockb')) || fs.existsSync(path.join(workspaceDir, 'bun.lock'))) {
      return { ...PACKAGE_MANAGERS.bun!, detectedBy: 'bun lockfile' };
    }
    if (fs.existsSync(path.join(workspaceDir, 'package-lock.json'))) {
      return { ...PACKAGE_MANAGERS.npm!, detectedBy: 'package-lock.json' };
    }
  }

  // 3. Fallback
  return { ...PACKAGE_MANAGERS.npm!, detectedBy: 'default fallback' };
}

/**
 * Builds the executable command and argument list for running a script.
 */
export function buildScriptCommand(
  pm: PackageManagerInfo | null | undefined,
  scriptName: string
): { command: string; args: string[] } {
  const resolved = pm || PACKAGE_MANAGERS.npm!;
  return {
    command: resolved.command,
    args: [...resolved.runArgs, scriptName]
  };
}
