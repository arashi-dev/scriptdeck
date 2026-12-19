import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  applyHostFonts,
  type McpUiHostContext
} from '@modelcontextprotocol/ext-apps';
import { getDeckStyles } from '../shared/deck-styles.ts';
import { ScriptDeckShell, type DeckTransport } from '../shared/deck-shell.ts';
import type { ProjectMetaInput } from '../shared/project-matcher.ts';
import type { LastActiveProjectMeta, LogLineEntry, ProjectScriptsApiResponse, ScriptEntry } from '../shared/state.ts';
import type { UpdateInfo } from '../shared/update-banner.ts';

interface ToolResultPayload {
  structuredContent?: unknown;
  content?: Array<{ type?: unknown; text?: unknown }> | undefined;
  isError?: boolean | undefined;
}

export function extractToolData<T>(result: ToolResultPayload | null | undefined): T {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent as T;
  }
  const textItem = Array.isArray(result?.content)
    ? result.content.find((c) => typeof c?.text === 'string')
    : undefined;
  const textPart = typeof textItem?.text === 'string' ? textItem.text : undefined;
  if (result?.isError) {
    throw new Error(textPart || 'MCP tool call failed');
  }
  if (textPart) {
    try {
      return JSON.parse(textPart) as T;
    } catch {}
  }
  return {} as T;
}

export interface McpAppClientLike {
  callServerTool: (req: { name: string; arguments?: Record<string, unknown> }) => Promise<ToolResultPayload>;
  openLink?: (req: { url: string }) => Promise<{ isError?: boolean | undefined }>;
  request?: (
    req: { method: string; params?: Record<string, unknown> },
    schema?: unknown
  ) => Promise<unknown>;
}

export function applyHostContextToDocument(
  ctx: McpUiHostContext | null | undefined,
  doc: Document = document
): void {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    doc.documentElement.dataset.theme = ctx.theme;
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
  if (ctx.styles?.css?.fonts) {
    applyHostFonts(ctx.styles.css.fonts);
  }
}

const PASSTHROUGH_RESULT_SCHEMA = {
  '~standard': {
    version: 1,
    vendor: 'scriptdeck',
    validate: (value: unknown) => ({ value })
  }
};

export function createMcpAppTransport(client: McpAppClientLike): DeckTransport {
  const call = async <T>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
    const res = await client.callServerTool({ name, arguments: args });
    if (res?.isError) {
      const msgItem = res.content?.find((c) => typeof c?.text === 'string');
    const msg = typeof msgItem?.text === 'string' ? msgItem.text : `${name} failed`;
      throw new Error(msg);
    }
    return extractToolData<T>(res);
  };

  return {
    kind: 'mcp-app',
    async listProjects(): Promise<ProjectMetaInput[]> {
      const data = await call<{ projects?: ProjectMetaInput[] }>('scriptdeck_list_projects', { include_processes: false });
      return Array.isArray(data.projects) ? data.projects : [];
    },
    async getProjectsPayload(): Promise<{ projects: ProjectMetaInput[]; lastActiveProject?: LastActiveProjectMeta | null }> {
      const data = await call<{ projects?: ProjectMetaInput[]; lastActiveProject?: LastActiveProjectMeta | null }>(
        'scriptdeck_list_projects',
        { include_processes: false }
      );
      return {
        projects: Array.isArray(data.projects) ? data.projects : [],
        ...(data.lastActiveProject !== undefined ? { lastActiveProject: data.lastActiveProject } : {})
      };
    },
    async getPs() {
      const data = await call<{ processes?: Array<ScriptEntry & { project?: string; dir?: string; labels?: string[] }>; scripts?: Array<ScriptEntry & { project?: string; dir?: string; labels?: string[] }> }>('scriptdeck_list_projects', { include_processes: true });
      return Array.isArray(data.processes) ? data.processes : Array.isArray(data.scripts) ? data.scripts : [];
    },
    async getScripts(project: string | null): Promise<ProjectScriptsApiResponse> {
      return call<ProjectScriptsApiResponse>('scriptdeck_list_scripts', project ? { project } : {});
    },
    async runScript(name: string, project: string | null) {
      return call('scriptdeck_run_script', {
        script: name,
        detach: true,
        ...(project ? { project } : {})
      });
    },
    async stopScript(name: string, project: string | null) {
      return call('scriptdeck_stop_script', {
        script: name,
        ...(project ? { project } : {})
      });
    },
    async restartScript(name: string, project: string | null) {
      return call('scriptdeck_restart_script', {
        script: name,
        detach: true,
        ...(project ? { project } : {})
      });
    },
    async stopAll(project: string | null) {
      return call('scriptdeck_stop_all', project ? { project } : {});
    },
    async clearLogs(name: string, project: string | null) {
      return call('scriptdeck_clear_logs', {
        script: name,
        ...(project ? { project } : {})
      });
    },
    async resetScript(name: string, project: string | null) {
      return call('scriptdeck_reset_script', {
        script: name,
        ...(project ? { project } : {})
      });
    },
    async toggleFavorite(name: string, project: string | null) {
      return call<{ isFavorite?: boolean; favorites?: string[] }>('scriptdeck_toggle_favorite', {
        script: name,
        ...(project ? { project } : {})
      });
    },
    async getLogs(name: string, project: string | null, lines = 200) {
      return call<{ logs?: Array<string | LogLineEntry>; text?: string }>('scriptdeck_get_logs', {
        script: name,
        lines,
        strip_ansi: false,
        ...(project ? { project } : {})
      });
    },
    async sendInput(name: string, input: string, project: string | null) {
      return call('scriptdeck_send_input', {
        script: name,
        input,
        ...(project ? { project } : {})
      });
    },
    async setViewState(patch) {
      await call('scriptdeck_set_view_state', patch as Record<string, unknown>);
    },
    async getUpdateStatus(refresh = false) {
      return call<UpdateInfo>('scriptdeck_get_update_status', { refresh });
    },
    async applyUpdate(force = false) {
      return call('scriptdeck_apply_update', { force });
    },
    async openUrl(url: string) {
      if (typeof client.request === 'function' && /^https?:\/\//i.test(url)) {
        try {
          const res = (await client.request(
            {
              method: 'com.google.antigravity/toggle-aux-pane',
              params: { tabType: 'browserView', uri: url }
            },
            PASSTHROUGH_RESULT_SCHEMA
          )) as { isError?: boolean } | null | undefined;
          if (!res || !res.isError) return;
        } catch {}
      }
      if (client.openLink) {
        await client.openLink({ url });
      } else {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    }
  };
}

