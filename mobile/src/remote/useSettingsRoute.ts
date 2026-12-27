// Whether Settings is open and on which page (#4593, #4603): the drawer opens it on a computer's page or Usage, a new chat started while the Mac is away on that machine's New chat, the list otherwise.
import { useCallback, useState } from 'react';

/** The pages Settings opens on besides its list: a Host's page, its New chat, a paired computer's page, its checks and its connection log, Usage. */
export type SettingsStart =
  | `machine:${string}`
  | `newchat:${string}`
  | `computer:${string}`
  | `troubleshoot:${string}`
  | `log:${string}`
  | 'usage';

export function useSettingsRoute() {
  const [settings, setSettings] = useState(false);
  const [settingsPage, setSettingsPage] = useState<SettingsStart | undefined>(undefined);
  const closeSettings = useCallback(() => {
    setSettings(false);
    setSettingsPage(undefined);
  }, []);
  const openMachine = useCallback((id: string) => {
    setSettingsPage(`machine:${id}`);
    setSettings(true);
  }, []);
  const openPage = useCallback((start: SettingsStart) => {
    setSettingsPage(start);
    setSettings(true);
  }, []);
  const openNewChat = useCallback((id: string) => {
    setSettingsPage(`newchat:${id}`);
    setSettings(true);
  }, []);
  return { settings, setSettings, settingsPage, closeSettings, openMachine, openNewChat, openPage };
}

/** MoMo's Computers section leaves MoMo for a machine's page or the pairing flow: MoMo closes (`setMomo(null)`) as they open. */
export const momoComputers = (
  setMomo: (open: null) => void,
  openMachine: (machineId: string) => void,
  setPairing: (on: boolean) => void,
) => ({
  open: (machineId: string) => {
    setMomo(null);
    openMachine(machineId);
  },
  pair: () => {
    setMomo(null);
    setPairing(true);
  },
});
