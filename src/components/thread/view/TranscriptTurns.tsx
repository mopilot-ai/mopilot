// The transcript's turn slots: a turn of its own, or a woken run folded into one row that opens to each (WokenTurns); only the last turn's slot docks a question.
import type { ReactNode } from 'react';
import type { AsyncQuestionsItem } from '../../../../shared/asyncQuestionAnswers.mjs';
import type { ThreadEntry } from '../../../lib/wokenTurns';
import type { NarrationContext } from '../../../lib/agentNarration';
import { quietTurn } from '../../../lib/authoredInput';
import { turnFolder } from '../../../lib/turnFolder';
import { useStore } from '../../../store/core';
import type { TurnState } from '../../../store/types';
import { ArrivalContext } from '../arrival';
import type { ActivityUx } from '../../../session/activityUx';
import { TurnView } from './TurnView';
import { WokenTurns } from './WokenTurns';
import { placeholderProps, type TurnWindow } from './turnWindow';

export function TranscriptTurns({
  entries,
  slots,
  threadId,
  cwd,
  ux,
  liveId,
  turnsReadOnly,
  questionAnswers,
  docked,
  narrationPriors,
  runningCalls,
  turnArrival,
  turnWindow,
  jumpTarget,
}: {
  entries: ThreadEntry[];
  slots: TurnState[];
  threadId: string;
  cwd: string;
  ux: ActivityUx;
  liveId: string | null;
  turnsReadOnly: boolean;
  questionAnswers: ReadonlyMap<string, ReadonlyMap<string, Record<number, string>>>;
  docked: AsyncQuestionsItem | null;
  narrationPriors: Map<string, NarrationContext>;
  runningCalls: ReadonlySet<string>;
  turnArrival: (turnId: string) => { ready: boolean; scope?: string; turn?: string };
  turnWindow: TurnWindow;
  jumpTarget: string | null;
}) {
  // the answer whose buttons stay in view without a hover: the last one, whatever main compacted on its own after it
  const answered = useStore((s) => {
    let i = entries.length - 1;
    while (i > 0 && entries[i].kind === 'turn' && quietTurn(s.authoredInputs, threadId, slots[i])) i--;
    return i;
  });
  // a turn from before a move reads its links, files and Undo in the folder it ran in
  const moved = useStore((s) => s.chatMoved[threadId]);
  return (
    <>
      {entries.map((entry, i) => {
        const t = slots[i];
        const full = turnWindow.mounted.has(t.id);
        const last = i === entries.length - 1;
        const turnView = (turn: TurnState): ReactNode => (
          <ArrivalContext.Provider value={turnArrival(turn.id)}>
            <TurnView
              turn={turn}
              cwd={turnFolder(moved, turn, cwd)}
              threadId={threadId}
              ux={ux}
              isLast={last && entry.kind === 'turn'}
              live={turn.id === liveId}
              readOnly={turnsReadOnly}
              questionAnswers={questionAnswers.get(turn.id)!}
              dockedQuestion={last && entry.kind === 'turn' ? docked?.id : undefined}
              narration={narrationPriors.get(turn.id)}
              runningCalls={runningCalls}
            />
          </ArrivalContext.Provider>
        );
        return (
          <div
            key={`${threadId}\n${entry.kind}\n${t.id}`}
            className={i === answered && !last ? 'turn-slot last-answer' : 'turn-slot'}
            data-turn-slot={t.id}
            ref={turnWindow.slotRef(t.id)}
            {...placeholderProps(t, full, entry.kind !== 'turn', turnWindow.heightOf)}
          >
            {full && (entry.kind === 'turn' ? turnView(t) : <WokenTurns entry={entry} renderTurn={turnView} target={jumpTarget} />)}
          </div>
        );
      })}
    </>
  );
}
