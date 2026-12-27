// Settings → Connectors → Apps: the code hosts MoPilot reaches with the user's own token instead of a CLI (Bitbucket, and any other host kind main offers), kept encrypted in main (electron/platform/codeHost/connections.cjs).

import { useEffect, useState } from 'react';
import { Row } from './Controls';
import { ConnectButton, DisconnectButton, UnreadRow, type ConnectSpec } from './ConnectDialog';
import { native } from '../../../lib/native';
import type { CodeHostAccount, CodeHostKind } from '../../../lib/native/codeHosts';
import { errorText } from '../../../lib/ignored';
import { toast } from '../../../store/core';
import { typedHost } from '../../../../shared/typedAddress.mjs';

const specOf = (kind: CodeHostKind): ConnectSpec => ({
  name: kind.name,
  fields: () => [
    ...(kind.host ? [{ key: 'host', ...kind.host }] : []),
    ...(kind.user ? [{ key: 'user', ...kind.user }] : []),
    { key: 'token', secret: true, ...kind.token },
  ],
  help: kind.help,
  link: (v) => {
    if (!kind.link.includes('{host}')) return kind.link;
    const host = typedHost(v.host ?? '');
    return host ? kind.link.replace('{host}', host) : null;
  },
  connect: (value) =>
    native.codeHosts.connect({
      provider: kind.provider,
      host: value('host'),
      user: value('user'),
      token: value('token'),
    }),
});

const failed = (e: unknown) => toast(`Couldn't read the code-host connections: ${errorText(e)}`, 'error');

export function CodeHostConnections() {
  const [kinds, setKinds] = useState<CodeHostKind[] | null>(null);
  const [accounts, setAccounts] = useState<CodeHostAccount[]>([]);
  // why the first read failed: a row stays, with the read offered again
  const [unread, setUnread] = useState('');
  const [attempt, setAttempt] = useState(0);
  const refresh = () => void native.codeHosts.list().then(setAccounts, failed);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Try again reads once more
  useEffect(() => {
    let live = true;
    setUnread('');
    Promise.all([native.codeHosts.kinds(), native.codeHosts.list()]).then(
      ([k, a]) => {
        if (!live) return;
        setKinds(k);
        setAccounts(a);
      },
      (e) => live && setUnread(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  if (unread) return <UnreadRow title="Code hosts" error={unread} onRetry={() => setAttempt((n) => n + 1)} />;
  if (!kinds) return null;
  const disconnect = async (a: CodeHostAccount) => {
    try {
      await native.codeHosts.disconnect(a.key);
      refresh();
    } catch (e) {
      toast(`Couldn't disconnect ${a.key}: ${errorText(e)}`, 'error');
    }
  };
  return (
    <>
      {kinds.map((kind) => {
        const mine = accounts.filter((a) => a.provider === kind.provider);
        return [
          ...mine.map((a) => (
            <Row key={a.key} title={kind.name} desc={[a.name, a.key].filter(Boolean).join(' · ')}>
              <DisconnectButton name={kind.host ? `${kind.name} (${a.key})` : kind.name} onDisconnect={() => void disconnect(a)} />
            </Row>
          )),
          // a host kind with one fixed host is connected once; one with many hosts can add another
          (kind.host || !mine.length) && (
            <Row key={kind.provider} title={kind.name} desc="Pull requests and issues.">
              <ConnectButton spec={specOf(kind)} onConnected={refresh} />
            </Row>
          ),
        ];
      })}
    </>
  );
}
