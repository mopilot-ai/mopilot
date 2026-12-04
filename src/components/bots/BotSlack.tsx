// A bot's own Slack app in its Settings: create the app from the bot's manifest (Socket Mode, so nothing needs a public address), paste its two tokens and your member ID, and see whether it is connected. The tokens go to main, sealed; the page never shows them again.
import { useState } from 'react';
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import { openLink } from '../../session/open';
import type { MollyBot } from '../../../shared/model/molly';
import { mollyCall } from './useMolly';
import { Card } from './parts';
import s from './bots.module.css';

export function BotSlack({ bot }: { bot: MollyBot }) {
  const slack = bot.slack ?? { set: false, connected: false, team: null, error: null };
  const [appToken, setAppToken] = useState('');
  const [botToken, setBotToken] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (work: () => Promise<unknown>, failed: string) => {
    setBusy(true);
    try {
      // a failure was shown as a toast by mollyCall
      await mollyCall(work, failed).catch(ignoring(failed));
    } finally {
      setBusy(false);
    }
  };
  const state = slack.connected ? `Connected to ${slack.team ?? 'Slack'}` : slack.set ? 'Saved, not connected' : 'Not connected';
  return (
    <Card
      title="Slack"
      meta={`${state}${slack.error ? ` · ${slack.error}` : ''}. ${bot.name} is its own Slack app and posts as itself; people message it or mention it in a channel.`}
    >
      {slack.set ? (
        <div className={s.actions}>
          <button
            type="button"
            className={s.button}
            disabled={busy}
            onClick={() => void act(() => native.molly.slackDisconnect(bot.id), 'Could not disconnect Slack')}
          >
            Disconnect Slack
          </button>
        </div>
      ) : (
        <>
          <ol className={s.meta}>
            <li>Create the app in your workspace (an admin may need to approve it), then install it.</li>
            <li>Under Basic Information, make an app-level token with connections:write; under OAuth & Permissions, copy the bot token.</li>
            <li>Paste both, and your own member ID, below.</li>
          </ol>
          <div className={s.actions}>
            <button
              type="button"
              className={s.button}
              disabled={busy}
              onClick={() => void act(async () => openLink((await native.molly.slackManifest(bot.id)).url), 'Could not open Slack')}
            >
              Create the Slack app
            </button>
          </div>
          <div className={s.field}>
            <label htmlFor="bot-slack-app">App-level token (xapp-…)</label>
            <input id="bot-slack-app" type="password" className={s.input} value={appToken} onChange={(e) => setAppToken(e.target.value)} />
          </div>
          <div className={s.field}>
            <label htmlFor="bot-slack-bot">Bot token (xoxb-…)</label>
            <input id="bot-slack-bot" type="password" className={s.input} value={botToken} onChange={(e) => setBotToken(e.target.value)} />
          </div>
          <div className={s.field}>
            <label htmlFor="bot-slack-owner">Your Slack member ID</label>
            <input id="bot-slack-owner" className={s.input} value={ownerId} onChange={(e) => setOwnerId(e.target.value)} />
          </div>
          <div className={s.actions}>
            <button
              type="button"
              className={`${s.button} ${s.primary}`}
              disabled={busy || !appToken || !botToken || !ownerId}
              onClick={() =>
                void act(async () => {
                  await native.molly.slackConnect(bot.id, { appToken, botToken, ownerId });
                  setAppToken('');
                  setBotToken('');
                }, 'Could not connect Slack')
              }
            >
              Connect
            </button>
          </div>
        </>
      )}
    </Card>
  );
}
