// Why a queued message is waiting, in the words the queue tray shows above the composer.
import type { QueuedMessage } from '../../shared/model/session';

/** The tray's reason for a waiting message (its `waitingFor`, shared/model/session.d.ts). */
export function waitLabel(q: QueuedMessage): string {
  switch (q.waitingFor) {
    case 'compaction':
      return 'Will send after compaction';
    case 'voiceConversation':
      return 'Waiting for voice conversation to close';
    case 'audioRecovery':
      return 'Recovered audio · Review before sending';
    case 'restartRecovery':
      return 'Queued before the restart · Review before sending';
    case 'host':
      return 'Waiting for host';
    case 'hostQueued':
      return 'Will send after this turn';
    case 'hostMoving':
      return `Waiting for the switch${q.movingTo ? ` to ${q.movingTo}` : ''}`;
    case 'hostMoved':
      return 'Chat moved to another machine';
    case 'hostRefused':
      return (q.refusal?.own || q.refusal?.named) && q.error ? q.error : `Host did not accept it${q.error ? `: ${q.error}` : ''}`;
    case 'orgSignin':
      return 'Organization sign-in needed';
    default:
      return 'Retry when ready';
  }
}
