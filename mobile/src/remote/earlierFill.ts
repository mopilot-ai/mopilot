// How far ahead of the reader older rows are asked for, how politely, and when not.
import { AppState } from 'react-native';

/**
 * The older rows asked for before the reader needs them: one page of BACKFILL_PAGE whenever fewer than `ahead` rows are held above the rows mounted, `gap` ms after the chat
 * appeared. The ask is silent (it shows no row and no error) and polite: it waits while a turn streams, while the app is not in front, while a
 * finger is on the list, and after a failure for `retry` ms (doubling, up to `retryMax`), FILL_RETRIES times in a row at most. The values are
 * fields so that a test can run the same loop at a thousandth of the pace; `ahead` 0 asks for nothing.
 */
export const backfill = { ahead: 60, gap: 250, retry: 5000, retryMax: 60_000, save: 5000 };
export const BACKFILL_PAGE = 100;
export const FILL_RETRIES = 5;
/** A turn in one of these streams: the fill waits for its end. */
export const STREAMING = new Set(['running', 'inProgress']);
/** The app is away or on its way away (the switcher, a call): background work waits. */
export const inBackground = () => AppState.currentState === 'background' || AppState.currentState === 'inactive';
