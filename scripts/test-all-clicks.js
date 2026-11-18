import { CdpBridge } from '../src/cdp-bridge.js';

async function testAll() {
  const bridge = new CdpBridge();
  await bridge.connect();

  const result = await bridge.evaluate(`
    (() => {
      const headers = Array.from(document.querySelectorAll('[data-testid="project-header"]'));
      const testResults = [];

      for (const h of headers) {
        const label = h.getAttribute('data-project-label');
        const root = h.closest('.group\\/header') || h;
        const btn = root.querySelector('.agy-scripts-trigger-btn') || h.querySelector('.agy-scripts-trigger-btn');
        if (!btn) {
          testResults.push({ label, btn: false });
          continue;
        }

        // Click the button
        btn.click();
        const pop = document.getElementById('agy-scripts-popover');
        testResults.push({
          label,
          btnProject: btn.getAttribute('data-project'),
          popoverDisplay: pop?.style?.display,
          popoverTitle: pop?.querySelector('.project-title')?.textContent,
          popoverPm: pop?.querySelector('.agy-pm-badge')?.textContent
        });
      }

      return JSON.stringify(testResults);
    })()
  `);

  console.log('Results:', JSON.stringify(result, null, 2));
  bridge.disconnect();
}

testAll().catch(err => {
  console.error(err);
  process.exit(1);
});
