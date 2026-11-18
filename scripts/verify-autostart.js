import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { CdpBridge } from '../src/cdp-bridge.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const bundlePath = path.resolve(__dirname, '..', 'injector', 'ui-bundle.js');

async function verifyAutostart() {
  console.log('--- Verifying Dynamic Port Resolution & Auto-Start ---');

  const bridge = new CdpBridge();
  const ok = await bridge.connect();
  if (!ok) {
    console.error('❌ Could not connect to Antigravity CDP bridge');
    process.exit(1);
  }
  console.log('✅ Connected to Antigravity via CDP');

  // 1. Inject latest ui-bundle.js
  const bundleContent = fs.readFileSync(bundlePath, 'utf8');
  await bridge.injectScript(`
    // Force intentional dead port to simulate daemon restart on unknown dynamic port
    window.__AGY_SCRIPTS_PORT__ = 59999;
    ${bundleContent}
  `);
  console.log('✅ Injected fresh ui-bundle.js with simulated dead port 59999');

  // 2. Trigger refresh / recovery
  console.log('Triggering window.__AGY_SCRIPTS__.refresh()...');
  const initialCheck = await bridge.evaluate(`
    (() => ({
      configuredPort: window.__AGY_SCRIPTS_PORT__,
      popoverExists: !!document.getElementById('agy-scripts-popover')
    }))()
  `);
  console.log('Pre-refresh state:', initialCheck);

  // Trigger click on first script trigger button to open menu and fetch scripts
  const triggerResult = await bridge.evaluate(`
    (async () => {
      const btn = document.querySelector('.agy-scripts-trigger-btn');
      if (btn) btn.click();
      // Wait for async fetch / resolve cycle
      await new Promise(r => setTimeout(r, 2500));

      const popover = document.getElementById('agy-scripts-popover');
      const items = Array.from(popover?.querySelectorAll('.agy-script-item') || []).map(el => el.getAttribute('data-script'));
      const errorText = popover?.querySelector('.agy-script-list')?.textContent || '';

      return {
        resolvedPort: window.__AGY_SCRIPTS_PORT__,
        itemCount: items.length,
        items,
        hasError: errorText.includes('Plugin daemon not connected'),
        listTextSnippet: errorText.slice(0, 150).replace(/\\s+/g, ' ').trim()
      };
    })()
  `);

  console.log('Post-refresh result:', JSON.stringify(triggerResult, null, 2));

  // Close popover
  await bridge.evaluate(`
    (() => {
      const btn = document.querySelector('.agy-scripts-trigger-btn');
      if (btn) btn.click();
    })()
  `);
  bridge.disconnect();

  if (triggerResult.resolvedPort !== 59999 && triggerResult.itemCount > 0 && !triggerResult.hasError) {
    console.log(`\n🎉 Verification SUCCESSFUL!`);
    console.log(`   - Dead port 59999 was auto-resolved to: ${triggerResult.resolvedPort}`);
    console.log(`   - Scripts loaded successfully: ${triggerResult.itemCount} items (${triggerResult.items.join(', ')})`);
    console.log(`   - "Plugin daemon not connected" error was completely eliminated!`);
  } else {
    console.error('\n❌ Verification FAILED!');
    process.exit(1);
  }
}

verifyAutostart().catch(err => {
  console.error('Fatal error during verification:', err);
  process.exit(1);
});
