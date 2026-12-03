// Making a bot: a name and what it is for, or one of the templates (copied from Orca's) that fills both and brings its skills; its first chat offers the template's schedules and event automations. The first bot is made the same way. With two bots or more it also starts the first group.
import { useState } from 'react';
import { native } from '../../lib/native';
import { navigate } from '../../store/panes';
import { BOT_TEMPLATES } from '../../../shared/molly/templates.mjs';
import { mollyCall } from './useMolly';
import s from './bots.module.css';

export function NewBot({ first, canGroup = false }: { first: boolean; canGroup?: boolean }) {
  const [name, setName] = useState(first ? 'Molly' : '');
  const [purpose, setPurpose] = useState(first ? 'Your coding work, delegated.' : '');
  const [template, setTemplate] = useState('');
  const [busy, setBusy] = useState(false);
  const picked = BOT_TEMPLATES.find((t) => t.id === template) ?? null;
  const create = async () => {
    setBusy(true);
    try {
      const bot = await mollyCall(
        () =>
          native.molly.create({
            // what was left empty is not sent: a template fills it
            ...(name.trim() ? { name: name.trim() } : {}),
            ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
            ...(template ? { template } : {}),
          }),
        'Could not create the bot',
      );
      navigate({ name: 'bots', botId: bot.id });
    } catch {
      // mollyCall showed why; the form keeps what was typed
    } finally {
      setBusy(false);
    }
  };
  const label = name.trim() || picked?.name || 'the bot';
  return (
    <div className={s.column}>
      <div className={s.card}>
        <h2 className={s.title}>{first ? 'Meet your first bot' : 'New bot'}</h2>
        <p className={s.purpose}>A bot keeps your work in items, hands code work to workers, and remembers what it learns.</p>
        <div className={s.field}>
          <label htmlFor="new-bot-template">Start from</label>
          <select id="new-bot-template" className={s.select} value={template} onChange={(e) => setTemplate(e.target.value)}>
            <option value="">Nothing: write it yourself</option>
            {BOT_TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        {picked ? (
          <p className={s.meta}>
            {picked.line} It watches {picked.watches.toLowerCase()}; it reports {picked.reports.toLowerCase()}.
          </p>
        ) : null}
        <div className={s.field}>
          <label htmlFor="first-bot-name">Name</label>
          <input
            id="first-bot-name"
            className={s.input}
            value={name}
            placeholder={picked?.name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className={s.field}>
          <label htmlFor="first-bot-purpose">What is it for?</label>
          <input
            id="first-bot-purpose"
            className={s.input}
            value={purpose}
            placeholder={picked?.line}
            onChange={(e) => setPurpose(e.target.value)}
          />
        </div>
        <button
          type="button"
          className={`${s.button} ${s.primary}`}
          disabled={busy || (!name.trim() && !picked)}
          onClick={() => void create()}
        >
          Create {label}
        </button>
      </div>
      {canGroup ? (
        // the sidebar shows Groups only once one exists, so the first group starts here
        <div className={s.card}>
          <p className={s.purpose}>Or put two or more of your bots in a group, where they talk and hand work to each other.</p>
          <button type="button" className={s.button} onClick={() => navigate({ name: 'bots', groupId: 'all' })}>
            New group
          </button>
        </div>
      ) : null}
    </div>
  );
}
