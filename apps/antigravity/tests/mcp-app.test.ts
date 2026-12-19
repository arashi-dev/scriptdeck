import { test } from 'bun:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyHostContextToDocument,
  createMcpAppTransport,
  extractToolData,
  type McpAppClientLike
} from '../src/mcp-app/main.ts';
import type { McpUiHostContext } from '@modelcontextprotocol/ext-apps';

test('extractToolData: prefers structuredContent and parses text JSON fallback', () => {
  assert.deepStrictEqual(
    extractToolData<{ ok: boolean }>({ structuredContent: { ok: true } }),
    { ok: true }
  );
  assert.deepStrictEqual(
    extractToolData<{ projects: unknown[] }>({ content: [{ type: 'text', text: '{"projects":[]}' }] }),
    { projects: [] }
  );
  assert.throws(
    () => extractToolData({ isError: true, content: [{ type: 'text', text: 'Disallowed script' }] }),
    /Disallowed script/
  );
});

test('createMcpAppTransport: routes all operations including clear/reset through callServerTool and prefers toggle-aux-pane', async () => {
  const toolCalls: Array<{ name: string; arguments?: Record<string, unknown> }> = [];
  const openedLinks: string[] = [];
  const hostRequests: Array<{ method: string; params?: Record<string, unknown> }> = [];

  const mockClient: McpAppClientLike = {
    async callServerTool(req) {
      toolCalls.push(req);
      if (req.name === 'scriptdeck_list_projects') {
        return {
          structuredContent: {
            projects: [{ label: 'app-a', dir: '/app-a' }],
            processes: [{ name: 'dev', project: '/app-a', status: 'running' }]
          }
        };
      }
      if (req.name === 'scriptdeck_toggle_favorite') {
        return { structuredContent: { isFavorite: true, favorites: ['dev'] } };
      }
      return { structuredContent: { ok: true } };
    },
    async request(req) {
      hostRequests.push(req);
      if (req.params?.uri === 'http://127.0.0.1:3000') {
        return { isError: false };
      }
      return { isError: true };
    },
    async openLink(req) {
      openedLinks.push(req.url);
      return {};
    }
  };

  const transport = createMcpAppTransport(mockClient);
  assert.strictEqual(transport.kind, 'mcp-app');

  const projects = await transport.listProjects();
  assert.strictEqual(projects[0]?.label, 'app-a');

  const payload = await transport.getProjectsPayload?.();
  assert.strictEqual(payload?.projects[0]?.label, 'app-a');

  const ps = await transport.getPs();
  assert.strictEqual(ps[0]?.name, 'dev');

  await transport.runScript('dev', '/app-a');
  await transport.toggleFavorite('dev', '/app-a');
  await transport.clearLogs?.('dev', '/app-a');
  await transport.resetScript?.('dev', '/app-a');
  await transport.setViewState?.({ activeScript: 'dev', project: '/app-a', isFocused: true });
  await transport.openUrl?.('http://127.0.0.1:3000');
  await transport.openUrl?.('http://127.0.0.1:4000');

  assert.ok(toolCalls.some((c) => c.name === 'scriptdeck_run_script' && c.arguments?.detach === true));
  assert.ok(toolCalls.some((c) => c.name === 'scriptdeck_toggle_favorite' && c.arguments?.script === 'dev'));
  assert.ok(toolCalls.some((c) => c.name === 'scriptdeck_clear_logs' && c.arguments?.script === 'dev'));
  assert.ok(toolCalls.some((c) => c.name === 'scriptdeck_reset_script' && c.arguments?.script === 'dev'));
  assert.ok(toolCalls.some((c) => c.name === 'scriptdeck_set_view_state' && c.arguments?.activeScript === 'dev'));
  assert.strictEqual(hostRequests[0]?.method, 'com.google.antigravity/toggle-aux-pane');
  assert.deepStrictEqual(hostRequests[0]?.params, { tabType: 'browserView', uri: 'http://127.0.0.1:3000' });
  assert.deepStrictEqual(openedLinks, ['http://127.0.0.1:4000']);
});

test('applyHostContextToDocument: syncs host dark/light theme and CSS variables', () => {
  const vars = new Map<string, string>();
  const attrs: Record<string, string> = {};
  const mockDoc = {
    documentElement: {
      dataset: {} as Record<string, string>,
      setAttribute(k: string, v: string) {
        attrs[k] = v;
      },
      classList: {
        toggle() {}
      },
      style: {
        colorScheme: '',
        setProperty(k: string, v: string) {
          vars.set(k, v);
        }
      }
    }
  };

  const origDoc = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = mockDoc;
  try {
    applyHostContextToDocument(
      {
        theme: 'dark',
        styles: {
          variables: {
            '--color-background-primary': '#111217',
            '--color-text-primary': '#f8fafc'
          } as unknown as NonNullable<NonNullable<McpUiHostContext['styles']>['variables']>
        }
      },
      mockDoc as unknown as Document
    );
  } finally {
    if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = origDoc;
  }

  assert.strictEqual(mockDoc.documentElement.dataset.theme, 'dark');
  assert.strictEqual(vars.get('--color-background-primary'), '#111217');
  assert.strictEqual(vars.get('--color-text-primary'), '#f8fafc');
});

test('mcp-app build: emits self-contained mcp-app.html under 10 MiB CSP limit without external CDN tags', () => {
  const htmlPath = path.resolve(import.meta.dirname, '../../../dist/apps/antigravity/mcp-app.html');
  assert.strictEqual(fs.existsSync(htmlPath), true, 'Expected dist/apps/antigravity/mcp-app.html to be built');
  const size = fs.statSync(htmlPath).size;
  assert.ok(size > 1024 && size < 10 * 1024 * 1024, `Unexpected mcp-app.html size: ${size}`);
  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.ok(html.includes('<script type="module">'));
  assert.strictEqual(/<script[^>]+src="https?:/i.test(html), false);
  assert.strictEqual(/<link[^>]+href="https?:/i.test(html), false);
});
