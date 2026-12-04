// What one bot asked of another that waits for the owner: a bot that asks before acting cannot drive one that runs without asking until the owner allows it, on the card in the asked bot's chat.
import { navigate } from '../../store/panes';
import type { MollyHeld } from '../../../shared/model/molly';
import { Card } from './parts';
import s from './bots.module.css';

export function HeldRequests({ held }: { held?: MollyHeld[] }) {
  if (!held?.length) return null;
  return (
    <Card title="Waiting for your approval">
      {held.map((h) => (
        <div key={h.id} className={s.actions}>
          <span className={s.meta}>
            {h.from} asks{h.to ? ` ${h.to}` : ''}
          </span>
          <button
            type="button"
            className={s.button}
            onClick={() => navigate({ name: 'bots', botId: h.botId, tab: 'chats', chatId: h.chatId })}
          >
            Review
          </button>
        </div>
      ))}
    </Card>
  );
}
