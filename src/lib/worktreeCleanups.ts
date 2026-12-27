// Hearing that a cleanup rule removed a worktree, for the settings list and the chat's note: where main can't be asked, nothing is followed and the rest of the page stands.
import { native } from './native';
import { noteIgnored } from './ignored';

/** Call `read` after each run that removed something (and once now, unless `now` is false); returns the stop. */
export function followCleanups(read: () => unknown, now = true): () => void {
  if (now) void read();
  try {
    return native.git.onWorktreesCleaned(() => void read());
  } catch (e) {
    noteIgnored('follow the worktree cleanups', e);
    return () => undefined;
  }
}
