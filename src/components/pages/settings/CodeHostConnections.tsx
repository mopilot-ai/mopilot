// Settings → Connectors → Code hosts: the user's own tokens for the code hosts MoPilot reaches without a CLI (Bitbucket, and any other host kind main offers), kept encrypted in main (electron/platform/codeHost/connections.cjs) and shown only as their last four characters.

import { useEffect, useState } from 'react';
import { Group, Row } from './Controls';
import { native } from '../../../lib/native';
import type { CodeHostAccount, CodeHostKind } from '../../../lib/native/codeHosts';
import { errorText } from '../../../lib/ignored';
import { isEnter } from '../../../lib/focus';
import { toast } from '../../../store/core';

function Connect({ kind, onConnected }: { kind: CodeHostKind; onConnected: () => void }) {
  const [host, setHost] = useState('');
  const [user, setUser] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = !!token.trim() && (!kind.host || !!host.trim()) && (!kind.user || kind.user.optional || !!user.trim());
  const connect = async () => {
    if (busy || !ready) return;
    setBusy(true);
    try {
      const r = await native.codeHosts.connect({ provider: kind.provider, host: host.trim(), user: user.trim(), token: token.trim() });
      if (!r.ok) return void toast(r.error, 'error');
      setToken('');
      onConnected();
      toast(r.name ? `Connected to ${kind.name} as ${r.name}` : `Connected to ${kind.name}`, 'success');
    } catch (e) {
      toast(`Couldn't connect ${kind.name}: ${errorText(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };
  const field = (
    f: { label: string; placeholder?: string; optional?: boolean },
    value: string,
    set: (v: string) => void,
    secret = false,
  ) => (
    <input
      className="text-input slim"
      type={secret ? 'password' : 'text'}
      placeholder={f.placeholder ?? (f.optional ? `${f.label} (optional)` : f.label)}
      aria-label={f.label}
      autoComplete="off"
      value={value}
      onChange={(e) => set(e.target.value)}
      onKeyDown={(e) => isEnter(e) && connect()}
    />
  );
  return (
    <Row title={kind.name} desc={`${kind.help} It is kept encrypted on this computer.`}>
      {kind.host && field(kind.host, host, setHost)}
      {kind.user && field(kind.user, user, setUser)}
      {field(kind.token, token, setToken, true)}
      <button className="btn primary sm" disabled={busy || !ready} onClick={connect}>
        Connect
      </button>
    </Row>
  );
}

export function CodeHostConnections() {
  const [kinds, setKinds] = useState<CodeHostKind[] | null>(null);
  const [accounts, setAccounts] = useState<CodeHostAccount[]>([]);
  const refresh = () =>
    native.codeHosts.list().then(setAccounts, (e) => toast(`Couldn't read the code-host connections: ${errorText(e)}`, 'error'));
  useEffect(() => {
    let live = true;
    Promise.all([native.codeHosts.kinds(), native.codeHosts.list()]).then(
      ([k, a]) => {
        if (!live) return;
        setKinds(k);
        setAccounts(a);
      },
      (e) => live && toast(`Couldn't read the code-host connections: ${errorText(e)}`, 'error'),
    );
    return () => {
      live = false;
    };
  }, []);
  if (!kinds?.length) return null;
  const disconnect = async (a: CodeHostAccount) => {
    try {
      await native.codeHosts.disconnect(a.key);
      await refresh();
    } catch (e) {
      toast(`Couldn't disconnect ${a.key}: ${errorText(e)}`, 'error');
    }
  };
  const nameOf = (provider: string) => kinds.find((k) => k.provider === provider)?.name ?? provider;
  return (
    <Group title="Code hosts">
      {accounts.map((a) => (
        <Row
          key={a.key}
          title={`${nameOf(a.provider)} · ${a.key}`}
          desc={`Connected${a.name ? ` as ${a.name}` : ''} with the token ending in ${a.last4}. Pull requests and issues there work like GitHub's.`}
        >
          <button className="btn sm" onClick={() => disconnect(a)}>
            Disconnect
          </button>
        </Row>
      ))}
      {kinds
        // a host kind with one fixed host is connected once; one with many hosts can add another
        .filter((k) => k.host || !accounts.some((a) => a.provider === k.provider))
        .map((k) => (
          <Connect key={k.provider} kind={k} onConnected={() => void refresh()} />
        ))}
    </Group>
  );
}
