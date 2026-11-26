function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Renders the shared ScriptDeck update notification banner HTML for both
 * the project scripts popover and the Global Command Deck.
 */
export function renderUpdateBannerHtml({
  updateInfo = null,
  isUpdating = false,
  updateConfirmPending = false,
  updateError = null,
  activeCount = 0
} = {}) {
  const latest = updateInfo?.latestVersion ? String(updateInfo.latestVersion).replace(/^v/i, '') : null;

  if (isUpdating) {
    const label = latest ? `Updating to v${escapeHtml(latest)}...` : 'Updating ScriptDeck...';
    return `
      <div class="agy-update-banner is-updating" role="status">
        <span class="agy-update-text">${label} Restarting daemon...</span>
      </div>
    `.trim();
  }

  if (updateError) {
    return `
      <div class="agy-update-banner is-error" role="alert">
        <span class="agy-update-text" title="${escapeHtml(updateError)}">Update failed: ${escapeHtml(updateError)}</span>
        <div class="agy-update-actions">
          <button type="button" class="agy-update-btn" data-update-action="trigger-update">Retry</button>
        </div>
      </div>
    `.trim();
  }

  if (!updateInfo?.updateAvailable || !latest) {
    return '';
  }

  if (updateConfirmPending && activeCount > 0) {
    const noun = activeCount === 1 ? 'script' : 'scripts';
    return `
      <div class="agy-update-banner is-warning" role="alertdialog" aria-label="Confirm ScriptDeck update">
        <span class="agy-update-text">${activeCount} active ${noun} will stop during restart.</span>
        <div class="agy-update-actions">
          <button type="button" class="agy-update-confirm-btn" data-update-action="confirm-update">Confirm</button>
          <button type="button" class="agy-update-cancel-btn" data-update-action="cancel-update">Cancel</button>
        </div>
      </div>
    `.trim();
  }

  const isDev = updateInfo.installMode === 'dev';
  if (isDev) {
    return `
      <div class="agy-update-banner" role="status">
        <span class="agy-update-text">v${escapeHtml(latest)} released (dev checkout)</span>
      </div>
    `.trim();
  }

  return `
    <div class="agy-update-banner" role="region" aria-label="ScriptDeck update available">
      <span class="agy-update-text">ScriptDeck <strong>v${escapeHtml(latest)}</strong> available</span>
      <div class="agy-update-actions">
        <button type="button" class="agy-update-btn" data-update-action="trigger-update">Update</button>
      </div>
    </div>
  `.trim();
}

/**
 * Incrementally synchronizes an update banner slot DOM node without unnecessary reflows.
 */
export function syncUpdateBannerElement(slotEl, bannerState = {}) {
  if (!slotEl) return;
  const html = renderUpdateBannerHtml(bannerState);
  if (slotEl.__bannerHtml__ === html) return;
  slotEl.__bannerHtml__ = html;
  slotEl.innerHTML = html;
  if (slotEl.style) {
    slotEl.style.display = html ? 'block' : 'none';
  }
}
