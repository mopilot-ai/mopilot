// One MCP App under its tool row: the server's page in a sandboxed frame, the host's own questions below it, and what it says when it can't be drawn.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { hostContext } from '../../lib/mcpAppContext';
import { createMcpAppHost, createSizer } from '../../lib/mcpAppHost';
import { dispatchComposerText } from '../../lib/composerEvents';
import { ignoring } from '../../lib/ignored';
import { native } from '../../lib/native';
import type { McpAppPage, McpAppQuestion, McpAppRef } from '../../lib/native/mcpApps';
import { useOnScreen } from '../../lib/onScreen';
import { visiblePoll } from '../../lib/visiblePoll';
import { openUrl } from '../../session/open';
import { setDraft, useStore } from '../../store/core';
import { cardHeights } from '../../store/mcpApps';
import { NO_FOCUS } from '../../../shared/framePage.mjs';
import styles from './mcpApp.module.css';

const FIRST_HEIGHT = 240;
export const LIVE_FRAMES = 6;
export const START_MS = 10_000;
/** A question takes a click only after standing still this long: a page can move it under the pointer at any time. */
export const ARM_MS = 800;
const LOOK_MS = 100;

/** The frames that are live, oldest first: past six, the oldest one out of view waits behind "Show card". */
const live: { onScreen: () => boolean; pause: () => void }[] = [];

function admit(entry: (typeof live)[number]) {
  live.push(entry);
  if (live.length > LIVE_FRAMES) {
    const at = live.findIndex((e) => e !== entry && !e.onScreen());
    if (at >= 0) live.splice(at, 1)[0].pause();
  }
  return () => {
    const at = live.indexOf(entry);
    if (at >= 0) live.splice(at, 1);
  };
}

type Ask = { kind: 'link'; url: string } | { kind: 'message'; text: string } | { kind: 'tool'; question: McpAppQuestion };
type Choice = 'once' | 'card' | 'deny' | 'ok';
type Bar = Ask & { seq: number; done: (choice: Choice | null) => void };

/** A card's message goes into the composer for the person to send or change; nothing is sent. */
function addToComposer(chatId: string, text: string) {
  if (dispatchComposerText(window, chatId, text)) return;
  const draft = useStore.getState().drafts[chatId];
  const before = draft?.text ? `${draft.text}${draft.text.endsWith('\n') ? '' : '\n'}` : '';
  setDraft(chatId, { ...draft, text: before + text, attachments: draft?.attachments ?? [] });
}

