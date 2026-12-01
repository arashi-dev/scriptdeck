function escapeHtml(str: string | number | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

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
  const { updateInfo, isUpdating = false, updateConfirmPending = false, updateError = null, activeCount = 0 } = state;
  if (!updateInfo?.updateAvailable && !isUpdating && !updateError) {
    return '';
  }

  const latest = escapeHtml((updateInfo?.latestVersion || '').replace(/^v/i, ''));

  if (isUpdating) {
    return `
      <div class="agy-update-banner is-updating">
        <span class="agy-update-text">Updating to v${latest || 'latest'} &amp; restarting daemon...</span>
      </div>
    `;
  }

  if (updateError) {
    return `
      <div class="agy-update-banner is-error">
        <span class="agy-update-text" title="${escapeHtml(updateError)}">Update failed: ${escapeHtml(updateError)}</span>
        <div class="agy-update-actions">
          <button class="agy-update-btn" data-update-action="trigger-update" type="button">Retry</button>
        </div>
      </div>
    `;
  }

  if (updateConfirmPending && activeCount > 0) {
    return `
      <div class="agy-update-banner is-warning">
        <span class="agy-update-text">${activeCount} active ${activeCount === 1 ? 'script' : 'scripts'} will stop during update.</span>
        <div class="agy-update-actions">
          <button class="agy-update-confirm-btn" data-update-action="confirm-update" type="button">Confirm</button>
          <button class="agy-update-cancel-btn" data-update-action="cancel-update" type="button">Cancel</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="agy-update-banner">
      <span class="agy-update-text">ScriptDeck v${latest} available</span>
      <div class="agy-update-actions">
        <button class="agy-update-btn" data-update-action="trigger-update" type="button">Update</button>
      </div>
    </div>
  `;
}

export function syncUpdateBannerElement(slotEl: HTMLElement | null, bannerState: UpdateBannerState): void {
  if (!slotEl) return;
  const html = renderUpdateBannerHtml(bannerState);
  if (slotEl.__bannerHtml__ !== html) {
    slotEl.__bannerHtml__ = html;
    slotEl.innerHTML = html;
    slotEl.style.display = html ? 'block' : 'none';
  }
}
