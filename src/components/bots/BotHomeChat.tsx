// A bot's Chat tab, which opens first: its Home Chat filling the page. Before that chat exists, a greeting, a composer and starter prompts; the first message opens the Home Chat and goes into it.
import { useEffect, useRef, useState } from 'react';
import { ArrowUp } from '../ui/icons';
import { errorText, ignoring } from '../../lib/ignored';
import { busyField, imeComposing } from '../../lib/focus';
import { native } from '../../lib/native';
import { navigate } from '../../store/panes';
import { giveBackToComposer, sendOrDraft } from '../../store/send';
import { openThread } from '../../store/threads';
import { templateOf } from '../../../shared/molly/templates.mjs';
import type { MollyBot } from '../../../shared/model/molly';
import { ThreadView } from '../thread/ThreadView';
import { mollyCall } from './useMolly';
import { initialOf, itemsNeedYou } from './parts';
import { BotPermission } from './BotPermission';
import s from './bots.module.css';

const STARTERS = ['What can you help me with?', 'What needs my attention today?', 'Remember something for me'];

/** The starter prompts under the greeting: the bot's template's first task, then general ones, three at most. */
export function starters(bot: MollyBot): string[] {
  const template = bot.settings.template ? templateOf(bot.settings.template) : null;
  const first = template ? [`Start on ${template.name.toLowerCase()}`] : [];
  return [...first, ...STARTERS].slice(0, 3);
}

function Greeting({
  bot,
  text,
  setText,
  onOpened,
}: {
  bot: MollyBot;
  text: string;
  setText: (text: string) => void;
  onOpened: (chatId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const send = async (message: string, fromBox: boolean) => {
    const words = message.trim();
    if (!words || busy) return;
    setBusy(true);
    // the box's words leave it as the send starts, so a view that lists the new Home Chat before the open returns has
    // nothing to move to its composer; a starter leaves what was typed, which then moves there
    if (fromBox) setText('');
    try {
      // opening the Home Chat starts the bot's first-run turn; the message waits in the chat's queue behind it
      const opened = await mollyCall(() => native.molly.openChat(bot.id, 'home'), 'Could not open the Home Chat');
      onOpened(opened.chatId);
      // the chat replaces this greeting; the message queues (never steers the first-run turn), and one main does not take
      // waits in that chat's composer with the reason shown
      await sendOrDraft(opened.chatId, words, { steer: false, human: true, typed: fromBox });
    } catch {
      // mollyCall showed why; the words go back in the box
      if (fromBox) setText(message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={s.greeting}>
      <span className={`${s.avatar} ${s.avatarLarge}`} aria-hidden="true">
        {initialOf(bot)}
      </span>
      <h2 className={s.greetingTitle}>Hi, I'm {bot.name}.</h2>
      <p className={s.purpose}>{bot.purpose || 'What should we work on?'}</p>
      <form
        className={s.composer}
        onSubmit={(e) => {
          e.preventDefault();
          void send(text, true);
        }}
      >
        <textarea
          className={s.composerInput}
          aria-label={`Message ${bot.name}`}
          placeholder={`Ask ${bot.name} anything`}
          rows={1}
          value={text}
          {...busyField(busy)}
          autoFocus
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || imeComposing(e)) return;
            e.preventDefault();
            void send(text, true);
          }}
        />
        <button type="submit" className={s.send} aria-label="Send" disabled={busy || !text.trim()}>
          <ArrowUp size={16} strokeWidth={2} />
        </button>
      </form>
      {/* what the bot may do without asking, seen before its first message reaches it */}
      <div className={s.composerFoot}>
        <BotPermission
          value={bot.permission}
          harness={bot.harness}
          onChange={(permission) =>
            void mollyCall(() => native.molly.update(bot.id, { permission }), 'Could not change its permission').catch(
              ignoring('change the bot permission'),
            )
          }
        />
      </div>
      <div className={s.starters}>
        {starters(bot).map((starter) => (
          // aria-disabled rather than disabled while it sends, so the focus stays on the button (send ignores the click)
          <button
            type="button"
            key={starter}
            className={s.starter}
            aria-disabled={busy || undefined}
            onClick={() => void send(starter, false)}
          >
            {starter}
          </button>
        ))}
      </div>
    </div>
  );
}

export function BotHomeChat({ bot }: { bot: MollyBot }) {
  // the chat this page just opened, shown before main's next view lists it
  const [opened, setOpened] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // the greeting's box, kept here so words still in it when the chat takes its place (a starter sent, or main opening
  // the Home Chat for a hand-off or another bot) move to that chat's composer rather than vanish
  const [draft, setDraft] = useState('');
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const chatId = bot.chats.find((c) => c.role === 'home')?.chatId ?? opened;
  useEffect(() => {
    if (!chatId) return;
    setError(null);
    openThread(chatId).catch((e: unknown) => setError(errorText(e)));
    if (draftRef.current.trim()) {
      giveBackToComposer(chatId, draftRef.current);
      // emptied at once, so an effect run again before the next render gives nothing twice
      draftRef.current = '';
      setDraft('');
    }
  }, [chatId]);
  if (!chatId) {
    return (
      <div className={s.body}>
        <Greeting bot={bot} text={draft} setText={setDraft} onOpened={setOpened} />
      </div>
    );
  }
  const needs = itemsNeedYou(bot);
  return (
    <div className={s.chat}>
      {needs ? (
        <button type="button" className={s.notice} onClick={() => navigate({ name: 'bots', botId: bot.id, tab: 'home' })}>
          <span className={s.badge}>{needs}</span>
          {needs === 1 ? 'An item needs you' : 'Items need you'}
          <span className={s.noticeAction}>Review</span>
        </button>
      ) : null}
      {error ? <p className={`${s.card} ${s.error}`}>{error}</p> : <ThreadView threadId={chatId} inPane />}
    </div>
  );
}
