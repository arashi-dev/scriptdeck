import { test } from 'bun:test';
import assert from 'node:assert';
import {
  NotificationService,
  WINDOWS_POWERSHELL_FALLBACK_AUMID,
  WINDOWS_SCRIPTDECK_AUMID
} from '../src/notification-service.ts';

test('NotificationService: sendWindowsToast passes windowsHide, -WindowStyle Hidden, and ScriptDeck AUMID ensure + fallback', () => {
  const calls: Array<{
    file: string;
    args: string[];
    options: Record<string, unknown>;
  }> = [];

  const notif = new NotificationService({
    platform: 'win32',
    execFileFn: (file, args, options, cb) => {
      calls.push({ file, args, options: options as Record<string, unknown> });
      cb();
    }
  });

  const sent = notif.notify('build', {
    status: 'success',
    durationMs: 2400,
    exitCode: 0,
    project: "my'proj"
  });

  assert.strictEqual(sent, true);
  assert.strictEqual(calls.length, 1);

  const call = calls[0]!;
  assert.strictEqual(call.file, 'powershell');
  assert.strictEqual(call.options.windowsHide, true);
  assert.ok(call.args.includes('-NoProfile'));
  assert.ok(call.args.includes('-NonInteractive'));
  assert.ok(call.args.includes('-WindowStyle'));
  assert.ok(call.args.includes('Hidden'));

  const psScript = call.args[call.args.length - 1] || '';
  assert.ok(psScript.includes(`HKCU:\\Software\\Classes\\AppUserModelId\\${WINDOWS_SCRIPTDECK_AUMID}`));
  assert.ok(psScript.includes(`CreateToastNotifier('${WINDOWS_SCRIPTDECK_AUMID}')`));
  assert.ok(psScript.includes(`CreateToastNotifier('${WINDOWS_POWERSHELL_FALLBACK_AUMID}')`));
  assert.ok(psScript.includes("my''proj"));
});

test('NotificationService: suppresses live OS toast spawn when NODE_ENV=test without injected executor', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  try {
    const notif = new NotificationService({ platform: 'win32' });
    let spawned = false;
    notif.execFileFn = (() => {
      spawned = true;
    }) as typeof notif.execFileFn;

    const sent = notif.notify('test', { status: 'failed', durationMs: 500, exitCode: 1 });
    assert.strictEqual(sent, true);
    assert.strictEqual(spawned, false);
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  }
});

test('NotificationService: skips Windows toast dispatch on non-win32 platforms', () => {
  let called = false;
  const notif = new NotificationService({
    platform: 'linux',
    execFileFn: () => {
      called = true;
    }
  });

  const sent = notif.notify('dev', { status: 'success', durationMs: 1200, exitCode: 0 });
  assert.strictEqual(sent, true);
  assert.strictEqual(called, false);
});
