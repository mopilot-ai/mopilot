// What a switch's handoff carried, for the switch divider (BlockItems.tsx SwitchDivider): its "Details" toggle and the panel it opens,
// with the turns sent and shortened, what was left out and how the new agent reads the rest. A switch with no receipt (an older chat) has neither.
import { useId, useMemo, useState, type ReactNode } from 'react';
import type { HandoffReceipt } from '../../../../shared/model/handoffReceipt';
import { cleanReceipt, receiptLines } from '../../../../shared/handoffReceipt.mjs';

/** @param raw the receipt as the chat stored it (checked here) @returns the toggle for the divider's row and the panel to render below it, `view` being the divider's View handoff button */
export function useSwitchReceipt(raw: HandoffReceipt | undefined): { toggle: ReactNode; panel: (view: ReactNode) => ReactNode } {
  const [details, setDetails] = useState(false);
  const panel = useId();
  const lines = useMemo(() => {
    const receipt = cleanReceipt(raw);
    return receipt ? receiptLines(receipt) : null;
  }, [raw]);
  if (!lines) return { toggle: null, panel: () => null };
  return {
    toggle: (
      <button className="switch-divider-toggle" aria-expanded={details} aria-controls={panel} onClick={() => setDetails((d) => !d)}>
        {details ? 'Hide details' : 'Details'}
      </button>
    ),
    panel: (view) =>
      details && (
        <div className="switch-receipt" id={panel}>
          <div>{lines.sent}</div>
          {lines.left && <div>Left out: {lines.left}</div>}
          {lines.read && <div>{lines.read}</div>}
          {view}
        </div>
      ),
  };
}
