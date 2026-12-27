// Settings → Git's "Automatic cleanup": the four rules, the question a rule asks before it is turned on, and the last removals.
import { useRef, useState } from 'react';
import { Group, Row, Select, Toggle } from './Controls';
import { ConsequenceConfirm } from './ConsequenceConfirm';
import { setPrefs, toast, useStore } from '../../../store/core';
import { native } from '../../../lib/native';
import { errorText, noteIgnored } from '../../../lib/ignored';
import { useEffectOn } from '../../../lib/effects';
import { followCleanups } from '../../../lib/worktreeCleanups';
import { basename } from '../../../lib/paths';
import type { WorktreeRemovalEntry, WorktreeRuleItem } from '../../../lib/native/git';
import { UNUSED_DAYS, anyRule, worktreeRules, type WorktreeRules as Rules } from '../../../../shared/worktreeRules.mjs';

const SWITCHES = [
  ['merged', 'Branch merged'],
  ['empty', 'No commits or changes'],
  ['deletedChat', 'Chat deleted'],
] as const;

const name = (item: WorktreeRuleItem) => `${basename(item.path)} · ${item.branch}`;

/** Removals listed before "Show all", and names in the question before the rest are counted. */
const LISTED = 5;
const NAMED = 8;

/** What turning a rule on asks, by what it would remove now. */
function question(items: WorktreeRuleItem[]) {
  if (!items.length) return { title: 'Turn on this rule?', lines: ['Nothing to remove now.'] };
  const more = items.length - NAMED;
  return {
    title: `Turn on and remove ${items.length} ${items.length === 1 ? 'worktree' : 'worktrees'} now?`,
    lines: [
      ...items.slice(0, NAMED).map((i) => `${name(i)}: ${i.reason}`),
      ...(more > 0 ? [`and ${more} more`] : []),
      'Branches are kept.',
    ],
  };
}

export function WorktreeRules() {
  const saved = useStore((s) => s.prefs.worktreeRules);
  const rules = worktreeRules(saved);
  // the rule waiting for a yes, with what would be removed now
  const [asked, setAsked] = useState<{ change: Partial<Rules>; items: WorktreeRuleItem[] } | null>(null);
  // one question at a time; the controls stay enabled, so the keyboard keeps its place
  const busy = useRef(false);
  const [checking, setChecking] = useState(false);
  const [all, setAll] = useState(false);
  const [removals, setRemovals] = useState<WorktreeRemovalEntry[]>([]);
  const [blocked, setBlocked] = useState<string | null>(null);
  // no list of the running processes there, so nothing could ever be removed
  const cant = native.platform === 'win32';

  useEffectOn([], () =>
    followCleanups(async () => {
      try {
        const log = await native.git.worktreeRemovals();
        setRemovals(log?.removals ?? []);
        setBlocked(log?.blocked ?? null);
      } catch (e) {
        noteIgnored('list the removed worktrees', e);
      }
    }),
  );

  /** A rule turned on shows what it would remove first; one turned off is off at once, also while another is checked. */
  const change = async (to: Partial<Rules>, on: boolean) => {
    if (!on) return setPrefs({ worktreeRules: { ...rules, ...to } });
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    try {
      setAsked({ change: to, items: await native.git.worktreeRulesPreview({ ...rules, ...to }) });
    } catch (e) {
      toast(`Couldn't check the worktrees: ${errorText(e)}`, 'error');
    } finally {
      busy.current = false;
      setChecking(false);
    }
  };

  const confirm = () => {
    const { change: to, items } = asked!;
    // onto the rules as they are now: one turned off since the question was asked for stays off
    const next = { ...rules, ...to };
    setAsked(null);
    setPrefs({ worktreeRules: next });
    native.git
      .worktreeRulesRun(
        next,
        items.map((i) => i.path),
      )
      .catch((e: unknown) => toast(`Couldn't clean up the worktrees: ${errorText(e)}`, 'error'));
  };

  return (
    <>
      <Group
        title="Automatic cleanup"
        desc={
          cant
            ? 'Not on Windows yet: running programs can\u2019t be seen there.'
            : checking
              ? 'Checking worktrees\u2026'
              : 'This computer only. Branches are kept, and so is any local work.'
        }
      >
        {blocked && anyRule(rules) && (
          <div className="config-warning" role="alert">
            {blocked}
          </div>
        )}
        {SWITCHES.map(([key, title]) => (
          <Row key={key} title={title}>
            <Toggle label={title} on={rules[key]} disabled={cant} onChange={(on) => change({ [key]: on }, on)} />
          </Row>
        ))}
        <Row title="Not used for">
          <Select
            label="Not used for"
            disabled={cant}
            value={String(rules.unusedDays ?? '')}
            options={[{ value: '', label: 'Off' }, ...UNUSED_DAYS.map((d) => ({ value: String(d), label: `${d} days` }))]}
            onChange={(v) => {
              const days = Number(v) || null;
              void change({ unusedDays: days }, days !== null);
            }}
          />
        </Row>
      </Group>
      {!!removals.length && (
        <Group title="Cleaned up">
          {removals.slice(0, all ? undefined : LISTED).map((r) => (
            <Row
              key={`${r.at}:${r.path}`}
              title={name(r)}
              desc={`${r.reason} · ${new Date(r.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`}
            />
          ))}
          {removals.length > LISTED && (
            <div className="basic-row-foot spread">
              <span />
              <button type="button" className="text-link" onClick={() => setAll(!all)}>
                {all ? 'Show fewer' : 'Show all'}
              </button>
            </div>
          )}
        </Group>
      )}
      {asked && (
        <ConsequenceConfirm
          {...question(asked.items)}
          harmless={!asked.items.length}
          action="Turn on"
          onConfirm={confirm}
          onCancel={() => setAsked(null)}
        />
      )}
    </>
  );
}
