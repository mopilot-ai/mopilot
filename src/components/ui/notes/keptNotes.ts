// Unfinished notes on pictures, held so that a row that scrolls away or a chat switch does not lose them.
import type { History } from '../../../lib/history';
import { clock, type Note } from '../../../lib/pictureNotes';

/** By chat, video (a frame's), time and the picture itself: another file or a new recording starts empty. */
export const keptNotes = new Map<string, History<Note[]>>();

/**
 * The frame with unfinished notes by chat, video and the second the player shows: a person can seek back to that second,
 * never to the exact time. `url` is its picture, so a new recording is told apart.
 */
export const keptFrames = new Map<string, { at: number; url: string }>();

export const frameSlot = (chatId: string | null, video: string, at: number) => `${chatId}\n${video}\n${clock(at)}`;
