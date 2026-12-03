// Groups of bots on the Bots page: the list of rooms with a form to make one (two or more bots, every member answers or only the mentioned ones), and a room: what was said, a box to speak in it, its members' open items, and its settings. Each member answers in the room from its own chat (electron/molly/groups.cjs).
import { useState } from 'react';
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import { navigate } from '../../store/panes';
import type { MollyBot, MollyGroup } from '../../../shared/model/molly';
import { mollyCall } from './useMolly';
import { Card, when } from './parts';
import { HeldRequests } from './BotHeld';
import s from './bots.module.css';

const REPLIES = [
  ['all', 'Every bot answers you'],
  ['mentioned', 'Only bots you mention answer'],
] as const;

/** One call, its failure shown as a toast by mollyCall. */
const run = (work: () => Promise<unknown>, failed: string) => mollyCall(work, failed).catch(ignoring(failed));

function NewGroup({ bots }: { bots: MollyBot[] }) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [replies, setReplies] = useState<'all' | 'mentioned'>('all');
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const create = () =>
    run(async () => {
      const g = await native.molly.groupCreate({ name, botIds: picked, replies });
      navigate({ name: 'bots', groupId: g.id });
    }, 'Could not make the group');
  return (
    <Card
      title="New group"
      meta="Bots in a group share one room. Mention one with @name to ask it; a bot that mentions another hands it the work."
    >
      <div className={s.field}>
        <label htmlFor="group-name">Name</label>
        <input id="group-name" className={s.input} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <fieldset className={s.field}>
        <legend>Members</legend>
        {bots.map((bot) => (
          <label key={bot.id}>
            <input type="checkbox" checked={picked.includes(bot.id)} onChange={() => toggle(bot.id)} /> {bot.name}
          </label>
        ))}
      </fieldset>
      <div className={s.field}>
        <label htmlFor="group-replies">Who answers</label>
        <select id="group-replies" className={s.select} value={replies} onChange={(e) => setReplies(e.target.value as 'all' | 'mentioned')}>
          {REPLIES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className={s.actions}>
        <button
          type="button"
          className={`${s.button} ${s.primary}`}
          disabled={!name.trim() || picked.length < 2}
          onClick={() => void create()}
        >
          Make the group
        </button>
      </div>
    </Card>
  );
}

export function GroupList({ groups, bots }: { groups: MollyGroup[]; bots: MollyBot[] }) {
  return (
    <div className={s.page}>
      <header className={s.header}>
        <h1 className={s.title}>Groups</h1>
      </header>
      <div className={s.body}>
        <div className={s.column}>
          {groups.map((g) => (
            <button type="button" key={g.id} className={`${s.card} ${s.row}`} onClick={() => navigate({ name: 'bots', groupId: g.id })}>
              <span className={s.cardTitle}>{g.name}</span>
              <span className={s.meta}>{g.members.map((m) => m.name).join(', ')}</span>
            </button>
          ))}
          {groups.length === 0 ? <p className={s.empty}>No groups yet.</p> : null}
          {bots.length >= 2 ? <NewGroup bots={bots} /> : <p className={s.empty}>A group needs two bots; make another bot first.</p>}
        </div>
      </div>
    </div>
  );
}

export function GroupRoom({ group, bots }: { group: MollyGroup; bots: MollyBot[] }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const nameOf = (author: string) => (author === 'owner' ? 'You' : (group.members.find((m) => m.botId === author)?.name ?? 'A bot'));
  const send = async () => {
    setBusy(true);
    try {
      await run(async () => {
        await native.molly.groupPost(group.id, text);
        setText('');
      }, 'Could not post in the group');
    } finally {
      setBusy(false);
    }
  };
  const members = group.members.map((m) => m.botId);
  return (
    <div className={s.page}>
      <header className={s.header}>
        <div>
          <h1 className={s.title}>{group.name}</h1>
          <p className={s.purpose}>{group.members.map((m) => m.name).join(', ')}</p>
        </div>
        <div className={s.headerActions}>
          <button type="button" className={s.button} onClick={() => navigate({ name: 'bots', groupId: 'all' })}>
            All groups
          </button>
        </div>
      </header>
      <div className={s.body}>
        <div className={s.column}>
          <HeldRequests held={group.held} />
          <Card title="Room" meta={`${group.messages.length} messages`}>
            {group.messages.length === 0 ? <p className={s.empty}>Nothing said yet. Mention a bot with @name to ask it.</p> : null}
            <ul className={s.events}>
              {group.messages.map((m) => (
                <li key={m.id} className={s.event}>
                  <span className={s.meta}>
                    {nameOf(m.author)} · {when(m.at)}
                    {m.paused ? ' · hand-offs paused: reply to continue' : ''}
                  </span>
                  <p className={s.pre}>{m.text}</p>
                </li>
              ))}
            </ul>
            <textarea className={s.textarea} aria-label="Message the group" value={text} onChange={(e) => setText(e.target.value)} />
            <div className={s.actions}>
              <button type="button" className={`${s.button} ${s.primary}`} disabled={busy || !text.trim()} onClick={() => void send()}>
                Send
              </button>
            </div>
          </Card>
          <Card title="Items" meta="The members' open items">
            {group.items.length === 0 ? <p className={s.empty}>No open items.</p> : null}
            {group.items.map((i) => (
              <p key={`${i.botId}:${i.number}`} className={s.meta}>
                {i.botName} #{i.number} {i.title} · {i.status}
              </p>
            ))}
          </Card>
          <Card title="Settings" meta="Who is in the room and who answers you">
            <fieldset className={s.field}>
              <legend>Members</legend>
              {bots.map((bot) => (
                <label key={bot.id}>
                  <input
                    type="checkbox"
                    checked={members.includes(bot.id)}
                    onChange={() =>
                      void run(
                        () =>
                          native.molly.groupUpdate(group.id, {
                            botIds: members.includes(bot.id) ? members.filter((x) => x !== bot.id) : [...members, bot.id],
                          }),
                        'Could not change the members',
                      )
                    }
                  />{' '}
                  {bot.name}
                </label>
              ))}
            </fieldset>
            <div className={s.field}>
              <label htmlFor="room-replies">Who answers</label>
              <select
                id="room-replies"
                className={s.select}
                value={group.replies}
                onChange={(e) =>
                  void run(
                    () => native.molly.groupUpdate(group.id, { replies: e.target.value as 'all' | 'mentioned' }),
                    'Could not change who answers',
                  )
                }
              >
                {REPLIES.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className={s.actions}>
              {confirmDelete ? (
                <button
                  type="button"
                  className={`${s.button} ${s.danger}`}
                  onClick={() =>
                    void run(async () => {
                      await native.molly.groupRemove(group.id);
                      navigate({ name: 'bots', groupId: 'all' });
                    }, 'Could not delete the group')
                  }
                >
                  Delete {group.name}
                </button>
              ) : (
                <button type="button" className={s.button} onClick={() => setConfirmDelete(true)}>
                  Delete the group
                </button>
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
