import { test } from 'bun:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { ProjectResolver, canonicalizeDiskPath } from '../src/project-resolver.ts';
import { PackageWatcher } from '../src/package-watcher.ts';
import { ProcessManager } from '../src/process-manager.ts';
import { NotificationService } from '../src/notification-service.ts';
import { ScriptRunnerServer } from '../src/server.ts';

test('ProjectResolver: resolves workspace directory and known projects', () => {
  const defaultDir = process.cwd();
  const resolver = new ProjectResolver(defaultDir);

  // Default directory should resolve
  assert.equal(resolver.resolveProject(null).toLowerCase(), defaultDir.toLowerCase());
  assert.equal(resolver.resolveProject('').toLowerCase(), defaultDir.toLowerCase());

  // Basename of cwd should resolve to cwd
  const base = path.basename(defaultDir);
  assert.equal(resolver.resolveProject(base).toLowerCase(), defaultDir.toLowerCase());

  // listProjects should return array of projects
  const list = resolver.listProjects();
  assert.ok(Array.isArray(list));
  assert.ok(list.length >= 1);
  assert.ok(list.some((p) => p.dir.toLowerCase() === defaultDir.toLowerCase()));
});

test('ScriptRunnerServer: handles multi-project queries and scoped execution', async () => {
  // Create two temporary project folders
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-multiproject-'));
  const projA = path.join(tmpRoot, 'project-alpha');
  const projB = path.join(tmpRoot, 'project-beta');
  fs.mkdirSync(projA);
  fs.mkdirSync(projB);

  fs.writeFileSync(
    path.join(projA, 'package.json'),
    JSON.stringify({
      name: 'project-alpha',
      scripts: {
        echoA: 'node -e "console.log(\'ALPHA_OK\')"'
      }
    })
  );

  fs.writeFileSync(
    path.join(projB, 'package.json'),
    JSON.stringify({
      name: 'project-beta',
      scripts: {
        echoB: 'node -e "console.log(\'BETA_OK\')"'
      }
    })
  );

  const resolver = new ProjectResolver(projA);
  resolver.projectMap.set('project-alpha', resolver.normalizeDiskPath(projA) || projA);
  resolver.projectMap.set('project-beta', resolver.normalizeDiskPath(projB) || projB);

  const packageWatcher = new PackageWatcher(projA);
  const processManager = new ProcessManager(projA);
  const notificationService = new NotificationService();

  const server = new ScriptRunnerServer({
    packageWatcher,
    processManager,
    notificationService,
    projectResolver: resolver,
    port: 0
  });

  const port = await server.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Fetch scripts for project-alpha
    const resA = await fetch(`${baseUrl}/api/scripts?project=project-alpha`);
    assert.equal(resA.status, 200);
    const dataA = (await resA.json()) as { project: string; scripts: Array<{ name: string }> };
    assert.equal(dataA.project, 'project-alpha');
    assert.ok(dataA.scripts.some((s) => s.name === 'echoA'));

    // 2. Fetch scripts for project-beta
    const resB = await fetch(`${baseUrl}/api/scripts?project=project-beta`);
    assert.equal(resB.status, 200);
    const dataB = (await resB.json()) as { project: string; scripts: Array<{ name: string }> };
    assert.equal(dataB.project, 'project-beta');
    assert.ok(dataB.scripts.some((s) => s.name === 'echoB'));

    // 3. Run echoB in project-beta
    const runRes = await fetch(`${baseUrl}/api/scripts/echoB/run?project=project-beta`, { method: 'POST' });
    assert.equal(runRes.status, 200);
    const runData = (await runRes.json()) as { ok: boolean; project: string };
    assert.equal(runData.ok, true);
    assert.equal(runData.project, 'project-beta');

    // Wait for process to complete
    let combined = '';
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const logsRes = await fetch(`${baseUrl}/api/scripts/echoB/logs?project=project-beta`);
      const logsData = (await logsRes.json()) as { logs: Array<{ text: string }> };
      combined = logsData.logs.map((l) => l.text).join('');
      if (combined.includes('BETA_OK')) break;
    }

    // 4. Fetch logs for echoB in project-beta
    const logsRes = await fetch(`${baseUrl}/api/scripts/echoB/logs?project=project-beta`);
    assert.equal(logsRes.status, 200);
    const logsData = (await logsRes.json()) as { project: string };
    assert.equal(logsData.project, 'project-beta');
    assert.ok(combined.includes('BETA_OK'));
  } finally {
    await processManager.stopAll();
    packageWatcher.stopWatching();
    await server.stop();
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }
});

