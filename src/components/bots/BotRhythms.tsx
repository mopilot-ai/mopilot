// A bot's background rhythms in its Settings, as MoPilot's own Settings rows: look around (on, how often, its focus, Look now) and the nightly memory tidy-up (on, Tidy now). Each change is saved at once; main checks every value (shared/molly/settings.mjs).
import { useState } from 'react';
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import type { MollyBot } from '../../../shared/model/molly';
import { Group, Row, Select, Toggle } from '../pages/settings/Controls';
import { mollyCall } from './useMolly';
import { TextRow } from './SettingRows';

const EVERY = [1, 2, 4, 8, 12, 24].map((h) => ({ value: String(h), label: `Every ${h === 1 ? 'hour' : `${h} hours`}` }));

/** When it looks: 'on weekdays from 8:00 to 20:00', or 'from 9:00 to 17:00' when every day. */
const schedule = (look: MollyBot['settings']['lookAround']) =>
  `${look.weekdaysOnly ? 'on weekdays ' : ''}from ${look.from}:00 to ${look.to}:00`;

export function Rhythms({ bot }: { bot: MollyBot }) {
  const look = bot.settings.lookAround;
  const [busy, setBusy] = useState(false);
  const act = async (work: () => Promise<unknown>, failed: string) => {
    setBusy(true);
    try {
      // a failure was shown as a toast; the page stays as main reports it
      await mollyCall(work, failed).catch(ignoring(failed));
    } finally {
      setBusy(false);
    }
  };
  const running = (kind: 'look' | 'tidy') => bot.runs.some((r) => r.kind === kind && r.status === 'running');
  const last = (kind: 'look' | 'tidy') => bot.runs.find((r) => r.kind === kind);
  const failed = (kind: 'look' | 'tidy') => {
    const run = last(kind);
    return run?.status === 'failed' ? run.note : null;
  };
  const lookWhy = failed('look');
  const tidyWhy = failed('tidy');
  return (
    <>
      <Group title="Background runs">
        <Row
          title="Look around"
          desc={lookWhy ? `The last look failed. ${lookWhy}` : `Suggests next steps ${schedule(look)}. Uses your plan.`}
        >
          <button
            className="btn-pill"
            disabled={busy || running('look')}
            onClick={() => void act(() => native.molly.runNow(bot.id, 'look'), 'Could not start a look around')}
          >
            Look now
          </button>
          <Toggle
            on={look.on}
            label="Look around on a schedule"
            onChange={(on) => act(() => native.molly.settings(bot.id, { lookAround: { on } }), 'Could not change look around')}
          />
        </Row>
        {look.on && (
          <>
            <Row title="How often">
              <Select
                label="How often"
                value={String(look.everyHours)}
                options={EVERY}
                onChange={(v) =>
                  void act(() => native.molly.settings(bot.id, { lookAround: { everyHours: Number(v) } }), 'Could not change look around')
                }
              />
            </Row>
            <TextRow
              title="Look for"
              value={look.focus}
              max={500}
              placeholder="Reviews, failing checks, questions"
              onSave={(focus) =>
                mollyCall(() => native.molly.settings(bot.id, { lookAround: { focus } }), 'Could not save what to look for')
              }
            />
          </>
        )}
        <Row
          title="Tidy memory at night"
          desc={tidyWhy ? `The last tidy-up failed. ${tidyWhy}` : 'Only when memory has grown. Each run can be undone.'}
        >
          <button
            className="btn-pill"
            disabled={busy || running('tidy')}
            onClick={() => void act(() => native.molly.runNow(bot.id, 'tidy'), 'Could not start a tidy-up')}
          >
            Tidy now
          </button>
          <Toggle
            on={bot.settings.tidyUp.on}
            label="Tidy memory at night"
            onChange={(on) => act(() => native.molly.settings(bot.id, { tidyUp: { on } }), 'Could not change tidy-up')}
          />
        </Row>
      </Group>
    </>
  );
}
