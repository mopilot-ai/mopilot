// The one quiet line under the chats when this Mac is low on disk or memory: it opens Resources, and can be dismissed for the day.
import { lowText, useLocalWarning } from '../../lib/lowResources';
import { navigate } from '../../store/panes';
import { X } from '../ui/icons';

export function LowResourceLine() {
  const { kind, dismiss } = useLocalWarning();
  if (!kind) return null;
  return (
    <div className="low-resource-line" role="status">
      <button className="low-resource-open" onClick={() => navigate({ name: 'settings', section: 'about', tab: 'resources' })}>
        {lowText(kind)}
      </button>
      <button className="icon-btn xs" aria-label="Dismiss" onClick={dismiss}>
        <X size={13} />
      </button>
    </div>
  );
}
