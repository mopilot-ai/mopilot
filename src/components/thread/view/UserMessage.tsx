// Sent-message bubbles, mentions/links, images and edit recovery.
import { sessionMentions } from '../../../lib/sessionMentions';
import { tabMentions } from '../../../../shared/tabMentions.mjs';
import { useContext, useRef } from 'react';
import { useStore, toast } from '../../../store/core';
import { navigate } from '../../../store/panes';
import { chatRoute } from '../../../lib/botChatRoute';
import { editBlockedFor } from '../../../store/actions';
import { giveBackToComposer } from '../../../store/send';
import { SkillLink } from '../../markdown/SkillLink';
import { openSkillClick } from '../../../session/openSkill';
import { SkillGlyph } from '../../markdown/SkillGlyph';
import { useSentSkill } from './sentSkill';
import { refusalText, runSemantic } from '../../../store/session/runSemantic';
import type { ThreadItem } from '../../../store/types';
import { MessageImages } from './MessageImages';
import { AudioMessage } from '../../composer/AudioMessage';
import { QuestionReplyBubble } from '../QuestionReplyBubble';
import { SelectionChip } from '../../composer/SelectionChip';
import { QuoteChip } from '../../composer/QuoteChip';
import { parseDelegation, parseUserText, type ParsedUserText } from '../../../lib/format';
import { editableFiles } from '../../../store/failedTurnRetry';
import { useOffers } from '../../../store/session/useCaps';
import { FoldedText } from '../../ui/FoldedText';
import { Mic } from '../../ui/icons';
import { Tooltip } from '../../ui/Popover';
import { Copy, Check, Pencil, Globe, Reply, CornerLeftUp } from '../../ui/icons';
import { useFlag } from '../../../lib/flags';
import { jumpToQuoted, replyToMessage } from '../../../session/replyToMessage';
import { useCopyConfirm } from '../../../session/copyConfirm';
import { CopyFace, HIDDEN_COPY_LABEL } from '../../../session/hiddenCopy';
import { errorText } from '../../../lib/ignored';
import { navigationId } from '../../../session/threadNavigation';
import { openMessageLink } from '../../../session/open';
import { SentFileChip } from './SentFileChip';
import { pastedTextLabel } from '../../../../shared/pastedText.mjs';
import { PeerContext } from '../PeerMessages';
import { ReceivedMessage } from '../ReceivedMessage';
import { peerForItem } from '../../../lib/peerItem';
import { sideSessionEntryForItem, useOrchestrationSelect } from '../../../lib/sideSessions';
import { SideSessionCard } from '../SideSessionCard';
import { AuthoredInputCard } from '../AuthoredInputCard';
import { authoredFor, markedInputFor } from '../../../lib/authoredInput';
import { withKeys } from '../../../lib/listKeys';
import { linesLabel } from '../../diff/DiffComments';
import { quoteAttachment, selectionAttachment, sentAnnotations } from '../../../lib/annotations';
import { splitLinks } from '../../../../shared/proseLinks.mjs';
import { withoutHandoffImages } from '../../../../shared/handoffImages.mjs';
import { quotedWords, splitQuote } from '../../../../shared/quotedReply.mjs';
import { fileMentions } from '../../../lib/fileMentions';
import { FileMentionLink } from '../../markdown/MessagePathLink';
import { RemoteFolderContext, remoteCwd } from '../../../lib/remoteFolder';
import { useFolderHere } from '../../../lib/chatMachine';
import { ViaCliMark } from './ViaCliMark';
import { GivenSecrets } from './GivenSecrets';
import { giveSecretsBack } from '../../../store/secretChips';

export type UserMessageItem = Extract<ThreadItem, { type: 'userMessage' }>;

/** The copy button's key: this message is the only thing it copies, and its text may be empty. */
const MESSAGE = 'message';

