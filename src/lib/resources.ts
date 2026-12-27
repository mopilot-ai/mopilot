// What the Resources page lists: one list of agents, terminals and tabs sorted by memory, its sum and each row's words.
import { formatBytes } from './browserDownloads';
import type { AgentUse, ResourceSample, TabUse, TerminalUse, Usage } from './native/resources';

export type ResourceRow =
  | { key: string; kind: 'agent'; usage: Usage; agent: AgentUse }
  | { key: string; kind: 'terminal'; usage: Usage; terminal: TerminalUse }
  | { key: string; kind: 'tab'; usage: Usage; tab: TabUse };

/** Everything running, the most memory first; what can't be read goes last. */
export function resourceRows({ agents, terminals, tabs }: ResourceSample): ResourceRow[] {
  const rows: ResourceRow[] = [
    ...agents.map((agent) => ({ key: `agent:${agent.id}`, kind: 'agent' as const, usage: agent.usage, agent })),
    ...terminals.map((terminal) => ({ key: `terminal:${terminal.key}`, kind: 'terminal' as const, usage: terminal.usage, terminal })),
    ...tabs.map((tab) => ({ key: `tab:${tab.pageId}`, kind: 'tab' as const, usage: tab.usage, tab })),
  ];
  return rows.sort((a, b) => (b.usage?.bytes ?? -1) - (a.usage?.bytes ?? -1));
}

/** The memory of all rows together. */
export const totalBytes = (rows: readonly ResourceRow[]) => rows.reduce((sum, row) => sum + (row.usage?.bytes ?? 0), 0);

/** "312 MB · 4% CPU · 3 processes", or that it can't be read here. */
export function usageText(usage: Usage): string {
  if (!usage) return 'Memory not available';
  const more = usage.processes > 1 ? ` · ${usage.processes} processes` : '';
  return `${formatBytes(usage.bytes)} · ${Math.round(usage.cpu)}% CPU${more}`;
}
