// One bot's Home: its items, the owner's queue first, with what each needs and the owner's way to answer, comment or close one.
import { useState } from 'react';
import { native } from '../../lib/native';
import { toast } from '../../store/core';
import { imeComposing } from '../../lib/focus';
import { ignoring } from '../../lib/ignored';
import { waitingLabel } from '../../lib/tasks';
import type { MollyBot, MollyItem } from '../../../shared/model/molly';
import { mollyCall } from './useMolly';
import { Card, Status, Words, authorOf, itemsNeedYou, undeliveredWaits, waitingChats, when } from './parts';
import { ItemLink } from './ItemLink';
import s from './bots.module.css';
import itemStyles from './items.module.css';

const ORDER: MollyItem['status'][] = ['needs_you', 'working', 'waiting', 'planned'];
const GROUP: Record<string, string> = {
  needs_you: 'Needs you',
  working: 'In progress',
  waiting: 'Waiting',
  planned: 'Planned',
};

/** An item is open, but its bot could not be told: it stays under Planned, and this says why. */
const sayNotStarted = (bot: MollyBot, item: MollyItem | undefined) => {
  if (item?.notStarted) toast(`${bot.name} has not started on it. ${item.notStarted}`, 'error');
};

function ItemCard({ bot, item }: { bot: MollyBot; item: MollyItem }) {
  const [open, setOpen] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const comments = item.events.filter((e) => e.kind === 'comment' && e.data.text);
  const run = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await mollyCall(fn, what);
      setComment('');
    } catch {
      // mollyCall showed why; what was typed stays in the box
    } finally {
      setBusy(false);
    }
  };
  // words typed on an item that asks something are the answer, as an option clicked is
  const asks = item.status === 'needs_you' && !item.cutOff;
  const say = (words: string) =>
    run(asks ? 'Could not send your answer' : 'Could not comment', () => native.molly.itemSay(bot.id, item.number, words));
  const box = asks ? 'Answer in your own words' : 'Comment on this item';
  // the item itself goes on, but a chat that works on it waits on the owner
  const held = waitingChats(bot).some((c) => item.links.some((l) => l.kind === 'session' && l.ref === c.chatId));
  return (
    <section className={s.card} aria-label={`Item ${item.number}: ${item.title}`} style={{ padding: 0 }}>
      <button type="button" className={itemStyles.itemRow} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className={`${itemStyles.itemTitle} ${open ? itemStyles.itemTitleOpen : ''}`} title={open ? undefined : item.title}>
          #{item.number} {item.title}
        </span>
        <Status status={item.status} />
        {item.status === 'needs_you' || held ? (
          <span className={itemStyles.itemMark} role="img" aria-label={held ? 'Its worker needs you' : 'Needs you'} />
        ) : null}
      </button>
      {open ? (
        <div className={itemStyles.itemOpen}>
          {item.doneMeans ? <p className={s.meta}>Done means: {item.doneMeans}</p> : null}
          {item.description ? <Words text={item.description} cwd={bot.home} /> : null}
          {item.ask?.text ? (
            <div>
              <Words text={item.ask.text} cwd={bot.home} />
              <div className={s.chips}>
                {item.ask.options.map((option, i) => (
                  <button
                    type="button"
                    className={s.button}
                    key={option}
                    disabled={busy}
                    onClick={() =>
                      void (item.cutOff
                        ? run('Could not send the worker on', () => native.molly.itemContinue(bot.id, item.number))
                        : say(option))
                    }
                  >
                    {option}
                    {item.ask?.recommended === i ? <span className={s.when}>Recommended</span> : null}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {comments.map((e) => (
            <div key={e.id} className={s.event}>
              <span className={s.meta}>
                {authorOf(bot, e.actor)} <span className={s.when}>{when(e.at)}</span>
              </span>
              <Words text={e.data.text!} cwd={bot.home} />
            </div>
          ))}
          {item.links.length ? (
            <div className={s.actions}>
              {item.links.map((link) => (
                <ItemLink key={`${link.kind}:${link.ref}`} bot={bot} link={link} />
              ))}
            </div>
          ) : null}
          <div className={`${s.actions} ${itemStyles.say}`}>
            <input
              className={s.input}
              style={{ flex: 1 }}
              aria-label={box}
              placeholder={box}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              onKeyDown={(e) => {
                if (imeComposing(e)) return;
                if (e.key === 'Enter' && !busy && comment.trim()) void say(comment);
              }}
            />
            <button type="button" className={s.button} disabled={busy || !comment.trim()} onClick={() => void say(comment)}>
              {asks ? 'Answer' : 'Comment'}
            </button>
            <button
              type="button"
              className={s.button}
              disabled={busy}
              onClick={() => void run('Could not close it', () => native.molly.itemClose(bot.id, item.number))}
            >
              Close
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** Waits that could not be delivered, with what they were, the real cause, and Try again: they sit with the items that need the owner. */
function Undelivered({ bot }: { bot: MollyBot }) {
  return (
    <>
      {undeliveredWaits(bot).map((wait) => (
        <section key={wait.id} className={s.card} aria-label={`Not delivered: ${wait.prompt}`}>
          <div className={s.row}>
            <span className={s.grow}>
              <h3 className={s.cardTitle}>{wait.prompt}</h3>
              <p className={s.meta}>{wait.spec?.undelivered?.cause}</p>
            </span>
            <button
              type="button"
              className={`${s.button} ${s.primary}`}
              onClick={() =>
                void mollyCall(() => native.molly.waitRetry(bot.id, wait.id), 'Could not try again').catch(ignoring('try the wait again'))
              }
            >
              Try again
            </button>
          </div>
        </section>
      ))}
    </>
  );
}

export function BotHome({ bot }: { bot: MollyBot }) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [doneMeans, setDoneMeans] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      sayNotStarted(bot, await mollyCall(() => native.molly.itemAdd(bot.id, { title, doneMeans }), 'Could not open the item'));
      setTitle('');
      setDoneMeans('');
      setAdding(false);
    } catch {
      // mollyCall showed why; the form keeps what was typed
    } finally {
      setBusy(false);
    }
  };
  const stuck = undeliveredWaits(bot).length > 0;
  // the owner's queue also holds waits that could not be delivered
  const groups = ORDER.map((status) => [status, bot.items.filter((i) => i.status === status)] as const).filter(
    ([status, items]) => items.length || (stuck && status === 'needs_you'),
  );
  return (
    <div className={s.column}>
      <div className={s.actions}>
        <button type="button" className={`${s.button} ${s.primary}`} onClick={() => setAdding((v) => !v)}>
          New item
        </button>
        {/* the counts say nothing about zero */}
        <span className={s.meta}>
          {[bot.items.length ? `${bot.items.length} open` : '', itemsNeedYou(bot) ? waitingLabel(itemsNeedYou(bot)) : '']
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
      {adding ? (
        <div className={s.card}>
          <div className={s.field}>
            <label htmlFor="bot-item-title">What is the work?</label>
            <input id="bot-item-title" className={s.input} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
          </div>
          <div className={s.field}>
            <label htmlFor="bot-item-done">Done means</label>
            <input id="bot-item-done" className={s.input} value={doneMeans} onChange={(e) => setDoneMeans(e.target.value)} />
          </div>
          <button type="button" className={`${s.button} ${s.primary}`} disabled={busy || !title.trim()} onClick={() => void add()}>
            Open item
          </button>
        </div>
      ) : null}
      {bot.suggestions.length ? (
        <Card title="Suggestions" meta="Next steps the bot noticed">
          {bot.suggestions.map((sg) => (
            <p key={sg.id} className={s.meta}>
              {sg.text}{' '}
              <button
                type="button"
                className={s.button}
                onClick={() =>
                  void mollyCall(() => native.molly.suggestStart(bot.id, sg.id), 'Could not start it')
                    .then((item) => sayNotStarted(bot, item))
                    .catch(ignoring('start the suggestion'))
                }
              >
                Start
              </button>{' '}
              <button
                type="button"
                className={s.button}
                onClick={() =>
                  void mollyCall(() => native.molly.suggestDismiss(bot.id, sg.id), 'Could not dismiss it').catch(
                    ignoring('dismiss the suggestion'),
                  )
                }
              >
                Dismiss
              </button>
            </p>
          ))}
        </Card>
      ) : null}
      {groups.length === 0 ? <p className={s.empty}>No open items. Ask {bot.name} for one, or open one here.</p> : null}
      {/* one list for every group: a row that moves to another one (answered, it goes on) stays open with what was typed on it */}
      {groups.flatMap(([status, items]) => [
        <div key={status} className={`${s.sidebarHead} ${itemStyles.itemHead}`}>
          {GROUP[status]}
        </div>,
        ...(status === 'needs_you' ? [<Undelivered key="undelivered" bot={bot} />] : []),
        ...items.map((item) => <ItemCard key={item.uid} bot={bot} item={item} />),
      ])}
      {bot.closed.length ? (
        <details className={s.card}>
          <summary className={s.meta}>Closed ({bot.closed.length})</summary>
          {bot.closed.map((item) => (
            <p key={item.uid} className={s.meta}>
              #{item.number} {item.title} — {item.status}
            </p>
          ))}
        </details>
      ) : null}
    </div>
  );
}
