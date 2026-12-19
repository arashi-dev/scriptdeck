import { formatEndpointsCommaList, type ExposedEndpoint } from '@scriptdeck/shared';

export interface IndicatorTaskLike {
  name?: string;
  status?: string | undefined;
  exitCode?: number | null | undefined;
  startedAt?: number | null | undefined;
  durationMs?: number | null | undefined;
  ports?: ExposedEndpoint[] | undefined;
}

export interface ProjectStatusSummary {
  runningCount: number;
  badgeCount: number;
  healthyRunningCount: number;
  interactionCount: number;
  failedCount: number;
  finishedCount: number;
  stoppedCount: number;
  colorType: 'running' | 'interaction' | 'error';
  isVisible: boolean;
  tasks: IndicatorTaskLike[];
}

export interface GlobalDeckSummary {
  runningCount: number;
  interactionCount: number;
  failedCount: number;
  activeCount: number;
  attentionCount: number;
  colorType: 'idle' | 'running' | 'interaction' | 'error';
}

export function deriveProjectStatusSummary(
  tasks: IndicatorTaskLike[] | Record<string, IndicatorTaskLike> | null | undefined
): ProjectStatusSummary {
  const taskList: IndicatorTaskLike[] = Array.isArray(tasks)
    ? tasks
    : tasks && typeof tasks === 'object'
      ? Object.values(tasks)
      : [];

  let healthyRunningCount = 0;
  let interactionCount = 0;
  let failedCount = 0;
  let finishedCount = 0;
  let stoppedCount = 0;
  const actionableTasks: IndicatorTaskLike[] = [];

  for (const t of taskList) {
    if (!t) continue;
    const status = t.status;
    const exitCode = t.exitCode;

    if (status === 'needs_interaction') {
      interactionCount++;
      actionableTasks.push(t);
    } else if (status === 'running') {
      healthyRunningCount++;
      actionableTasks.push(t);
    } else if (status === 'stopped') {
      stoppedCount++;
    } else if (
      status === 'failed' ||
      (status !== 'success' && status !== 'idle' && exitCode !== null && exitCode !== undefined && exitCode !== 0)
    ) {
      failedCount++;
      actionableTasks.push(t);
    } else if (status === 'success' || exitCode === 0) {
      finishedCount++;
    }
  }

  const runningCount = healthyRunningCount + interactionCount;
  const badgeCount = runningCount + failedCount;

  let colorType: 'running' | 'interaction' | 'error' = 'running';
  if (failedCount > 0) {
    colorType = 'error';
  } else if (interactionCount > 0) {
    colorType = 'interaction';
  }

  return {
    runningCount,
    badgeCount,
    healthyRunningCount,
    interactionCount,
    failedCount,
    finishedCount,
    stoppedCount,
    colorType,
    isVisible: badgeCount > 0,
    tasks: actionableTasks
  };
}

export function formatStatusBreakdown(
  summary: Partial<ProjectStatusSummary> | null | undefined
): string {
  if (!summary) return '0 active tasks';
  const parts: string[] = [];
  if ((summary.healthyRunningCount ?? 0) > 0) parts.push(`${summary.healthyRunningCount} running`);
  if ((summary.interactionCount ?? 0) > 0) parts.push(`${summary.interactionCount} needs input`);
  if ((summary.failedCount ?? 0) > 0) parts.push(`${summary.failedCount} failed`);
  if (parts.length > 0) {
    const portSuffix = (summary.tasks || [])
      .map((t) => (t.name && t.ports && t.ports.length > 0 ? `${t.name}: ${formatEndpointsCommaList(t.ports)}` : ''))
      .filter(Boolean);
    return portSuffix.length > 0 ? `${parts.join(', ')} (${portSuffix.join('; ')})` : parts.join(', ');
  }
  return '0 active tasks';
}

export function deriveGlobalDeckSummary(
  tasks: Array<{ status?: string | undefined }> = []
): GlobalDeckSummary {
  let runningCount = 0;
  let interactionCount = 0;
  let failedCount = 0;

  for (const t of tasks) {
    if (!t) continue;
    if (t.status === 'running') runningCount++;
    else if (t.status === 'needs_interaction') interactionCount++;
    else if (t.status === 'failed') failedCount++;
  }

  const activeCount = runningCount + interactionCount;
  const attentionCount = activeCount + failedCount;
  let colorType: GlobalDeckSummary['colorType'] = 'idle';
  if (failedCount > 0) colorType = 'error';
  else if (interactionCount > 0) colorType = 'interaction';
  else if (activeCount > 0) colorType = 'running';

  return {
    runningCount,
    interactionCount,
    failedCount,
    activeCount,
    attentionCount,
    colorType
  };
}
