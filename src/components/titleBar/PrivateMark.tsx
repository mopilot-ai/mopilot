// The title bar's mark that private details are hidden; pressing it shows them again.
import { setPrefs, useStore } from '../../store/core';
import { EyeOff } from '../ui/icons';
import { Tooltip } from '../ui/Popover';

export function PrivateMark() {
  const on = useStore((s) => s.prefs.hidePrivateDetails);
  if (!on) return null;
  return (
    <Tooltip label="Private details are hidden">
      <button className="tb-btn" aria-label="Show private details" onClick={() => setPrefs({ hidePrivateDetails: false })}>
        <EyeOff size={16} strokeWidth={1.6} />
      </button>
    </Tooltip>
  );
}
