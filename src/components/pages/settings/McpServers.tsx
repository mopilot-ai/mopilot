// Settings › Connectors › MCP servers: the one list of MCP servers for this Mac. Every agent gets the servers here through the gateway; the per-agent pages keep each agent's own.
import { useState } from 'react';
import { Group } from './Controls';
import { McpServerAdd } from './McpServerAdd';
import { McpServerImport } from './McpServerImport';
import { McpServerRow } from './McpServerRow';
import { useMcpServers } from '../../../lib/mcpServers';

export function McpServers() {
  const { servers, locked, error, loaded, reload } = useMcpServers();
  const [panel, setPanel] = useState<'add' | 'import' | null>(null);
  const close = () => setPanel(null);
  const empty = loaded && !locked && !error && servers.length === 0;
  const buttons = (
    <span className="mcp-head-actions">
      <button className="btn sm" onClick={() => setPanel(panel === 'import' ? null : 'import')}>
        Import
      </button>
      <button className="btn primary sm" onClick={() => setPanel(panel === 'add' ? null : 'add')}>
        Add
      </button>
    </span>
  );
  return (
    <Group
      title="MCP servers"
      desc="Shared by every agent."
      // the empty state offers both once; the header does when there is a list
      action={empty && panel === null ? undefined : buttons}
    >
      {panel === 'add' && <McpServerAdd onClose={close} />}
      {panel === 'import' && <McpServerImport onClose={close} />}
      {locked && (
        <div className="mcp-empty" role="alert">
          {locked}
        </div>
      )}
      {error && (
        <div className="mcp-empty" role="alert">
          {error}
          <button className="btn sm" onClick={reload}>
            Try again
          </button>
        </div>
      )}
      {empty && panel === null && (
        <div className="mcp-empty">
          <span>No servers yet</span>
          {buttons}
        </div>
      )}
      {servers.map((s) => (
        <McpServerRow key={s.key} server={s} />
      ))}
    </Group>
  );
}
