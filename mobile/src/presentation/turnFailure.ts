// Why a turn stopped, in words a person can act on, and the one thing to do about it from the phone.
import { failureReason } from '../../../shared/failureReason.mjs';
import { CONTEXT_FAILURE_TEXT } from '../../../shared/host/turnErrorCode.mjs';
import { t } from '../ui/i18n/catalog';

/** `retry` sends the last message again, `agent` and `model` open the sheet that switches them; null: nothing here helps. */
export type Fix = 'retry' | 'agent' | 'model' | null;

/** The computer's own words for an error, read for its kind; words of no known kind are shown as they are. */
export function turnFailure(message: string): { reason: string; fix: Fix } {
  if (CONTEXT_FAILURE_TEXT.test(message)) return { reason: t('transcript.tooLong'), fix: null };
  switch (failureReason({ message, phase: 'start' })) {
    case 'usage-limit':
      return { reason: t('transcript.limitReached'), fix: 'agent' };
    case 'signed-out':
      return { reason: t('transcript.signInExpired'), fix: 'retry' };
    case 'model-gone':
      return { reason: t('transcript.modelGone'), fix: 'model' };
    case 'overload':
      return { reason: t('transcript.overloaded'), fix: 'retry' };
    case 'will-not-start':
      return { reason: t('transcript.notStarted'), fix: 'retry' };
    default:
      return { reason: message, fix: 'retry' };
  }
}
