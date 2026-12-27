// The welcome page's basic-harness rows, each installed or signed in right in its row, the fold the missing ones wait
// behind, and the row parts every agent shares (Connected with its account, the row's action, the install).
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import { useEffect, useState } from 'react';
import { get as getState, toast } from '../../store/core';
import { signInChoices } from '../../harness/acpLogin';
import { navigate } from '../../store/panes';
import { harnessInfo, harnessesByTier } from '../../harness/registry';
import { recheckHarness, refreshInstallTools } from '../../session/harness/harnessRuns';
import { openLink } from '../../session/open';
import { errorText } from '../../lib/ignored';
import { isFirstTier, type HarnessKind } from '../../harness/adapter';
import type { Presence } from '../../session/harness/installable';
import { HARNESS_LABEL } from '../../harness/types';
import { SIGNIN_WAITING, TURNED_OFF, UNSUPPORTED, cancelBasicSignIn, recheckBasic, type BasicHarness } from '../../session/harness/acp';
import { basicKind, featuredFirst } from '../../lib/welcome';
import { KeySignInForm } from '../harness/basic/KeySignInForm';
import { LoginConfirm } from '../harness/basic/LoginConfirm';
import { SavedKeyNote } from '../harness/basic/SavedKeyNote';
import { SignInChoices } from '../harness/basic/SignInChoices';
import { signInName } from '../../harness/signInCopy';
import { useSignIn } from '../harness/basic/useSignIn';
import { InstallLines } from '../harness/InstallLines';
import { RECHECK_AFTER_MS, useAfter } from '../harness/installWatch';
import { SignInWaiting } from '../accounts/SignInWaiting';
import { BasicHarnessIcon } from '../harnessPicker/HarnessPicker';
import { TermView } from '../panels/TerminalPanel';
import { Check, ChevronDown, ChevronUp, Spinner } from '../ui/icons';
import { dismissWelcome } from './welcomeState';

/** The basic harnesses MoPilot supports, the ones most people already pay for first. */
const basicAgents = () => featuredFirst(harnessesByTier('basic').map((b) => ({ kind: b.kind, label: b.label, vendor: b.vendor })));

/** What a connected agent is called: a first-class harness's label, else the basic harness's own (main lists it). */
export const agentLabel = (k: HarnessKind, basics: readonly BasicHarness[]) =>
  isFirstTier(k) ? HARNESS_LABEL[k] : basics.find((b) => basicKind(b.id) === k)!.label;

/** Connected, with the account it is signed in as when the harness says (an email, a plan's name). */
export function Connected({ account = null }: { account?: string | null }) {
  return (
    <>
      {account && (
        <span className="welcome-row-account" title={account}>
          {account}
        </span>
      )}
      <span className="welcome-row-state">
        <Check size={13} /> Connected
      </span>
    </>
  );
}

/**
 * The row's one action (Install, Sign in): opens what it takes below the row, and closes it again. Open, it reads Close:
 * the step's own button is below, and two buttons in one row never read the same.
 */
export function RowAction({ label, open, onToggle }: { label: string; open: boolean; onToggle: () => void }) {
  return (
    // a pill, as the Chrome row's step: a row's one action reads as a button, not as its state (#2034)
    <button type="button" className="btn-pill welcome-row-action" aria-expanded={open} onClick={onToggle}>
      {open ? 'Close' : label}
    </button>
  );
}

/** A supported basic harness main has not listed yet reads as not installed. */
const unlisted = (kind: string, label: string): BasicHarness => ({
  id: kind.slice('acp:'.length),
  label,
  state: 'missing',
  reason: null,
  bin: null,
  version: null,
  authMethods: [],
  login: null,
});

/**
 * Every basic harness with main's status for it: the supported ones, the featured first, then any other main lists (a
 * developer build's spike harnesses), so every agent that can be connected has a row.
 */
export const basicRows = (status: readonly BasicHarness[]) => {
  const known = basicAgents();
  const rows = known.map((a) => ({
    kind: a.kind,
    vendor: a.vendor,
    b: status.find((s) => basicKind(s.id) === a.kind) ?? unlisted(a.kind, a.label),
  }));
  const extra = status.filter((s) => !known.some((a) => a.kind === basicKind(s.id)));
  return [...rows, ...extra.map((b) => ({ kind: basicKind(b.id), vendor: '', b }))];
};

