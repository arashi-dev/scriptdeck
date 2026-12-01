# Release & Version Bump Playbook

Guide for cutting ScriptDeck releases on GitHub (`arashi-dev/scriptdeck`) and npm (`scriptdeck`).

---

## 1. One-Time Repository Setup

Before cutting your first release:

1. **Attach GitHub remote:**
   ```bash
   git remote add origin https://github.com/arashi-dev/scriptdeck.git
   git push -u origin main
   ```
2. **Configure npm publishing (choose one):**
   - **Recommended — npm Trusted Publishing (OIDC):** In [npmjs.com](https://www.npmjs.com/) under package `scriptdeck` → *Settings* → *Trusted Publisher*, bind GitHub repository `arashi-dev/scriptdeck` and workflow `release.yml`. No long-lived secret needed.
   - **Alternative — Granular Access Token:** Add `NPM_TOKEN` in GitHub Repo *Settings* → *Secrets and variables* → *Actions*.
3. **Verify workflow permissions:** Ensure GitHub Repo *Settings* → *Actions* → *General* → *Workflow permissions* allows **Read and write permissions**.

---

## 2. Standard Release Flow (Local CLI)

Use the unified release helper from a clean `main` branch:

```bash
# Preview version bump + changelog without writing anything
pnpm release patch --dry-run

# Cut a patch, minor, major, or explicit release (runs tests, syncs versions, updates CHANGELOG.md, tags, pushes)
pnpm release patch
pnpm release minor
pnpm release major
pnpm release 1.2.3
```

What `pnpm release` updates automatically:
- `package.json`
- `packages/shared/package.json`
- `packages/scriptdeck-npm/package.json`
- `apps/core/package.json`
- `apps/cli/package.json`
- `apps/antigravity/package.json`
- `apps/antigravity/plugin.json`
- `CHANGELOG.md` (grouped under Features / Bug Fixes / Other Changes from commits since the previous `v*` tag)

To commit and tag locally without pushing yet:
```bash
pnpm release patch --no-push
git push && git push origin vX.Y.Z
```

---

## 3. Manual GitHub Actions Trigger (`workflow_dispatch`)

You can also cut a release directly from GitHub UI without running commands locally:
1. Open **Actions** → **Release** → **Run workflow**.
2. Choose `bump` (`patch`, `minor`, `major`, `custom`, or `none` if re-releasing current version).
3. Workflow runs tests, updates manifests + `CHANGELOG.md`, tags `vX.Y.Z`, builds all 6 platform archives, publishes the GitHub Release, and publishes `scriptdeck` on npm.

---

## 4. What Gets Built & Published

Pushing `vX.Y.Z` triggers `.github/workflows/release.yml`, producing:
- **6 self-contained runtime archives** (compiled TypeScript `7.0.2` artifacts from root `dist/`, bundled `dist/apps/antigravity/ui-bundle.js`, resolved `@scriptdeck/shared`, `ws`, and target `node-pty` binaries):
  - `scriptdeck-vX.Y.Z-win32-x64.zip`
  - `scriptdeck-vX.Y.Z-win32-arm64.zip`
  - `scriptdeck-vX.Y.Z-darwin-arm64.tar.gz`
  - `scriptdeck-vX.Y.Z-darwin-x64.tar.gz`
  - `scriptdeck-vX.Y.Z-linux-x64.tar.gz`
  - `scriptdeck-vX.Y.Z-linux-arm64.tar.gz`
- `install.ps1` and `install.sh` attached directly to the release
- `SHA256SUMS.txt` checksum ledger
- `latest.json` update manifest served via GitHub Releases CDN (no API rate limit)
- `scriptdeck@X.Y.Z` thin bootstrapper staged at `dist/packages/scriptdeck-npm` and published to npm

---

## 5. Verifying a Release

After `.github/workflows/release.yml` finishes:
1. Confirm all assets exist on `https://github.com/arashi-dev/scriptdeck/releases/tag/vX.Y.Z`.
2. Verify `https://github.com/arashi-dev/scriptdeck/releases/latest/download/latest.json` resolves with the new version and SHA-256 digests.
3. Verify `scriptdeck update --check` or the Antigravity UI detects `vX.Y.Z`, and test `npx -y scriptdeck@X.Y.Z setup` on a clean environment.

---

## 6. Broken Release Recovery / Rollback

- **Before users upgrade (bad build during workflow):**
  1. Delete the broken GitHub Release in GitHub UI.
  2. Delete remote + local tag and revert/fix commit:
     ```bash
     git tag -d vX.Y.Z
     git push origin :refs/tags/vX.Y.Z
     ```
  3. Fix the issue on `main` and re-run `pnpm release <version>`.
- **After tag is public (never force-rewrite public tags):**
  1. Fix on `main` and cut a patch release (`pnpm release patch`), so `latest.json` and auto-updaters roll forward cleanly to `vX.Y.(Z+1)`.
  2. Users who already installed a broken version can roll back locally by updating `~/.scriptdeck/current.json` to the retained previous version under `~/.scriptdeck/versions/`.
