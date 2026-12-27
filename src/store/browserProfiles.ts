// The window's mirror of the browser's named profiles: main owns them (browser:profiles) and says when they change.
import { useEffect, useState } from 'react';
import { installedNative } from '../lib/native';
import type { BrowserProfileResult, BrowserProfilesState } from '../lib/native/browser';
import { noteIgnored } from '../lib/ignored';
import { toast } from './core';

const EMPTY: BrowserProfilesState = { supported: false, profiles: [], uses: null };

/** The profiles, and with a chat what that chat uses. Empty until main answers, and in a build without them. */
export function useBrowserProfiles(chatId: string | null = null): BrowserProfilesState {
  const [state, setState] = useState(EMPTY);
  useEffect(() => {
    const api = installedNative()?.browser?.profiles;
    if (typeof api?.state !== 'function') return;
    let live = true;
    // the newest read wins: a slow earlier one never brings back what a change replaced
    let asked = 0;
    const read = () => {
      const turn = ++asked;
      api.state(chatId).then(
        (next) => live && turn === asked && next && setState(next),
        (error: unknown) => noteIgnored('read the browser profiles', error),
      );
    };
    read();
    const off = api.onChanged(read);
    return () => {
      live = false;
      off?.();
    };
  }, [chatId]);
  return state;
}

/** Runs a change and says why when it was refused; true when it was made. */
export async function profileChange(change: Promise<BrowserProfileResult>): Promise<boolean> {
  try {
    const answer = await change;
    if (answer.ok) return true;
    // main's own sentence ("A profile with that name already exists")
    const { message: refusal } = answer;
    toast(refusal, 'error');
    return false;
  } catch (error) {
    noteIgnored('change the browser profiles', error);
    toast('Couldn\u2019t change the profile. Please try again.', 'error');
    return false;
  }
}
