// One bot's Settings, built like MoPilot's own Settings pages (their rows, switches and menus) and saved at once, with no Save button: its name and purpose, agent and model, permission, look around, the memory tidy-up, tools, its folder, and Pause and Delete last.
import { ignoring } from '../../lib/ignored';
import { useState } from 'react';
import { native } from '../../lib/native';
import { useEnabledHarnesses, useFlag } from '../../lib/flags';
import { harnessKindLabel } from '../../harness/defaultHarness';
import { navigate } from '../../store/panes';
import { useStore } from '../../store/core';
import { admittedBasics } from '../../harness/launch';
import { abbreviateHome } from '../../lib/paths';
import { openPath } from '../../session/open';
import { useBotModels } from './useBotModels';
import { nativeFamily } from '../../harness/nativeFamily';
import type { MollyBot } from '../../../shared/model/molly';
import { Group, Row, Select } from '../pages/settings/Controls';
import { mollyCall } from './useMolly';
import { TextRow } from './SettingRows';
import { BotPermission } from './BotPermission';
import { atWork } from './parts';
import { Rhythms } from './BotRhythms';
import { AskSettings } from './BotAsks';
import { BotSlack } from './BotSlack';
import { BotTools } from './BotTools';
import { BotHooks } from './BotHooks';
import s from './bots.module.css';

/** What the Agent row says under it: where its Home Chat is going, or why it stays. */
const agentLine = (bot: MollyBot) =>
  bot.homeMove?.error
    ? `Its Home Chat stays on its agent: ${bot.homeMove.error}`
    : bot.homeMove?.pending
      ? 'Its Home Chat moves at its next message.'
      : 'Its chats run on this agent.';

export function BotSettings({ bot }: { bot: MollyBot }) {
  const enabled = useEnabledHarnesses();
  const asksOn = useFlag('molly.asks');
  const slackOn = useFlag('molly.slack');
  const basics = useStore((st) => st.basicHarnesses);
  const family = nativeFamily(bot.harness);
  const models = useBotModels(family ?? 'claude');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const kinds = [...new Set([bot.harness, ...enabled, ...admittedBasics(basics ?? []).map((b) => `acp:${b.id}`)])];
  const update = (patch: Parameters<typeof native.molly.update>[1], failed: string) =>
    mollyCall(() => native.molly.update(bot.id, patch), failed);
  const remove = async () => {
    setBusy(true);
    try {
      await mollyCall(() => native.molly.remove(bot.id), 'Could not delete the bot');
      navigate({ name: 'bots' });
    } catch {
      // mollyCall showed why; the bot is still here
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={s.column}>
      <Group>
        <TextRow title="Name" value={bot.name} required max={60} onSave={(name) => update({ name }, 'Could not rename the bot')} />
        <TextRow title="Purpose" value={bot.purpose} max={300} onSave={(purpose) => update({ purpose }, 'Could not change its purpose')} />
        <Row title="Agent" desc={agentLine(bot)}>
          <Select
            label="Agent"
            value={bot.harness}
            options={kinds.map((value) => ({ value, label: harnessKindLabel(value as never) }))}
            onChange={(harness) => void update({ harness }, 'Could not change its agent').catch(ignoring('change the bot agent'))}
          />
        </Row>
        {family ? (
          <Row title="Model">
            <Select
              label="Model"
              value={bot.model ?? ''}
              options={[{ value: '', label: 'Default' }, ...models.map((m) => ({ value: m.id, label: m.label }))]}
              onChange={(model) =>
                void update({ model: model || null }, 'Could not change its model').catch(ignoring('change the bot model'))
              }
            />
          </Row>
        ) : null}
        <Row title="Permission" desc="Where its chats start.">
          <BotPermission
            value={bot.permission}
            harness={bot.harness}
            onChange={(permission) =>
              void update({ permission }, 'Could not change its permission').catch(ignoring('change the bot permission'))
            }
          />
        </Row>
      </Group>
      <Rhythms bot={bot} />
      {asksOn || slackOn ? <AskSettings bot={bot} /> : null}
      {slackOn ? <BotSlack bot={bot} /> : null}
      <BotTools bot={bot} automations={asksOn} />
      {asksOn ? <BotHooks bot={bot} /> : null}
      <Group>
        <Row title="Folder" desc={abbreviateHome(bot.home)}>
          <button className="btn-pill" onClick={() => openPath(bot.home)}>
            Open
          </button>
        </Row>
        <Row
          title={bot.paused ? 'Resume' : 'Pause'}
          desc={bot.paused ? 'Its reminders, schedules and runs start again.' : 'Its reminders, schedules and runs wait until you resume.'}
        >
          <button
            className="btn-pill"
            onClick={() =>
              void update({ paused: !bot.paused }, bot.paused ? 'Could not resume it' : 'Could not pause it').catch(
                ignoring('pause or resume the bot'),
              )
            }
          >
            {bot.paused ? 'Resume' : 'Pause'}
          </button>
        </Row>
        <Row
          title={`Delete ${bot.name}`}
          desc={
            confirmDelete && atWork(bot)
              ? 'It is working: that stops. Its chats go to Archived chats.'
              : 'Its chats go to Archived chats. Its folder stays.'
          }
        >
          {confirmDelete ? (
            <>
              <button className="btn-pill soft" onClick={() => setConfirmDelete(false)}>
                Keep it
              </button>
              <button className="btn-pill danger" disabled={busy} onClick={() => void remove()}>
                Delete
              </button>
            </>
          ) : (
            <button className="btn-pill" onClick={() => setConfirmDelete(true)}>
              Delete…
            </button>
          )}
        </Row>
      </Group>
    </div>
  );
}
