// A link on an item, as a button that works or plain text: a pull request opens MoPilot's pull request page, a URL and a file open as links in a chat do, a chat opens (a bot's worker under the bot, a handed one with the other chats), an automation goes to its row under Upcoming. A link whose target is gone is text, never a dead button.
import { navigate } from '../../store/panes';
import { openMessageLink } from '../../session/open';
import { useMessagePath } from '../../lib/messagePaths';
import { usePullRequestPages } from '../pages/pullRequest/openPage';
import { pullRequestUrl } from '../../../shared/pullRequest.mjs';
import type { MollyBot } from '../../../shared/model/molly';
import { NEED_WORDS, focusWait } from './parts';
import s from './bots.module.css';

const WORDS: Record<string, string> = { session: 'Open worker', pr: 'Pull request', url: 'Link', file: 'File', automation: 'Automation' };

const webUrl = (ref: string) => {
  try {
    const u = new URL(ref);
    return u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:' ? ref : null;
  } catch {
    return null;
  }
};

export function ItemLink({ bot, link }: { bot: MollyBot; link: { kind: string; ref: string; gone?: boolean } }) {
  const prPage = usePullRequestPages();
  // looked up for every link so the hook count never changes; only a file's answer is read
  const found = useMessagePath(link.kind === 'file' ? link.ref : null, bot.home);
  const worker = link.kind === 'session' ? bot.chats.find((c) => c.chatId === link.ref) : undefined;
  // a chat that is not one of the bot's own is an ordinary one, handed to it
  const name = link.kind === 'session' && !worker ? 'Open chat' : (WORDS[link.kind] ?? link.kind);
  let open: (() => void) | null = null;
  if (link.kind === 'session') {
    if (worker) open = () => navigate({ name: 'bots', botId: bot.id, tab: 'chats', chatId: link.ref });
    else if (!link.gone) open = () => navigate({ name: 'thread', id: link.ref });
  } else if (link.kind === 'pr') {
    const url = pullRequestUrl(link.ref) ?? webUrl(link.ref);
    if (url) open = prPage(url) ?? (() => openMessageLink(url, bot.home, undefined, true));
  } else if (link.kind === 'url') {
    const url = webUrl(link.ref);
    if (url) open = () => openMessageLink(url, bot.home, undefined, true);
  } else if (link.kind === 'file') {
    if (found) open = () => openMessageLink(link.ref, bot.home);
  } else if (link.kind === 'automation') {
    if (bot.waits.some((w) => w.id === link.ref))
      open = () => {
        focusWait.id = link.ref;
        navigate({ name: 'bots', botId: bot.id, tab: 'activity' });
      };
  }
  const text = link.kind === 'session' ? name : `${name}: ${link.ref}`;
  // a worker chat that is gone says so, never a gray "Open worker"
  if (!open) return <span className={s.linkText}>{link.kind === 'session' ? 'Worker chat was deleted' : text}</span>;
  return (
    <>
      <button type="button" className={s.linkBtn} title={link.ref} onClick={open}>
        {text}
      </button>
      {worker?.needs ? <span className={s.meta}>It {NEED_WORDS[worker.needs]}</span> : null}
    </>
  );
}
