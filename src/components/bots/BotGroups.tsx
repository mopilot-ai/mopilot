// Groups of bots on the Bots page: the list of rooms with a form to make one (two or more bots, every member answers or only the mentioned ones), and a room: what was said, a box to speak in it, its members' open items, and its settings. Each member answers in the room from its own chat (electron/molly/groups.cjs).
import { useState } from 'react';
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import { imeComposing } from '../../lib/focus';
import { navigate } from '../../store/panes';
import type { MollyBot, MollyGroup } from '../../../shared/model/molly';
import { Group, Row, Select, Toggle } from '../pages/settings/Controls';
import { mollyCall } from './useMolly';
import { Card, NEED_WORDS, Status, Words, when } from './parts';
import { HeldRequests } from './BotHeld';
import s from './bots.module.css';
import r from './room.module.css';

type Replies = MollyGroup['replies'];
const REPLIES: { value: Replies; label: string }[] = [
  { value: 'all', label: 'Every bot' },
  { value: 'mentioned', label: 'Only bots you mention' },
];

/** One call, its failure shown as a toast by mollyCall. */
const run = (work: () => Promise<unknown>, failed: string) => mollyCall(work, failed).catch(ignoring(failed));

/** Who is in a group, as MoPilot's own Settings rows: a switch per bot. */
function Members({ bots, members, onToggle }: { bots: MollyBot[]; members: string[]; onToggle: (id: string) => unknown }) {
  return (
    <Group title="Members">
      {bots.map((bot) => (
        <Row key={bot.id} title={bot.name} desc={bot.purpose || undefined}>
          <Toggle on={members.includes(bot.id)} label={bot.name} onChange={() => onToggle(bot.id)} />
        </Row>
      ))}
    </Group>
  );
}

const WhoAnswers = ({ value, onChange }: { value: Replies; onChange: (value: Replies) => void }) => (
  <Row title="Who answers you">
    <Select label="Who answers you" value={value} options={REPLIES} onChange={onChange} />
  </Row>
);

function NewGroup({ bots }: { bots: MollyBot[] }) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [replies, setReplies] = useState<Replies>('all');
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const create = () =>
    run(async () => {
      const g = await native.molly.groupCreate({ name, botIds: picked, replies });
      navigate({ name: 'bots', groupId: g.id });
    }, 'Could not make the group');
  return (
    <div className={r.rows}>
      <Group title="New group" desc="Bots in a group share one chat. Mention one with @name.">
        <Row title="Name">
          <input
            id="group-name"
            className="text-input slim wide"
            aria-label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Row>
        <WhoAnswers value={replies} onChange={setReplies} />
      </Group>
      <Members bots={bots} members={picked} onToggle={toggle} />
      <button
        type="button"
        className={`${s.button} ${s.primary} ${r.make}`}
        disabled={!name.trim() || picked.length < 2}
        onClick={() => void create()}
      >
        Make the group
      </button>
    </div>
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
          <Card title="Chat" meta={`${group.messages.length} ${group.messages.length === 1 ? 'message' : 'messages'}`}>
            {group.messages.length === 0 ? <p className={s.empty}>Nothing said yet. Mention a bot with @name to ask it.</p> : null}
            <ul className={s.events}>
              {group.messages.map((m) => (
                <li key={m.id} className={s.event}>
                  <span className={s.meta}>
                    {nameOf(m.author)} · {when(m.at)}
                    {m.paused ? ' · hand-offs paused: reply to continue' : ''}
                  </span>
                  <Words text={m.text} />
                </li>
              ))}
            </ul>
            {(group.listening ?? []).map((m) => (
              <p key={m.botId} className={`${s.meta} ${r.roomLine}`} role="status">
                {m.state === 'answering' ? `${m.name} is answering…` : null}
                {m.state === 'approval' || m.state === 'question'
                  ? `${m.name} ${m.paused ? 'is paused and ' : ''}${NEED_WORDS[m.state]}`
                  : null}
                {m.state === 'silent' ? `${m.name} finished without posting` : null}
                {m.state === 'failed' ? `${m.name} could not finish its turn` : null}
                {m.state === 'paused' ? `${m.name} is paused` : null}
                {m.state === 'missed' ? `${m.name} was not reached. ${m.cause ?? ''}`.trim() : null}
                {m.state !== 'answering' && m.chatId
                  ? ((chatId: string) => (
                      <button
                        type="button"
                        className={s.linkBtn}
                        onClick={() => navigate({ name: 'bots', botId: m.botId, tab: 'chats', chatId })}
                      >
                        Open
                      </button>
                    ))(m.chatId)
                  : null}
              </p>
            ))}
            <div className={r.roomBox}>
              <textarea
                className={r.roomInput}
                aria-label="Message the group"
                rows={1}
                placeholder="Message the group"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  // Enter sends, as in a chat; Shift+Enter makes a new line
                  if (imeComposing(e) || e.key !== 'Enter' || e.shiftKey) return;
                  e.preventDefault();
                  if (!busy && text.trim()) void send();
                }}
              />
              <button type="button" className={`${s.button} ${s.primary}`} disabled={busy || !text.trim()} onClick={() => void send()}>
                Send
              </button>
            </div>
          </Card>
          <Card title="Items" meta="The members' open items">
            {group.items.length === 0 ? <p className={s.empty}>Nothing open. Ask a member to take something on.</p> : null}
            {group.items.map((i) => (
              <p key={`${i.botId}:${i.number}`} className={`${s.meta} ${r.itemLine}`}>
                <span className={s.grow}>
                  {i.botName} #{i.number} {i.title}
                </span>
                <Status status={i.status} />
              </p>
            ))}
          </Card>
          <div className={r.rows}>
            <Members
              bots={bots}
              members={members}
              onToggle={(id) =>
                run(
                  () =>
                    native.molly.groupUpdate(group.id, {
                      botIds: members.includes(id) ? members.filter((x) => x !== id) : [...members, id],
                    }),
                  'Could not change the members',
                )
              }
            />
            <Group>
              <WhoAnswers
                value={group.replies}
                onChange={(replies) => void run(() => native.molly.groupUpdate(group.id, { replies }), 'Could not change who answers')}
              />
              <Row title={`Delete ${group.name}`} desc="Its messages go. The bots stay.">
                {confirmDelete ? (
                  <>
                    <button type="button" className="btn-pill soft" onClick={() => setConfirmDelete(false)}>
                      Keep it
                    </button>
                    <button
                      type="button"
                      className="btn-pill danger"
                      onClick={() =>
                        void run(async () => {
                          await native.molly.groupRemove(group.id);
                          navigate({ name: 'bots', groupId: 'all' });
                        }, 'Could not delete the group')
                      }
                    >
                      Delete
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn-pill" onClick={() => setConfirmDelete(true)}>
                    Delete…
                  </button>
                )}
              </Row>
            </Group>
          </div>
        </div>
      </div>
    </div>
  );
}
