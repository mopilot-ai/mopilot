// One bot's Home: its items, the owner's queue first, with what each needs and the owner's way to answer, comment or close one.
import { useState } from 'react';
import { native } from '../../lib/native';
import { navigate } from '../../store/panes';
import { imeComposing } from '../../lib/focus';
import type { MollyBot, MollyItem } from '../../../shared/model/molly';
import { mollyCall } from './useMolly';
import { Status, eventText, lastEvent, when } from './parts';
import s from './bots.module.css';

const ORDER: MollyItem['status'][] = ['needs_you', 'working', 'waiting', 'planned'];
const GROUP: Record<string, string> = {
  needs_you: 'Needs you',
  working: 'In progress',
  waiting: 'Waiting',
  planned: 'Planned',
};

function ItemCard({ bot, item }: { bot: MollyBot; item: MollyItem }) {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const last = lastEvent(item);
  const run = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await mollyCall(fn, what);
      setComment('');
    } finally {
      setBusy(false);
    }
  };
  const answer = (option: string) =>
    run('Could not send your answer', () =>
      native.molly.itemUpdate(bot.id, item.number, { status: 'working', comment: `Owner chose: ${option}` }),
    );
  return (
    <section className={s.card} aria-label={`Item ${item.number}: ${item.title}`}>
      <div className={s.row}>
        <span className={s.grow}>
          <h3 className={s.cardTitle}>
            #{item.number} {item.title}
          </h3>
          <div className={s.meta}>
            <Status status={item.status} />
            {item.doneMeans ? <span> · done means: {item.doneMeans}</span> : null}
          </div>
        </span>
      </div>
      {item.description ? <p className={s.pre}>{item.description}</p> : null}
      {item.ask?.text ? (
        <div>
          <p className={s.pre}>{item.ask.text}</p>
          <div className={s.chips}>
            {item.ask.options.map((option) => (
              <button type="button" className={s.button} key={option} disabled={busy} onClick={() => void answer(option)}>
                {option}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {last ? (
        <p className={s.meta}>
          {eventText(last)} <span className={s.when}>{when(last.at)}</span>
        </p>
      ) : null}
      {item.links.length ? (
        <div className={s.actions}>
          {item.links.map((link) => (
            <button
              type="button"
              key={`${link.kind}:${link.ref}`}
              className={s.button}
              onClick={() => {
                if (link.kind === 'session') navigate({ name: 'bots', botId: bot.id, tab: 'chats', chatId: link.ref });
              }}
            >
              {link.kind === 'session' ? 'Open worker' : link.kind}: {link.ref}
            </button>
          ))}
        </div>
      ) : null}
      <div className={s.actions}>
        <input
          className={s.input}
          style={{ flex: 1 }}
          placeholder="Comment on this item"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          onKeyDown={(e) => {
            if (imeComposing(e)) return;
            if (e.key === 'Enter' && comment.trim())
              void run('Could not comment', () => native.molly.itemUpdate(bot.id, item.number, { comment }));
          }}
        />
        <button
          type="button"
          className={s.button}
          disabled={busy || !comment.trim()}
          onClick={() => void run('Could not comment', () => native.molly.itemUpdate(bot.id, item.number, { comment }))}
        >
          Comment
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
    </section>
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
      await mollyCall(() => native.molly.itemAdd(bot.id, { title, doneMeans }), 'Could not open the item');
      setTitle('');
      setDoneMeans('');
      setAdding(false);
    } finally {
      setBusy(false);
    }
  };
  const groups = ORDER.map((status) => [status, bot.items.filter((i) => i.status === status)] as const).filter(([, items]) => items.length);
  return (
    <div className={s.column}>
      <div className={s.actions}>
        <button type="button" className={`${s.button} ${s.primary}`} onClick={() => setAdding((v) => !v)}>
          New item
        </button>
        <span className={s.meta}>
          {bot.items.length} open · {bot.counts.needs_you} need you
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
      {groups.length === 0 ? <p className={s.empty}>No open items. Ask {bot.name} for one, or open one here.</p> : null}
      {groups.map(([status, items]) => (
        <div key={status}>
          <div className={s.sidebarHead}>{GROUP[status]}</div>
          <div className={s.column}>
            {items.map((item) => (
              <ItemCard key={item.uid} bot={bot} item={item} />
            ))}
          </div>
        </div>
      ))}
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