function QuestionBar({ bar, server }: { bar: Bar; server: string }) {
  const [armed, setArmed] = useState(false);
  // a press on a question that is not armed yet starts its wait again, so someone clicking fast never answers it
  const [early, setEarly] = useState(0);
  const actions = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const stood = useRef({ at: '', since: 0 });
  const focused = useRef(Infinity);
  // whether the buttons have stood where they are long enough; a move starts the wait again
  const look = () => {
    const box = words.current as HTMLDivElement;
    setMore(box.scrollHeight > box.clientHeight);
    const { top, left } = (actions.current as HTMLDivElement).getBoundingClientRect();
    const at = `${top},${left}`;
    if (at !== stood.current.at) stood.current = { at, since: Date.now() };
    const still = Date.now() - stood.current.since >= ARM_MS;
    setArmed(still);
    return still;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: each early press starts the wait again
  useLayoutEffect(() => {
    stood.current = { at: '', since: 0 };
    look();
    return visiblePoll('mcp-app-question', LOOK_MS, look);
  }, [early]);
  const button = (label: string, choice: Choice | null, primary = false) => (
    <button
      type="button"
      className={primary ? 'btn-pill primary' : 'btn-pill'}
      aria-disabled={!armed}
      onFocus={() => {
        focused.current = Date.now();
      }}
      // answered by a single click (not the second of a double-click), or by a key on a button that has held the focus as
      // long: someone tabbing and pressing Enter through the page's own fields never answers it
      onClick={(e) => {
        const meant = e.detail === 1 || (e.detail === 0 && Date.now() - focused.current >= ARM_MS);
        // looked at once more: it may have moved since the last look
        if (armed && meant && look()) bar.done(choice);
      }}
    >
      {label}
    </button>
  );
  const tool = bar.kind === 'tool' ? bar.question : null;
  const [title, detail] =
    bar.kind === 'tool'
      ? [`Let this card run ${bar.question.tool}?`, `Arguments: ${bar.question.arguments}`]
      : bar.kind === 'link'
        ? ['Open this link?', bar.url]
        : ['Add this to your message?', bar.text];
  return (
    <div className={styles.bar} role="group" aria-label={title} onPointerDown={() => !armed && setEarly((n) => n + 1)}>
      <div className={styles.words}>
        <div className={styles.title}>{title}</div>
        {tool && <div>{`A card from ${server} wants to run this tool.`}</div>}
        <div ref={words} className={styles.detail}>
          {detail}
        </div>
        {more && <div className={styles.title}>Scroll to read it all.</div>}
      </div>
      <div ref={actions} className={styles.actions}>
        {tool ? (
          <>
            {button('Deny', 'deny')}
            {tool.forCard && button('Allow for this card', 'card')}
            {button('Allow once', 'once', true)}
          </>
        ) : (
          <>
            {button('Cancel', null)}
            {button(bar.kind === 'link' ? 'Open' : 'Add', 'ok', true)}
          </>
        )}
      </div>
    </div>
  );
}

/** The live page: the bridge to it, its height and the one question it may have open. */
function Frame({
  chatId,
  card,
  page,
  onStuck,
  onLeft,
  onGone,
}: {
  chatId: string;
  card: McpAppRef;
  page: McpAppPage;
  onStuck: () => void;
  onLeft: () => void;
  /** what the last answer said about the card's server */
  onGone: (gone: boolean) => void;
}) {
  const id = `${card.turnId}:${card.callId}`;
  const frame = useRef<HTMLIFrameElement>(null);
  const loads = useRef(0);
  const [height, setHeight] = useState(() => cardHeights.get(id) ?? FIRST_HEIGHT);
  const [bar, setBar] = useState<Bar | null>(null);
  const open = useRef<Bar | null>(null);
  const sizer = useRef<ReturnType<typeof createSizer> | null>(null);
  const calls = useRef({ onStuck, onGone });
  calls.current = { onStuck, onGone };

  useLayoutEffect(() => {
    const el = frame.current as HTMLIFrameElement;
    const win = el.contentWindow;
    const size = createSizer(cardHeights.get(id) ?? FIRST_HEIGHT, (h) => {
      cardHeights.set(id, h);
      setHeight(h);
    });
    sizer.current = size;
    let closed = false;
    let asked = 0;
    const ask = (question: Ask) =>
      new Promise<Choice | null>((resolve) => {
        // a question main answers after the frame has gone has no bar to show it
        if (closed || open.current) return resolve(null);
        const next: Bar = {
          ...question,
          seq: ++asked,
          done: (choice) => {
            open.current = null;
            setBar(null);
            size.hold(false);
            resolve(choice);
          },
        };
        open.current = next;
        size.hold(true);
        setBar(next);
      });
    const heard = <T extends { ok: boolean; gone?: boolean }>(reply: T) => {
      if (reply.ok || reply.gone) calls.current.onGone(!reply.ok);
      return reply;
    };
    let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => calls.current.onStuck(), START_MS);
    const started = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    const host = createMcpAppHost({
      send: (message) => el.contentWindow?.postMessage(message, '*'),
      version: '1',
      context: () => hostContext(el.clientWidth),
      tool: page.tool,
      input: page.arguments,
      result: page.result,
      serverResources: page.serverResources,
      async callTool(name, args) {
        const reply = heard(await native.mcpApps.call(chatId, card.turnId, card.callId, name, args));
        if (!reply.ok || !reply.question) return reply;
        const choice = await ask({ kind: 'tool', question: reply.question });
        if (choice === null) {
          await native.mcpApps.withdraw(reply.question.id);
          return { ok: false, error: closed ? 'The card was closed' : 'Another question is open' };
        }
        return heard(await native.mcpApps.answer(reply.question.id, choice as 'once' | 'card' | 'deny'));
      },
      readResource: async (uri) => heard(await native.mcpApps.read(chatId, card.turnId, card.callId, uri)),
      async openLink(url) {
        const yes = (await ask({ kind: 'link', url })) === 'ok';
        if (yes) openUrl(url);
        return yes;
      },
      async addMessage(text) {
        const yes = (await ask({ kind: 'message', text })) === 'ok';
        if (yes) addToComposer(chatId, text);
        return yes;
      },
      size: size.report,
      initialized: started,
    });
    const receive = (e: MessageEvent) => {
      if (e.source !== win || !win) return;
      if (e.data?.method === 'ui/initialize') started();
      host.receive(e.data);
    };
    window.addEventListener('message', receive);
    const changed = () => host.contextChanged();
    const theme = new MutationObserver(changed);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
    let width = el.clientWidth;
    const widths =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            if (el.clientWidth === width) return;
            width = el.clientWidth;
            changed();
          })
        : null;
    widths?.observe(el);
    return () => {
      closed = true;
      host.close();
      started();
      size.stop();
      window.removeEventListener('message', receive);
      theme.disconnect();
      widths?.disconnect();
      // only a question nobody answered is withdrawn: a call the person allowed finishes in main
      const pending = open.current;
      open.current = null;
      if (pending?.kind === 'tool') void native.mcpApps.withdraw(pending.question.id).catch(ignoring("withdraw a card's question"));
    };
  }, [chatId, card.turnId, card.callId, id, page]);

  return (
    <>
      <iframe
        ref={frame}
        className={styles.frame}
        style={{ height }}
        title={`${page.server} card`}
        src={page.url}
        sandbox="allow-scripts allow-forms"
        allow={NO_FOCUS}
        referrerPolicy="no-referrer"
        onLoad={() => {
          // the page's own load is the first: another means it went somewhere else
          if (++loads.current > 1) onLeft();
        }}
      />
      {bar && <QuestionBar key={bar.seq} bar={bar} server={page.server} />}
    </>
  );
}

