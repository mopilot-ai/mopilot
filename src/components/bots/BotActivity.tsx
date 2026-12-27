// One bot's Activity: the waits it has promised (reminders, schedules, pull requests), requests from outside, its background runs (look around, tidy-up), and what happened on its items lately.
import type { MollyBot, MollyRun, MollyWait } from '../../../shared/model/molly';
import { whenText } from '../../../shared/molly/waits.mjs';
import { useEffect, useState } from 'react';
import { Card, Words, authorOf, eventText, focusWait, when } from './parts';
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import { mollyCall } from './useMolly';
import s from './bots.module.css';
import { AskList } from './BotAsks';
import { HeldRequests } from './BotHeld';

const RUN_NAMES: Record<MollyRun['kind'], string> = { look: 'Look around', tidy: 'Memory tidy-up' };
const RUN_STATUS: Record<MollyRun['status'], string> = { running: 'running', done: 'done', skipped: 'skipped', failed: 'failed' };

/** What a wait is waiting for, in a few words. */
function waitLabel(wait: MollyWait) {
  if (wait.kind === 'pr') return `Pull request, until ${wait.dueAt ? whenText(wait.dueAt) : 'it changes'}`;
  if (wait.kind === 'repeat') return `${wait.ref ?? 'Repeats'}, next ${wait.dueAt ? whenText(wait.dueAt) : 'soon'}`;
  return wait.dueAt ? whenText(wait.dueAt) : 'A wait';
}

export function BotActivity({ bot }: { bot: MollyBot }) {
  // an automation link on an item lands here: its row is scrolled to and marked
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    const id = focusWait.id;
    focusWait.id = null;
    if (!id) return;
    setFlash(id);
    document.getElementById(`wait-${id}`)?.scrollIntoView?.({ block: 'center' });
  }, []);
  return (
    <div className={s.column}>
      {bot.waits.length ? (
        <Card title="Upcoming" meta={bot.paused ? 'These wait until you resume it' : 'What the bot promised to bring back'}>
          {bot.waits.map((wait) => (
            <p key={wait.id} id={`wait-${wait.id}`} className={`${s.meta} ${flash === wait.id ? s.flash : ''}`}>
              <strong>{waitLabel(wait)}</strong> · {wait.prompt}{' '}
              <button
                type="button"
                className={s.button}
                onClick={() =>
                  void mollyCall(() => native.molly.waitCancel(bot.id, wait.id), 'Could not cancel it').catch(ignoring('cancel the wait'))
                }
              >
                Cancel
              </button>
            </p>
          ))}
        </Card>
      ) : null}
      <HeldRequests held={bot.held} />
      <AskList bot={bot} />
      {bot.runs.length ? (
        <Card title="Background runs" meta="Look around and memory tidy-up">
          {bot.runs.map((run) => (
            <p key={run.id} className={s.meta}>
              <strong>{RUN_NAMES[run.kind]}</strong> · {RUN_STATUS[run.status]} · {when(run.startedAt)}
              {run.note ? ` · ${run.note}` : ''}
            </p>
          ))}
        </Card>
      ) : null}
      <Card title="Activity" meta={`${bot.activity.length} recent events`}>
        {bot.activity.length === 0 ? (
          <p className={s.empty}>Nothing yet. Work on its items appears here.</p>
        ) : (
          <ul className={s.events}>
            {bot.activity.map((event) => (
              <li key={`${event.number}:${event.id}`} className={s.event}>
                <span className={`${s.cardTitle} ${s.eventTitle}`}>
                  #{event.number} {event.title}
                </span>
                <span className={s.when}>
                  {event.kind === 'comment' ? `${authorOf(bot, event.actor)} · ` : ''}
                  {when(event.at)}
                </span>
                {event.kind === 'comment' ? <Words text={eventText(event)} cwd={bot.home} /> : <p className={s.meta}>{eventText(event)}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
