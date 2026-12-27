// Harness-neutral account menus: the account switcher (the profile submenu and a harness page's Switch
// menu share it), each harness's row in the profile menu, and the row of an installed basic harness with its models.
import { useEffect, type ReactNode } from 'react';
import { useStore } from '../../store/core';
import { navigate } from '../../store/panes';
import { savedDefaultHarness } from '../../store/chats';
import { chooseDefaultHarness } from '../../store/connection';
import { noteIgnored } from '../../lib/ignored';
import { accountRowTab } from '../../lib/settingsNav';
import { MenuItem, MenuLabel, MenuSeparator, SubMenu } from '../ui/Popover';
import { signInHarness } from '../harnessPicker/HarnessPicker';
import { PARTS } from '../harness/parts';
import { addHarnessAccount, chooseAccount } from '../../session/harness/select';
import { useAccountView } from '../../session/harness/useAccountView';
import { OWN_DEFAULT, basicAccountView, type AccountRowView } from '../../harness/accountView';
import type { BasicHarness } from '../../harness/types';
import { HARNESS_LABEL, type HarnessId } from '../../harness/types';
import { BasicHarnessIcon, HarnessIcon } from '../harnessPicker/HarnessPicker';
import { Check, Plus, AlertTriangle, Settings, SquarePen, UserRound } from '../ui/icons';
import { chooseBasicConfig, useBasicSelection } from '../../session/acpControls';
import { selectValues } from '../../../shared/acpMode.mjs';
import { groupModelOptions, modelText } from '../../harness/modelLabel';
import { useProviderModels } from '../../session/harness/providerModels';
import { useBasicUsage } from '../../session/harness/basicUsage';
import type { BasicUsageView } from '../../harness/basicUsageView';
import { HarnessRowBody, HarnessRowHead } from './menuRow';
import { setAutoMode, useAutoMode } from '../../session/harness/autoRoute';

import { AccountAvatar, accountAvatars } from './presentation';

/** Open Accounts & billing on a harness's account row, or on the page when there is none yet. */
export function manageAccounts(h: HarnessId, accountId: string | null | undefined) {
  navigate({ name: 'settings', section: 'accounts', ...(accountId ? { tab: accountRowTab(h, accountId) } : {}) });
}

/**
 * A harness's accounts as menu items, the one in use checked in a column on the left, each with its plan and
 * what it has left in which window; then Add account (or Sign in when there is none). Picking an account makes
 * it the one new chats use, or signs it in again when its login lapsed.
 */
export function AccountChoices({ h }: { h: HarnessId }) {
  const view = useAccountView(h);
  const { accounts } = view;
  const avatars = accountAvatars(accounts.map((r) => r.account));
  return (
    <>
      {accounts.map((r, i) => (
        <MenuItem
          key={r.key}
          dataAccount={r.key}
          icon={
            <span className="acct-choice">
              <span className="acct-choice-check">{r.active && <Check size={13} strokeWidth={2.2} aria-label="In use" />}</span>
              <AccountAvatar account={r.account} label={avatars[i]} />
            </span>
          }
          description={
            <span className={`acct-status ${r.status.tone}`}>
              {[r.plan, r.paused ? 'Paused' : '', r.status.text].filter(Boolean).join(' · ')}
            </span>
          }
          right={r.state === 'lapsed' ? <AlertTriangle size={13} className="acct-warn" /> : undefined}
          onSelect={() => chooseAccount(r.account)}
        >
          <span className="acct-email">{r.name}</span>
        </MenuItem>
      ))}
      {view.phase !== 'missing' && (
        <MenuItem
          icon={<Plus size={15} />}
          onSelect={() => (accounts.length || PARTS[h].addsAccountDirectly ? addHarnessAccount(h) : signInHarness(h))}
        >
          {!accounts.length ? 'Sign in…' : view.multi ? 'Add account…' : 'Sign in with another account…'}
        </MenuItem>
      )}
    </>
  );
}

export function HarnessAccountsMenu({ h }: { h: HarnessId }) {
  const view = useAccountView(h);
  const { active, accounts } = view;
  const isDefault = useStore((s) => savedDefaultHarness(s) === h);
  const refreshUsage = PARTS[h].refreshUsage;
  // The profile popover mounts its contents each time it opens.
  useEffect(() => {
    if (view.phase === 'ready' && !view.apiKey)
      // usage figures are optional; the row shows without them
      void refreshUsage?.().catch((e) => noteIgnored(`refresh ${HARNESS_LABEL[h]} usage for the profile menu`, e));
  }, [h, refreshUsage, view.phase, view.apiKey]);
  // the row says who the harness runs as; a login that is lapsed, being checked or not confirmed says so instead
  const description = active ? (
    active.state === 'lapsed' || active.state === 'checking' || active.state === 'unverified' ? (
      <span data-account={active.key} className={`acct-line acct-status ${active.status.tone}`}>
        {active.status.text}
      </span>
    ) : (
      <AccountLine row={active} />
    )
  ) : (
    <span className="pmh-empty">{[view.empty?.title, view.empty?.hint].filter(Boolean).join(' · ')}</span>
  );
  const n = accounts.length;
  // what is left, on the right as on every harness's row: a plan's "62% left" or "Limit reached", MoPilot credits'
  // "$12.34 left" ("Balance unknown" before it is read, as in the picker); a lapsed, checking or unconfirmed login says
  // so in its description instead
  const left = active && (active.state === 'signed-in' || active.state === 'limited' || active.state === 'billed') ? active.short : null;
  // under it, a meter of the window that figure is about and the date it resets
  // (a figure means an account in use)
  const meter = left ? active!.meter : null;
  return (
    <SubMenu
      icon={<HarnessIcon h={h} size={15} />}
      label={<HarnessRowHead name={HARNESS_LABEL[h]} figure={left} meter={meter} />}
      description={<HarnessRowBody line={description} meter={meter} />}
      width={290}
    >
      <MenuLabel>{n > 1 ? `${HARNESS_LABEL[h]} · ${n} accounts` : `${HARNESS_LABEL[h]} account`}</MenuLabel>
      <AccountChoices h={h} />
      <MenuSeparator />
      <MenuItem
        icon={<SquarePen size={15} />}
        right={isDefault ? <Check size={14} aria-label="Default" /> : undefined}
        disabled={view.phase === 'missing'}
        onSelect={() => chooseDefaultHarness(h)}
      >
        Default for new chats
      </MenuItem>
      <MenuItem icon={<UserRound size={15} />} onSelect={() => manageAccounts(h, active?.account.id)}>
        Manage accounts…
      </MenuItem>
    </SubMenu>
  );
}

