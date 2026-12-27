// "Move to project": what stays behind, said before the click, the projects this computer's chat can move to, and why it can't now.
import { useCallback, useEffect, useRef, useState } from 'react';
import { native } from '../../lib/native';
import { basename, sameDirectory } from '../../lib/paths';
import { errorText } from '../../lib/ignored';
import { useFolderHere } from '../../lib/chatMachine';
import { useChatTurn } from '../../session/useChatRowState';
import { closeMoveChat, useMoveChat } from '../../store/moveChat';
import { toast, useStore } from '../../store/core';
import { projectForThread } from '../../store/projects';
import type { SavedProject } from '../../store/state';
import { ProjectList } from '../composer/ProjectList';
import { Modal } from '../ui/Modal';

type Preview = { blocked: string | null; handoff: boolean; commands?: string[]; servers?: string[] };

export function MoveChatDialog() {
  const chatId = useMoveChat((s) => s.chatId);
  // each chat gets a question of its own
  return chatId ? <Question key={chatId} chatId={chatId} /> : null;
}

function Question({ chatId }: { chatId: string }) {
  const projects = useStore((s) => s.savedProjects);
  const listed = useStore((s) => s.threads[chatId]?.cwd ?? '');
  // only a folder of this Mac: a chat on a machine is never asked (the menu and the palette leave it out)
  const cwd = useFolderHere(chatId, listed);
  // a chat in a worktree still belongs to the project the worktree came from
  const origin = useStore((s) => s.worktreeOf[chatId]);
  const current = useStore((s) => {
    const at = origin ?? cwd;
    const thread = s.threads[chatId];
    const own = s.savedProjects.find((p) => p.roots.some((r) => sameDirectory(r.path, at)));
    return own ?? (thread ? projectForThread(thread, s.savedProjects) : null);
  });
  const turn = useChatTurn(chatId);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const busy = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the turn it may be waiting for ended, so it asks again
  useEffect(() => {
    let live = true;
    const show = (p: Preview) => live && setPreview(p);
    native.chats.movePreview(chatId).then(show, (e) => show({ blocked: errorText(e), handoff: false }));
    return () => {
      live = false;
    };
  }, [chatId, turn]);
  const others = projects.filter((p) => p.roots[0] && p.id !== current?.id);
  const move = async (to: SavedProject) => {
    if (busy.current) return;
    busy.current = true;
    setMoving(true);
    setError(null);
    const from = current?.name ?? basename(cwd);
    const res = await native.chats
      .move(chatId, { projectId: to.id, cwd: to.roots[0]!.path, from, to: to.name })
      .catch((e) => ({ ok: false, error: errorText(e) }));
    busy.current = false;
    setMoving(false);
    // opened for another chat meanwhile: that dialog is not this one's to close, and the failure is still said
    if (useMoveChat.getState().chatId !== chatId) return res.ok ? undefined : toast(res.error ?? "Couldn't move the chat", 'error');
    if (res.ok) closeMoveChat();
    else setError(res.error ?? "Couldn't move the chat");
  };
  // closed under a running move, its failure would have nowhere to show and a message typed meanwhile would undo it
  const close = useCallback(() => busy.current || closeMoveChat(), []);
  if (!preview) return null;
  if (preview.blocked)
    return (
      <Modal title="Move to project" onClose={close}>
        <p className="acct-dialog-hint" role="alert">
          {preview.blocked}
        </p>
      </Modal>
    );
  return (
    <Modal title="Move to project" onClose={close} locked={moving}>
      <div className="acct-dialog-hint">
        <p>
          {origin
            ? 'Its worktree and uncommitted changes stay with the old project.'
            : 'Files and uncommitted changes stay in the old folder.'}
        </p>
        <p>The chat goes on in the new project’s own folder.</p>
        {!!preview.commands?.length && <p>The terminal keeps running {preview.commands.join(', ')} in the old folder.</p>}
        {!!preview.servers?.length && <p>Its preview servers stop: {preview.servers.join(', ')}.</p>}
        {preview.handoff && <p>A new agent session there gets this conversation with your next message.</p>}
        {error && <p role="alert">{error}</p>}
        {moving && <p role="status">Moving…</p>}
      </div>
      {!moving && (
        <div className="menu project-menu">
          <ProjectList projects={others} open checkedId={null} onChoose={move} />
        </div>
      )}
    </Modal>
  );
}
