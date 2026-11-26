import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function computeSha256(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toLowerCase();
}

export function generateReleaseMetadata({
  releasesDir,
  version,
  tag = `v${String(version).replace(/^v/i, '')}`,
  repo = 'arashi-dev/scriptdeck',
  publishedAt = new Date().toISOString()
}) {
  const cleanVersion = String(version).trim().replace(/^v/i, '');
  const cleanTag = String(tag).startsWith('v') ? tag : `v${cleanVersion}`;
  const files = fs.readdirSync(releasesDir).filter((f) => {
    return f.startsWith(`scriptdeck-v${cleanVersion}-`) && (f.endsWith('.zip') || f.endsWith('.tar.gz'));
  }).sort();

  if (files.length === 0) {
    throw new Error(`No release archives found for version ${cleanVersion} in ${releasesDir}`);
  }

  const platforms = {};
  const checksumLines = [];
  const baseDownloadUrl = `https://github.com/${repo}/releases/download/${cleanTag}`;

  for (const filename of files) {
    const match = filename.match(new RegExp(`^scriptdeck-v${cleanVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-([a-z0-9]+-[a-z0-9]+)\\.(?:zip|tar\\.gz)$`));
    if (!match) continue;
    const platKey = match[1];
    const absPath = path.join(releasesDir, filename);
    const sha256 = computeSha256(absPath);

    platforms[platKey] = {
      url: `${baseDownloadUrl}/${filename}`,
      sha256
    };
    checksumLines.push(`${sha256}  ${filename}`);
  }

  const checksumsPath = path.join(releasesDir, 'SHA256SUMS.txt');
  fs.writeFileSync(checksumsPath, checksumLines.join('\n') + '\n', 'utf8');

  const manifest = {
    version: cleanVersion,
    tag: cleanTag,
    publishedAt,
    notesUrl: `https://github.com/${repo}/releases/tag/${cleanTag}`,
    platforms
  };
  const manifestPath = path.join(releasesDir, 'latest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  return { manifest, manifestPath, checksumsPath };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const args = process.argv.slice(2);
  let releasesDir = path.resolve(__dirname, '../dist/releases');
  let version = null;
  let tag = null;
  let repo = 'arashi-dev/scriptdeck';

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dir' && args[i + 1]) releasesDir = path.resolve(args[++i]);
    else if (args[i] === '--version' && args[i + 1]) version = args[++i];
    else if (args[i] === '--tag' && args[i + 1]) tag = args[++i];
    else if (args[i] === '--repo' && args[i + 1]) repo = args[++i];
  }

  if (!version) {
    const rootPkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'));
    version = rootPkg.version;
  }

  const out = generateReleaseMetadata({ releasesDir, version, tag: tag || `v${version}`, repo });
  console.log(`[generate-manifest] Wrote ${out.manifestPath} and ${out.checksumsPath}`);
}
