// Settings → Harnesses → Terminal agents: the user's own commands a terminal chat can run (any agent with no structured
// support), saved in prefs.terminalAgents. The presets MoPilot ships need no setup and are not listed here.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { useState } from 'react';
import { setPrefs, useStore } from '../../store/core';
import { newUserAgentId, userAgents } from '../../../shared/terminalAgents.mjs';
import { Group, Row } from '../pages/settings/Controls';

/** A user command as saved: a label and a command line, with a fresh id. */
export function addedAgent(label: string, command: string, hex = crypto.randomUUID().replace(/-/g, '')) {
  const l = label.trim();
  const c = command.trim();
  return l && c ? { id: newUserAgentId(hex), label: l, command: c } : null;
}

export function TerminalAgents() {
  const saved = useStore((s) => s.prefs.terminalAgents);
  const list = userAgents(saved);
  const [label, setLabel] = useState('');
  const [command, setCommand] = useState('');
  const added = addedAgent(label, command);
  return (
    <Group
      id="terminal-agents"
      title="Terminal agents"
      desc="Any coding agent you run in a terminal can be a chat. Its chat is its own terminal, in the chat's folder: no tool cards or approvals in MoPilot."
    >
      {list.map((a) => (
        <Row key={a.id} title={a.label} desc={a.command} mono>
          <button className="btn sm" onClick={() => setPrefs({ terminalAgents: list.filter((x) => x.id !== a.id) })}>
            Remove
          </button>
        </Row>
      ))}
      <div className="settings-pad terminal-agent-add">
        <input className="text-input" aria-label="Name" placeholder="Name" value={label} onChange={(e) => setLabel(e.target.value)} />
        <input
          className="text-input mono"
          aria-label="Command"
          placeholder="Command, as you would type it"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
        />
        <button
          className="btn primary sm"
          disabled={!added}
          // enabled only with a name and a command (added)
          onClick={() => {
            setPrefs({ terminalAgents: [...list, added!] });
            setLabel('');
            setCommand('');
          }}
        >
          Add
        </button>
      </div>
    </Group>
  );
}