export function UserMessage({
  item,
  threadId,
  turnId,
  userIndex,
  canEdit,
  cwd: ranIn,
}: {
  item: UserMessageItem;
  threadId: string;
  turnId: string;
  userIndex: number;
  canEdit: boolean;
  /** the folder the turn ran in, where it is not the chat's own (a move since, src/lib/turnFolder.ts) */
  cwd?: string;
}) {
  const peer = peerForItem(useContext(PeerContext), threadId, item);
  // `@path` mentions open in this chat's folder ('' while not known yet: nothing is looked up); a chat on a machine
  // names files there, never looked up on this Mac
  const remote = useContext(RemoteFolderContext);
  const chatCwd = useStore((st) => st.threads[threadId]?.cwd ?? '');
  const localCwd = useFolderHere(threadId, ranIn || chatCwd);
  const cwd = remote ? remoteCwd(remote.machineId, remote.folder) : localCwd;
  const parsed = parseUserText(
    item.content
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('\n'),
  );
  const text = peer?.body ?? parsed.text;
  // the earlier pictures a switch sent again belong to its handoff: they are not shown as sent with this message
  const images: { type: string; url?: string; path?: string }[] = withoutHandoffImages(item.content).filter(
    (c) => c.type === 'localImage' || c.type === 'image',
  );
  const mentions = item.content.filter((c) => c.type === 'mention' || c.type === 'skill');
  const files = parsed.files.filter((f) => !images.some((im) => im.path === f.path));
  const delegation = parseDelegation(text);
  // what a Reply quotes is what the bubble shows: a voice message's words, none for the line that says a voice session ended
  const said = delegation ? (delegation.flush ? '' : delegation.input) : text;
  // a skill the message starts ("/fix-bug tidy up") reads as the skill and what it was asked, as Claude Code shows it
  const skill = useSentSkill(threadId, text);
  const { copied, armed, copy } = useCopyConfirm();
  // an Edit under way: a second click must not give the message back twice
  const editing = useRef(false);
  const rewinds = useOffers(threadId, 'rewind');
  const replies = useFlag('chat.replyToMessage');
  // Claude chats rewind to a file checkpoint; messages from before checkpoints can't (D-68)
  const blocked = useStore((st) => editBlockedFor(st, threadId, turnId));
  // a brief, wake-up or family message main delivered is shown as that, never as the user's words
  const sideKey = useOrchestrationSelect((v) => sideSessionEntryForItem(v, item)?.key ?? null);
  const sideDelivery = useOrchestrationSelect((v) => sideSessionEntryForItem(v, item)?.delivery ?? null);
  const side = sideKey && sideDelivery ? { key: sideKey, delivery: sideDelivery } : null;
  // and an input main sent that no human wrote (MoMo's routine result) as its author's: never its text, nor as the user's
  const recorded = useStore((st) => authoredFor(st.authoredInputs, threadId, item));
  const authored = recorded ?? markedInputFor(item);
  // a command main sent for the person (the /compact of an idle chat) is no message of theirs and draws nothing
  if (authored?.hidden) return null;
  if (side) return <SideSessionCard delivery={side.delivery} itemKey={side.key} />;
  if (authored) return <AuthoredInputCard input={authored} />;
  // a message from another chat reads as a linked session's does (Claude Desktop's "Received message from"), never as the user's
  if (peer)
    return (
      <div className="side-session-card side-session-wake" data-kind="message">
        <ReceivedMessage from={peer.sourceChatId} name={peer.sourceTitle} body={peer.body} openKey={`peer:${peer.id}`} />
      </div>
    );
  return (
    <div className="user-message" data-selection-source={item.id} data-navigation-id={navigationId(turnId, item.id, userIndex)}>
      {item.content
        .filter((c) => c.type === 'localAudio')
        .map((c) => (
          <AudioMessage key={c.path} path={c.path} />
        ))}
      <MessageImages chatId={threadId} images={images.map((im) => ({ src: im.url, path: im.path }))} />
      {mentions.length > 0 && (
        <div className="user-mentions">
          {withKeys(mentions, (m) => JSON.stringify([m.type, m.name, m.path])).map(({ key, item: m }) =>
            m.type === 'skill' ? (
              <SkillLink key={key} path={m.path}>
                {m.name}
              </SkillLink>
            ) : pastedTextLabel({ kind: 'file', name: m.name }) ? (
              // a large paste sent as a file reads as it did in the composer and opens the same preview
              <SentFileChip key={key} file={m} />
            ) : (
              <span key={key} className="mention-chip" title={m.path}>
                @{m.name}
              </span>
            ),
          )}
        </div>
      )}
      {parsed.quotes && (
        <div className="user-selections">
          {withKeys(parsed.quotes, (q) => `${q.path}:${q.startLine}-${q.endLine}`).map(({ key, item: q }) => (
            <QuoteChip key={key} quote={q} chatId={threadId} />
          ))}
        </div>
      )}
      {parsed.selections.length > 0 && (
        <div className="user-selections">
          <SelectionChip selections={parsed.selections} align="end" />
        </div>
      )}
      {files.length > 0 && (
        <div className="user-mentions">
          {withKeys(files, (f) => f.path).map(({ key, item: f }) => (
            <SentFileChip key={key} file={f} />
          ))}
        </div>
      )}
      {parsed.chromeTab && <ChromeTabChip url={parsed.chromeTab} />}
      {parsed.viaCli && <ViaCliMark />}
      {parsed.secrets && <GivenSecrets names={parsed.secrets} />}
      {parsed.annotations.some((_, i) => i !== parsed.questionReply?.annotationIndex) && (
        <div className="user-annotations">
          {withKeys(parsed.annotations, (a) => JSON.stringify([a.text, a.annotation, a.file])).map(({ key, item: a, index }) =>
            index === parsed.questionReply?.annotationIndex ? null : (
              <div key={key} className="user-annotation">
                {a.file && (
                  <div className="user-annotation-file">
                    {a.file.path} · {linesLabel(a.file.lines)}
                  </div>
                )}
                <div className={`user-annotation-quote${a.file ? ' code' : ''}`}>{a.text}</div>
                {a.annotation && <div className="user-annotation-comment">{a.annotation}</div>}
              </div>
            ),
          )}
        </div>
      )}
      {delegation?.flush ? (
        <div className="voice-ended">
          <Mic size={13} strokeWidth={1.8} /> Voice session ended
        </div>
      ) : delegation ? (
        <div className="user-bubble voice">
          <span className="voice-tag">
            <Mic size={12} strokeWidth={2} /> Voice
          </span>
          <FoldedText text={delegation.input} />
        </div>
      ) : parsed.questionReply ? (
        <QuestionReplyBubble question={parsed.questionReply.question}>
          <FoldedText text={text}>{linkify(text, cwd)}</FoldedText>
        </QuestionReplyBubble>
      ) : (
        text && (
          <div className="user-bubble">
            <FoldedText text={text}>
              {skill ? (
                <>
                  {skill.file ? (
                    <a
                      className="bubble-skill open"
                      href={skill.file.path}
                      title={skill.file.description || `Skill /${skill.name}`}
                      onClick={(e) => {
                        e.preventDefault();
                        openSkillClick(skill.file!.path, e);
                      }}
                    >
                      <SkillGlyph size={14} />
                      <span>/{skill.name}</span>
                    </a>
                  ) : (
                    <span className="bubble-skill" title={`Skill /${skill.name}`}>
                      <SkillGlyph size={14} />
                      <span>/{skill.name}</span>
                    </span>
                  )}
                  {linkify(skill.rest, cwd)}
                </>
              ) : (
                quoted(
                  text,
                  cwd,
                  replies ? (quote) => jumpToQuoted({ threadId, from: navigationId(turnId, item.id, userIndex), quote }) : undefined,
                )
              )}
            </FoldedText>
          </div>
        )
      )}
      <div className="user-actions">
        {/* keyed, not tested for truth: an image-only message has no text, and copying it still confirms */}
        <Tooltip label={copied === MESSAGE ? 'Copied' : 'Copy'}>
          <button className="icon-btn xs" aria-label={armed === MESSAGE ? HIDDEN_COPY_LABEL : 'Copy'} onClick={() => copy(text, MESSAGE)}>
            <CopyFace asking={armed === MESSAGE}>
              {copied === MESSAGE ? <Check size={14} className="copy-check" /> : <Copy size={14} />}
            </CopyFace>
          </button>
        </Tooltip>
        {replies && !!said.trim() && (
          <Tooltip label="Reply">
            <button
              className="icon-btn xs"
              aria-label="Reply"
              onClick={() => replyToMessage(threadId, said, { role: 'you', entry: navigationId(turnId, item.id, userIndex) })}
            >
              <Reply size={14} />
            </button>
          </Tooltip>
        )}
        {canEdit && rewinds && !turnId.startsWith('pending-') && (
          <Tooltip label={blocked ?? 'Edit message'}>
            <button
              className="icon-btn xs"
              aria-label="Edit message"
              disabled={!!blocked}
              onClick={() => {
                if (editing.current) return;
                editing.current = true;
                void editMessage(threadId, turnId, item, text, parsed).finally(() => (editing.current = false));
              }}
            >
              <Pencil size={14} />
            </button>
          </Tooltip>
        )}
      </div>
    </div>
  );
}

