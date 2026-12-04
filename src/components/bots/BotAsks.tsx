// Requests from outside in a bot's page: in Settings, whether it answers them (off, only record, answer) and who besides the owner may ask on each source; in Activity, the recent requests with what the gate made of each, and Allow or Ignore for someone not on the list.
import { useState } from 'react';
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import type { MollyAsk, MollyBot } from '../../../shared/model/molly';
import { mollyCall, useMollyState } from './useMolly';
import { Card, when } from './parts';
import styles from './bots.module.css';

const MODES = [
  ['off', 'Off'],
  ['observe', 'Only record what it would answer'],
  ['on', 'Answer'],
] as const;
const SOURCES = [
  ['github', 'GitHub logins'],
  ['linear', 'Linear names or emails'],
  ['slack', 'Slack member IDs'],
] as const;
const STATUS: Record<MollyAsk['status'], string> = {
  observed: 'would have answered',
  accepted: 'answered',
  held: 'waiting for you',
  refused: 'ignored',
};

const listOf = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean);

export function AskSettings({ bot }: { bot: MollyBot }) {
  const asks = bot.settings.asks;
  const { state } = useMollyState();
  const sources = (state?.ok && state.sources) || {};
  const [lists, setLists] = useState<Record<string, string>>({
    github: asks.github.join(', '),
    linear: asks.linear.join(', '),
    slack: asks.slack.join(', '),
  });
  const [busy, setBusy] = useState(false);
  const save = async (patch: Parameters<typeof native.molly.settings>[1], failed: string) => {
    setBusy(true);
    try {
      // a failure was shown as a toast by mollyCall
      await mollyCall(() => native.molly.settings(bot.id, patch), failed).catch(ignoring(failed));
    } finally {
      setBusy(false);
    }
  };
  const errors = Object.entries(sources).filter(([, error]) => !!error);
  return (
    <Card
      title="Requests from outside"
      meta={`Someone writes "/${bot.slug} ..." at the start of a line in a GitHub or Linear comment, or a Slack message. Only you, and the people listed here, can ask; they act as you on this computer, so add only people you would trust at your keyboard.`}
    >
      {bot.answersRequests === false && (
        <p className={styles.meta}>This bot's harness can't answer requests yet; they wait here. A Claude Code bot can.</p>
      )}
      <div className={styles.field}>
        <label htmlFor="bot-ask-mode">What {bot.name} does with them</label>
        <select
          id="bot-ask-mode"
          className={styles.select}
          value={asks.mode}
          disabled={busy}
          onChange={(e) =>
            void save({ asks: { mode: e.target.value as MollyBot['settings']['asks']['mode'] } }, 'Could not change requests')
          }
        >
          {MODES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {SOURCES.map(([source, label]) => (
        <div key={source} className={styles.field}>
          <label htmlFor={`bot-ask-${source}`}>Who can ask: {label}</label>
          <input
            id={`bot-ask-${source}`}
            className={styles.input}
            value={lists[source]}
            placeholder="Only you"
            onChange={(e) => setLists({ ...lists, [source]: e.target.value })}
          />
        </div>
      ))}
      <div className={styles.field}>
        <label>
          <input
            type="checkbox"
            checked={asks.fullAccess}
            disabled={busy}
            onChange={(e) => void save({ asks: { fullAccess: e.target.checked } }, 'Could not change requests')}
          />{' '}
          Let a request's chat start at the bot's own permission (otherwise Ask for approval at most)
        </label>
      </div>
      <div className={styles.actions}>
        <button
          type="button"
          className={`${styles.button} ${styles.primary}`}
          disabled={busy}
          onClick={() =>
            void save(
              { asks: { github: listOf(lists.github), linear: listOf(lists.linear), slack: listOf(lists.slack) } },
              'Could not save Who can ask',
            )
          }
        >
          Save Who can ask
        </button>
      </div>
      {errors.map(([source, error]) => (
        <p key={source} className={styles.meta}>
          {source}: {error}
        </p>
      ))}
    </Card>
  );
}

export function AskList({ bot }: { bot: MollyBot }) {
  if (!bot.asks.length) return null;
  const act = (run: () => Promise<unknown>, failed: string) => void mollyCall(run, failed).catch(ignoring(failed));
  return (
    <Card title="Requests" meta="Asked from GitHub, Linear or Slack">
      <ul className={styles.events}>
        {bot.asks.map((ask) => (
          <li key={ask.id} className={styles.event}>
            <span className={styles.meta}>
              {ask.actorName ?? ask.actor} on {ask.source} · {STATUS[ask.status]} · {when(ask.createdAt)}
            </span>
            <p className={styles.pre}>{ask.text}</p>
            {ask.status === 'held' ? (
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.button}
                  onClick={() => act(() => native.molly.askAllow(bot.id, ask.id), 'Could not allow them')}
                >
                  Allow {ask.actorName ?? ask.actor}
                </button>
                <button
                  type="button"
                  className={styles.button}
                  onClick={() => act(() => native.molly.askIgnore(bot.id, ask.id), 'Could not ignore it')}
                >
                  Ignore
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
