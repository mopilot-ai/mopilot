// The rebuilt model pill and its one sheet: models, effort, permissions, the agent and account the chat can move to, and the usage line (plan R6); it draws what it is given and offers nothing the Mac did not report.
import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { BottomSheet } from '../../components/BottomSheet';
import type { Account, Model, PermissionRow } from '../../remote/client';
import { copy, useCopyLanguage } from './copy';
import { Check } from './icons';
import { colors, feedback, radii, spacing, themedStyleSheet, typography, useMobileColorScheme } from './theme';
import { Tap } from '../ds/Tap';

/** The pill in the composer's bar: the model's name and a quieter second word, the effort. */
export function ModelPill({
  model,
  effort,
  stacked = false,
  onPress,
}: {
  model: string;
  effort?: string;
  stacked?: boolean;
  onPress: () => void;
}) {
  useCopyLanguage();
  useMobileColorScheme();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={copy('composer.model', { value: [model, effort].filter(Boolean).join(' ') })}
      onPress={onPress}
      dimTo={feedback.pressedOpacity}
      style={[local.pill, stacked && local.pillStacked]}
    >
      <Text numberOfLines={1} style={[local.pillModel, stacked && local.pillTitle]}>
        {model}
      </Text>
      {!!effort && (
        <Text numberOfLines={1} style={[local.pillEffort, stacked && local.pillStatus]}>
          {effort}
        </Text>
      )}
    </Tap>
  );
}

/** An agent the chat can move to. */
export type SwitchTarget = { id: string; label: string; unavailable?: boolean; detail?: string | null };

export type ModelSheetProps = {
  open: boolean;
  onClose: () => void;
  models: Model[];
  model: string | null;
  effort: string | null;
  permissions: PermissionRow[];
  permission: string | null;
  /** Logins the chat could run on and the one it runs on (null: the default); the section is left out without it. */
  accounts?: {
    list: Account[];
    value: string | null;
    /** On the agent's own choice: the login now serving the chat, named under the default row. */
    serving?: string | null;
    pick: (id: string | null) => void;
  };
  /** Only the agents the Mac says the chat can move to now; the section is left out when there are none. */
  targets: SwitchTarget[];
  /** A move that waits for the chat's next message: the agent's name, and the one the chat runs on now so the move can be called off. */
  moving?: { to: string; stay: SwitchTarget | null } | null;
  /** The usage line of the chat's agent; absent when the Mac did not say. */
  usage?: string | null;
  onPickModel: (id: string) => void;
  onPickEffort: (id: string) => void;
  onPickPermission: (id: string) => void;
  onSwitch: (id: string) => void;
  /** An agent that cannot run now was tapped: its machine's words for why. Nothing moves. */
  onUnavailable?: (reason: string) => void;
};

/** One tappable row: its title, the grey line under it, and a check when it is the chosen one. */
function Row({
  title,
  detail,
  checked = false,
  onPress,
  say,
  muted = false,
}: {
  title: string;
  detail?: string;
  checked?: boolean;
  onPress?: () => void;
  /** What a screen reader says after the title: why a row cannot be taken, or which login serves it. */
  say?: string;
  muted?: boolean;
}) {
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={say ? `${title}, ${say}` : title}
      accessibilityState={{ selected: checked, disabled: !onPress }}
      disabled={!onPress}
      onPress={onPress}
      dimTo={feedback.pressedOpacity}
      style={[local.row, (!onPress || muted) && { opacity: feedback.disabledOpacity }]}
    >
      <View style={local.rowText}>
        <Text style={local.rowTitle}>{title}</Text>
        {!!detail && <Text style={local.rowDetail}>{detail}</Text>}
      </View>
      {checked && <Check size={16} color={colors.textPrimary} />}
    </Tap>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <View style={local.section}>
    <Text accessibilityRole="header" style={local.sectionTitle}>
      {title}
    </Text>
    <View style={local.card}>{children}</View>
  </View>
);

