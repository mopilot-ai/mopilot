// An opencode chat's background work as the tasks pane lists it: the server's running shell commands and its child
// (sub-agent) sessions, which its own API keeps after the turn that started them. A shell or child gone from a read of
// the list has ended; the ones the user stopped settle as stopped.
import type { BackgroundTask } from '../../shared/model/session';

/** A running shell the chat's own server lists. */
export interface OpencodeShell {
  id: string;
  command: string;
}
/** A child session (sub-agent) still running under the chat. */
export interface OpencodeAgent {
  id: string;
  title: string | null;
  depth: number;
}

/** Finished tasks kept for the pane's Finished list, newest first. */
export const FINISHED_MAX = 100;

const SHELL = 'opencode-shell:';
const AGENT = 'opencode-agent:';
export const opencodeShellId = (id: string) => SHELL + id;
export const opencodeAgentId = (id: string) => AGENT + id;
/** The server id a task stands for, or null for any other task. */
export const opencodeTaskId = (task: Pick<BackgroundTask, 'id'>) => {
  const id = task.id;
  if (typeof id !== 'string') return null;
  if (id.startsWith(SHELL)) return { kind: 'shell' as const, id: id.slice(SHELL.length) };
  if (id.startsWith(AGENT)) return { kind: 'agent' as const, id: id.slice(AGENT.length) };
  return null;
};

const base = (id: string, type: string, description: string): BackgroundTask => ({
  id,
  type,
  description,
  status: 'running',
  summary: null,
  toolUseId: null,
  subagentType: null,
  workflowName: null,
  parentTaskId: null,
  ambient: false,
});

/** When a task settled, for newest-first order: one the caller left without a time sorts last. */
const completedAtOf = (task: BackgroundTask) => task.completedAt ?? 0;

/** What the chat's tasks are now, and the ones that settled since `prev` (for their transcript events). */
export function buildOpencodeTasks(input: {
  shells: OpencodeShell[];
  agents: OpencodeAgent[];
  prev: BackgroundTask[];
  stopped: ReadonlySet<string>;
  now: number;
}): { tasks: BackgroundTask[]; settled: BackgroundTask[] } {
  const { shells, agents, prev, stopped, now } = input;
  const before = new Map(prev.map((t) => [t.id, t]));
  const next = new Map<string, BackgroundTask>();
  const settled: BackgroundTask[] = [];
  for (const shell of shells) {
    const id = opencodeShellId(shell.id);
    const p = before.get(id);
    next.set(id, {
      ...base(id, 'local_bash', shell.command || 'Background command'),
      command: shell.command,
      startedAt: p?.startedAt ?? now,
      completedAt: null,
      stoppable: true,
    });
  }
  for (const agent of agents) {
    const id = opencodeAgentId(agent.id);
    const p = before.get(id);
    next.set(id, {
      ...base(id, 'local_agent', agent.title || 'Sub-agent'),
      startedAt: p?.startedAt ?? now,
      completedAt: null,
      stoppable: true,
    });
  }
  for (const p of prev) {
    if (next.has(p.id)) continue;
    // a task gone from a list that was read has ended
    if (p.status === 'running') {
      const t = { ...p, status: stopped.has(p.id) ? 'stopped' : 'completed', completedAt: now, stoppable: false };
      next.set(p.id, t);
      settled.push(t);
    } else next.set(p.id, p);
  }
  const all = [...next.values()];
  const finished = all
    .filter((t) => t.status !== 'running')
    .sort((a, b) => completedAtOf(b) - completedAtOf(a))
    .slice(0, FINISHED_MAX);
  return { tasks: [...all.filter((t) => t.status === 'running'), ...finished], settled };
}
