// Lightweight harness marks (Codex, Claude Code and basic-tier logos) without pulling in Settings or terminal panels.
import { firstTierKind } from '../../harness/ownership';
import { hostFamilyOfHarness } from '../../../shared/host/chatIds.mjs';
import { CodexMark } from '../ui/icons';
import { ClaudeMark } from './claude/mark';
import { BASIC_LOGOS } from '../harnessPicker/logos';

/** Whether `HarnessMark` renders an icon for `harness` (first-tier or `acp:<id>`). */
export function hasHarnessMark(harness: string): boolean {
  return !!firstTierKind(harness) || (harness.startsWith('acp:') && harness.length > 4);
}

/** Pure mark for any harness kind (`codex`, `claude`, or `acp:<id>`), or null for an unrecognized kind. */
export function HarnessMark({ harness, label, size = 12 }: { harness: string; label: string; size?: number }) {
  const first = firstTierKind(harness);
  if (first === 'codex') return <CodexMark size={size} className="harness-icon codex" aria-label={label} />;
  if (first === 'claude') return <ClaudeMark size={size} />;
  if (!harness.startsWith('acp:') || harness.length <= 4) return null;
  const id = harness.slice(4);
  const family = hostFamilyOfHarness(id);
  if (family) return <HarnessMark harness={family} label={label} size={size} />;
  const paths = BASIC_LOGOS[id];
  if (paths)
    return (
      <svg
        className="harness-icon logo"
        role="img"
        aria-label={label}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="currentColor"
        fillRule="evenodd"
      >
        {paths.map((d) => (
          <path key={d} d={d} />
        ))}
      </svg>
    );
  return (
    <span
      className="harness-icon basic"
      role="img"
      aria-label={label}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.62) }}
    >
      {label.charAt(0).toUpperCase()}
    </span>
  );
}
