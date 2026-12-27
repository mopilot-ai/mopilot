// Prepares chat references only for the current composer input and route, rejecting unsupported Cloud chips first.

import { switchTargetOf } from '../../session/switchTarget';
import { useRef, useState, type RefObject } from 'react';
import { chatReferences } from '../../session/chatReference';
import { sessionMentions } from '../../lib/sessionMentions';
import { errorText } from '../../lib/ignored';
import { get as getState, useStore, toast } from '../../store/core';
import { chatBasicHarness, newChatBasic } from '../../store/chats';
import { newChatHostPick } from '../../store/projects';
import { composerFirstTier } from '../../session/harness/select';
import { harnessKindFrom, pendingBasic } from '../../harness/family';
import type { HarnessKind } from '../../harness/adapter';
import { sessionOf } from '../../store/session/useSession';
import type { Attachment } from '../../store/types';
import type { ComposerInputElement } from './ComposerInput';
import { native } from '../../lib/native';
import { pastedTextGone } from '../../lib/pastedTextFiles';
import { cloudSidebarAccount } from '../../lib/cloudSidebarAccount';
import { repositoryDraftProblem } from '../../store/repositoryDraft';

interface Input {
  threadId: string | null;
  text: string;
  attachments: Attachment[];
  goalMode: boolean;
  planMode: boolean;
  /** null while the chat's harness hasn't resolved */
  kind: HarnessKind | null;
  cloudCap: boolean;
  /** whether main has answered for this chat's agent: false while its capabilities are read again, when `cloudCap` says nothing */
  capsLoaded: boolean;
}

/** Each input/route owns its pending read. A new input can prepare while the retired read finishes. */
export function useComposerReferences(input: Input, editor: RefObject<ComposerInputElement | null>) {
  // While the agent's capabilities are read again (an account, a flag or a machine changed) `cloudCap` is false for want of an answer: the same
  // agent keeps the answer it last had, so an Enter then still goes where the picked environment says. Another agent has no answer yet and no cloud.
  const lastCap = useRef<{ kind: HarnessKind | null; cloud: boolean } | null>(null);
  if (input.capsLoaded) lastCap.current = { kind: input.kind, cloud: input.cloudCap };
  const cloudCap = input.capsLoaded ? input.cloudCap : lastCap.current?.kind === input.kind && lastCap.current.cloud;
  const canCloud = !input.threadId && !input.goalMode && cloudCap;
  // The cloud environment the message would go to. What the agent can do is read again whenever an account, a flag or a machine changes, and is
  // unknown until then: on its own it says nothing about where the message goes, so it is not part of the identity below
  const environment = useStore((s) => (canCloud ? (s.newChatCloudEnv?.id ?? null) : null));
  const route = useStore((s) => (input.threadId ? null : s.route));
  const hostId = useStore((s) => (!input.threadId ? newChatHostPick(s)?.id : undefined));
  const folder = useStore((s) => (!input.threadId ? newChatHostPick(s)?.path : undefined));
  const repository = useStore((s) => (input.threadId ? undefined : s.newChatRepositoryGroup));
  const cloudOwner = useStore((s) => (repository && environment ? cloudSidebarAccount(s) : undefined));
  const identity = [
    input.threadId,
    input.text,
    input.attachments,
    input.goalMode,
    input.planMode,
    input.kind,
    environment,
    route,
    hostId,
    folder,
    repository,
    cloudOwner,
  ];
  const owner = useRef(identity);
  if (owner.current.some((value, index) => value !== identity[index])) owner.current = identity;
  const pending = useRef<unknown[] | null>(null);
  // how many sends have prepared: a send is the latest while no other one has started since
  const started = useRef(0);
  const [preparing, setPreparing] = useState<unknown[] | null>(null);

  /** `sent`: a send of text other than the box's (a /command emptied the box): the box is then to stay as it is while the send prepares. */
  const prepareReferences = async (sent?: { text: string }) => {
    const { threadId, attachments, kind } = input;
    const text = sent?.text ?? input.text;
    const box = sent ? editor.current?.value : text;
    const current = owner.current;
    if (pending.current === current) return null;
    const state = getState();
    const cloudEnv = canCloud ? state.newChatCloudEnv : null;
    const problem = threadId ? null : repositoryDraftProblem(state, cloudEnv);
    if (problem) {
      toast(problem, 'error');
      return null;
    }
    if (cloudEnv) {
      const mentioned = new Set(sessionMentions(text).map((mention) => mention.id));
      if (attachments.some((attachment) => attachment.kind !== 'session' || !mentioned.has(attachment.path))) {
        toast('Cloud tasks do not support these attachments. Please remove them or choose local execution.', 'error');
        return null;
      }
    }
    const isCurrent = () => {
      const state = getState();
      const basic = pendingBasic(
        switchTargetOf(sessionOf(threadId))?.harness,
        threadId ? chatBasicHarness(threadId, state) : newChatBasic(state),
      );
      const currentKind = harnessKindFrom(composerFirstTier(threadId, state), basic);
      const host = threadId ? null : newChatHostPick(state);
      return (
        owner.current === current &&
        editor.current?.value === box &&
        (!canCloud || (state.newChatCloudEnv?.id ?? null) === environment) &&
        (!!threadId || state.route === route) &&
        host?.id === hostId &&
        host?.path === folder &&
        currentKind === kind &&
        (!!threadId || state.newChatRepositoryGroup === repository) &&
        (cloudOwner === undefined || cloudOwner === cloudSidebarAccount(state))
      );
    };
    pending.current = current;
    const mine = ++started.current;
    setPreparing(current);
    let refs: Attachment[] | null = null;
    try {
      // a pasted text whose file is gone (a draft waited too long) is never sent as a dead path: the box stays as it is. Looked up
      // here, inside the pending mark, so a second Enter while it runs returns at once; a message without one waits for nothing
      const gone = pastedTextGone(attachments);
      if (gone && (await gone)) {
        if (isCurrent()) toast('Pasted text is gone. Remove it and paste again.', 'error');
      } else refs = await chatReferences(text, threadId ?? null);
    } catch (error) {
      if (isCurrent()) toast(`Couldn't reference the chat: ${errorText(error)}`, 'error');
    } finally {
      if (pending.current === current) {
        pending.current = null;
        setPreparing(null);
      }
    }
    const launchCloud = (id: string, prompt: string) =>
      repository
        ? native.cloud.exec(id, prompt, 1, { repository: repository.repository, account: state.accounts.active })
        : native.cloud.exec(id, prompt);
    return refs ? { refs, cloudEnv, isCurrent, isLatest: () => started.current === mine, launchCloud } : null;
  };

  return { preparingReferences: preparing === owner.current, prepareReferences };
}