type State = 'loading' | 'live' | 'paused' | 'failed' | 'closed';

export function McpAppCard({ chatId, card }: { chatId: string; card: McpAppRef }) {
  const box = useRef<HTMLDivElement>(null);
  const near = useOnScreen(box);
  const seen = useRef(near);
  seen.current = near;
  const [state, setState] = useState<State>('loading');
  const [page, setPage] = useState<McpAppPage | null>(null);
  const [gone, setGone] = useState(false);
  const wanted = state === 'loading' && near;

  // the page's address is asked for when the card comes near view, and given back when the frame goes
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    native.mcpApps
      .open(chatId, card.turnId, card.callId)
      .then((opened) => {
        if (!current) {
          if (opened.ok) void native.mcpApps.close(opened.url);
          return;
        }
        if (!opened.ok) return setState('failed');
        setPage(opened);
        setState('live');
      })
      .catch(() => current && setState('failed'));
    return () => {
      current = false;
    };
  }, [wanted, chatId, card.turnId, card.callId]);

  const url = page?.url;
  useEffect(() => {
    if (!url) return;
    const leave = admit({
      onScreen: () => seen.current,
      pause: () => {
        setPage(null);
        setState('paused');
      },
    });
    return () => {
      leave();
      void native.mcpApps.close(url).catch(ignoring("close a card's page"));
    };
  }, [url]);

  const drop = (next: State) => {
    setPage(null);
    setState(next);
  };
  const retry = () => {
    native.mcpApps
      .retry(chatId, card.turnId, card.callId)
      .then((r) => {
        setGone(!!r.gone);
        if (r.ok) setState('loading');
      })
      .catch(ignoring("read a card's page again"));
  };
  const server = page?.server ?? card.server;
  const lastHeight = cardHeights.get(`${card.turnId}:${card.callId}`) ?? FIRST_HEIGHT;

  return (
    <div ref={box} className={styles.card} data-mcp-app={state} data-border={page?.border !== false || undefined}>
      <div className={styles.head}>
        <span>{`From ${server}`}</span>
        {state === 'paused' && (
          <button type="button" className="btn-pill" onClick={() => setState('loading')}>
            Show card
          </button>
        )}
      </div>
      {/* the frame's room while it isn't there, so the rows around don't jump */}
      {(state === 'loading' || state === 'paused') && (
        <div className={styles.room} style={{ height: lastHeight }}>
          {state === 'loading' && 'Loading card…'}
        </div>
      )}
      {state === 'failed' && (
        <div className={styles.note}>
          <span>This card didn’t load.</span>
          <button type="button" className="btn-pill" onClick={retry}>
            Try again
          </button>
        </div>
      )}
      {state === 'closed' && <div className={styles.note}>This card tried to leave its page and was closed.</div>}
      {page && (
        <Frame chatId={chatId} card={card} page={page} onStuck={() => drop('failed')} onLeft={() => drop('closed')} onGone={setGone} />
      )}
      {gone && <div className={styles.note}>{`${server} isn’t connected, so this card can’t update.`}</div>}
    </div>
  );
}
