// MoPilot's own Remote Control in the window: Mobile Remote's relay is the link that reaches a basic (ACP) chat from the user's
// phone. The relay serves every chat of a paired phone, so this is the computer's switch, read from main while an ACP chat shows
// it (src/session/useRemoteControlRow.ts); turning it on is the same opt-in as Settings → Connections → Mobile Remote.
import { create } from 'zustand';
import { native } from '../../lib/native';
import type { RemoteSettingsState } from '../../lib/native/remoteSettings';
import { errorText, noteIgnored } from '../../lib/ignored';
import { useEffectOn } from '../../lib/effects';
import { visiblePoll } from '../../lib/visiblePoll';
import { toast } from '../../store/core';

/** How often the switch is read again while an ACP chat shows it: main keeps the relay's state current. */
const POLL_MS = 5000;

const useView = create<{ view: RemoteSettingsState | null }>(() => ({ view: null }));
let presses = 0;
let reads = 0;

async function read() {
  // an answer that began before a press, or before a newer read, is older than what the screen shows
  const press = presses;
  const mine = ++reads;
  try {
    const view = await native.remoteSettings.state();
    if (press === presses && mine === reads) useView.setState({ view });
  } catch (error) {
    noteIgnored("read MoPilot's Remote Control state", error);
  }
}

/** Turn Mobile Remote on or off; a failure is said in a toast, never silent. */
export async function setRelayRemoteControl(on: boolean) {
  presses++;
  try {
    await native.remoteSettings.setEnabled(on);
    useView.setState({ view: await native.remoteSettings.state() });
  } catch (error) {
    toast(`Couldn't ${on ? 'turn on' : 'turn off'} Remote Control: ${errorText(error)}`, 'error');
  }
}

/** The relay's state while `active` (an ACP chat shows it); null before the first read. */
export function useRelayRemoteControl(active: boolean): RemoteSettingsState | null {
  const view = useView((s) => s.view);
  useEffectOn([active], () => {
    if (!active) return undefined;
    void read();
    return visiblePoll('relay-remote-control', POLL_MS, () => void read());
  });
  return view;
}