test('canonicalizeDiskPath & ProjectResolver: restores canonical casing and parses file:// URIs', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-casing-'));
  const mixedDir = path.join(tmpRoot, 'MixedCaseProject');
  fs.mkdirSync(mixedDir);

  try {
    const resolver = new ProjectResolver(tmpRoot);

    if (process.platform === 'win32') {
      const canonical = fs.realpathSync.native(mixedDir);
      const lowerPath = canonical.toLowerCase();
      const lowerDriveFileUri = `file:///${lowerPath.replace(/\\/g, '/').replace(/^([a-z]):/i, (_match, d: string) => `${d.toLowerCase()}%3A`)}`;

      // Existing path from lowercase string or lowercase file:// URI recovers canonical OS casing
      assert.equal(canonicalizeDiskPath(lowerPath), canonical);
      assert.equal(resolver.normalizeDiskPath(lowerDriveFileUri), canonical);
      assert.equal(resolver.resolveProject(lowerPath), canonical);
      assert.equal(resolver.resolveProject(lowerDriveFileUri), canonical);

      // Non-existent Windows path falls back to uppercase drive letter
      assert.equal(
        canonicalizeDiskPath('e:\\nonexistent-scriptdeck-dir\\sub'),
        'E:\\nonexistent-scriptdeck-dir\\sub'
      );

      // listProjects deduplicates entries differing only by Windows casing
      resolver.projectMap.set('mixed-upper', canonical);
      resolver.projectMap.set('mixed-lower', lowerPath);
      const list = resolver.listProjects();
      const matching = list.filter((p) => p.dir.toLowerCase() === canonical.toLowerCase());
      assert.equal(matching.length, 1);
    } else {
      const fileUri = pathToFileURL(mixedDir).href;
      const expectedNonWin =
        process.platform === 'darwin' ? fs.realpathSync.native(mixedDir) : path.normalize(mixedDir);
      assert.equal(canonicalizeDiskPath(fileUri), expectedNonWin);
      assert.equal(resolver.resolveProject(fileUri), expectedNonWin);
      assert.equal(canonicalizeDiskPath('file:///tmp/scriptdeck-nonexistent'), '/tmp/scriptdeck-nonexistent');
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('ProjectResolver.resolveProjectMeta: returns canonical dir and all alias labels', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-meta-'));
  const projDir = path.join(tmpRoot, 'MyCoolRepo');
  fs.mkdirSync(projDir);

  try {
    const resolver = new ProjectResolver(projDir);
    const canonical = resolver.normalizeDiskPath(projDir) || projDir;
    resolver._addProjectAlias('Cool Display Name', canonical);

    const pathQuery =
      process.platform === 'win32' || process.platform === 'darwin' ? canonical.toLowerCase() : canonical;
    const byPath = resolver.resolveProjectMeta(pathQuery);
    assert.equal(byPath.dir, canonical);
    assert.ok(byPath.labels.includes('MyCoolRepo'));
    assert.ok(byPath.labels.includes('Cool Display Name'));

    resolver.refresh();
    const afterRefresh = resolver.resolveProjectMeta(canonical.toLowerCase());
    assert.equal(afterRefresh.dir, canonical);
    assert.ok(afterRefresh.labels.includes('Cool Display Name'));

    const byLabel = resolver.resolveProjectMeta('Cool Display Name');
    assert.equal(byLabel.dir, canonical);
    assert.ok(byLabel.labels.includes('MyCoolRepo'));
    assert.ok(byLabel.labels.includes('Cool Display Name'));

    const listed = resolver.listProjects().find((p) => p.dir === canonical);
    assert.ok(listed);
    assert.ok(Array.isArray(listed.labels));
    assert.ok(listed.labels.includes('Cool Display Name'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('ProjectResolver: watches Gemini project registry files and emits projects_changed', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-reg-watch-'));
  const geminiDir = path.join(tmpRoot, '.gemini');
  const cfgProjectsDir = path.join(geminiDir, 'config', 'projects');
  const workspaceDir = path.join(tmpRoot, 'WorkspaceHost');
  const newRepoDir = path.join(tmpRoot, 'NewlyAddedRepo');
  fs.mkdirSync(cfgProjectsDir, { recursive: true });
  fs.mkdirSync(workspaceDir, { recursive: true });
  fs.mkdirSync(newRepoDir, { recursive: true });
  fs.writeFileSync(path.join(newRepoDir, 'package.json'), JSON.stringify({ name: 'new-repo', scripts: { dev: 'vite' } }));

  const resolver = new ProjectResolver(workspaceDir, { geminiDir });
  try {
    resolver.startWatching();
    await new Promise((r) => setTimeout(r, 100));

    const changedPromise = new Promise<Array<{ dir: string; labels: string[] }>>((resolve) => {
      resolver.once('projects_changed', (projects) => {
        resolve(projects as Array<{ dir: string; labels: string[] }>);
      });
    });

    fs.writeFileSync(
      path.join(geminiDir, 'projects.json'),
      JSON.stringify({ projects: { [newRepoDir]: 'New Repo Label' } })
    );

    const updated = await changedPromise;
    const expectedDir = resolver.normalizeDiskPath(newRepoDir) || newRepoDir;
    const match = updated.find((p) => p.dir === expectedDir);
    assert.ok(match);
    assert.ok(match.labels.includes('New Repo Label'));
  } finally {
    resolver.stopWatching();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