/** A phone's Reply on a selection sends the quote ("> " lines, a blank line) ahead of its words: the quote is drawn as a quote block. */
function quoted(text: string, cwd?: string | null, jump?: (quote: string) => void): React.ReactNode {
  const split = splitQuote(text);
  if (!split) return linkify(text, cwd);
  const block = (quote: string) => <blockquote className="user-quote">{linkify(quote, cwd)}</blockquote>;
  return (
    <>
      {jump
        ? // each quote of a stack goes to its own source
          withKeys(quotedWords(text), (q) => q).map(({ key, item: quote }) => (
            <QuoteJump key={key} jump={() => jump(quote)}>
              {block(quote)}
            </QuoteJump>
          ))
        : block(split.quote)}
      {linkify(split.rest, cwd)}
    </>
  );
}

/** A quote and, beside it, the button that goes to what it quotes: the quote's own links and text selection are untouched. */
function QuoteJump({ jump, children }: { jump: () => void; children: React.ReactNode }) {
  return (
    <div className="user-quote-row">
      {children}
      <Tooltip label="Show quoted message">
        <button type="button" className="icon-btn xs user-quote-jump" aria-label="Show quoted message" onClick={jump}>
          <CornerLeftUp size={13} />
        </button>
      </Tooltip>
    </div>
  );
}

