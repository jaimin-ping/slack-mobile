import { useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import { getSession, User } from './api';
import { useKeyboardLift } from './activity/keyboardLift';
import { BuzzReason, REASONS, REPLIES, reasonOf, secondsLeft, sendBuzz, stopBuzz, useBuzz, watchOnline } from './buzz';
import { ThemeColors } from './theme';
import { Avatar, useTheme } from './ui';
import { getMembers } from './workspaceData';

const ATTENDANCE: Record<string, string> = {
  lunch: '🍴 At lunch',
  tea: '☕ Tea break',
  away: '🙋 Away',
  out_for_work: '💼 Out for work',
};

/** A heads-up about someone who may not hear the alert (the same order as the web app); null when nothing is in the way. */
function heads(person: User, online: Set<number> | null): string | null {
  if (person.in_dnd) return '🔕 Notifications paused: gets a notification only';

  const state = person.attendance?.state;

  if (person.attendance?.flag) return `${person.attendance.flag.icon} ${person.attendance.flag.label}`;
  if (state && state !== 'working' && state !== 'off') return ATTENDANCE[state] ?? null;
  if (state === 'off') return '💤 Checked out';
  if (online && !online.has(person.id)) return 'Offline: gets a push notification';

  return null;
}

/**
 * The sender: pick people and a reason, then watch the answers (the same steps as the web app's Buzz dialog).
 * The server decides who may be buzzed; its own message is shown when it refuses.
 */
export default function BuzzSend({
  visible,
  slug,
  channelId,
  initialIds,
  onClose,
}: {
  visible: boolean;
  slug: string;
  channelId: number | null;
  initialIds: number[];
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const lift = useKeyboardLift();
  const me = getSession()?.user;
  const { sent } = useBuzz();

  const [ids, setIds] = useState<number[]>(initialIds);
  const [reason, setReason] = useState<BuzzReason>('client_call');
  const [message, setMessage] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [batch, setBatch] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [stopping, setStopping] = useState(false);
  const [online, setOnline] = useState<Set<number> | null>(null);
  const [, setTick] = useState(0);

  // Who is online right now, for the "Offline: gets a push notification" warning (left out until it is known).
  useEffect(() => {
    if (!visible) return;

    setOnline(null);

    return watchOnline(slug, setOnline);
  }, [visible, slug]);

  // Every time it opens it starts fresh, with the conversation's people ready.
  useEffect(() => {
    if (!visible) return;

    setIds(initialIds);
    setReason('client_call');
    setMessage('');
    setQuery('');
    setError(null);
    setBatch(null);
    setSkipped([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // Count down the ringing ones.
  useEffect(() => {
    if (!batch) return;

    const timer = setInterval(() => setTick((n) => n + 1), 1000);

    return () => clearInterval(timer);
  }, [batch]);

  const people = getMembers().filter((member) => member.id !== me?.id && member.id > 0);
  const chosen = ids.map((id) => people.find((person) => person.id === id)).filter((person): person is User => !!person);
  const suggestions = useMemo(() => {
    const needle = query.trim().toLowerCase();

    if (!needle) return [];

    return people
      .filter((person) => !ids.includes(person.id) && (person.name.toLowerCase().includes(needle) || (person.display_name ?? '').toLowerCase().includes(needle)))
      .slice(0, 6);
  }, [people, ids, query]);

  const send = async () => {
    if (ids.length === 0 || busy) return;

    setBusy(true);
    setError(null);

    try {
      const result = await sendBuzz(slug, { recipientIds: ids, reason, message, channelId });

      setBatch(result.batch);
      setSkipped(result.skipped);
    } catch (e) {
      setError((e as Error).message || 'Could not send the buzz. Try again.');
    }

    setBusy(false);
  };

  const results = batch ? sent.filter((buzz) => buzz.batch === batch) : [];
  const anyRinging = results.some((buzz) => !buzz.reply && !buzz.quiet && buzz.status !== 'cancelled' && secondsLeft(buzz.expires_at) > 0);

  const stop = async () => {
    if (!batch) return;

    setStopping(true);

    try {
      await stopBuzz(slug, batch);
    } catch {
      setError('Could not stop the buzz. Try again.');
    }

    setStopping(false);
  };

  // The sheet never grows taller than the room above the keyboard, so its buttons stay on screen.
  const fit = { maxHeight: Math.min(window.height * 0.92, window.height - lift - insets.top - 24) };

  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible={visible}>
      <View style={styles.backdrop}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ paddingBottom: lift }}>
          <View style={[styles.sheet, fit]}>
            <View style={styles.head}>
              <Text accessibilityRole="header" style={styles.heading}>
                ⚡ {batch ? 'Buzz sent' : 'Buzz'}
              </Text>
              <Pressable accessibilityLabel="Close" accessibilityRole="button" hitSlop={10} onPress={onClose}>
                <Text style={styles.close}>✕</Text>
              </Pressable>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled" style={styles.body}>
              {batch ? (
                <>
                  <Text style={styles.sub}>
                    {reasonOf(reason).icon} {reasonOf(reason).label}
                    {message.trim() ? ` · “${message.trim()}”` : ''}
                  </Text>
                  {results.map((buzz) => {
                    const answer = REPLIES.find((item) => item.key === buzz.reply);
                    const left = secondsLeft(buzz.expires_at);

                    return (
                      <View key={buzz.id} style={styles.resultRow}>
                        {buzz.recipient && <Avatar size={34} user={buzz.recipient} />}
                        <Text numberOfLines={1} style={styles.resultName}>
                          {buzz.recipient?.name}
                        </Text>
                        <Text style={[styles.status, answer && buzz.reply !== 'cant' && styles.statusGood, !answer && left > 0 && !buzz.quiet && buzz.status !== 'cancelled' && styles.statusRinging]}>
                          {answer
                            ? `${answer.icon} ${answer.done}`
                            : buzz.status === 'cancelled'
                              ? '✕ Stopped'
                              : buzz.quiet
                                ? '🔕 Notified only'
                                : left > 0
                                  ? `Ringing · ${left}s`
                                  : 'Not answered'}
                        </Text>
                      </View>
                    );
                  })}
                  {skipped.length > 0 && <Text style={styles.note}>Not buzzed again (buzzed a moment ago): {skipped.join(', ')}</Text>}
                  {error && <Text style={styles.error}>{error}</Text>}
                </>
              ) : (
                <>
                  <Text style={styles.label}>Who</Text>
                  <View style={styles.chips}>
                    {chosen.map((person) => (
                      <Pressable
                        key={person.id}
                        accessibilityLabel={`Remove ${person.name}`}
                        accessibilityRole="button"
                        onPress={() => setIds((current) => current.filter((id) => id !== person.id))}
                        style={styles.chip}
                      >
                        <Avatar size={22} user={person} />
                        <Text style={styles.chipText}>{person.display_name || person.name} ✕</Text>
                      </Pressable>
                    ))}
                  </View>
                  <TextInput
                    accessibilityLabel="Add people to buzz"
                    onChangeText={setQuery}
                    placeholder={ids.length ? 'Add more people...' : 'Add people to buzz'}
                    placeholderTextColor={colors.muted}
                    style={styles.input}
                    value={query}
                  />
                  {suggestions.map((person) => (
                    <Pressable
                      key={person.id}
                      accessibilityRole="button"
                      onPress={() => {
                        setIds((current) => [...current, person.id]);
                        setQuery('');
                      }}
                      style={styles.suggestion}
                    >
                      <Avatar size={26} user={person} />
                      <Text style={styles.suggestionText}>{person.display_name || person.name}</Text>
                      <Text style={styles.plus}>+</Text>
                    </Pressable>
                  ))}
                  {chosen.map((person) => {
                    const warning = heads(person, online);

                    return warning ? (
                      <Text key={person.id} style={styles.warn}>
                        ⚠️ {person.display_name || person.name}: {warning}
                      </Text>
                    ) : null;
                  })}

                  <Text style={styles.label}>Why</Text>
                  <View style={styles.reasons}>
                    {REASONS.map((item) => {
                      const on = reason === item.key;

                      return (
                        <Pressable key={item.key} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => setReason(item.key)} style={styles.reasonWrap}>
                          {on ? (
                            <LinearGradient colors={[item.from, item.to]} end={{ x: 1, y: 1 }} start={{ x: 0, y: 0 }} style={styles.reason}>
                              <Text style={styles.reasonIcon}>{item.icon}</Text>
                              <Text style={[styles.reasonText, styles.reasonTextOn]}>{item.label}</Text>
                            </LinearGradient>
                          ) : (
                            <View style={[styles.reason, styles.reasonOff]}>
                              <Text style={styles.reasonIcon}>{item.icon}</Text>
                              <Text style={styles.reasonText}>{item.label}</Text>
                            </View>
                          )}
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={styles.label}>Message {reason !== 'custom' && <Text style={styles.optional}>(optional)</Text>}</Text>
                  <TextInput
                    accessibilityLabel="Buzz message"
                    maxLength={200}
                    multiline
                    onChangeText={setMessage}
                    placeholder={reason === 'client_call' ? 'e.g. ABC client is on the line' : 'What do you need?'}
                    placeholderTextColor={colors.muted}
                    style={[styles.input, styles.messageInput]}
                    value={message}
                  />
                  {error && <Text style={styles.error}>{error}</Text>}
                  <Text style={styles.note}>Rings full screen for 30 seconds.</Text>
                </>
              )}
            </ScrollView>

            <View style={styles.actions}>
              {batch ? (
                <>
                  {anyRinging && (
                    <Pressable accessibilityRole="button" disabled={stopping} onPress={stop} style={[styles.stop, stopping && styles.off]}>
                      <Text style={styles.stopText}>{stopping ? 'Stopping...' : '✕ Stop buzzing'}</Text>
                    </Pressable>
                  )}
                  <Pressable accessibilityRole="button" onPress={onClose} style={styles.secondary}>
                    <Text style={styles.secondaryText}>Done</Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <Pressable accessibilityRole="button" onPress={onClose} style={styles.secondary}>
                    <Text style={styles.secondaryText}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy || ids.length === 0 || (reason === 'custom' && !message.trim())}
                    onPress={send}
                    style={[styles.send, (busy || ids.length === 0 || (reason === 'custom' && !message.trim())) && styles.off]}
                  >
                    <Text style={styles.sendText}>⚡ Buzz {ids.length > 1 ? `${ids.length} people` : 'now'}</Text>
                  </Pressable>
                </>
              )}
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { backgroundColor: 'rgba(0,0,0,0.6)', flex: 1, justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.cardBg, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
    head: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
    heading: { color: colors.text, fontSize: 22, fontWeight: '800' },
    close: { color: colors.muted, fontSize: 20, fontWeight: '700' },
    body: { flexGrow: 0 },
    label: { color: colors.text, fontSize: 15, fontWeight: '700', marginBottom: 8, marginTop: 14 },
    optional: { color: colors.muted, fontWeight: '400' },
    sub: { color: colors.textSecondary, fontSize: 14, marginBottom: 10 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { alignItems: 'center', backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, flexDirection: 'row', gap: 6, paddingHorizontal: 10, paddingVertical: 6 },
    chipText: { color: colors.text, fontSize: 14, fontWeight: '600' },
    input: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 10, borderWidth: 1, color: colors.text, fontSize: 16, marginTop: 8, padding: 12 },
    messageInput: { minHeight: 70, textAlignVertical: 'top' },
    suggestion: { alignItems: 'center', flexDirection: 'row', gap: 10, paddingVertical: 8 },
    suggestionText: { color: colors.text, flex: 1, fontSize: 15, fontWeight: '600' },
    plus: { color: colors.muted, fontSize: 20 },
    warn: { color: '#b45309', fontSize: 13, marginTop: 6 },
    reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    reasonWrap: { width: '47.5%' },
    reason: { alignItems: 'center', borderRadius: 14, gap: 4, paddingVertical: 14 },
    reasonOff: { backgroundColor: colors.inputBg, borderColor: colors.line, borderWidth: 1 },
    reasonIcon: { fontSize: 24 },
    reasonText: { color: colors.text, fontSize: 14, fontWeight: '700' },
    reasonTextOn: { color: '#ffffff' },
    note: { color: colors.muted, fontSize: 13, marginTop: 12 },
    error: { color: colors.danger, fontSize: 14, marginTop: 10 },
    resultRow: { alignItems: 'center', borderBottomColor: colors.line, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', gap: 10, paddingVertical: 10 },
    resultName: { color: colors.text, flex: 1, fontSize: 16, fontWeight: '600' },
    status: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
    statusGood: { color: '#059669' },
    statusRinging: { color: '#d97706' },
    actions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginTop: 16 },
    secondary: { borderColor: colors.line, borderRadius: 10, borderWidth: 1, paddingHorizontal: 18, paddingVertical: 12 },
    secondaryText: { color: colors.text, fontSize: 16, fontWeight: '700' },
    send: { backgroundColor: '#ea580c', borderRadius: 10, paddingHorizontal: 20, paddingVertical: 12 },
    sendText: { color: '#ffffff', fontSize: 16, fontWeight: '800' },
    stop: { borderColor: colors.danger, borderRadius: 10, borderWidth: 1, paddingHorizontal: 18, paddingVertical: 12 },
    stopText: { color: colors.danger, fontSize: 16, fontWeight: '700' },
    off: { opacity: 0.45 },
  });
