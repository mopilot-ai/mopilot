// Settings → Connectors → Apps → Linear: the user's own Linear personal API key, kept encrypted in main (electron/platform/linearSource.cjs), so a chat can start from a Linear issue.

import { useEffect, useState } from 'react';
import { Row } from './Controls';
import { ConnectButton, DisconnectButton, UnreadRow, type ConnectSpec } from './ConnectDialog';
import { native } from '../../../lib/native';
import { errorText } from '../../../lib/ignored';
import { toast } from '../../../store/core';

const LINEAR: ConnectSpec = {
  name: 'Linear',
  fields: () => [
    {
      key: 'key',
      label: 'Personal API key',
      placeholder: 'lin_api_…',
      secret: true,
    },
  ],
  link: () => 'https://linear.app/settings/account/security',
  connect: (value) => native.linear.connect(value('key')),
};

const failed = (e: unknown) => toast(`Couldn't read the Linear connection: ${errorText(e)}`, 'error');

export function LinearConnection() {
  const [status, setStatus] = useState<{
    connected: boolean;
    name?: string | null;
  } | null>(null);
  // why the first read failed: the row stays, with the read offered again
  const [unread, setUnread] = useState('');
  const [attempt, setAttempt] = useState(0);
  const refresh = () => void native.linear.status().then(setStatus, failed);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Try again reads once more
  useEffect(() => {
    let live = true;
    setUnread('');
    native.linear.status().then(
      (s) => live && setStatus(s),
      (e) => live && setUnread(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  if (unread) return <UnreadRow title="Linear" error={unread} onRetry={() => setAttempt((n) => n + 1)} />;
  if (!status) return null;
  const disconnect = async () => {
    try {
      await native.linear.disconnect();
      refresh();
    } catch (e) {
      toast(`Couldn't disconnect Linear: ${errorText(e)}`, 'error');
    }
  };
  const how = 'Type ENG-12 in a new chat’s branch search.';
  return (
    <Row title="Linear" desc={status.connected ? [status.name, how].filter(Boolean).join(' · ') : 'Start a chat from an issue.'}>
      {status.connected ? (
        <DisconnectButton name="Linear" onDisconnect={() => void disconnect()} />
      ) : (
        <ConnectButton spec={LINEAR} onConnected={refresh} />
      )}
    </Row>
  );
}