/**
 * URLs in user bubbles render bold with a globe glyph, like the official app; chat and browser tab references as chips;
 * `@path` file mentions as links once a file is there, resolved in the chat's folder (`cwd`; none: they stay text).
 */
export function linkify(text: string, cwd?: string | null): React.ReactNode[] {
  const chats = [...sessionMentions(text), ...tabMentions(text)].sort((a, b) => a.start - b.start);
  if (chats.length) {
    const out: React.ReactNode[] = [];
    let last = 0;
    for (const m of chats) {
      out.push(<span key={`before:${m.start}`}>{linkify(text.slice(last, m.start), cwd)}</span>);
      out.push(
        'id' in m ? (
          <a
            key={`session:${m.start}`}
            className="bubble-link composer-session-token"
            title={m.title}
            href={`#thread=${encodeURIComponent(m.id)}`}
            onClick={(e) => {
              e.preventDefault();
              navigate(chatRoute(m.id));
            }}
          >
            {m.title}
          </a>
        ) : (
          <span key={`tab:${m.start}`} className="bubble-link composer-session-token composer-tab-token" title={m.url}>
            {m.title}
          </span>
        ),
      );
      last = m.end;
    }
    out.push(<span key="tail">{linkify(text.slice(last), cwd)}</span>);
    return out;
  }
  // no folder known: a relative path would be looked up against nothing, so mentions stay text
  const files = cwd ? fileMentions(text, { links: true }) : [];
  if (files.length) {
    const out: React.ReactNode[] = [];
    let last = 0;
    for (const m of files) {
      out.push(<span key={`before:${m.start}`}>{linkUrls(text.slice(last, m.start))}</span>);
      out.push(<FileMentionLink key={`mention:${m.start}`} token={m.token} path={m.path} cwd={cwd} />);
      last = m.end;
    }
    out.push(<span key="tail">{linkUrls(text.slice(last))}</span>);
    return out;
  }
  return linkUrls(text);
}

