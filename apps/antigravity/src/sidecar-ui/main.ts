import { API_ROUTES } from '@scriptdeck/shared';
import { getDeckStyles } from '../shared/deck-styles.ts';
import { ScriptDeckShell, type DeckTransport } from '../shared/deck-shell.ts';
import type { ProjectMetaInput } from '../shared/project-matcher.ts';
import type { LastActiveProjectMeta, LogLineEntry, ProjectScriptsApiResponse, ScriptEntry } from '../shared/state.ts';
import type { UpdateInfo } from '../shared/update-banner.ts';

async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errData = (await res.json()) as { error?: string; message?: string };
      if (errData?.error || errData?.message) {
        msg = String(errData.error || errData.message);
      }
    } catch {}
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export function createSidecarHttpTransport(): DeckTransport {
  const qProj = (proj: string | null) => (proj ? `?project=${encodeURIComponent(proj)}` : '');

  return {
    kind: 'sidecar-sse',
    async listProjects(): Promise<ProjectMetaInput[]> {
      const data = await fetchJson<{ projects?: ProjectMetaInput[] }>(API_ROUTES.PROJECTS);
      return Array.isArray(data.projects) ? data.projects : [];
    },
    async getProjectsPayload(): Promise<{ projects: ProjectMetaInput[]; lastActiveProject?: LastActiveProjectMeta | null }> {
      const data = await fetchJson<{ projects?: ProjectMetaInput[]; lastActiveProject?: LastActiveProjectMeta | null }>(
        API_ROUTES.PROJECTS
      );
      return {
        projects: Array.isArray(data.projects) ? data.projects : [],
        lastActiveProject: data.lastActiveProject ?? null
      };
    },
    async getPs() {
      const data = await fetchJson<{ scripts?: Array<ScriptEntry & { project?: string; dir?: string; labels?: string[] }> }>(
        API_ROUTES.PS
      );
      return Array.isArray(data.scripts) ? data.scripts : [];
    },
    async getScripts(project: string | null): Promise<ProjectScriptsApiResponse> {
      return fetchJson<ProjectScriptsApiResponse>(`${API_ROUTES.SCRIPTS}${qProj(project)}`, {
        headers: { 'X-ScriptDeck-Source': 'ui-browse' }
      });
    },
    async runScript(name: string, project: string | null) {
      return fetchJson(`${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/run${qProj(project)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceManual: true, ...(project ? { project } : {}) })
      });
    },
    async stopScript(name: string, project: string | null) {
      return fetchJson(`${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/stop${qProj(project)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(project ? { project } : {})
      });
    },
    async restartScript(name: string, project: string | null) {
      return fetchJson(`${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/restart${qProj(project)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceManual: true, ...(project ? { project } : {}) })
      });
    },
    async stopAll(project: string | null) {
      return fetchJson(`${API_ROUTES.STOP_ALL}${qProj(project)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(project ? { project } : {})
      });
    },
    async clearLogs(name: string, project: string | null) {
      return fetchJson(`${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/clear${qProj(project)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(project ? { project } : {})
      });
    },
    async resetScript(name: string, project: string | null) {
      return fetchJson(`${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/reset${qProj(project)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(project ? { project } : {})
      });
    },
    async openUrl(url: string) {
      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    },
    async toggleFavorite(name: string, project: string | null) {
      return fetchJson<{ isFavorite?: boolean; favorites?: string[] }>(
        `${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/favorite${qProj(project)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(project ? { project } : {})
        }
      );
    },
    async getLogs(name: string, project: string | null, lines = 200) {
      return fetchJson<{ logs?: Array<string | LogLineEntry>; text?: string }>(
        `${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/logs${qProj(project)}${project ? '&' : '?'}lines=${lines}`,
        { headers: { 'X-ScriptDeck-Source': 'ui-browse' } }
      );
    },
    async sendInput(name: string, input: string, project: string | null) {
      return fetchJson(`${API_ROUTES.SCRIPTS}/${encodeURIComponent(name)}/input${qProj(project)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input, ...(project ? { project } : {}) })
      });
    },
    async setViewState(patch) {
      await fetchJson(API_ROUTES.VIEW_STATE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
    },
    async getUpdateStatus(refresh = false) {
      return fetchJson<UpdateInfo>(`${API_ROUTES.UPDATE_STATUS}${refresh ? '?refresh=1' : ''}`);
    },
    async applyUpdate(force = false) {
      return fetchJson(API_ROUTES.UPDATE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force })
      });
    }
  };
}

function mountSidecarUi(): void {
  const style = document.createElement('style');
  style.textContent = getDeckStyles();
  document.head.appendChild(style);

  const root = document.getElementById('app') || document.body;
  const transport = createSidecarHttpTransport();
  const shell = new ScriptDeckShell(root, transport, document);

  const params = new URLSearchParams(window.location.search);
  const debugHostContext =
    (window as unknown as { __SCRIPTDECK_DEBUG_HOST_CONTEXT__?: boolean }).__SCRIPTDECK_DEBUG_HOST_CONTEXT__ === true ||
    params.get('debugHostContext') === '1';

  if (debugHostContext) {
    const computed = typeof window.getComputedStyle === 'function'
      ? window.getComputedStyle(document.documentElement)
      : null;
    const hostVars: Record<string, string> = {};
    if (computed) {
      for (let i = 0; i < computed.length; i++) {
        const prop = computed[i];
        if (prop && /^--(color|agy|vscode|font)-/i.test(prop)) {
          hostVars[prop] = computed.getPropertyValue(prop).trim();
        }
      }
    }
    console.log('[scriptdeck:debug-host-context] sidecar init', {
      href: window.location.href,
      search: window.location.search,
      hash: window.location.hash,
      referrer: document.referrer,
      htmlClass: document.documentElement?.className || '',
      dataTheme: document.documentElement?.dataset?.theme || null,
      prefersDark:
        typeof window.matchMedia === 'function'
          ? window.matchMedia('(prefers-color-scheme: dark)').matches
          : null,
      hostVars
    });
    window.addEventListener('message', (ev) => {
      console.log('[scriptdeck:debug-host-context] window message', {
        origin: ev.origin,
        data: ev.data
      });
    });
  }

  const injectedHostProjectId = (
    window as unknown as { __SCRIPTDECK_HOST_PROJECT_ID__?: string }
  ).__SCRIPTDECK_HOST_PROJECT_ID__;
  const initialProject =
    params.get('project') ||
    (typeof injectedHostProjectId === 'string' && injectedHostProjectId.trim()
      ? injectedHostProjectId.trim()
      : null);
  if (initialProject) {
    shell.state.initialHostProjectRef = initialProject;
  }

  void shell.mount();

  if (typeof EventSource === 'function') {
    const es = new EventSource(API_ROUTES.EVENTS);
    es.onopen = () => {
      shell.state.setStreamState({ status: 'connected', isRecovering: false, message: null });
      shell.renderAll();
    };
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as Record<string, unknown>;
        shell.applyServerEvent(parsed);
      } catch {}
    };
    es.onerror = () => {
      shell.state.setStreamState({
        status: 'reconnecting',
        isRecovering: true,
        message: 'Reconnecting to ScriptDeck daemon...'
      });
      shell.renderAll();
    };
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  mountSidecarUi();
}