/** "a@x.com · Pro Lite" on one line: a long name ends in an ellipsis, the plan always shows whole. */
function AccountLine({ row }: { row: AccountRowView }) {
  return (
    <span data-account={row.key} className="acct-line acct-split">
      <span className="acct-split-who">{row.name}</span>
      {row.plan && <span className="acct-split-plan"> · {row.plan}</span>}
    </span>
  );
}

/** More models than this scroll in their own list (opencode lists every model of every provider). */
const LONG_MODELS = 8;

/** Above a basic harness's models while Auto is on for new chats: no model is checked, and picking one ends Auto. */
const AUTO_NOTE = 'Auto picks the model for new chats';

/**
 * An installed basic (ACP) harness in the profile menu: it signs in and bills on its own, so its row says that and
 * whether it is signed in. A ready one opens its models (the one new chats on it start with is checked; picking one
 * makes it that), the default-for-new-chats choice and its settings; one that isn't ready opens Other harnesses, where
 * its sign-in lives. A ready one's plan figure ("62% left"), where MoPilot reads it, sits on the right as Claude Code's
 * and Codex's do (docs/acp-usage.md).
 */
export function BasicHarnessMenuRow({ b: harness }: { b: BasicHarness }) {
  const b = basicAccountView(harness);
  const usage = useBasicUsage(harness.state === 'admitted' ? harness.id : null);
  const description = <span className={`acct-line acct-status ${b.tone}`}>{b.line}</span>;
  // an admitted one's usage is read above, so it is there
  if (harness.state === 'admitted') return <ReadyBasicMenu id={b.id} label={b.label} description={description} usage={usage!} />;
  return (
    <MenuItem
      dataAccount={`acp:${b.id}`}
      icon={<BasicHarnessIcon id={b.id} size={15} />}
      description={description}
      right={b.signedOut ? <AlertTriangle size={13} className="acct-warn" /> : undefined}
      onSelect={() => navigate({ name: 'settings', section: 'other-harnesses' })}
    >
      <HarnessRowHead name={b.label} figure={null} meter={null} />
    </MenuItem>
  );
}

function ReadyBasicMenu({ id, label, description, usage }: { id: string; label: string; description: ReactNode; usage: BasicUsageView }) {
  const left = usage.shortcut;
  // a figure always has its meter (basicUsageView)
  const meter = left ? usage.meter : null;
  const kind = `acp:${id}` as const;
  // the defaults a new chat on it starts with, not a chat's own
  const sel = useBasicSelection(null, id);
  const isDefault = useStore((s) => savedDefaultHarness(s) === kind);
  // with Auto on for new chats no model is theirs to check, and one picked by hand ends Auto, as in the composer's picker
  const auto = useAutoMode(null);
  const known = useProviderModels(id);
  const model = sel.options.find((o) => o.category === 'model' && o.type !== 'boolean');
  const values = model ? selectValues(model) : [];
  const groups = groupModelOptions(values, label, known);
  const rowOf = (v: { value: unknown; name: string }) => {
    const value = String(v.value);
    return (
      <MenuItem
        key={value}
        checked={!auto && v.value === model!.currentValue}
        onSelect={() => {
          if (auto) setAutoMode(null, null);
          void chooseBasicConfig(null, id, sel, model!.id, v.value).catch((e) => noteIgnored(`choose a ${label} model for new chats`, e));
        }}
      >
        {modelText(v.name || value, label, known.get(value)?.free)}
      </MenuItem>
    );
  };
  const rows =
    groups.length > 1
      ? groups.flatMap((g) => [<MenuLabel key={`group:${g.key}`}>{g.label}</MenuLabel>, ...g.items.map(rowOf)])
      : values.map(rowOf);
  return (
    <SubMenu
      icon={<BasicHarnessIcon id={id} size={15} />}
      label={<HarnessRowHead name={label} figure={left} meter={meter} />}
      description={<HarnessRowBody line={<span data-account={kind}>{description}</span>} meter={meter} />}
      width={290}
    >
      <MenuLabel>{`${label} models`}</MenuLabel>
      {auto && values.length > 0 && <MenuItem disabled>{AUTO_NOTE}</MenuItem>}
      {!values.length ? (
        <MenuItem disabled>{OWN_DEFAULT}</MenuItem>
      ) : values.length > LONG_MODELS ? (
        <div className="menu-scroll">{rows}</div>
      ) : (
        rows
      )}
      <MenuSeparator />
      <MenuItem
        icon={<SquarePen size={15} />}
        right={isDefault ? <Check size={14} aria-label="Default" /> : undefined}
        onSelect={() => chooseDefaultHarness(kind)}
      >
        Default for new chats
      </MenuItem>
      <MenuItem icon={<Settings size={15} />} onSelect={() => navigate({ name: 'settings', section: 'other-harnesses' })}>
        {label} settings…
      </MenuItem>
    </SubMenu>
  );
}
