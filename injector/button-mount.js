/**
 * Injects scripts action buttons next to all project headers in Antigravity 2.0 sidebar.
 */
export function mountTriggerButtons(onToggleMenu) {
  const projectHeaders = document.querySelectorAll('[data-testid="project-header"]');
  const mounted = [];

  projectHeaders.forEach((header) => {
    // Check if already mounted on this header
    if (header.querySelector('.agy-scripts-trigger-btn')) {
      return;
    }

    const projectLabel =
      header.getAttribute('data-project-label') ||
      header.querySelector('span.truncate')?.textContent?.trim() ||
      '';

    const btn = document.createElement('button');
    btn.className = 'agy-scripts-trigger-btn';
    btn.type = 'button';
    btn.title = projectLabel ? `Run ${projectLabel} package scripts` : 'Run package.json scripts';
    btn.setAttribute('data-project', projectLabel);
    btn.innerHTML = `
      <svg class="agy-script-bolt-icon" viewBox="0 0 24 24" fill="currentColor">
        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>
      </svg>
      <span>Scripts</span>
    `;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (onToggleMenu) onToggleMenu(btn, projectLabel);
    });

    // Find the project name span/container
    const nameSpan = header.querySelector('span.truncate') || header;
    nameSpan.parentElement.appendChild(btn);
    mounted.push(btn);
  });

  return mounted;
}
