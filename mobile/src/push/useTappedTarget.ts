// Opens what a tapped notification named: a chat, at once with what this phone keeps of it and with the words typed under the notification as its draft, or a place in MoMo once its computer or Host can be asked. The computer it came from is put on screen.
import { useEffect } from 'react';
import type { MobileRuntime, MobileSnapshot } from '../contracts';
import type { MomoCache } from '../momo/cache';
import { createDraftStore, draftKey } from '../presentation/drafts';
import type { MomoFocus } from '../screens/Momo';
import { useLatest } from '../useLatest';
import { directMomoEnrolled, type PushController, type PushUi } from './controller';

export function useTappedTarget(o: {
  push: PushController | undefined;
  target: PushUi['target'];
  runtime: MobileRuntime;
  state: MobileSnapshot;
  /** Whether a page may be open now: the computer on screen is there, or is waited for. */
  kept: boolean;
  momoInvited: boolean | null;
  momo?: { cache: Promise<MomoCache | null> };
  drafts: ReturnType<typeof createDraftStore>;
  openMomo: (cache: Promise<MomoCache | null>, focus: MomoFocus) => void;
  openChat: (chatId: string) => void;
}) {
  const { push, target, runtime, state, momo, drafts } = o;
  const openMomo = useLatest(o.openMomo);
  const openChat = useLatest(o.openChat);
  const accountId = state.user?.id;
  const homeId = target?.momo?.homeId;
  const { selectedPair } = state;
  const here = selectedPair === target?.pairId;
  const ready =
    !!target &&
    (homeId
      ? directMomoEnrolled(runtime, target.pairId, homeId) && o.momoInvited === true
      : here && (target.momo ? state.phase === 'online' : o.kept));
  const choose = target && accountId && !homeId ? target.pairId : null;
  useEffect(() => {
    // asked for again when another choice landed in between (the app's own, at launch): the tap counts
    void selectedPair;
    // also for the computer on screen: that ends a choice of another one that is still on its way
    if (choose) void runtime.connect(choose).catch(() => undefined);
  }, [runtime, choose, selectedPair]);
  useEffect(() => {
    if (!push || !target || !accountId || !ready) return;
    const { pairId, chatId, draft } = target;
    if (target.momo && momo) {
      const { card = null, channel = null, homeId } = target.momo;
      openMomo(momo.cache, { card, channel, tap: Date.now(), direct: homeId ? { pairId, homeId } : undefined });
    } else if (chatId) {
      openChat(chatId);
      if (draft) drafts.add(draftKey(accountId, pairId, chatId), draft);
    }
    push.consumeTarget();
  }, [push, target, accountId, ready, momo, drafts, openMomo, openChat]);
}
