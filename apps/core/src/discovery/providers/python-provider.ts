import fs from 'node:fs';
import path from 'node:path';
import type { DiscoveredScript, DiscoveryProvider } from './node-provider.ts';

export interface PyprojectScriptEntry {
  entrypoint: string;
  section: string;
}

export interface PythonRunnerInfo {
  name: string;
  command: string;
  runArgs: string[];
}

/**
 * Parses scripts from pyproject.toml sections ([project.scripts] and [tool.poetry.scripts]).
 */
export function parsePyprojectScripts(
  content: string | null | undefined
): Record<string, PyprojectScriptEntry> {
  const scripts: Record<string, PyprojectScriptEntry> = {};
  if (!content) return scripts;

  const lines = content.split('\n');
  let currentSection: string | null = null;

  for (let line of lines) {
    line = line.trim();
    if (!line || line.startsWith('#')) continue;

    if (line.startsWith('[')) {
      const sec = line.slice(1, line.indexOf(']')).trim().toLowerCase();
      if (sec === 'project.scripts' || sec === 'tool.poetry.scripts') {
        currentSection = sec;
      } else {
        currentSection = null;
      }
      continue;
    }

    if (currentSection) {
      const eqIdx = line.indexOf('=');
      if (eqIdx !== -1) {
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        scripts[key] = {
          entrypoint: val,
          section: currentSection
        };
      }
    }
  }

  return scripts;
}

export class PythonProvider implements DiscoveryProvider {
  name: string;

  constructor() {
    this.name = 'python';
  }

  matches(dir: string): boolean {
    return (
      fs.existsSync(path.join(dir, 'pyproject.toml')) ||
      fs.existsSync(path.join(dir, 'requirements.txt')) ||
      fs.existsSync(path.join(dir, 'Pipfile')) ||
      fs.existsSync(path.join(dir, 'setup.py')) ||
      fs.existsSync(path.join(dir, 'manage.py'))
    );
  }

  detectPythonRunner(dir: string, pyprojectContent: string | null = null): PythonRunnerInfo {
    if (fs.existsSync(path.join(dir, 'uv.lock'))) {
      return { name: 'uv', command: 'uv', runArgs: ['run'] };
    }
    if (fs.existsSync(path.join(dir, 'poetry.lock')) || (pyprojectContent !== null && pyprojectContent.includes('[tool.poetry]'))) {
      return { name: 'poetry', command: 'poetry', runArgs: ['run'] };
    }
    if (fs.existsSync(path.join(dir, 'Pipfile'))) {
      return { name: 'pipenv', command: 'pipenv', runArgs: ['run'] };
    }
    return { name: 'python', command: 'python', runArgs: ['-m'] };
  }

  discover(dir: string): DiscoveredScript[] {
    const scripts: DiscoveredScript[] = [];
    const pyprojectPath = path.join(dir, 'pyproject.toml');
    const managePyPath = path.join(dir, 'manage.py');

    let pyprojectContent: string | null = null;
    if (fs.existsSync(pyprojectPath)) {
      try {
        pyprojectContent = fs.readFileSync(pyprojectPath, 'utf8');
      } catch {}
    }

    const runner = this.detectPythonRunner(dir, pyprojectContent);

    // 1. pyproject.toml scripts
    if (pyprojectContent) {
      const parsed = parsePyprojectScripts(pyprojectContent);
      for (const [name, info] of Object.entries(parsed)) {
        scripts.push({
          name,
          command: `${runner.command} ${runner.runArgs.join(' ')} ${name}`.trim(),
          rawCommand: info.entrypoint,
          runner: runner.name,
          source: 'pyproject.toml',
          cwd: dir,
          metadata: {
            entrypoint: info.entrypoint,
            section: info.section
          }
        });
      }
    }

    // 2. Django manage.py detection
    if (fs.existsSync(managePyPath)) {
      const djangoCommands = [
        { name: 'runserver', cmd: `${runner.command} manage.py runserver`, desc: 'Run Django development server' },
        { name: 'migrate', cmd: `${runner.command} manage.py migrate`, desc: 'Apply database migrations' },
        { name: 'test', cmd: `${runner.command} manage.py test`, desc: 'Run Django test suite' }
      ];

      for (const dj of djangoCommands) {
        if (!scripts.some((s) => s.name === dj.name)) {
          scripts.push({
            name: dj.name,
            command: dj.cmd,
            rawCommand: dj.cmd,
            runner: runner.name,
            source: 'manage.py',
            cwd: dir,
            metadata: {
              description: dj.desc
            }
          });
        }
      }
    }

    // 3. Common fallback test/lint script if requirements.txt / pyproject exists
    if (scripts.length === 0 && (fs.existsSync(path.join(dir, 'requirements.txt')) || pyprojectContent)) {
      scripts.push({
        name: 'test',
        command: `${runner.command} ${runner.runArgs.join(' ')} pytest`.trim(),
        rawCommand: 'pytest',
        runner: runner.name,
        source: pyprojectContent ? 'pyproject.toml' : 'requirements.txt',
        cwd: dir,
        metadata: {
          description: 'Run pytest test runner'
        }
      });
    }

    return scripts;
  }
}
