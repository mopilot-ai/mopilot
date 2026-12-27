// A bot's webhooks in its Settings (signed out of MoPilot, a Sign in button stands where Make would): make one with a name and what the bot does when it is called; its secret URL is shown this once (anyone with it can call the bot, so treat it like a password); each existing one can be removed, which turns its URL off.
import { useRef, useState } from 'react';
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import { isMoPilotKnown, useMoPilot } from '../../lib/mopilot';
import type { MollyBot } from '../../../shared/model/molly';
import { mollyCall } from './useMolly';
import { Card } from './parts';
import styles from './bots.module.css';

export function BotHooks({ bot }: { bot: MollyBot }) {
  const hooks = bot.settings.events.filter((e) => e.source === 'webhook');
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const account = useMoPilot();
  // the account service holds the URL, so nothing can be made signed out
  const signedOut = isMoPilotKnown() && account?.signedIn === false && !account.unavailable;
  // a sign-in the owner cancelled is no failure to report
  const cancelled = useRef(false);
  const signIn = () => {
    cancelled.current = false;
    void mollyCall(async () => {
      const out = await native.mopilot.signIn();
      if (!out.ok && out.error && !cancelled.current) throw new Error(out.error);
    }, 'Could not sign in').catch(ignoring('sign in to MoPilot'));
  };
  const cancel = () => {
    cancelled.current = true;
    void native.mopilot.cancelSignIn();
  };
  const make = async () => {
    setBusy(true);
    try {
      const made = await mollyCall(() => native.molly.hookCreate(bot.id, { name, prompt }), 'Could not make the webhook');
      setUrl(made.url);
      setName('');
      setPrompt('');
    } catch (error) {
      // mollyCall showed why
      ignoring('make a webhook')(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Webhooks" meta={`A URL that wakes ${bot.name} when called. Treat it like a password.`}>
      {url ? (
        <p className={styles.meta}>
          Copy it now; it is not shown again: <code>{url}</code>
        </p>
      ) : null}
      {hooks.map((hook) => (
        <div key={hook.id} className={styles.row}>
          <span className={styles.grow}>{hook.prompt}</span>
          <button
            type="button"
            className={styles.button}
            onClick={() =>
              void mollyCall(() => native.molly.hookRemove(bot.id, hook.event), 'Could not remove the webhook').catch(
                ignoring('remove a webhook'),
              )
            }
          >
            Remove
          </button>
        </div>
      ))}
      <div className={styles.field}>
        <label htmlFor="bot-hook-name">Name</label>
        <input id="bot-hook-name" className={styles.input} value={name} placeholder="Deploys" onChange={(e) => setName(e.target.value)} />
      </div>
      <div className={styles.field}>
        <label htmlFor="bot-hook-prompt">When it is called</label>
        <input
          id="bot-hook-prompt"
          className={styles.input}
          value={prompt}
          placeholder="Check the deploy and tell me if it failed"
          onChange={(e) => setPrompt(e.target.value)}
        />
      </div>
      <div className={styles.actions}>
        {signedOut ? (
          <>
            <span className={styles.meta}>{account.signingIn ? 'Finish in your browser…' : 'Sign in to MoPilot to use webhooks.'}</span>
            <button type="button" className={styles.button} onClick={account.signingIn ? cancel : signIn}>
              {account.signingIn ? 'Cancel' : 'Sign in'}
            </button>
          </>
        ) : (
          <button type="button" className={styles.button} disabled={busy || !prompt.trim()} onClick={() => void make()}>
            Make a webhook
          </button>
        )}
      </div>
    </Card>
  );
}
