import { escapeHtml } from './formatters.ts';

export interface UpdateInfo {
  currentVersion?: string;
  latestVersion?: string | null;
  updateAvailable?: boolean;
  installMode?: string;
  checkedAt?: number;
  error?: string | null;
}

export interface UpdateBannerState {
  updateInfo?: UpdateInfo | null;
  isUpdating?: boolean;
  updateConfirmPending?: boolean;
  updateError?: string | null;
  activeCount?: number;
}

export function renderUpdateBannerHtml(state: UpdateBannerState = {}): string {
  const {
    updateInfo,
    isUpdating = false,
    updateConfirmPending = false,
    updateError = null,
    activeCount = 0
  } = state;
  if (!updateInfo?.updateAvailable && !isUpdating && !updateError) {
    return '';
  }

  const latest = escapeHtml((updateInfo?.latestVersion || '').replace(/^v/i, ''));

  if (isUpdating) {
    return `
      <div class="sd-update-banner is-updating">
        <span class="sd-update-text">Updating to v${latest || 'latest'} &amp; restarting daemon...</span>
      </div>
    `;
  }

  if (updateError) {
    return `
      <div class="sd-update-banner is-error">
        <span class="sd-update-text" title="${escapeHtml(updateError)}">Update failed: ${escapeHtml(updateError)}</span>
        <div class="sd-update-actions">
          <button class="sd-btn-small" data-update-action="trigger-update" type="button">Retry</button>
        </div>
      </div>
    `;
  }

  if (updateConfirmPending && activeCount > 0) {
    return `
      <div class="sd-update-banner is-warning">
        <span class="sd-update-text">${activeCount} active ${activeCount === 1 ? 'script' : 'scripts'} will stop during update.</span>
        <div class="sd-update-actions">
          <button class="sd-btn-small sd-btn-danger" data-update-action="confirm-update" type="button">Confirm</button>
          <button class="sd-btn-small" data-update-action="cancel-update" type="button">Cancel</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="sd-update-banner">
      <span class="sd-update-text">ScriptDeck v${latest} available</span>
      <div class="sd-update-actions">
        <button class="sd-btn-small sd-btn-primary" data-update-action="trigger-update" type="button">Update</button>
      </div>
    </div>
  `;
}
