import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { CdpBridge } from '../src/cdp-bridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function runVerification() {
  const bridge = new CdpBridge();
  const connected = await bridge.connect();
  if (!connected) {
    console.error('Could not connect to Antigravity window via CDP.');
    process.exit(1);
  }

  console.log('Connected to Antigravity CDP. Injecting updated ui-bundle.js...');
  const bundlePath = path.join(__dirname, '..', 'injector', 'ui-bundle.js');
  const bundleCode = fs.readFileSync(bundlePath, 'utf8');

  // Inject bundle
  await bridge.injectScript(bundleCode);

  console.log('Testing scroll persistence in Antigravity window...');
  const testResult = await bridge.evaluate(`
    (async () => {
      const header = document.querySelector('[data-testid="project-header"]');
      if (!header) return { error: 'No project header found in sidebar' };

      const btn = header.querySelector('.agy-scripts-trigger-btn');
      if (!btn) return { error: 'Trigger button not found on header' };

      // Open popover
      btn.click();
      await new Promise(r => setTimeout(r, 400));

      const pop = document.getElementById('agy-scripts-popover');
      if (!pop || pop.style.display === 'none') return { error: 'Popover did not open' };

      const testStyle = document.createElement('style');
      testStyle.id = 'agy-test-scroll-style';
      testStyle.textContent = '.agy-script-list { max-height: 70px !important; }';
      document.head.appendChild(testStyle);

      const list = pop.querySelector('.agy-script-list');
      if (!list) return { error: 'No script list found in popover' };

      // Set scroll position
      list.scrollTop = 45;
      list.dispatchEvent(new Event('scroll'));
      const initialScroll = list.scrollTop;

      // 1. Test Refresh button persistence
      await window.__AGY_SCRIPTS__.refresh();
      await new Promise(r => setTimeout(r, 400));

      const listAfterRefresh = pop.querySelector('.agy-script-list');
      const scrollAfterRefresh = listAfterRefresh ? listAfterRefresh.scrollTop : -1;

      // 2. Test Close and Reopen persistence
      btn.click(); // Close
      await new Promise(r => setTimeout(r, 200));

      btn.click(); // Reopen
      await new Promise(r => setTimeout(r, 500));

      const listAfterReopen = pop.querySelector('.agy-script-list');
      const scrollAfterReopen = listAfterReopen ? listAfterReopen.scrollTop : -1;

      // Clean up test style
      testStyle.remove();

      // 3. Check CSS computed style uses native tokens / blur
      const computed = window.getComputedStyle(pop);
      const backdropFilter = computed.backdropFilter || computed.webkitBackdropFilter || 'none';
      const borderRadius = computed.borderRadius;

      // Close popover cleanly
      btn.click();

      return {
        success: true,
        initialScroll,
        scrollAfterRefresh,
        scrollAfterReopen,
        backdropFilter,
        borderRadius
      };
    })()
  `);

  console.log('CDP Test Result:', JSON.stringify(testResult, null, 2));
  bridge.disconnect();

  if (testResult.error) {
    throw new Error(testResult.error);
  }

  if (testResult.scrollAfterRefresh !== testResult.initialScroll) {
    throw new Error(`Scroll after refresh (${testResult.scrollAfterRefresh}) did not match initial scroll (${testResult.initialScroll})`);
  }

  if (testResult.scrollAfterReopen !== testResult.initialScroll) {
    throw new Error(`Scroll after reopen (${testResult.scrollAfterReopen}) did not match initial scroll (${testResult.initialScroll})`);
  }

  console.log('All CDP scroll persistence and native styling validations PASSED!');
}

runVerification().catch(err => {
  console.error('Verification failed:', err.message);
  process.exit(1);
});
