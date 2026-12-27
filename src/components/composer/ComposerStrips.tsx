// The strips a chat shows above its composer that are about the chat rather than the draft: a site's sign-in sheet, a long idle chat's cold prompt cache, a handoff in progress, a blocked chat, messages allowed for an errand, its machine being offline, and the agent's sign-in on the machine the chat runs on.
import { BlockedStrip } from '../thread/BlockedStrip';
import { BrowserCredentialSheet } from '../thread/BrowserCredentialSheet';
import { HandoffStrip } from '../thread/HandoffStrip';
import { ChromePickStrip } from './ChromePickStrip';
import { HostLineStrip } from './HostAttentionStrip';
import { NewChatHostAwayStrip } from './NewChatHostAwayStrip';
import { GitSignInNote } from './GitSignInNote';
import { HostSigninCard } from './HostSigninCard';
import { WorktreeSetupCard } from './WorktreeSetupCard';
import { WorktreeCleanedStrip } from './WorktreeCleanedStrip';
import { ErrandStrip } from './ErrandStrip';
import { IdleCacheNotice } from './IdleCacheNotice';

/** @param agent the chat's agent (a first-tier harness or a basic agent's id), for the machine sign-in card; the new chat (no `threadId`) shows only that card, its picked machine being offline and a Chrome tab being picked */
export function ComposerStrips({
  threadId,
  agent,
  draft = null,
}: {
  threadId: string | null;
  agent: string | null;
  /** the box's draft: whether something waits in it and how it is sent, for the idle-cache line (null in MoMo's chat, which has none) */
  draft?: { has: boolean; send: () => unknown } | null;
}) {
  return (
    <>
      {threadId && <BrowserCredentialSheet threadId={threadId} />}
      {threadId && <HandoffStrip threadId={threadId} />}
      <ChromePickStrip threadId={threadId} />
      {threadId && <BlockedStrip threadId={threadId} />}
      {threadId && <ErrandStrip threadId={threadId} />}
      {threadId ? <HostLineStrip threadId={threadId} /> : <NewChatHostAwayStrip />}
      {threadId && <GitSignInNote threadId={threadId} />}
      {threadId && <WorktreeSetupCard threadId={threadId} />}
      {threadId && <WorktreeCleanedStrip threadId={threadId} />}
      {threadId && draft && <IdleCacheNotice threadId={threadId} hasDraft={draft.has} sendDraft={draft.send} />}
      <HostSigninCard threadId={threadId} agent={agent} />
    </>
  );
}
