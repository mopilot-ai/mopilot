// "Add scheduled task…" from a chat: the request waits here until the Scheduled page, which loads on first use, takes it.
export interface NewScheduledTask {
  threadId: string;
  cwd: string;
  name: string;
}

const EVENT = 'new-scheduled-task';
// long enough for the page's first load, short enough that a later visit does not open it out of nowhere
const KEPT_MS = 30_000;
let waiting: { task: NewScheduledTask; until: number } | null = null;

/** Asks for a new task continuing a chat: a mounted page takes it now, one still loading takes it as it mounts. */
export function requestNewScheduledTask(task: NewScheduledTask): void {
  waiting = { task, until: Date.now() + KEPT_MS };
  window.dispatchEvent(new CustomEvent(EVENT, { detail: task }));
}

/** The page's subscription: called with a waiting request at once, then with each new one; returns the unsubscribe. */
export function onNewScheduledTask(open: (task: NewScheduledTask) => void): () => void {
  const take = (e?: Event) => {
    const asked = waiting;
    waiting = null;
    const task = (e as CustomEvent<NewScheduledTask> | undefined)?.detail ?? (asked && Date.now() < asked.until ? asked.task : null);
    if (task) open(task);
  };
  take();
  window.addEventListener(EVENT, take);
  return () => window.removeEventListener(EVENT, take);
}
