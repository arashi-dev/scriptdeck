import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { CdpBridge } from '../src/cdp-bridge.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const bundlePath = path.resolve(__dirname, '..', 'injector', 'ui-bundle.js');

async function testRevival() {
  console.log('--- Verifying Live Daemon Teardown & On-Demand Revival ---');

  const bridge = new CdpBridge();
  const ok = await bridge.connect();
  if (!ok) {
    console.error('❌ Could not connect to Antigravity CDP bridge');
    process.exit(1);
  }

  // 1. Inject fresh ui-bundle.js
  const bundleContent = fs.readFileSync(bundlePath, 'utf8');
  await bridge.injectScript(bundleContent);

  // 2. Intentionally stop/disable the sidecar via ManageSidecar
  console.log('Simulating daemon stopped (calling SIDECAR_ACTION_DISABLE)...');
  const stopResult = await bridge.evaluate(`
    (async () => {
      const csrfToken = window.__APP_CONFIG__?.csrfToken;
      const res = await fetch('/exa.language_server_pb.LanguageServerService/ManageSidecar', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Codeium-Csrf-Token': csrfToken
        },
        body: JSON.stringify({
          sidecarId: 'antigravity-script-menu',
          action: 'SIDECAR_ACTION_DISABLE',
          allProjects: true
        })
      });

      // Poll until status is not RUNNING
      let status = 'SIDECAR_STATUS_RUNNING';
      for (let i = 0; i < 6; i++) {
        await new Promise(r => setTimeout(r, 400));
        const check = await fetch('/exa.language_server_pb.LanguageServerService/GetSidecars', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Codeium-Csrf-Token': csrfToken
          },
          body: '{}'
        });
        const data = await check.json();
        const sidecar = (data.sidecars || []).find(s => s.sidecarId === 'antigravity-script-menu');
        status = sidecar ? sidecar.status : 'missing';
        if (status !== 'SIDECAR_STATUS_RUNNING') break;
      }

      return { stopped: true, status };
    })()
  `);
  console.log('Sidecar stop check:', stopResult);

  // 3. Now simulate user opening the script menu or clicking retry
  console.log('Opening Script Menu while daemon is stopped...');
  const revivalResult = await bridge.evaluate(`
    (async () => {
      const btn = document.querySelector('.agy-scripts-trigger-btn');
      if (btn) btn.click();

      // Wait for resolveOrStartDaemon (polls up to 3s)
      await new Promise(r => setTimeout(r, 3500));

      const popover = document.getElementById('agy-scripts-popover');
      const items = Array.from(popover?.querySelectorAll('.agy-script-item') || []).map(el => el.getAttribute('data-script'));
      const errorText = popover?.querySelector('.agy-script-list')?.textContent || '';

      // Check current sidecar status in LanguageServer
      const check = await fetch('/exa.language_server_pb.LanguageServerService/GetSidecars', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Codeium-Csrf-Token': window.__APP_CONFIG__?.csrfToken
        },
        body: '{}'
      });
      const data = await check.json();
      const sidecar = (data.sidecars || []).find(s => s.sidecarId === 'antigravity-script-menu');

      return {
        activePort: window.__AGY_SCRIPTS_PORT__,
        sidecarStatus: sidecar ? sidecar.status : 'missing',
        itemCount: items.length,
        items,
        hasError: errorText.includes('Plugin daemon not connected')
      };
    })()
  `);

  console.log('Revival outcome:', JSON.stringify(revivalResult, null, 2));

  // Close popover
  await bridge.evaluate(`
    (() => {
      const btn = document.querySelector('.agy-scripts-trigger-btn');
      if (btn) btn.click();
    })()
  `);
  bridge.disconnect();

  if (revivalResult.sidecarStatus === 'SIDECAR_STATUS_RUNNING' && revivalResult.itemCount > 0 && !revivalResult.hasError) {
    console.log(`\n🎉 Autonomous revival SUCCESSFUL!`);
    console.log(`   - Sidecar was revived to: ${revivalResult.sidecarStatus}`);
    console.log(`   - Popover rendered ${revivalResult.itemCount} scripts: ${revivalResult.items.join(', ')}`);
  } else {
    console.error('\n❌ Autonomous revival FAILED!');
    process.exit(1);
  }
}

testRevival().catch(err => {
  console.error('Fatal error during test:', err);
  process.exit(1);
});
