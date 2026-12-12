// The files the iOS share extension and the app trade through the App Group: what a shared item holds, the recent-chat list the share sheet offers, and the limits both sides keep. Everything read here is treated as untrusted.
import { sha256 } from '@noble/hashes/sha256';
import { toHex, utf8 } from '../../../shared/remote/envelope.mjs';
import { MAX_FILE_BYTES, MAX_TEXT } from '../../../shared/remote/schema.mjs';
import { MAX_FILES } from '../remote/useAttachments';

/** A shared item's folder name and send id. */
const ID = /^[A-Za-z0-9-]{8,64}$/;
/** A file's name inside its item folder, as the extension numbers them. */
const STORED = /^f\d$/;
const MIME = /^[\w.+-]{1,100}\/[\w.+-]{1,100}$/;
const MAX_NAME = 200;
const MAX_CHAT = 300;
/** How many recent chats the share sheet offers, and how long a title it keeps. */
export const MAX_TARGETS = 20;
export const MAX_TITLE = 120;

export type SharedFile = { file: string; name: string; mime: string; size: number };
export type SharedItem = {
  id: string;
  /** Unix seconds, when the person pressed Send in the share sheet. */
  at: number;
  /** ownerKey of the account the share sheet was showing: another account never sends it. */
  owner: string;
  /** Both absent: the person picked New chat. */
  pairId?: string;
  chatId?: string;
  text: string;
  files: SharedFile[];
};

export type ShareTargetChat = { pairId: string; chatId: string; title: string; at: number };
export type ShareTargets = { owner: string; computers: { pairId: string; name: string }[]; chats: ShareTargetChat[] };

/** Which account wrote a file in the App Group, without putting the account's id there. */
export const ownerKey = (userId: string) => toHex(sha256(utf8(`mopilot-share-owner\n${userId}`))).slice(0, 32);

const record = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const bounded = (v: unknown, max: number) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);
const count = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);

function parseFile(raw: unknown): SharedFile | null {
  const f = record(raw);
  const stored = typeof f?.file === 'string' && STORED.test(f.file) ? f.file : null;
  const name = bounded(f?.name, MAX_NAME);
  const size = count(f?.size);
  if (!f || !stored || !name || /[/\\]/.test(name) || !size || size > MAX_FILE_BYTES) return null;
  return { file: stored, name, mime: typeof f.mime === 'string' && MIME.test(f.mime) ? f.mime : 'application/octet-stream', size };
}

const json = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

/** An item.json, or null when it is not one this app can send whole: a part that cannot be read never sends a thinner message. */
export function parseItem(raw: string, folder: string): SharedItem | null {
  const v = record(json(raw));
  if (!v || v.v !== 1 || v.id !== folder || !ID.test(folder)) return null;
  const at = count(v.at);
  const owner = bounded(v.owner, 64);
  if (at === null || !owner || typeof v.text !== 'string' || v.text.length > MAX_TEXT || !Array.isArray(v.files)) return null;
  if (v.files.length > MAX_FILES) return null;
  const files = v.files.map(parseFile);
  if (files.some((f) => !f) || new Set(files.map((f) => f!.file)).size !== files.length) return null;
  if (!v.text.trim() && !files.length) return null;
  const named = v.pairId !== undefined || v.chatId !== undefined;
  const pairId = bounded(v.pairId, 128);
  const chatId = bounded(v.chatId, MAX_CHAT);
  if (named && (!pairId || !chatId)) return null;
  return { id: folder, at, owner, ...(named ? { pairId: pairId!, chatId: chatId! } : {}), text: v.text, files: files as SharedFile[] };
}

export function parseTargets(raw: string): ShareTargets | null {
  const v = record(json(raw));
  if (!v || v.v !== 1 || !bounded(v.owner, 64) || !Array.isArray(v.computers) || !Array.isArray(v.chats)) return null;
  const computers = v.computers.flatMap((item) => {
    const c = record(item);
    const pairId = bounded(c?.pairId, 128);
    return pairId && typeof c!.name === 'string' ? [{ pairId, name: c!.name }] : [];
  });
  const chats = v.chats.flatMap((item) => {
    const c = record(item);
    const pairId = bounded(c?.pairId, 128);
    const chatId = bounded(c?.chatId, MAX_CHAT);
    const title = bounded(c?.title, MAX_TITLE);
    return pairId && chatId && title ? [{ pairId, chatId, title, at: count(c!.at) ?? 0 }] : [];
  });
  return { owner: v.owner as string, computers, chats };
}

/**
 * The share sheet's list after one computer was read: that computer's chats are replaced, the others stay, computers no longer paired
 * and another account's list go. Newest first, at most MAX_TARGETS.
 */
export function mergeTargets(
  old: ShareTargets | null,
  read: { owner: string; pairId: string; chats: { id: string; title?: unknown; at?: unknown }[] },
  computers: { pairId: string; name: string }[],
): ShareTargets {
  const paired = new Set(computers.map((c) => c.pairId));
  const kept = old && old.owner === read.owner ? old.chats.filter((c) => c.pairId !== read.pairId && paired.has(c.pairId)) : [];
  const fresh = read.chats.slice(0, MAX_TARGETS).flatMap((chat) => {
    // never cut through a surrogate pair: half of one makes the whole list unreadable to the extension
    const title =
      typeof chat.title === 'string'
        ? chat.title
            .trim()
            .slice(0, MAX_TITLE)
            .replace(/[\ud800-\udbff]$/, '')
        : '';
    const at = typeof chat.at === 'number' && Number.isFinite(chat.at) && chat.at > 0 ? Math.floor(chat.at) : 0;
    return chat.id.length <= MAX_CHAT && title ? [{ pairId: read.pairId, chatId: chat.id, title, at }] : [];
  });
  return { owner: read.owner, computers, chats: [...fresh, ...kept].sort((a, b) => b.at - a.at).slice(0, MAX_TARGETS) };
}

/** The list without computers no longer paired; null when it names none that went. */
export function withoutRemoved(targets: ShareTargets, paired: string[]): ShareTargets | null {
  const kept = new Set(paired);
  const computers = targets.computers.filter((c) => kept.has(c.pairId));
  const chats = targets.chats.filter((c) => kept.has(c.pairId));
  return computers.length === targets.computers.length && chats.length === targets.chats.length ? null : { ...targets, computers, chats };
}

export const targetsText = (targets: ShareTargets) => JSON.stringify({ v: 1, ...targets });
