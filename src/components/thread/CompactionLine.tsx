// The one line a compaction shows between two rules, running, failed or done: its words, the sizes and one action.
import type { ReactNode } from 'react';

/** Each part stays whole: in a chat too narrow for all of them, what does not fit beside the words goes under them. */
export function CompactionLine({
  icon,
  label,
  sizes,
  action,
}: {
  icon: ReactNode;
  label: string;
  sizes?: string | null;
  action?: ReactNode;
}) {
  return (
    <div className="divider-label">
      <span className="divider-parts">
        <span className="divider-words">
          {icon} {label}
        </span>
        {sizes && <span className="compaction-sizes">{sizes}</span>}
        {action}
      </span>
    </div>
  );
}