export function ModelSheet(p: ModelSheetProps) {
  useCopyLanguage();
  useMobileColorScheme();
  // the Mac's own tags decide which models are current and which are older; the order is the Mac's
  const [older, setOlder] = useState(false);
  const picked = p.models.find((m) => m.id === p.model);
  const efforts = picked?.efforts ?? [];
  const current = p.models.filter((m) => !m.more);
  const past = p.models.filter((m) => m.more);
  const modelRow = (m: Model) => (
    <Row key={m.id} title={m.label} detail={m.description ?? undefined} checked={m.id === p.model} onPress={() => p.onPickModel(m.id)} />
  );
  const acc = p.accounts;
  const logins = acc
    ? [{ id: '', label: copy('composer.model.accountDefault') } as Account, ...acc.list].map((a) => ({
        ...a,
        // named only while the chat is on the default: a pinned chat is not on it
        serving: !a.id && !acc.value ? (acc.serving ?? undefined) : undefined,
        checked: (a.id || null) === acc.value,
        pick: () => acc.pick(a.id || null),
      }))
    : [];
  const stay = p.moving?.stay;
  return (
    <BottomSheet open={p.open} title={copy('composer.model.title')} onClose={p.onClose}>
      {current.length > 0 && <View style={local.card}>{current.map(modelRow)}</View>}
      {past.length > 0 && (
        <View style={local.more}>
          <Row title={copy('composer.model.more')} checked={older} onPress={() => setOlder(!older)} />
          {older && <View style={local.card}>{past.map(modelRow)}</View>}
        </View>
      )}
      {efforts.length > 0 && (
        <Section title={copy('composer.model.effort')}>
          <View style={local.chips}>
            {efforts.map((e) => (
              <Tap
                key={e.id}
                accessibilityRole="button"
                accessibilityLabel={copy('composer.model.effortValue', {
                  value: e.id === picked?.defaultEffort ? `${copy('composer.model.recommended')}, ${e.label}` : e.label,
                })}
                accessibilityState={{ selected: e.id === p.effort }}
                onPress={() => p.onPickEffort(e.id)}
                style={[local.chip, e.id === p.effort && local.chipOn]}
              >
                <Text style={[local.chipText, e.id === p.effort && local.chipTextOn]}>{e.label}</Text>
              </Tap>
            ))}
          </View>
        </Section>
      )}
      {p.permissions.length > 0 && (
        <Section title={copy('composer.model.permissions')}>
          {p.permissions.map((r) => (
            // the reason a row cannot be picked replaces its line
            <Row
              key={r.id}
              title={r.label}
              detail={r.disabled ?? r.detail}
              say={r.disabled}
              checked={r.id === p.permission}
              onPress={r.disabled ? undefined : () => p.onPickPermission(r.id)}
            />
          ))}
        </Section>
      )}
      {logins.length > 0 && (
        <Section title={copy('composer.model.account')}>
          {logins.map((a) => {
            const line = a.signedOut
              ? copy('composer.model.signInOnMac')
              : a.limited
                ? copy('composer.model.limited')
                : a.serving
                  ? copy('composer.model.nowOn', { name: a.serving })
                  : undefined;
            return (
              <Row
                key={a.id || 'default'}
                title={a.label}
                detail={line}
                say={line}
                checked={a.checked}
                onPress={a.signedOut ? undefined : a.pick}
              />
            );
          })}
        </Section>
      )}
      {p.targets.length > 0 && (
        <Section title={copy('composer.model.switch')}>
          {p.targets.map((t) => {
            if (!t.unavailable) return <Row key={t.id} title={t.label} onPress={() => p.onSwitch(t.id)} />;
            const why = t.detail ?? copy('composer.model.notReady', { name: t.label });
            return <Row key={t.id} title={t.label} detail={why} say={why} muted onPress={() => p.onUnavailable?.(why)} />;
          })}
        </Section>
      )}
      {!!p.moving && <Text style={local.note}>{copy('composer.model.switching', { name: p.moving.to })}</Text>}
      {!!stay && <Row title={copy('composer.model.stay', { name: stay.label })} onPress={() => p.onSwitch(stay.id)} />}
      {!!p.usage && <Text style={local.note}>{p.usage}</Text>}
    </BottomSheet>
  );
}

const local = themedStyleSheet(() => ({
  pill: {
    minHeight: 36,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    flexShrink: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.composerControl,
  },
  pillModel: { color: colors.textPrimary, fontSize: typography.bodySize, flexShrink: 1 },
  pillEffort: { color: colors.textSecondary, fontSize: typography.bodySize },
  pillStacked: { flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'center', gap: 0, paddingVertical: 3 },
  pillTitle: { maxWidth: '100%', flexShrink: 0 },
  pillStatus: { fontSize: typography.metaSize },
  section: { marginTop: spacing.lg },
  sectionTitle: { color: colors.textSecondary, fontSize: typography.metaSize, paddingHorizontal: spacing.md, paddingBottom: spacing.xs },
  card: { backgroundColor: colors.bgPanel, borderRadius: radii.surface, overflow: 'hidden' },
  more: { marginTop: spacing.sm },
  row: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { color: colors.textPrimary, fontSize: typography.titleSize - 2 },
  rowDetail: { color: colors.textSecondary, fontSize: typography.metaSize },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, padding: spacing.md },
  chip: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    backgroundColor: colors.bgRaised,
  },
  chipOn: { backgroundColor: colors.surfaceBright },
  chipText: { color: colors.textPrimary, fontSize: typography.bodySize },
  chipTextOn: { color: colors.bgBase },
  note: { color: colors.textSecondary, fontSize: typography.metaSize, paddingHorizontal: spacing.md, paddingTop: spacing.md },
}));
