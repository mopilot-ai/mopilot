// One bot's Memory: SOUL.md (who it is), the facts in MEMORY.md with Forget on each, and the History that Undo puts a forgotten line back from.
import { useState } from 'react';
import { native } from '../../lib/native';
import type { MollyBot } from '../../../shared/model/molly';
import { mollyCall } from './useMolly';
import { Card, when } from './parts';
import s from './bots.module.css';

export function BotMemory({ bot }: { bot: MollyBot }) {
  const [soul, setSoul] = useState(bot.soul);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const saveSoul = async () => {
    setBusy(true);
    try {
      await mollyCall(() => native.molly.soulUpdate(bot.id, soul), 'Could not save SOUL.md');
      setSaved(true);
    } finally {
      setBusy(false);
    }
  };
  const forget = (fact: string) => mollyCall(() => native.molly.memoryForget(bot.id, fact), 'Could not forget that line');
  const undo = (id: number) => mollyCall(() => native.molly.memoryUndo(bot.id, id), 'Could not undo that');
  return (
    <div className={s.column}>
      <Card
        title="SOUL.md"
        meta={
          <>
            Who {bot.name} is. It writes this itself; you can change it here. {saved ? 'Saved.' : ''}
          </>
        }
      >
        <textarea className={s.textarea} aria-label="SOUL.md" value={soul} onChange={(e) => (setSoul(e.target.value), setSaved(false))} />
        <div className={s.actions}>
          <button
            type="button"
            className={`${s.button} ${s.primary}`}
            disabled={busy || !soul.trim() || soul === bot.soul}
            onClick={() => void saveSoul()}
          >
            Save SOUL.md
          </button>
        </div>
      </Card>
      <Card title="MEMORY.md" meta={`${bot.memoryLines} lines loaded${bot.memoryOmitted ? `, ${bot.memoryOmitted} more on disk` : ''}`}>
        {bot.memoryFacts.length === 0 ? (
          <p className={s.empty}>Nothing remembered yet.</p>
        ) : (
          <ul className={s.events}>
            {bot.memoryFacts.map((fact) => (
              <li key={`${fact.line}:${fact.text}`} className={`${s.row} ${s.event}`}>
                <span className={s.grow}>
                  {fact.date ? <span className={s.meta}>{fact.date} · </span> : null}
                  {fact.text}
                  {fact.source ? <span className={s.meta}> · from {fact.source}</span> : null}
                </span>
                <button type="button" className={s.button} onClick={() => void forget(fact.text)} aria-label={`Forget: ${fact.text}`}>
                  Forget
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="History" meta="What changed in memory, with Undo">
        {bot.memoryHistory.length === 0 ? (
          <p className={s.empty}>No memory changes yet.</p>
        ) : (
          <ul className={s.events}>
            {bot.memoryHistory.map((entry) => (
              <li key={entry.id} className={s.event}>
                <span className={s.meta}>
                  {entry.action} · {when(entry.at)}
                  {entry.undoneAt ? ' · undone' : ''}
                </span>
                <p className={s.pre}>{entry.fact}</p>
                {(entry.action === 'forget' || entry.action === 'tidy') && !entry.undoneAt ? (
                  <button type="button" className={s.button} onClick={() => void undo(entry.id)}>
                    Undo
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
