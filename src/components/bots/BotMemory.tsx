// One bot's Memory: SOUL.md (who it is), the facts in MEMORY.md with Forget on each, and the History that Undo puts a forgotten line back from.
import { useEffect, useState } from 'react';
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import type { MollyBot } from '../../../shared/model/molly';
import { mollyCall, refreshMolly } from './useMolly';
import { Card, when } from './parts';
import s from './bots.module.css';

/** What each kind of memory change is called. */
const ACTION: Record<string, string> = {
  remember: 'Remembered',
  forget: 'Forgot',
  tidy: 'Tidied',
  putback: 'Put back',
  restore: 'Restored',
};

export function BotMemory({ bot }: { bot: MollyBot }) {
  const [soul, setSoul] = useState(bot.soul);
  // the saved words the box was last filled with: a box the user has not changed follows what the bot writes
  const [base, setBase] = useState(bot.soul);
  // the words last sent to be saved, and whether main took them
  const [sent, setSent] = useState<string | null>(null);
  const [stored, setStored] = useState(false);
  // the bot rewrote the file under an edit: the draft stays, and the box says so
  const [changed, setChanged] = useState(false);
  // main saves the words trimmed with a newline after them, so spaces at either end are not an edit
  if (base !== bot.soul) {
    if (soul.trim() === base.trim()) setSoul(bot.soul);
    else setChanged(bot.soul.trim() !== sent);
    setBase(bot.soul);
  }
  const saved = stored && soul.trim() === sent;
  const stale = changed && soul.trim() !== bot.soul.trim();
  const [busy, setBusy] = useState(false);
  // the bot may have edited its files since the page last read them: read fresh when the tab opens
  useEffect(() => void refreshMolly(), []);
  const saveSoul = async () => {
    setBusy(true);
    setSent(soul.trim());
    setStored(false);
    try {
      await mollyCall(() => native.molly.soulUpdate(bot.id, soul), 'Could not save SOUL.md');
      setStored(true);
      setChanged(false);
    } catch {
      // mollyCall showed why; what was typed stays in the box
    } finally {
      setBusy(false);
    }
  };
  const forget = (fact: string) =>
    mollyCall(() => native.molly.memoryForget(bot.id, fact), 'Could not forget that line').catch(ignoring('forget a memory line'));
  const undo = (id: number) =>
    mollyCall(() => native.molly.memoryUndo(bot.id, id), 'Could not undo that').catch(ignoring('undo a memory change'));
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
        <textarea className={s.textarea} aria-label="SOUL.md" value={soul} onChange={(e) => setSoul(e.target.value)} />
        {stale ? (
          <p className={s.empty} role="status">
            It changed this since you started editing.
          </p>
        ) : null}
        <div className={s.actions}>
          {stale ? (
            <button type="button" className={s.button} onClick={() => (setSoul(bot.soul), setChanged(false))}>
              Load the new text
            </button>
          ) : null}
          <button
            type="button"
            className={`${s.button} ${s.primary}`}
            disabled={busy || !soul.trim() || soul.trim() === bot.soul.trim()}
            onClick={() => void saveSoul()}
          >
            Save SOUL.md
          </button>
        </div>
      </Card>
      <Card
        title="MEMORY.md"
        meta={`${bot.memoryLines} ${bot.memoryLines === 1 ? 'line' : 'lines'} loaded${bot.memoryOmitted ? `, ${bot.memoryOmitted} more on disk` : ''}`}
      >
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
                  {ACTION[entry.action] ?? 'Changed'} · {when(entry.at)}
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