async function mountMcpApp(): Promise<void> {
  const style = document.createElement('style');
  style.textContent = getDeckStyles();
  document.head.appendChild(style);

  const root = document.getElementById('app') || document.body;
  const app = new App({ name: 'ScriptDeck', version: '1.4.1' });
  const transport = createMcpAppTransport(app as unknown as McpAppClientLike);
  const shell = new ScriptDeckShell(root, transport, document);

  app.ontoolinput = ({ arguments: args }) => {
    const proj = typeof args?.project === 'string' ? args.project : null;
    if (proj && !shell.state.hasResolvedInitialProject) {
      shell.state.initialHostProjectRef = proj;
    }
  };

  app.ontoolresult = (result) => {
    const data = extractToolData<{
      projects?: ProjectMetaInput[];
      lastActiveProject?: LastActiveProjectMeta | null;
      processes?: Array<ScriptEntry & { project?: string; dir?: string; labels?: string[] }>;
      activeProject?: string;
      updateInfo?: UpdateInfo;
    }>(result as ToolResultPayload);
    if (Array.isArray(data.projects) || Array.isArray(data.processes) || data.lastActiveProject !== undefined) {
      shell.state.applySyncSnapshot({
        ...(data.projects ? { projects: data.projects } : {}),
        ...(data.lastActiveProject !== undefined ? { lastActiveProject: data.lastActiveProject } : {}),
        ...(data.processes ? { statuses: data.processes } : {}),
        ...(data.updateInfo ? { updateInfo: data.updateInfo } : {})
      });
    }
    if (data.activeProject && !shell.state.hasResolvedInitialProject) {
      shell.state.initialHostProjectRef = data.activeProject;
      shell.resolveInitialProjectOnce();
    }
    shell.renderAll();
  };

  app.ontoolcancelled = () => {
    shell.state.isLoadingScripts = false;
    shell.renderAll();
  };

  app.onhostcontextchanged = (ctx) => {
    applyHostContextToDocument(ctx, document);
  };

  await app.connect();
  applyHostContextToDocument(app.getHostContext(), document);
  await shell.mount();

  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    const activeTab = shell.state.getActiveLogTab();
    if (activeTab) {
      void shell.refreshLogTab(activeTab.scriptName, activeTab.project);
    }
    if (activeTab || shell.state.getAllTasksFlat().some((t) => t.status === 'running' || t.status === 'needs_interaction')) {
      void transport.getPs().then((statuses) => {
        shell.state.applySyncSnapshot({ statuses });
        shell.renderAll({ preserveScroll: true });
      }).catch(() => {});
    }
  }, 2000);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  void mountMcpApp();
}
