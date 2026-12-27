// The folder a turn of a chat moved to another project ran in: what it edited, named and linked is there, not where the chat is now.
import type { TurnState } from '../../shared/model/store';
import type { MovedChat } from './chatMeta';

/**
 * `cwd`, the chat's folder now, unless the turn started before a move: then the folder the chat was in at the time. Start
 * times are in seconds, whole ones from some agents; a turn made here always has one, so one without is from before.
 */
export function turnFolder<T>(moved: MovedChat | undefined, turn: Pick<TurnState, 'startedAt'>, cwd: T): T | string {
  const then = moved?.ran.find((r) => turn.startedAt == null || turn.startedAt < Math.floor(r.until / 1000));
  return then ? then.cwd : cwd;
}
