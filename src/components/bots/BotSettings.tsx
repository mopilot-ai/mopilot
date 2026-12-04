// One bot's settings: its name and purpose, the harness and permission its chats start on, look around and the nightly memory tidy-up (each with Run now), requests from outside and its own Slack app, its tools and event automations, Pause, and Delete (its home folder stays).
import { useState } from 'react';
import { native } from '../../lib/native';
import { useEnabledHarnesses, useFlag } from '../../lib/flags';
import { harnessKindLabel } from '../../harness/defaultHarness';
import { navigate } from '../../store/panes';
import type { MollyBot } from '../../../shared/model/molly';
import { mollyCall } from './useMolly';
import { Card } from './parts';
import s from './bots.module.css';
import { Rhythms } from './BotRhythms';
import { AskSettings } from './BotAsks';
import { BotSlack } from './BotSlack';
import { BotTools } from './BotTools';
import { BotHooks } from './BotHooks';

const PERMISSIONS = [
  ['read-only', 'Read-only'],
  ['default', 'Ask for approval'],
  ['auto-review', 'Auto-review'],
  ['full-access', 'Full access'],
] as const;

export function BotSettings({ bot }: { bot: MollyBot }) {
  const enabled = useEnabledHarnesses();
  const asksOn = useFlag('molly.asks');
  const slackOn = useFlag('molly.slack');
  const [name, setName] = useState(bot.name);
  const [purpose, setPurpose] = useState(bot.purpose);
  const [harness, setHarness] = useState(bot.harness);
  const [permission, setPermission] = useState(bot.permission);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const options = [...new Set([bot.harness, ...enabled])];
  const save = async () => {
    setBusy(true);
    try {
      await mollyCall(() => native.molly.update(bot.id, { name, purpose, harness, permission }), 'Could not save the bot');
    } finally {
      setBusy(false);
    }
  };
  const pause = async () => {
    setBusy(true);
    try {
      await mollyCall(
        () => native.molly.update(bot.id, { paused: !bot.paused }),
        bot.paused ? 'Could not resume it' : 'Could not pause it',
      );
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await mollyCall(() => native.molly.remove(bot.id), 'Could not delete the bot');
      navigate({ name: 'bots' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={s.column}>
      <Card
        title="The bot"
        meta={
          <>
            Its home folder stays on disk: <code>{bot.home}</code>
          </>
        }
      >
        <div className={s.field}>
          <label htmlFor="bot-name">Name</label>
          <input id="bot-name" className={s.input} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className={s.field}>
          <label htmlFor="bot-purpose">Purpose</label>
          <input id="bot-purpose" className={s.input} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        </div>
        <div className={s.field}>
          <label htmlFor="bot-harness">Harness and model</label>
          <select id="bot-harness" className={s.select} value={harness} onChange={(e) => setHarness(e.target.value)}>
            {options.map((option) => (
              <option key={option} value={option}>
                {harnessKindLabel(option as never)}
              </option>
            ))}
          </select>
        </div>
        <div className={s.field}>
          <label htmlFor="bot-permission">Permission for its chats</label>
          <select id="bot-permission" className={s.select} value={permission} onChange={(e) => setPermission(e.target.value)}>
            {PERMISSIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className={s.actions}>
          <button type="button" className={`${s.button} ${s.primary}`} disabled={busy || !name.trim()} onClick={() => void save()}>
            Save
          </button>
          <button type="button" className={s.button} disabled={busy} onClick={() => void pause()}>
            {bot.paused ? 'Resume' : 'Pause'}
          </button>
        </div>
      </Card>
      <Rhythms bot={bot} />
      {asksOn || slackOn ? <AskSettings bot={bot} /> : null}
      {slackOn ? <BotSlack bot={bot} /> : null}
      <BotTools bot={bot} />
      {asksOn ? <BotHooks bot={bot} /> : null}
      <Card title="Delete" meta="Its items and waits go with it. Its home folder, SOUL.md and MEMORY.md stay.">
        {confirmDelete ? (
          <div className={s.actions}>
            <button type="button" className={`${s.button} ${s.danger}`} disabled={busy} onClick={() => void remove()}>
              Delete {bot.name}
            </button>
            <button type="button" className={s.button} onClick={() => setConfirmDelete(false)}>
              Keep it
            </button>
          </div>
        ) : (
          <button type="button" className={s.button} onClick={() => setConfirmDelete(true)}>
            Delete {bot.name}
          </button>
        )}
      </Card>
    </div>
  );
}
