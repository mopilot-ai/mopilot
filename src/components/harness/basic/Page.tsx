// Settings → a basic harness's own page (#1871), in the frame Codex's and Claude Code's share: its header (mark,
// name, state, version line, Re-check), then Overview (its account and sign-in, its models),
// Extensions (the MCP servers in its own settings) and Advanced (which CLI runs).
import { useState } from 'react';
import { useStore } from '../../../store/core';
import { SIGNIN_WAITING, recheckBasic, type BasicHarness } from '../../../session/harness/acp';
import type { HarnessKind } from '../../../harness/adapter';
import { pickBasicBin } from '../../../session/harness/basicBin';
import { harnessInfo } from '../../../harness/registry';
import { HARNESS_TABS, type HarnessTab } from '../../../lib/settingsNav';
import { BasicHarnessIcon } from '../../harnessPicker/HarnessPicker';
import { Spinner } from '../../ui/icons';
import { Group, Row } from '../../pages/Settings';
import { HarnessTabs } from '../../pages/settings/HarnessPage';
import { HarnessHead } from '../HarnessHead';
import { HarnessVersionLine } from '../HarnessVersionLine';
import { HarnessVersionRow } from '../HarnessVersionRow';
import { OwnMcpSettings } from '../OwnMcp';
import { RouteNotice } from '../RouteNotice';
import { OPTIONAL_NOTE, useBasicHarness } from './useBasicHarness';
import { ProviderConnect } from './ProviderConnect';
import { DefaultModel } from './DefaultModel';
import { ADOPTABLE, TerminalChats } from './TerminalChats';
import { useBasicUsage } from '../../../session/harness/basicUsage';
import { LimitMeters } from '../../accounts/meters';
import { basicAccountView } from '../../../harness/accountView';
import { BasicAccountCard } from './BasicAccountCard';

export function BasicHarnessPage({ h }: { h: BasicHarness }) {
  const [t, setT] = useState<HarnessTab>(HARNESS_TABS[0].id);
  const v = useBasicHarness(h);
  const kind: HarnessKind = `acp:${h.id}`;
  const manual = useStore((s) => s.prefs.acpBins?.[h.id]) ?? null;
  const signedOut = h.state === 'signin';
  const connects = !!h.providerConnect && h.state === 'admitted';
  const usage = useBasicUsage(h.state === 'admitted' ? h.id : null);
  const { email, plan } = basicAccountView(h);
  // an account is shown only while the harness runs: a signed-out one has none
  const hasAccount = h.state === 'admitted' && !!(email || plan);
  // what its plan has left, when MoPilot reads it with the harness's own sign-in (docs/acp-usage.md)
  const planRow =
    usage && usage.windows.length > 0 ? (
      <Row title="Plan limits" desc={usage.status?.text ?? 'Read with its own sign-in, read only'}>
        <LimitMeters windows={usage.windows} />
      </Row>
    ) : null;
  return (
    <div data-harness={h.id}>
      <HarnessHead
        mark={<BasicHarnessIcon id={h.id} size={28} />}
        label={h.label}
        state={v.label}
        tone={v.tone}
        lines={
          // what it needs or why it can't run; "Signed in" and "Ready" say no more than the state
          v.waiting ? (
            <div className="harness-head-meta signin-waiting" role="status">
              <Spinner size={12} />
              {SIGNIN_WAITING}
            </div>
          ) : (
            h.state !== 'admitted' && (
              <div className={h.state === 'checking' ? 'harness-head-meta' : 'harness-head-warn'} data-harness-status={h.id}>
                {v.desc}
              </div>
            )
          )
        }
        version={<HarnessVersionLine kind={kind} label={h.label} binary={{ bin: h.bin, manual }} />}
        checking={h.state === 'checking'}
        onRecheck={() => void recheckBasic(h.id, true)}
      />
      <HarnessTabs value={t} onChange={setT} />
      {/* a sign-in under way stays open whichever tab is shown: unmounting it would end the login (#1871 review) */}
      {v.loginTerm}
      {v.savedKey}
      {t === 'overview' && (
        <>
          {/* a harness that connects providers has no one account: each source that works is an account row, as Claude Code's is, with Add provider last */}
          {connects ? (
            <ProviderConnect harness={h.id} label={h.label}>
              {planRow}
            </ProviderConnect>
          ) : (
            <Group title="Account">
              {/* a known account reads as Claude Code's does: avatar, email, plan under it, its sign-in buttons */}
              {hasAccount ? (
                <BasicAccountCard id={h.id} email={email} plan={plan} actions={v.methods && v.signInButtons(signedOut || v.waiting)} />
              ) : (
                // signing in is what a signed-out one needs
                <Row title={v.desc} desc={v.optional ? OPTIONAL_NOTE : undefined}>
                  {v.methods && v.signInButtons(signedOut || v.waiting)}
                  {signedOut && !v.methods && (
                    <button type="button" className="btn-pill primary" onClick={() => void recheckBasic(h.id, true)}>
                      Re-check
                    </button>
                  )}
                </Row>
              )}
              {planRow}
            </Group>
          )}
          {h.state === 'admitted' && ADOPTABLE.has(h.id) && <TerminalChats harness={h.id} />}
          <Group title="Defaults">
            <RouteNotice harness={kind} label={h.label} variant="card" />
            <DefaultModel h={h} />
          </Group>
        </>
      )}
      {t === 'extensions' && (
        <Group title="MCP servers">
          <OwnMcpSettings harness={h.id} />
        </Group>
      )}
      {t === 'advanced' && (
        <Group title="Runtime">
          <HarnessVersionRow
            managed={!!h.descriptor?.registry}
            kind={kind}
            label={h.label}
            name={harnessInfo(kind)?.detect.bins?.[0] ?? h.id}
            bin={h.bin}
            version={h.version}
            manual={manual}
            where={h}
            onPick={(p) => pickBasicBin(h.id, p)}
          />
        </Group>
      )}
    </div>
  );
}
