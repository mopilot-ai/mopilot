// A bot's tools and event automations in its Settings: which of the MCP gateway's servers its chats may use (none by default; the gateway still asks before each tool that may change something), and the "whenever this happens on GitHub or Linear" automations it keeps, each with Remove.
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import type { MollyBot } from '../../../shared/model/molly';
import { mollyCall, useMollyState } from './useMolly';
import { Card } from './parts';
import styles from './bots.module.css';

const save = (bot: MollyBot, patch: Parameters<typeof native.molly.settings>[1], failed: string) =>
  // a failure was shown as a toast by mollyCall
  void mollyCall(() => native.molly.settings(bot.id, patch), failed).catch(ignoring(failed));

export function BotTools({ bot }: { bot: MollyBot }) {
  const { state } = useMollyState();
  const servers = (state?.ok && state.toolServers) || [];
  const chosen = bot.settings.tools;
  return (
    <>
      <Card
        title="Tools"
        meta="The MCP servers MoPilot runs for your chats that this bot's chats may use. A bot gets none until you choose."
      >
        {servers.length === 0 ? <p className={styles.empty}>No MCP servers yet.</p> : null}
        {servers.map((server) => (
          <label key={server.key} className={styles.field}>
            <input
              type="checkbox"
              checked={chosen.includes(server.key)}
              onChange={() =>
                save(
                  bot,
                  { tools: chosen.includes(server.key) ? chosen.filter((k) => k !== server.key) : [...chosen, server.key] },
                  'Could not change its tools',
                )
              }
            />{' '}
            {server.name} <span className={styles.meta}>{server.status}</span>
          </label>
        ))}
      </Card>
      <Card
        title="Event automations"
        meta={`What ${bot.name} does whenever something happens on GitHub or Linear. It makes these when you agree in chat.`}
      >
        {bot.settings.events.length === 0 ? <p className={styles.empty}>None yet.</p> : null}
        {/* webhooks are listed and removed in their own card */}
        {bot.settings.events
          .filter((e) => e.source !== 'webhook')
          .map((e) => (
            <div key={e.id} className={styles.row}>
              <span className={styles.grow}>
                <strong>
                  {e.source}: {e.event}
                </strong>{' '}
                · {e.prompt}
              </span>
              <button
                type="button"
                className={styles.button}
                onClick={() => save(bot, { events: bot.settings.events.filter((x) => x.id !== e.id) }, 'Could not remove it')}
              >
                Remove
              </button>
            </div>
          ))}
      </Card>
    </>
  );
}
