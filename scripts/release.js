import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const monorepoRoot = path.resolve(__dirname, '..');

export const VERSION_MANIFEST_PATHS = [
  'package.json',
  'packages/shared/package.json',
  'packages/scriptdeck-npm/package.json',
  'apps/core/package.json',
  'apps/cli/package.json',
  'apps/antigravity/package.json',
  'apps/antigravity/plugin.json'
];

export function parseReleaseArgs(argv = []) {
  let target = null;
  let dryRun = false;
  let noPush = false;
  let skipTests = false;
  let extractNotesVersion = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--no-push') noPush = true;
    else if (arg === '--skip-tests') skipTests = true;
    else if (arg === '--extract-notes' && i + 1 < argv.length) extractNotesVersion = argv[++i];
    else if (arg.startsWith('--extract-notes=')) extractNotesVersion = arg.slice(16);
    else if (arg === '--help' || arg === '-h') return { help: true };
    else if (!arg.startsWith('-') && !target) target = arg;
    else throw new Error(`Unknown or unexpected argument: ${arg}`);
  }

  return { target, dryRun, noPush, skipTests, extractNotesVersion, help: false };
}

export function extractReleaseNotes(changelogContent, version) {
  const cleanVer = String(version || '').trim().replace(/^v/i, '');
  if (!changelogContent || !cleanVer) return `Release v${cleanVer}\n`;
  const normalized = changelogContent.replace(/\r\n/g, '\n');
  const escaped = cleanVer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const startMatch = new RegExp(`^## \\[${escaped}\\][^\\n]*\\n`, 'm').exec(normalized);
  if (!startMatch) return `Release v${cleanVer}\n`;
  const rest = normalized.slice(startMatch.index + startMatch[0].length);
  const nextIdx = rest.search(/^## \[/m);
  const body = (nextIdx === -1 ? rest : rest.slice(0, nextIdx)).trim();
  return body ? `${body}\n` : `Release v${cleanVer}\n`;
}

export function computeNextVersion(currentVersion, bumpOrVersion) {
  const cleanCur = String(currentVersion || '').trim().replace(/^v/i, '');
  const curMatch = cleanCur.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!curMatch) {
    throw new Error(`Invalid current version '${currentVersion}'`);
  }

  const major = Number(curMatch[1]);
  const minor = Number(curMatch[2]);
  const patch = Number(curMatch[3]);

  if (!bumpOrVersion) {
    throw new Error('Specify a version bump (patch | minor | major | x.y.z)');
  }

  const input = String(bumpOrVersion).trim().replace(/^v/i, '');
  if (input === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (input === 'minor') return `${major}.${minor + 1}.0`;
  if (input === 'major') return `${major + 1}.0.0`;

  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(input)) {
    throw new Error(`Invalid target version '${bumpOrVersion}'. Use patch, minor, major, or SemVer x.y.z.`);
  }
  return input;
}

export function groupCommitsForChangelog(commits = []) {
  const features = [];
  const fixes = [];
  const other = [];

  for (const c of commits) {
    const subject = (c?.subject || '').trim();
    if (!subject || /^chore\(release\):/i.test(subject)) continue;
    const shortSha = c.hash ? c.hash.slice(0, 7) : '';
    const line = shortSha ? `- ${subject} (${shortSha})` : `- ${subject}`;

    if (/^feat(?:\([^)]+\))?!?:/i.test(subject)) {
      features.push(line);
    } else if (/^fix(?:\([^)]+\))?!?:/i.test(subject)) {
      fixes.push(line);
    } else {
      other.push(line);
    }
  }

  return { features, fixes, other };
}

export function formatChangelogEntry(version, commits = [], options = {}) {
  const dateStr = options.date || new Date().toISOString().slice(0, 10);
  const { features, fixes, other } = groupCommitsForChangelog(commits);
  const lines = [`## [${version}] - ${dateStr}`, ''];

  if (features.length > 0) {
    lines.push('### Features', '', ...features, '');
  }
  if (fixes.length > 0) {
    lines.push('### Bug Fixes', '', ...fixes, '');
  }
  if (other.length > 0) {
    lines.push('### Other Changes', '', ...other, '');
  }
  if (features.length === 0 && fixes.length === 0 && other.length === 0) {
    lines.push('### Maintenance', '', '- Release maintenance and dependency updates', '');
  }

  return lines.join('\n').trimEnd() + '\n';
}

