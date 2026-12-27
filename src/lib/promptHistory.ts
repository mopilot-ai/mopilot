// The composer's ↑/↓ prompt history: a chat's own prompts, with the pictures and files they carried, read from its transcript, so they survive a remount and a restart, plus what this window sent that no transcript shows.

import type { Attachment, TurnState } from '../../shared/model/store';
import { bangCommand } from './bangMessage';
import { stripInjectedContext } from './format';
import { basename } from './paths';
import { withoutHandoffImages } from '../../shared/handoffImages.mjs';

/** The most prompts one history keeps, newest kept. */
export const HISTORY_MAX = 200;
/** The history of the new-chat composer: what was sent from any composer in this window. */
export const RECENT = '';

/**
 * A prompt as ↑ brings it back, as Claude Code's history brings back what was pasted with it: the typed text, the pictures
 * and files attached as files (`attachments`), and `pictures` the transcript keeps with no file for them (the data URL
 * Claude Code records, a machine's `host-image:` reference), which become files again when the prompt is recalled.
 */
export interface HistoryPrompt {
  text: string;
  attachments: Attachment[];
  pictures: string[];
}

/** The attachments a prompt brings back: pictures and files. Selections, referenced chats and memories were context, not what was attached. */
const RECALLED = new Set<Attachment['kind']>(['image', 'file']);

interface Entry {
  prompt: HistoryPrompt;
  /** Pictures Claude's message builder replaced with `[name couldn't be attached]`, counted when reconciling against what this window sent. */
  unattached: number;
}

const sent = new Map<string, Entry[]>();

/** An absolute path on a line of its own: what electron/harness/claude/message.cjs adds after the text for each attached file. */
const FILE_LINE = /^@((?:\/|[A-Za-z]:[\\/])[^\n]*)$/;
/** The line Claude's message builder adds for a picture that could not be read: the app wrote it, not the person. */
const UNATTACHED_LINE = /^\[[^\n]+ couldn't be attached\]$/;

/** The files a Claude message names on its last lines (`@<absolute path>`), apart from the text typed above them. */
function trailingFiles(text: string): { text: string; files: Attachment[]; unattached: number } {
  const lines = text.split(/\r?\n/);
  const files: Attachment[] = [];
  let unattached = 0;
  while (lines.length) {
    const line = lines[lines.length - 1];
    const file = FILE_LINE.exec(line);
    if (file) files.unshift({ kind: 'file', path: file[1], name: basename(file[1]) });
    else if (UNATTACHED_LINE.test(line)) unattached++;
    else break;
    lines.pop();
  }
  return { text: lines.join('\n').trim(), files, unattached };
}

/** A user message's prompt, or null when it holds nothing to bring back. */
function messagePrompt(content: unknown): Entry | null {
  if (!Array.isArray(content)) return null;
  const raw = content.flatMap((c) => (c?.type === 'text' && typeof c.text === 'string' ? [c.text] : [])).join('\n');
  const { text: typed, files, unattached } = trailingFiles(stripInjectedContext(raw).trim());
  const attachments: Attachment[] = [];
  const pictures: string[] = [];
  for (const c of withoutHandoffImages(content)) {
    const path = typeof c?.path === 'string' && c.path ? c.path : null;
    if ((c?.type === 'localImage' || c?.type === 'image') && path) attachments.push({ kind: 'image', path, name: basename(path) });
    else if (c?.type === 'image' && typeof c.url === 'string' && (c.url.startsWith('data:image/') || c.url.startsWith('host-image:')))
      pictures.push(c.url);
    else if (c?.type === 'mention' && path)
      attachments.push({ kind: 'file', path, name: typeof c.name === 'string' && c.name ? c.name : basename(path) });
  }
  attachments.push(...files);
  if (!typed && !attachments.length && !pictures.length) return null;
  return { prompt: { text: bangCommand(typed) ?? typed, attachments, pictures }, unattached };
}

function transcriptEntries(turns: readonly TurnState[] | undefined): Entry[] {
  const out: Entry[] = [];
  for (const turn of turns ?? []) {
    for (const item of turn.items) {
      if (item.type !== 'userMessage') continue;
      const entry = messagePrompt(item.content);
      if (entry) out.push(entry);
    }
  }
  return out;
}

/** What the person typed and attached in each prompt of `turns`, oldest first; a `!` command's message reads as the command. */
export function transcriptPrompts(turns: readonly TurnState[] | undefined): HistoryPrompt[] {
  return transcriptEntries(turns).map((e) => e.prompt);
}

/** Full prompt identity for collapsing identical consecutive entries without dropping a newer prompt with different files or pictures. */
const exactKey = (p: HistoryPrompt) => JSON.stringify([p.text, p.attachments.map((a) => [a.kind, a.path]), p.pictures]);

/**
 * Shape shared by what this window sent and what the transcript kept: text, attached file paths and total picture count
 * (including any unreadable picture Claude replaced with a note), since image paths change across chat copies, data URLs
 * and machine references.
 */
const reconcileKey = ({ prompt: p, unattached }: Entry) =>
  JSON.stringify([
    p.text,
    p.attachments.filter((a) => a.kind === 'file').map((a) => a.path),
    p.attachments.filter((a) => a.kind === 'image').length + p.pictures.length + unattached,
  ]);

const push = (key: string, entry: Entry) => {
  const list = sent.get(key) ?? [];
  const last = list.at(-1);
  if (!last || exactKey(last.prompt) !== exactKey(entry.prompt)) list.push(entry);
  sent.set(key, list.slice(-HISTORY_MAX));
};

/** Remembers a prompt sent from the composer of `chatId` (null for a new chat) with its pictures and files, for its history and the new-chat one. */
export function recordPrompt(chatId: string | null, text: string, attachments: readonly Attachment[] = []): void {
  // typed `@<absolute path>` lines at its end read as files, as its transcript gives them back
  const { text: value, files, unattached } = trailingFiles(text.trim());
  // a picture's preview is read again when it is recalled: a history holds no image bytes
  const kept = [...attachments.filter((a) => RECALLED.has(a.kind) && a.path).map(({ previewUrl: _, ...a }) => a), ...files];
  if (!value && !kept.length) return;
  const entry: Entry = { prompt: { text: value, attachments: kept, pictures: [] }, unattached };
  if (chatId) push(chatId, entry);
  push(RECENT, entry);
}

/**
 * The prompts ↑ steps back through, oldest first: the chat's transcript, then what was sent here since its last prompt
 * that the transcript does not show yet (a queued message, a `!` command still running). Identical repeats in a row show once.
 */
export function promptHistory(chatId: string | null, turns: readonly TurnState[] | undefined): HistoryPrompt[] {
  const shown = chatId ? transcriptEntries(turns) : [];
  const shownKeys = shown.map(reconcileKey);
  const mine = sent.get(chatId ?? RECENT) ?? [];
  // match what this window sent against the transcript in order so only prompts after the last shown one remain
  let cursor = 0;
  let after = 0;
  for (let i = 0; i < mine.length; i++) {
    const hit = shownKeys.indexOf(reconcileKey(mine[i]), cursor);
    if (hit >= 0) {
      cursor = hit + 1;
      after = i + 1;
    }
  }
  const all = [...shown.map((e) => e.prompt), ...mine.slice(after).map((e) => e.prompt)];
  return all.filter((p, i) => i === 0 || exactKey(p) !== exactKey(all[i - 1])).slice(-HISTORY_MAX);
}

/** Forgets every sent prompt (tests). */
export function resetPromptHistory(): void {
  sent.clear();
}
