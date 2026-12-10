import { NativeStackScreenProps } from '@react-navigation/native-stack';
import Clipboard from '@react-native-clipboard/clipboard';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '../Ionicons';
import { api, getSession, Message, personName } from '../api';
import { confirmAlert } from '../confirm';
import { RootStack } from '../navigation';
import { Avatar, RichText, time, useTheme } from '../ui';
import { ThemeColors } from '../theme';
import { getCached, setCached } from '../dataCache';

const tomorrowAtNine = () => {
  const at = new Date();
  at.setDate(at.getDate() + 1);
  at.setHours(9, 0, 0, 0);

  return at;
};

const mondayAtNine = () => {
  const at = new Date();
  at.setDate(at.getDate() + (((8 - at.getDay()) % 7) || 7));
  at.setHours(9, 0, 0, 0);

  return at;
};

const REMINDERS: [string, () => Date][] = [
  ['In 30 minutes', () => new Date(Date.now() + 1800000)],
  ['In 1 hour', () => new Date(Date.now() + 3600000)],
  ['In 3 hours', () => new Date(Date.now() + 10800000)],
  ['Tomorrow at 9:00 AM', tomorrowAtNine],
  ['Monday at 9:00 AM', mondayAtNine],
];

/** Every pinned message of a conversation, with the same actions the web's Pins tab offers. */
export default function PinsScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'Pins'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  // The sheets run down behind the system navigation bar, so they leave room for it.
  const insets = useSafeAreaInsets();
  const { slug, channelId, title } = route.params;
  const base = `/w/${slug}/c/${channelId}`;

  const [pins, setPins] = useState<Message[] | null>(() => getCached<Message[]>(`pins:${channelId}`) ?? null);
  const [menuFor, setMenuFor] = useState<Message | null>(null);
  const [remindFor, setRemindFor] = useState<Message | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setPins(await api<Message[]>(`${base}/pins`));
    } catch (e) {
      setPins([]);
      setNote((e as Error).message);
    }
  }, [base]);

  useEffect(() => {
    load();
  }, [load]);

  // Shows whatever was cached for this channel at once, if this screen is reused for a different one
  // without unmounting (load() above still runs and brings it current either way).
  useEffect(() => {
    setPins(getCached<Message[]>(`pins:${channelId}`) ?? null);
  }, [channelId]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (pins && pins.length) setCached(`pins:${channelId}`, pins);
  }, [channelId, pins]);

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setMenuFor(null);

    try {
      await work();
      if (done) setNote(done);
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Something went wrong');
    }
  };

  const linkTo = (message: Message) => {
    const root = `${getSession()?.server}/w/${slug}/c/${channelId}`;

    return message.parent_id ? `${root}?thread=${message.parent_id}` : `${root}?message=${message.id}`;
  };

  const actions = (message: Message): [string, string, () => void][] => [
    ['return-down-forward-outline', 'Reply in thread', () => {
      setMenuFor(null);
      navigation.navigate('Chat', { slug, channelId, title, parentId: message.id });
    }],
    ['arrow-redo-outline', 'Forward', () => {
      setMenuFor(null);
      navigation.navigate('Forward', { slug, channelId, messageId: message.id });
    }],
    ['bookmark-outline', 'Add to saved', () =>
      run(async () => {
        const { saved } = await api<{ saved: boolean }>(`${base}/messages/${message.id}/save`, 'POST');
        setNote(saved ? 'Saved for later.' : 'Removed from saved items.');
      })],
    ['alarm-outline', 'Add a reminder', () => {
      setMenuFor(null);
      setRemindFor(message);
    }],
    ['link-outline', 'Copy link', () => run(async () => {
      Clipboard.setString(linkTo(message));
      setNote('Link copied to clipboard');
    })],
    ['copy-outline', 'Copy message', () => run(async () => {
      Clipboard.setString(message.body || '');
      setNote('Message copied to clipboard');
    })],
    ['pin-outline', 'Un-pin', () =>
      run(async () => {
        await api(`${base}/messages/${message.id}/pin`, 'POST');
        setPins((current) => (current ?? []).filter((pin) => pin.id !== message.id));
        setNote('Un-pinned.');
      })],
  ];

  return (
    <>
      <FlatList
        data={pins ?? []}
        keyExtractor={(item) => String(item.id)}
        ListEmptyComponent={
          pins ? (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>Easily access all of your most important messages</Text>
              <Text style={styles.emptyText}>Long-press a message and choose Pin message to keep it here.</Text>
            </View>
          ) : undefined
        }
        ListHeaderComponent={note ? <Text style={styles.note}>{note}</Text> : undefined}
        renderItem={({ item }) => (
          <View style={styles.card}>
            <View style={styles.head}>
              <Pressable
                accessibilityRole="button"
                onPress={() => navigation.navigate('UserProfile', { slug, userId: item.user.id })}
                style={styles.grow}
              >
                <View style={{ alignItems: 'center', flexDirection: 'row', gap: 10 }}>
                  <Avatar user={item.user} size={32} />
                  <Text style={styles.name}>
                    {personName(item.user)} <Text style={styles.time}>{new Date(item.created_at).toLocaleDateString()} {time(item.created_at)}</Text>
                  </Text>
                </View>
              </Pressable>
              <Pressable accessibilityLabel="More actions" onPress={() => setMenuFor(item)}>
                <Ionicons name="ellipsis-vertical" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>
            <RichText text={item.body || item.cards[0]?.title || ''} />
          </View>
        )}
        style={styles.screen}
      />

      <Modal animationType="fade" onRequestClose={() => setMenuFor(null)} transparent visible={menuFor !== null}>
        <Pressable onPress={() => setMenuFor(null)} style={styles.backdrop}>
          <View style={[styles.sheet, { paddingBottom: 12 + insets.bottom }]}>
            {menuFor &&
              actions(menuFor).map(([icon, label, onPress]) => (
                <Pressable key={label} accessibilityRole="button" onPress={onPress} style={styles.action}>
                  <Ionicons name={icon as never} size={20} color={label === 'Un-pin' ? colors.danger : colors.textSecondary} />
                  <Text style={[styles.actionText, label === 'Un-pin' && { color: colors.danger }]}>{label}</Text>
                </Pressable>
              ))}
          </View>
        </Pressable>
      </Modal>

      <Modal animationType="fade" onRequestClose={() => setRemindFor(null)} transparent visible={remindFor !== null}>
        <Pressable onPress={() => setRemindFor(null)} style={styles.backdrop}>
          <View style={[styles.sheet, { paddingBottom: 12 + insets.bottom }]}>
            <Text style={styles.sheetTitle}>Add a reminder</Text>
            {REMINDERS.map(([label, at]) => (
              <Pressable
                key={label}
                accessibilityRole="button"
                onPress={() => {
                  const target = remindFor;
                  setRemindFor(null);
                  if (target) {
                    run(
                      () => api(`${base}/messages/${target.id}/remind`, 'POST', { remind_at: at().toISOString() }),
                      `Reminder set: ${label.toLowerCase()}.`,
                    );
                  }
                }}
                style={styles.action}
              >
                <Ionicons name="alarm-outline" size={20} color={colors.textSecondary} />
                <Text style={styles.actionText}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { backgroundColor: colors.dark, flex: 1 },
    card: { backgroundColor: colors.cardBg, borderRadius: 10, gap: 8, marginHorizontal: 12, marginTop: 10, padding: 12 },
    head: { alignItems: 'center', flexDirection: 'row', gap: 10 },
    grow: { flex: 1, minWidth: 0 },
    name: { color: colors.text, fontSize: 15, fontWeight: '700' },
    time: { color: colors.muted, fontSize: 12, fontWeight: '400' },
    note: { color: colors.accent, padding: 12 },
    empty: { alignItems: 'center', padding: 32 },
    emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
    emptyText: { color: colors.muted, marginTop: 6, textAlign: 'center' },
    backdrop: { backgroundColor: 'rgba(0,0,0,0.5)', flex: 1, justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.cardBg, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 12 },
    sheetTitle: { color: colors.text, fontSize: 16, fontWeight: '700', padding: 8 },
    action: { alignItems: 'center', flexDirection: 'row', gap: 14, paddingHorizontal: 8, paddingVertical: 14 },
    actionText: { color: colors.text, fontSize: 16 },
  });
