// One line on a bot's page when its agent cannot answer (signed out, out of usage, not installed, turned off), with the way on the app offers for it, so the owner sees it before a message fails. Claude Code and Codex from their account view; any other agent from what failed lately and what the app found.
import { navigate } from '../../store/panes';
import { limitNoteAction } from '../../store/chats';
import { HARNESS_LABEL, type HarnessId } from '../../harness/types';
import { signInHarness } from '../harnessPicker/badges';
import { useAccountView } from '../../session/harness/useAccountView';
import { parseKind } from '../../../shared/harnessKind.mjs';
import { nativeFamily } from '../../harness/nativeFamily';
import { harnessKindLabel } from '../../harness/defaultHarness';
import { useStore } from '../../store/core';
import type { BasicHarness } from '../../harness/types';
import type { MollyBot } from '../../../shared/model/molly';
import s from './bots.module.css';

function Line({ bot, h }: { bot: MollyBot; h: HarnessId }) {
  const view = useAccountView(h);
  const home = bot.chats.find((c) => c.role === 'home')?.chatId ?? null;
  const label = HARNESS_LABEL[h];
  if (view.phase === 'signed-out')
    return (
      <p className={s.agentLine}>
        <span>{label} is signed out.</span>
        <button type="button" className="btn-pill soft" onClick={() => signInHarness(h, home)}>
          Sign in
        </button>
      </p>
    );
  const settings = { label: 'Agent settings', run: () => navigate({ name: 'settings', section: h }) };
  if (view.phase === 'missing')
    return (
      <p className={s.agentLine}>
        <span>{label} is not installed.</span>
        <button type="button" className="btn-pill soft" onClick={() => settings.run()}>
          {settings.label}
        </button>
      </p>
    );
  if (view.active?.state === 'limited') {
    const way = home ? limitNoteAction(home) : settings;
    return (
      <p className={s.agentLine}>
        <span>{label} is out of usage.</span>
        <button type="button" className="btn-pill soft" onClick={() => way.run()}>
          {way.label}
        </button>
      </p>
    );
  }
  return null;
}

/** Why the app cannot run an agent that is not Claude Code or Codex; one that can run, or is still being checked, has no words. */
const CANNOT: Partial<Record<BasicHarness['state'], string>> = {
  signin: 'is signed out.',
  missing: 'is not installed.',
  off: 'is turned off.',
  unsupported: 'cannot run in MoPilot.',
};

/** Any other agent has no account view here: its line comes from what failed for the bot, then from what the app found, with the way to its own settings. */
function OtherLine({ bot }: { bot: MollyBot }) {
  const basic = parseKind(bot.harness)?.basic;
  // one the app does not list, once it has listed them, is not on this computer
  const state = useStore((st) => st.basicHarnesses.find((b) => b.id === basic)?.state ?? (st.basicListed ? 'missing' : null));
  const signedOut = bot.agentProblem === 'signed-out' || (!bot.agentProblem && state === 'signin');
  const why = signedOut ? CANNOT.signin : bot.agentProblem ? 'is out of usage.' : state && CANNOT[state];
  if (!why) return null;
  return (
    <p className={s.agentLine}>
      <span>
        {harnessKindLabel(bot.harness as never)} {why}
      </span>
      <button
        type="button"
        className="btn-pill soft"
        onClick={() => navigate({ name: 'settings', section: 'other-harnesses', ...(basic ? { tab: `harness:${basic}` } : {}) })}
      >
        {signedOut ? 'Sign in' : 'Agent settings'}
      </button>
    </p>
  );
}

export function BotAgentLine({ bot }: { bot: MollyBot }) {
  const family = nativeFamily(bot.harness);
  return family ? <Line bot={bot} h={family} /> : <OtherLine bot={bot} />;
}