export function prependChangelog(existingContent, newEntry) {
  const header = '# Changelog\n\nAll notable changes to ScriptDeck are documented in this file.\n';
  if (!existingContent || !existingContent.trim()) {
    return `${header}\n${newEntry}`;
  }

  const normalized = existingContent.replace(/\r\n/g, '\n');
  const firstHeadingMatch = normalized.match(/^##\s+/m);
  if (firstHeadingMatch && typeof firstHeadingMatch.index === 'number') {
    const before = normalized.slice(0, firstHeadingMatch.index).trimEnd();
    const after = normalized.slice(firstHeadingMatch.index);
    return `${before}\n\n${newEntry}\n${after}`;
  }

  return `${normalized.trimEnd()}\n\n${newEntry}`;
}

function runGit(rootDir, args, quietErr = false) {
  return execFileSync('git', args, {
    cwd: rootDir,
    encoding: 'utf8',
    stdio: quietErr ? ['ignore', 'pipe', 'ignore'] : undefined
  }).trim();
}

export function getCommitsSinceLastTag(rootDir) {
  let prevTag = null;
  try {
    prevTag = runGit(rootDir, ['describe', '--tags', '--abbrev=0', '--match', 'v*'], true);
  } catch {}

  const range = prevTag ? `${prevTag}..HEAD` : 'HEAD';
  let raw = '';
  try {
    raw = runGit(rootDir, ['log', range, '--pretty=format:%H%x1f%s%x1f%an']);
  } catch {
    return { prevTag, commits: [] };
  }

  if (!raw) return { prevTag, commits: [] };
  const commits = raw.split('\n').filter(Boolean).map((line) => {
    const [hash, subject, author] = line.split('\x1f');
    return { hash, subject, author };
  });
  return { prevTag, commits };
}

export async function runRelease(argv = process.argv.slice(2), options = {}) {
  const args = parseReleaseArgs(argv);
  if (args.help) {
    console.log(`
Usage: pnpm release <patch|minor|major|x.y.z> [options]

Options:
  --dry-run                Preview version bump and changelog without modifying files or git
  --no-push                Create release commit and tag locally without pushing to origin
  --skip-tests             Skip running pnpm test before bumping
  -h, --help               Show this help message
`);
    return { help: true };
  }

  const rootDir = options.rootDir || monorepoRoot;
  if (args.extractNotesVersion) {
    const changelogPath = path.join(rootDir, 'CHANGELOG.md');
    const content = fs.existsSync(changelogPath) ? fs.readFileSync(changelogPath, 'utf8') : '';
    const notes = extractReleaseNotes(content, args.extractNotesVersion);
    if (!options.silent) process.stdout.write(notes);
    return { extractNotes: true, notes };
  }

  const log = options.log || ((...m) => console.log(...m));
  const rootPkgPath = path.join(rootDir, 'package.json');
  const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8'));
  const currentVersion = rootPkg.version;
  const nextVersion = computeNextVersion(currentVersion, args.target);
  const tagName = `v${nextVersion}`;

  // 1. Validate clean git state before mutating
  const status = runGit(rootDir, ['status', '--porcelain']);
  if (status && !args.dryRun) {
    throw new Error('Git working tree is not clean. Commit or stash changes before running release.');
  }

  // Check if tag already exists
  const existingTags = runGit(rootDir, ['tag', '--list', tagName]);
  if (existingTags === tagName) {
    throw new Error(`Tag '${tagName}' already exists.`);
  }

  // 2. Run test suite unless dry-run or skipped
  if (!args.dryRun && !args.skipTests) {
    log('[release] Running test suite (`pnpm test`)...');
    if (typeof options.runTestsFn === 'function') {
      await options.runTestsFn(rootDir);
    } else {
      const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
      execFileSync(pnpmCmd, ['test'], { cwd: rootDir, stdio: 'inherit', shell: process.platform === 'win32' });
    }
  }

  // 3. Build changelog section
  const { prevTag, commits } = getCommitsSinceLastTag(rootDir);
  const changelogEntry = formatChangelogEntry(nextVersion, commits, { date: options.date });
  const changelogPath = path.join(rootDir, 'CHANGELOG.md');
  const existingChangelog = fs.existsSync(changelogPath) ? fs.readFileSync(changelogPath, 'utf8') : '';
  const updatedChangelog = prependChangelog(existingChangelog, changelogEntry);

  if (args.dryRun) {
    log(`[release dry-run] Current: v${currentVersion} -> Next: ${tagName}`);
    if (status) log('[release dry-run] Warning: working tree currently has uncommitted changes.');
    log(`[release dry-run] Manifests to update (${VERSION_MANIFEST_PATHS.length}):`);
    for (const rel of VERSION_MANIFEST_PATHS) {
      log(`  - ${rel}`);
    }
    log('\n[release dry-run] Changelog preview:\n');
    log(changelogEntry);
    return {
      dryRun: true,
      currentVersion,
      nextVersion,
      tagName,
      prevTag,
      changelogEntry
    };
  }

  // 4. Sync versions across all manifests
  const touchedFiles = [];
  for (const rel of VERSION_MANIFEST_PATHS) {
    const abs = path.join(rootDir, rel);
    if (!fs.existsSync(abs)) {
      throw new Error(`Missing manifest file: ${rel}`);
    }
    const json = JSON.parse(fs.readFileSync(abs, 'utf8'));
    json.version = nextVersion;
    fs.writeFileSync(abs, JSON.stringify(json, null, 2) + '\n', 'utf8');
    touchedFiles.push(rel);
  }

  // 5. Write CHANGELOG.md
  fs.writeFileSync(changelogPath, updatedChangelog, 'utf8');
  touchedFiles.push('CHANGELOG.md');

  // 6. Commit & tag
  runGit(rootDir, ['add', ...touchedFiles]);
  runGit(rootDir, ['commit', '-m', `chore(release): ${tagName}`]);
  runGit(rootDir, ['tag', '-a', tagName, '-m', `Release ${tagName}`]);

  log(`[release] Committed and tagged ${tagName}`);

  // 7. Push commit + tag unless --no-push
  if (!args.noPush) {
    const remotes = runGit(rootDir, ['remote']);
    if (!remotes) {
      log('[release] ⚠️ No git remote configured; skipping push. Run `git push && git push --tags` once origin is added.');
    } else {
      runGit(rootDir, ['push']);
      runGit(rootDir, ['push', 'origin', tagName]);
      log(`[release] Pushed commit and tag ${tagName} to origin.`);
    }
  } else {
    log(`[release] --no-push set. Push manually when ready: git push && git push origin ${tagName}`);
  }

  return {
    dryRun: false,
    currentVersion,
    nextVersion,
    tagName,
    prevTag,
    touchedFiles
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  runRelease(process.argv.slice(2)).catch((err) => {
    console.error(`\x1b[31m[release error]\x1b[0m ${err.message}`);
    process.exit(1);
  });
}
