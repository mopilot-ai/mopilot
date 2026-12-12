// A Host's direct-MoMo push names its own home and pair; opening it never falls back to a desktop chat, and it is live only while this phone still enrolls there.
import type { MobileRuntime } from '../contracts';
import type { DirectMomoPush, Target } from './route';
import type { PushPayload } from './payload';

export const directMomoEnrolled = (runtime: MobileRuntime, pairId: string, homeId: string) =>
  runtime.direct?.phones.records().some((r) => r.pairId === pairId && r.hostKey === homeId) === true;

/** Whether a target (an ordinary chat's pair, or a direct-MoMo home) is still one this phone can reach. */
export function targetLive(runtime: MobileRuntime, target: Target): boolean {
  return target.momo?.homeId
    ? directMomoEnrolled(runtime, target.pairId, target.momo.homeId)
    : runtime
        .snapshot()
        .pairs.map((p) => p.pairId)
        .includes(target.pairId);
}

export const isDirectMomoPush = (payload: PushPayload): boolean => payload.kind === 'momoNeedsYou' && !!payload.sealedStamp;

/** A direct-MoMo push's target: the Host's own pair and home, never a desktop chat as a fallback. Null once the tap is stale, the Host did not answer, or the enrollment has gone. */
export async function directMomoTarget(o: {
  runtime: MobileRuntime;
  payload: PushPayload;
  user: string;
  directMomo?: (payload: PushPayload, user: string) => Promise<DirectMomoPush | null>;
  current(): boolean;
}): Promise<Target | null> {
  const direct = await o.directMomo?.(o.payload, o.user);
  if (!o.current() || !direct) return null;
  const target: Target = { pairId: direct.pairId, momo: { homeId: direct.homeId, ...(o.payload.card ? { card: o.payload.card } : {}) } };
  return targetLive(o.runtime, target) ? target : null;
}
