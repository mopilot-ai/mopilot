// The effort panel's speed choice (Standard and the model's service tiers) as one radio group.
import { COPY } from '../../harness/copy';
import type { ServiceTier } from '../../harness/tiers';
import { Check } from '../ui/icons';

export function SpeedTiers({ tiers, tier, onPick }: { tiers: ServiceTier[]; tier: string | null; onPick: (tier: string | null) => void }) {
  return (
    <div className="hp-tiers" role="radiogroup" aria-label={COPY.fast.speed}>
      {[{ id: null as string | null, name: COPY.fast.standard, description: COPY.fast.standardNote }, ...tiers].map((t) => (
        <button
          type="button"
          key={t.id ?? 'standard'}
          className="menu-item has-desc"
          role="radio"
          aria-checked={tier === t.id}
          onClick={() => onPick(t.id)}
        >
          <span className="menu-label">
            <span className="menu-title">{t.name}</span>
            {t.description && <span className="menu-desc">{t.description}</span>}
          </span>
          <span className="menu-check">{tier === t.id ? <Check size={15} strokeWidth={2} /> : null}</span>
        </button>
      ))}
    </div>
  );
}