/** The fold under the list: "N more" with the marks of the agents behind it, or "Show fewer". */
export function MoreToggle({
  ids,
  names,
  open,
  onToggle,
}: {
  ids: readonly string[];
  /** the agents behind it, said on hover and to screen readers (#2034: the marks alone named none) */
  names: readonly string[];
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="welcome-row welcome-more"
      aria-expanded={open}
      title={open ? undefined : names.join(', ')}
      aria-label={open ? 'Show fewer' : `${ids.length} more: ${names.join(', ')}`}
      onClick={onToggle}
    >
      <span>{open ? 'Show fewer' : `${ids.length} more`}</span>
      {!open && (
        <span className="welcome-more-marks" aria-hidden="true">
          {ids.map((id) => (
            <BasicHarnessIcon key={id} id={id} size={14} />
          ))}
        </span>
      )}
      {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
    </button>
  );
}

/** A basic harness: Connected, Install (its official commands) or Sign in (its own sign-in, here or in a terminal). */
export function BasicRow({ b, vendor, appFound = false }: { b: BasicHarness; vendor: string; appFound?: boolean }) {
  // its own login runs in a terminal below, as in Settings → Other harnesses; it is checked again on exit
  const s = useSignIn(b);
  const { login, waiting, signIn } = s;
  const [open, setOpen] = useState(false);
  const item: Presence = { kind: `acp:${b.id}`, label: b.label, vendor, tier: 'basic', state: 'missing', version: null };
  // a sign-in in the terminal or the browser is checked when it ends: Re-check is for one done elsewhere
  const late = useAfter(RECHECK_AFTER_MS, open && b.state === 'signin' && !login && !waiting);
  return (
    <div className="welcome-row" role="listitem">
      <div className="welcome-row-head">
        <BasicHarnessIcon id={b.id} size={18} />
        <span className="welcome-row-label">{b.label}</span>
        {b.state === 'admitted' && <Connected account={b.email || null} />}
        {b.state === 'checking' && <Spinner size={14} />}
        {b.state === 'unsupported' && <span className="welcome-row-state">{UNSUPPORTED(b.reason)}</span>}
        {b.state === 'off' && <span className="welcome-row-state">{TURNED_OFF(b.reason)}</span>}
        {b.state === 'missing' && <RowAction label="Install" open={open} onToggle={() => setOpen(!open)} />}
        {b.state === 'signin' && <RowAction label="Sign in" open={open} onToggle={() => setOpen(!open)} />}
      </div>
      {/* the vendor's app is here, its CLI is not: said before the row is opened (open, InstallLines says it) */}
      {!open && appFound && b.state === 'missing' && (
        <p className="login-hint welcome-row-note">You have the {b.label} app. Install to use it here.</p>
      )}
      {open && b.state === 'missing' && (
        <div className="welcome-row-body">
          <Install item={item} />
        </div>
      )}
      {(open || waiting) && b.state === 'signin' && (
        <div className="welcome-row-body">
          {waiting && <SignInWaiting text={SIGNIN_WAITING} onCancel={() => cancelBasicSignIn(b.id)} buttonClass="btn ghost" />}
          {!login && !waiting && (
            <div className="login-actions">
              {signInChoices(b).primary ? (
                <SignInChoices h={b} s={s} main="btn primary" />
              ) : (
                b.authMethods.map((m) => (
                  <button key={m.id} className="btn primary" title={m.description ?? undefined} onClick={() => signIn(m.id)}>
                    {signInName(m.name)}
                  </button>
                ))
              )}
              {!b.authMethods.length && b.login && (
                // the row's own action already says Sign in: this one says where it happens
                <button className="btn primary" onClick={() => signIn(null)}>
                  Sign in in a terminal
                </button>
              )}
              {late && (
                <button className="btn ghost" onClick={() => recheckBasic(b.id, true)}>
                  Re-check
                </button>
              )}
            </div>
          )}
          {s.keyFor ? <KeySignInForm h={b} methodId={s.keyFor} close={s.closeKey} /> : <SavedKeyNote h={b} />}
          {s.asked && <LoginConfirm asked={s.asked} run={s.run} cancel={s.dismiss} />}
          {login && (
            <div className="basic-login-term">
              <TermView
                tab={{ id: login.id, cwd: getState().home, title: login.title, command: login.command, env: login.env, signIn: true }}
                visible
                onExit={s.endLogin}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Every row's install: the recommended official command to run here (a run main owns: leaving the page doesn't stop it)
 * or copy, the other ways folded, then the vendor's own page and, once it has had a while, Re-check. The harness is
 * looked for again once a run ends, and in the background while the row is open; the row moves on when it is found.
 */
export function WelcomeInstall({ item, onSetLocation, recheck }: { item: Presence; onSetLocation: () => void; recheck: () => void }) {
  const docs = harnessInfo(item.kind)?.install.docs;
  // it is looked for in the background meanwhile (InstallLines): Re-check is for one that still isn't seen
  const late = useAfter(RECHECK_AFTER_MS, true);
  useEffect(() => {
    refreshInstallTools();
  }, []);
  return (
    <>
      <InstallLines item={item} onSetLocation={onSetLocation} />
      <div className="welcome-methods">
        {docs && (
          <button type="button" className="welcome-method" onClick={() => openLink(docs)}>
            I'll do it myself
          </button>
        )}
        {late && (
          <button type="button" className="welcome-method" onClick={recheck}>
            Re-check
          </button>
        )}
      </div>
    </>
  );
}

/** A basic harness's install; a copy installed elsewhere is pointed at in Settings → Other harnesses. */
function Install({ item }: { item: Presence }) {
  return (
    <WelcomeInstall
      item={item}
      onSetLocation={() => {
        dismissWelcome();
        navigate({ name: 'settings', section: 'other-harnesses' });
      }}
      recheck={() => void recheckHarness(item.kind).catch((e) => toast(`Couldn't check for ${item.label}: ${errorText(e)}`, 'error'))}
    />
  );
}
