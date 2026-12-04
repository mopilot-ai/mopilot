// The Bots destination on the phone: each bot with what needs you first (an item's question with its quick replies, a request from someone not on Who can ask), its open items, and its chats; the groups with their latest messages and a box to speak. A chat opens in the ordinary chat screen.
import { useMemo, useRef, useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import type { MobileRuntime } from '../contracts';
import { GlassCircle } from '../components/Glass';
import { Group, GroupItem, GroupLabel } from '../components/Grouped';
import { Icon } from '../components/Icon';
import { PageHeader } from '../components/PageHeader';
import { Button, ErrorLine, useStyles } from '../components/ui';
import { createBotsApi, type PhoneBot, type PhoneGroup } from '../bots/api';
import { messageOf } from '../momo/api';
import { useLoad } from '../momo/useLoad';
import { useTheme } from '../theme';
import { useHardwareBack } from '../useHardwareBack';
import { typo } from '../typography';

const ROLE: Record<string, string> = { home: 'Home Chat', worker: 'Worker', group: 'Group chat' };

/** What one bot's row says under its name. */
export const botLine = (b: PhoneBot) =>
  [b.paused ? 'Paused' : null, b.needsYou ? `${b.needsYou} need${b.needsYou === 1 ? 's' : ''} you` : null, `${b.items.length} open`]
    .filter(Boolean)
    .join(' · ');

export function Bots({ runtime, back, openChat }: { runtime: MobileRuntime; back: () => void; openChat: (chatId: string) => void }) {
  const styles = useStyles();
  const theme = useTheme();
  const api = useMemo(() => createBotsApi(runtime), [runtime]);
  const loaded = useLoad(runtime, () => api.state(), [api]);
  const [botId, setBotId] = useState<string | null>(null);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const close = () => (botId || groupId ? (setBotId(null), setGroupId(null)) : back());
  useHardwareBack(close, true);
  async function act(work: () => Promise<unknown>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
      loaded.reload();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const data = loaded.data;
  const bot = data?.bots.find((b) => b.id === botId) ?? null;
  const group = data?.groups.find((g) => g.id === groupId) ?? null;
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <PageHeader
        title={bot?.name ?? group?.name ?? 'Bots'}
        left={
          <GlassCircle label="Back" onPress={close}>
            <Icon name="chevron.left" glyph="‹" size={20} color={theme.ink} />
          </GlassCircle>
        }
      />
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <ErrorLine text={error ?? loaded.error} />
        {!data && loaded.loading ? <Text style={styles.muted}>Opening your bots…</Text> : null}
        {data && !bot && !group ? (
          <>
            <Group>
              {data.bots.map((b) => (
                <GroupItem
                  key={b.id}
                  title={b.name}
                  detail={botLine(b)}
                  badge={b.needsYou ? String(b.needsYou) : undefined}
                  end="chevron"
                  onPress={() => setBotId(b.id)}
                />
              ))}
            </Group>
            {data.groups.length ? <GroupLabel>Groups</GroupLabel> : null}
            {data.groups.length ? (
              <Group>
                {data.groups.map((g) => (
                  <GroupItem key={g.id} title={g.name} detail={g.members.join(', ')} end="chevron" onPress={() => setGroupId(g.id)} />
                ))}
              </Group>
            ) : null}
          </>
        ) : null}
        {bot ? <BotPage bot={bot} busy={busy} act={act} api={api} openChat={openChat} /> : null}
        {group ? <GroupPage group={group} busy={busy} act={act} api={api} /> : null}
      </ScrollView>
    </View>
  );
}

type Api = ReturnType<typeof createBotsApi>;
type Act = (work: () => Promise<unknown>) => Promise<void>;

function BotPage({ bot, busy, act, api, openChat }: { bot: PhoneBot; busy: boolean; act: Act; api: Api; openChat: (id: string) => void }) {
  const styles = useStyles();
  const asks = bot.items.filter((i) => i.status === 'needs_you' && i.ask);
  return (
    <>
      {bot.purpose ? <Text style={[styles.muted, { marginBottom: 12 }]}>{bot.purpose}</Text> : null}
      {asks.map((item) => (
        <View key={item.number} style={{ marginBottom: 16 }}>
          <GroupLabel>{`#${item.number} ${item.title}`}</GroupLabel>
          <Text style={{ ...typo.body, paddingHorizontal: 16, marginBottom: 8 }}>{item.ask!.text}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16 }}>
            {item.ask!.options.map((option, i) => (
              <Button
                key={option}
                title={item.ask!.recommended === i ? `${option} (recommended)` : option}
                disabled={busy}
                secondary={item.ask!.recommended !== i}
                onPress={() => void act(() => api.answer(bot.id, item.number, option))}
              />
            ))}
          </View>
        </View>
      ))}
      {bot.held.length ? <GroupLabel>Asked by someone not on Who can ask</GroupLabel> : null}
      {bot.held.map((a) => (
        <View key={a.id} style={{ marginBottom: 12, paddingHorizontal: 16 }}>
          <Text style={styles.muted}>{`${a.actor} on ${a.source}`}</Text>
          <Text style={{ ...typo.body, marginVertical: 6 }}>{a.text}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button title={`Allow ${a.actor}`} disabled={busy} onPress={() => void act(() => api.allow(bot.id, a.id))} />
            <Button title="Ignore" secondary disabled={busy} onPress={() => void act(() => api.ignore(bot.id, a.id))} />
          </View>
        </View>
      ))}
      <GroupLabel>Items</GroupLabel>
      <Group>
        {bot.items.length === 0 ? <GroupItem key="none" title="No open items" muted /> : null}
        {bot.items.map((i) => (
          <GroupItem
            key={i.number}
            title={`#${i.number} ${i.title}`}
            detail={i.doneMeans ? `${i.status} · done means: ${i.doneMeans}` : i.status}
          />
        ))}
      </Group>
      <GroupLabel>Chats</GroupLabel>
      <Group>
        {bot.chats.map((c) => (
          <GroupItem
            key={c.chatId}
            title={`${ROLE[c.role] ?? 'Chat'}${c.item ? ` #${c.item}` : ''}`}
            end="chevron"
            onPress={() => openChat(c.chatId)}
          />
        ))}
        <GroupItem
          key="home"
          title="Open the Home Chat"
          end="chevron"
          onPress={() => void act(async () => openChat(await api.openChat(bot.id, 'home')))}
        />
      </Group>
    </>
  );
}

function GroupPage({ group, busy, act, api }: { group: PhoneGroup; busy: boolean; act: Act; api: Api }) {
  const styles = useStyles();
  const theme = useTheme();
  const [text, setText] = useState('');
  return (
    <>
      <Text style={[styles.muted, { marginBottom: 12 }]}>{group.members.join(', ')}</Text>
      {group.messages.map((m) => (
        <View key={m.id} style={{ marginBottom: 10 }}>
          <Text style={styles.muted}>{m.author ?? 'You'}</Text>
          <Text style={typo.body}>{m.text}</Text>
        </View>
      ))}
      {group.messages.length === 0 ? <Text style={styles.muted}>Nothing said yet. Mention a bot with @name to ask it.</Text> : null}
      <TextInput
        accessibilityLabel="Message the group"
        value={text}
        onChangeText={setText}
        multiline
        style={{
          ...typo.body,
          color: theme.ink,
          backgroundColor: theme.surface,
          borderRadius: 16,
          padding: 12,
          marginVertical: 12,
          minHeight: 80,
        }}
      />
      <Button
        title="Send"
        disabled={busy || !text.trim()}
        onPress={() =>
          void act(async () => {
            await api.groupPost(group.id, text);
            setText('');
          })
        }
      />
    </>
  );
}
