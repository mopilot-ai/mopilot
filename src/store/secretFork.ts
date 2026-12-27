// Forking a chat that holds secrets: the agent's own fork copies the history, file paths included, so the person is told.
import { native } from '../lib/native';
import { ignoring } from '../lib/ignored';
import { toast } from './core';

export function noteForkedSecrets(chatId: string, forkId: string | undefined) {
  const tell = async () => {
    const rows = await native.secrets.list();
    if (forkId && rows.some((r) => r.chatId === chatId)) toast("The fork's history names this chat's secret files");
  };
  void tell().catch(ignoring('list the saved secrets for a fork'));
  return forkId;
}
