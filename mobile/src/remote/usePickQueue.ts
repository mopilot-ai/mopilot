// The picks of a chat's model sheet, saved one at a time in tap order and shown at once; both looks of the sheet use it.
import { useRef, type RefObject } from 'react';
import { t } from '../ui/i18n';
import { explain, type Owned } from './client';
import { isControls, queueSwitch, switchAgent, switchEpoch, type ChatControls } from './controls';
import { withAgent } from './pickPatches';
import { optimistic } from './useChatControls';

type Pick = {
  work: () => Promise<unknown>;
  apply: (controls: ChatControls) => ChatControls;
  /** Set for a move to another agent; `on` is the agent the Mac's controls named at the tap. */
  move?: { id: string; label: string; on: string | undefined };
  /** Takes back the waiting move counted at its tap. */
  release?: () => void;
};

type Sheet = {
  request: Owned;
  chatId: string;
  reload: () => void;
  failed: (message: string) => void;
  clear?: (message: string) => void;
  /** The line this sheet last set, which the next pick that works takes back. */
  said: RefObject<string | null>;
};

export function usePickQueue({ request, chatId, reload, failed, clear, said }: Sheet) {
  // one pick saves at a time: a tap while one is saving waits its turn, so the sheet and the Mac end on the last tap
  const saving = useRef(false);
  const waiting = useRef<Pick[]>([]);
  // the agent the newest tap on a move asked for, until the sends are done: a second tap on it (a double tap) is the same move
  const moveTo = useRef<string | null>(null);
  // the agent the Mac last accepted a move to, while picks are still being sent
  const movedTo = useRef<string | null>(null);
  // a pick shows at once (`apply`) and the Mac's answer settles it: a refusal takes it back in the Mac's words, an acceptance keeps it showing
  // until the controls are read again (#4986)
  const run = (pick: Pick) => {
    if (saving.current) {
      // a waiting move counts from the tap: the chat names it and holds a send, which would otherwise go to the agent being left
      if (pick.move) pick.release = queueSwitch(request, chatId, { harness: pick.move.id, apply: pick.apply });
      return void waiting.current.push(pick);
    }
    saving.current = true;
    const token = optimistic.show(chatId, pick.apply);
    let served = false;
    const sent = pick.work();
    pick.release?.(); // a move is counted as sent by now
    void sent
      .then((answer) => {
        if (pick.move) movedTo.current = pick.move.id;
        // a move answered with the chat's controls needs no read after it
        if (isControls(answer)) {
          served = true;
          optimistic.serve(chatId, token, answer, switchEpoch(request, chatId));
        } else optimistic.settle(chatId, token, true);
        if (said.current !== null) clear?.(said.current);
        said.current = null;
      })
      .catch((e) => {
        optimistic.settle(chatId, token, false);
        // picks made on top of one the Mac refused were made on a state that did not happen: they are not sent
        const dropped = waiting.current.splice(0);
        for (const other of dropped) other.release?.();
        moveTo.current = null;
        const move = dropped.findLast((other) => other.move)?.move;
        // a dropped move to the agent the chat is on changes nothing, so it is not mentioned
        const lost = move && move.id !== (movedTo.current ?? move.on);
        said.current = lost ? `${explain(e)} ${t('chat.notSwitched', { name: move.label })}` : explain(e);
        failed(said.current);
      })
      .finally(() => {
        saving.current = false;
        // the Mac's answer replaces what the sheet showed, saved or not
        if (!served) reload();
        const next = waiting.current.shift();
        if (next) run(next);
        else {
          moveTo.current = null;
          movedTo.current = null;
        }
      });
  };
  return {
    write: (work: Pick['work'], apply: Pick['apply']) => run({ work, apply }),
    /** `own`: the agent the chat list or machine says the chat runs on; `on`: the one the Mac's controls last named. */
    move(to: { id: string; label: string }, own: string | undefined, on: string | undefined) {
      if (moveTo.current === to.id) return;
      moveTo.current = to.id;
      run({
        work: () => switchAgent(request, chatId, to.id),
        apply: withAgent(to, own),
        move: { id: to.id, label: to.label, on },
      });
    },
  };
}