/** Web addresses in a bubble's text, bold with a globe glyph. */
function linkUrls(text: string): React.ReactNode[] {
  // a link at each odd index, without the punctuation of the sentence it ends
  const parts = splitLinks(text);
  // a message's fixed text: each piece is told apart by its content and how often it came before
  return withKeys(parts, (p) => p).map(({ key, item: p }) =>
    /^https?:\/\//.test(p) ? (
      <a
        key={key}
        className="bubble-link"
        href={p}
        onClick={(e) => {
          e.preventDefault();
          openMessageLink(p, undefined, e);
        }}
      >
        <Globe size={13} strokeWidth={1.8} />
        {p}
      </a>
    ) : (
      p
    ),
  );
}

/** The Chrome tab a message was sent from in the side panel, by its site; the whole address on hover, opened on click. */
function ChromeTabChip({ url }: { url: string }) {
  // an address that doesn't parse (not one the panel writes) shows as it is
  const site = URL.canParse(url) ? new URL(url).host : url;
  return (
    <div className="user-mentions">
      <a
        className="mention-chip file tab"
        href={url}
        title={url}
        onClick={(e) => {
          e.preventDefault();
          openMessageLink(url, undefined, e);
        }}
      >
        <Globe size={12} strokeWidth={1.8} />
        {site}
      </a>
    </div>
  );
}

/** Where the chat stands: an edit made for one answer must not rewind past a turn that started since. */
const standing = (threadId: string) => {
  const rt = useStore.getState().runtime[threadId];
  return `${rt?.activeTurnId ?? ''}/${rt?.turns.at(-1)?.id ?? ''}`;
};

async function editMessage(threadId: string, turnId: string, item: UserMessageItem, text: string, parsed: ParsedUserText) {
  try {
    const stood = standing(threadId);
    const notes = sentAnnotations(parsed);
    if (!notes) return void toast("Couldn't edit: a diff comment can't be brought back.", 'error');
    // had before the rewind: a picture that cannot come back stops the edit, rather than being lost with the message
    const back = await editableFiles(threadId, item, parsed.files);
    if ('failed' in back) return void toast(`Couldn't edit: ${back.failed}.`, 'error');
    if (standing(threadId) !== stood) return void toast("Couldn't edit: the chat moved on.", 'error');
    // the harness rewinds the chat to before this message (Claude: files and conversation to its checkpoint)
    const r = await runSemantic(threadId, 'rewind', turnId);
    if (r.ok === false) return void toast(refusalText(r, 'rewind'), 'error');
    if (!r.value) return;
    giveBackToComposer(threadId, text, [
      ...parsed.selections.map(selectionAttachment),
      ...notes,
      ...(parsed.quotes ?? []).map(quoteAttachment),
      ...back.files,
    ]);
    if (parsed.secrets) await giveSecretsBack(threadId, parsed.secrets);
  } catch (e) {
    toast(`Couldn't edit: ${errorText(e)}`, 'error');
  }
}
