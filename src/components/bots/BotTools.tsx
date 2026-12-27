// A bot's tools in its Settings, as MoPilot's own Settings rows: which of the MCP gateway's servers its chats may use (none by default; the gateway still asks before each tool that may change something), the folders its owner named to it, and the "whenever this happens on GitHub or Linear" automations it keeps, each with Remove.
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import { abbreviateHome } from '../../lib/paths';
import type { MollyBot } from '../../../shared/model/molly';
import { Group, Row, Toggle } from '../pages/settings/Controls';
import { mollyCall, useMollyState } from './useMolly';

const save = (bot: MollyBot, patch: Parameters<typeof native.molly.settings>[1], failed: string) =>
  // a failure was shown as a toast by mollyCall; the switch shows what the bot has again
  mollyCall(() => native.molly.settings(bot.id, patch), failed).catch(ignoring(failed));

export function BotTools({ bot, automations = false }: { bot: MollyBot; automations?: boolean }) {
  const { state } = useMollyState();
  const servers = (state?.ok && state.toolServers) || [];
  const chosen = bot.settings.tools;
  const events = bot.settings.events.filter((e) => e.source !== 'webhook');
  const folders = bot.settings.folders ?? [];
  return (
    <>
      <Group title="Tools">
        {servers.length === 0 ? <Row title="No servers yet" desc="Add them under Connectors." /> : null}
        {servers.map((server) => (
          <Row key={server.key} title={server.name} desc={server.status}>
            <Toggle
              on={chosen.includes(server.key)}
              label={server.name}
              onChange={(on) =>
                save(bot, { tools: on ? [...chosen, server.key] : chosen.filter((k) => k !== server.key) }, 'Could not change its tools')
              }
            />
          </Row>
        ))}
      </Group>
      {folders.length > 0 ? (
        <Group title="Folders you named">
          {folders.map((folder) => (
            <Row key={folder} title={abbreviateHome(folder)}>
              <button
                className="btn-pill"
                aria-label={`Remove ${abbreviateHome(folder)}`}
                onClick={() => void save(bot, { folders: folders.filter((f) => f !== folder) }, 'Could not remove it')}
              >
                Remove
              </button>
            </Row>
          ))}
        </Group>
      ) : null}
      {automations ? (
        <Group title="Event automations">
          {events.length === 0 ? <Row title="None yet." /> : null}
          {events.map((e) => (
            <Row key={e.id} title={`${e.source}: ${e.event}`} desc={e.prompt}>
              <button
                className="btn-pill"
                onClick={() => void save(bot, { events: bot.settings.events.filter((x) => x.id !== e.id) }, 'Could not remove it')}
              >
                Remove
              </button>
            </Row>
          ))}
        </Group>
      ) : null}
    </>
  );
}
