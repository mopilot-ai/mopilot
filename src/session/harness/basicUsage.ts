// The basic harnesses' plan usage in this window: main's payload kept in the store as it changes, read again when a
// surface showing one opens (main decides whether a read is due), and each harness's view of it for those surfaces.
import { useEffect } from 'react';
import { native } from '../../lib/native';
import { set as setState, useStore } from '../../store/core';
import { noteIgnored } from '../../lib/ignored';
import { basicUsageView, type BasicUsageView } from '../../harness/basicUsageView';
import type { BasicUsagePayload, UsageReason } from '../../harness/types';

const adopt = (basicUsage: BasicUsagePayload) => setState({ basicUsage });
const NONE: BasicUsagePayload = { readable: [], usage: {} };

/** Ask main for harness `id`'s plan usage (every readable one's with none) when due for `reason`, and keep what it says. */
export async function refreshBasicUsage(id: string | null, reason: UsageReason) {
  try {
    adopt(await native.acp.usage(id, reason));
  } catch (error) {
    noteIgnored(`read the plan usage of ${id ?? 'the basic harnesses'}`, error);
  }
}

let following = false;
/** Keep the store's copy as main reads (once per window). */
export function followBasicUsage() {
  if (following) return;
  following = true;
  native.acp.onUsage(adopt);
  void refreshBasicUsage(null, 'background');
}

/** Harness `id`'s plan usage view; a surface showing it (`open`) asks for a read when it opens. */
export function useBasicUsage(id: string, open?: boolean): BasicUsageView;
export function useBasicUsage(id: string | null, open?: boolean): BasicUsageView | null;
export function useBasicUsage(id: string | null, open = true): BasicUsageView | null {
  // a store from before main sent any is empty
  const payload = useStore((s) => s.basicUsage) ?? NONE;
  useEffect(() => {
    if (id && open) void refreshBasicUsage(id, 'surface');
  }, [id, open]);
  return id ? basicUsageView(id, payload) : null;
}
