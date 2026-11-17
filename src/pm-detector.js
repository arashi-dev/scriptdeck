import fs from 'fs';
import path from 'path';

/**
 * Supported package managers and their run argument conventions
 */
export const PACKAGE_MANAGERS = {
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
 *
 * @param {string} workspaceDir - Directory containing package.json and lockfiles
 * @param {object} [packageJsonObj] - Parsed package.json object
 * @returns {{ name: string, command: string, runArgs: string[], detectedBy: string }}
 */
export function detectPackageManager(workspaceDir, packageJsonObj = null) {
  // 1. Check package.json "packageManager" field
  if (packageJsonObj && typeof packageJsonObj.packageManager === 'string') {
    const pmField = packageJsonObj.packageManager.trim().toLowerCase();
    for (const key of Object.keys(PACKAGE_MANAGERS)) {
      if (pmField.startsWith(key)) {
        return {
          ...PACKAGE_MANAGERS[key],
          detectedBy: `package.json packageManager (${packageJsonObj.packageManager})`
        };
      }
    }
  }

  // 2. Check lockfiles
  if (workspaceDir && fs.existsSync(workspaceDir)) {
    if (fs.existsSync(path.join(workspaceDir, 'pnpm-lock.yaml'))) {
      return { ...PACKAGE_MANAGERS.pnpm, detectedBy: 'pnpm-lock.yaml' };
    }
    if (fs.existsSync(path.join(workspaceDir, 'yarn.lock'))) {
      return { ...PACKAGE_MANAGERS.yarn, detectedBy: 'yarn.lock' };
    }
    if (fs.existsSync(path.join(workspaceDir, 'bun.lockb')) || fs.existsSync(path.join(workspaceDir, 'bun.lock'))) {
      return { ...PACKAGE_MANAGERS.bun, detectedBy: 'bun lockfile' };
    }
    if (fs.existsSync(path.join(workspaceDir, 'package-lock.json'))) {
      return { ...PACKAGE_MANAGERS.npm, detectedBy: 'package-lock.json' };
    }
  }

  // 3. Fallback
  return { ...PACKAGE_MANAGERS.npm, detectedBy: 'default fallback' };
}

/**
 * Builds the executable command and argument list for running a script.
 *
 * @param {object} pm - Package manager info returned by detectPackageManager
 * @param {string} scriptName - Name of script to run
 * @returns {{ command: string, args: string[] }}
 */
export function buildScriptCommand(pm, scriptName) {
  return {
    command: pm.command,
    args: [...pm.runArgs, scriptName]
  };
}
