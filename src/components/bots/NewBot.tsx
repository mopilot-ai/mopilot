// Making a bot: a name and what it is for, or one of the templates (copied from Orca's) that fills both and brings its skills; its first chat offers the template's schedules and event automations. The first bot is made the same way. With two bots or more it also starts the first group.
import { ignoring } from '../../lib/ignored';
import { useEffect, useState } from 'react';
import { native } from '../../lib/native';
import { navigate } from '../../store/panes';
import { BOT_TEMPLATES } from '../../../shared/molly/templates.mjs';
import { useEnabledHarnesses } from '../../lib/flags';
import { useStore } from '../../store/core';
import { admittedBasics } from '../../harness/launch';
import { harnessKindLabel } from '../../harness/defaultHarness';
import { Select } from '../pages/settings/Controls';
import { mollyCall } from './useMolly';
import { BotPermission } from './BotPermission';
import s from './bots.module.css';

export function NewBot({ first, canGroup = false }: { first: boolean; canGroup?: boolean }) {
  const [name, setName] = useState(first ? 'Molly' : '');
  const [purpose, setPurpose] = useState(first ? 'Your coding work, delegated.' : '');
  const [template, setTemplate] = useState('');
  const [busy, setBusy] = useState(false);
  // the agent and permission the bot starts with: main's pick for a new bot, until the person changes either
  const [harness, setHarness] = useState<string | null>(null);
  const [permission, setPermission] = useState('default');
  const enabled = useEnabledHarnesses();
  const basics = useStore((st) => st.basicHarnesses);
  useEffect(() => {
    let live = true;
    native.molly
      .newBotDefaults()
      .then((d) => {
        if (!live || !d) return;
        setHarness(d.harness);
        setPermission(d.permission);
      })
      .catch(ignoring('read what a new bot starts with'));
    return () => {
      live = false;
    };
  }, []);
  const kinds = [...new Set([...(harness ? [harness] : []), ...enabled, ...admittedBasics(basics ?? []).map((b) => `acp:${b.id}`)])];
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
            ...(harness ? { harness } : {}),
            permission,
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
        <p className={s.purpose}>A bot keeps items, starts worker chats and remembers.</p>
        <div className={s.field}>
          <span className={s.meta}>Start from</span>
          <div>
            <Select
              label="Start from"
              value={template}
              options={[{ value: '', label: 'Nothing: write it yourself' }, ...BOT_TEMPLATES.map((t) => ({ value: t.id, label: t.name }))]}
              onChange={setTemplate}
            />
          </div>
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
        {harness ? (
          <div className={s.field}>
            <span className={s.meta}>Agent and permission</span>
            <div className={s.actions}>
              <Select
                label="Agent"
                value={harness}
                options={kinds.map((value) => ({ value, label: harnessKindLabel(value as never) }))}
                onChange={setHarness}
              />
              <BotPermission value={permission} harness={harness} onChange={setPermission} />
            </div>
          </div>
        ) : null}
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
          <p className={s.purpose}>Or put two or more bots in a group.</p>
          <button type="button" className={s.button} onClick={() => navigate({ name: 'bots', groupId: 'all' })}>
            New group
          </button>
        </div>
      ) : null}
    </div>
  );
}
