// Settings → Connectors: the Apps group (GitHub, Linear, Jira and the token code hosts, one row each). GitHub is off until the user turns it on here; turning on is the only thing that downloads or writes outside the app's own folders.

import { useEffect, useState } from 'react';
import { Group, Row, Toggle } from './Controls';
import { LinearConnection } from './LinearConnection';
import { JiraConnection } from './JiraConnection';
import { CodeHostConnections } from './CodeHostConnections';
import { UnreadRow } from './ConnectDialog';
import { native } from '../../../lib/native';
import { toast } from '../../../store/core';
import type { BuiltinConnector } from '../../../lib/native/contracts/builtinConnectors';

const failure = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One group: a row for each service every agent can use. */
export function Apps() {
  return (
    <Group title="Apps" desc="Every agent can use these.">
      <BuiltinConnectors />
      <LinearConnection />
      <JiraConnection />
      <CodeHostConnections />
    </Group>
  );
}

/** Built-in connectors, one switch each: on installs it for Codex, Claude Code and the other harnesses. */
export function BuiltinConnectors() {
  const [list, setList] = useState<BuiltinConnector[]>([]);
  // why the list could not be read: a row stays, with the read offered again
  const [unread, setUnread] = useState('');
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Try again reads once more
  useEffect(() => {
    let live = true;
    setUnread('');
    native.plugins.builtin.list().then(
      (l) => live && setList(l),
      (e) => live && setUnread(failure(e)),
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  if (unread) return <UnreadRow title="GitHub" error={unread} onRetry={() => setAttempt((n) => n + 1)} />;
  return (
    <>
      {list.map((c) => (
        <Row key={c.id} title={c.title} desc={c.state === 'unavailable' ? c.why : c.description}>
          <Toggle
            on={c.state === 'on'}
            disabled={c.state === 'unavailable'}
            label={c.title}
            onChange={async (on) => {
              try {
                setList(await native.plugins.builtin.set(c.id, on));
              } catch (e) {
                toast(failure(e), 'error');
              }
            }}
          />
        </Row>
      ))}
    </>
  );
}
