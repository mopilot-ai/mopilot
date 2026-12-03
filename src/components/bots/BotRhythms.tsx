// A bot's background rhythms in its Settings: look around (on, how often, its focus) and the nightly memory tidy-up, each with Run now. Main checks every value (shared/molly/settings.mjs).
import { useState } from 'react';
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import type { MollyBot } from '../../../shared/model/molly';
import { mollyCall } from './useMolly';
import { Card } from './parts';
import s from './bots.module.css';

const EVERY = [1, 2, 4, 8, 12, 24];

export function Rhythms({ bot }: { bot: MollyBot }) {
  const look = bot.settings.lookAround;
  const [focus, setFocus] = useState(look.focus);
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
  return (
    <>
      <Card
        title="Look around"
        meta={`A read-only run that suggests next steps, ${look.weekdaysOnly ? 'on weekdays ' : ''}from ${look.from}:00 to ${look.to}:00. Each look uses your plan, like a short chat.`}
      >
        <div className={s.field}>
          <label>
            <input
              type="checkbox"
              checked={look.on}
              disabled={busy}
              onChange={(e) =>
                void act(() => native.molly.settings(bot.id, { lookAround: { on: e.target.checked } }), 'Could not change look around')
              }
            />{' '}
            Look around on a schedule
          </label>
        </div>
        <div className={s.field}>
          <label htmlFor="bot-look-every">How often</label>
          <select
            id="bot-look-every"
            className={s.select}
            value={look.everyHours}
            disabled={busy}
            onChange={(e) =>
              void act(
                () => native.molly.settings(bot.id, { lookAround: { everyHours: Number(e.target.value) } }),
                'Could not change look around',
              )
            }
          >
            {EVERY.map((h) => (
              <option key={h} value={h}>
                Every {h === 1 ? 'hour' : `${h} hours`}
              </option>
            ))}
          </select>
        </div>
        <div className={s.field}>
          <label htmlFor="bot-look-focus">Look for</label>
          <input
            id="bot-look-focus"
            className={s.input}
            value={focus}
            placeholder="Anything waiting on you: reviews, failing checks, questions, follow-ups"
            onChange={(e) => setFocus(e.target.value)}
          />
        </div>
        <div className={s.actions}>
          <button
            type="button"
            className={s.button}
            disabled={busy || focus === look.focus}
            onClick={() => void act(() => native.molly.settings(bot.id, { lookAround: { focus } }), 'Could not save the focus')}
          >
            Save focus
          </button>
          <button
            type="button"
            className={s.button}
            disabled={busy || running('look')}
            onClick={() => void act(() => native.molly.runNow(bot.id, 'look'), 'Could not start a look around')}
          >
            Look now
          </button>
        </div>
      </Card>
      <Card
        title="Memory tidy-up"
        meta={`Each night after ${bot.settings.tidyUp.hour}:00, and only after a day with chats, it merges and moves lines of MEMORY.md. Your rules and undated lines stay; each run has one Undo in Memory.`}
      >
        <div className={s.field}>
          <label>
            <input
              type="checkbox"
              checked={bot.settings.tidyUp.on}
              disabled={busy}
              onChange={(e) =>
                void act(() => native.molly.settings(bot.id, { tidyUp: { on: e.target.checked } }), 'Could not change tidy-up')
              }
            />{' '}
            Tidy up memory each night
          </label>
        </div>
        <div className={s.actions}>
          <button
            type="button"
            className={s.button}
            disabled={busy || running('tidy')}
            onClick={() => void act(() => native.molly.runNow(bot.id, 'tidy'), 'Could not start a tidy-up')}
          >
            Tidy now
          </button>
        </div>
      </Card>
    </>
  );
}
