// Above the composer of a chat its fallback order moved (electron/session/fallbackMoves.cjs): which agent or login can't answer, where the chat goes on, and Switch back.
import { fallbackNotice } from '../../../shared/fallbackChain.mjs';
import { useFlag } from '../../lib/flags';
import { native } from '../../lib/native';
import { useSessionField } from '../../store/session/useSession';
import { toast, toastFailure, useStore } from '../../store/core';
import { ArrowLeftRight } from '../ui/icons';

export function FallbackBanner({ threadId }: { threadId: string }) {
  const flag = useFlag('shared.fallback.chain');
  const on = useStore((s) => s.prefs.fallbackOn === true);
  const record = useStore((s) => s.chatFallback?.[threadId]);
  // a move still waiting is only true while its switch is pending: the user may have cancelled it, or a restart dropped it
  const waiting = useSessionField(threadId, (s) => !!s.pendingSwitch);
  const text = flag && on && !(record?.pending && !waiting) ? fallbackNotice(record) : null;
  if (!text) return null;
  const back = () =>
    native.orchestration
      .fallbackSwitchBack(threadId)
      .then((done) => {
        if (!done) toast('This chat is no longer on a fallback');
      })
      .catch(toastFailure('Couldn’t switch back'));
  return (
    <div className="elsewhere-notice fallback-notice" role="status">
      <span className="elsewhere-icon">
        <ArrowLeftRight size={14} />
      </span>
      <div className="elsewhere-text">
        <div className="elsewhere-title">{text}</div>
      </div>
      <div className="elsewhere-actions">
        <button type="button" className="btn-pill" onClick={() => void back()}>
          Switch back
        </button>
      </div>
    </div>
  );
}
