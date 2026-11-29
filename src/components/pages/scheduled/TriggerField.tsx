// The Scheduled dialog's trigger fields: which event starts the task (GitHub or Linear) and what narrows it (a repository, a label, a team, a state).
import type { Trigger } from '../../../../shared/trigger.mjs';
import { TRIGGER_CHOICES, fieldsOf } from '../../../lib/triggerDraft';
import { SchedSelect, Toggle } from './controls';

const PLACEHOLDER: Record<string, { label: string; need: string; may: string }> = {
  repo: { label: 'Repository', need: 'owner/name', may: 'Any (owner/name)' },
  label: { label: 'Label', need: 'bug', may: 'bug' },
  team: { label: 'Team', need: 'ENG', may: 'Any (team key)' },
  state: { label: 'State', need: 'In Review', may: 'In Review' },
};

export function TriggerField({ value, onChange, problem }: { value: Trigger; onChange: (t: Trigger) => void; problem: string | null }) {
  const { need, may } = fieldsOf(value.kind);
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  return (
    <>
      <div className="sched-field">
        <span>Event</span>
        <SchedSelect label="Event" value={value.kind} options={TRIGGER_CHOICES} onChange={(kind) => onChange({ ...value, kind })} />
      </div>
      {[...need, ...may].map((k) =>
        k === 'mine' ? (
          <div className="sched-field" key={k}>
            <span>Only issues assigned to me</span>
            <Toggle on={value.mine === true} onChange={(v) => set('mine', v)} label="Only issues assigned to me" />
          </div>
        ) : (
          <div className="sched-field" key={k}>
            <span>{PLACEHOLDER[k].label}</span>
            <input
              className="text-input slim wide"
              aria-label={PLACEHOLDER[k].label}
              placeholder={need.includes(k) ? PLACEHOLDER[k].need : PLACEHOLDER[k].may}
              value={String((value as unknown as Record<string, unknown>)[k] ?? '')}
              onChange={(e) => set(k, e.target.value)}
            />
          </div>
        ),
      )}
      <div className="sched-field sched-where-note">
        {problem ?? 'MoPilot looks for new events every few minutes while it is open. Events already there when you save are not run.'}
      </div>
    </>
  );
}
