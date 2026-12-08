import { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError } from '../api';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import { LeaveItem } from './cardTypes';
import { parseDay } from './DatePickerSheet';
import { useKeyboardLift } from './keyboardLift';
import { duration } from './leaveConfig';
import { toneStyle } from './PingTeamCards';
import { isoDay } from './time';

const MINUTES = [0, 15, 30, 45];

/**
 * "I worked on this leave": which day of an approved leave, how long, and what. HR or an admin approves it, then it shows on the
 * leave. Only days that have come count (Sundays are off), and a day with work already waiting cannot get a second one.
 */
export default function LeaveWorkedSheet({ leave, slug, onClose, onSaved }: { leave: LeaveItem; slug: string; onClose: () => void; onSaved: () => void }) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const lift = useKeyboardLift();
  const window = useWindowDimensions();
  const accent = toneStyle('emerald', colors, isDark);

  const today = isoDay(new Date());
  const days = useMemo(() => {
    const list: string[] = [];

    for (const day = parseDay(leave.start_date); isoDay(day) <= leave.end_date && isoDay(day) <= today; day.setDate(day.getDate() + 1)) {
      if (day.getDay() !== 0) list.push(isoDay(day));
    }

    return list;
  }, [leave.start_date, leave.end_date, today]);
  // Days that already have work waiting for HR: the server refuses a second one.
  const waiting = useMemo(() => new Set((leave.changes ?? []).filter((change) => change.kind === 'worked' && change.status === 'pending').map((change) => String(change.data.date ?? ''))), [leave.changes]);

  // The latest day with nothing already waiting.
  const [date, setDate] = useState(() => [...days].reverse().find((day) => !waiting.has(day)) ?? days[days.length - 1] ?? '');
  const [hours, setHours] = useState(1);
  const [minutes, setMinutes] = useState(0);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const total = hours * 60 + minutes;

  const submit = async () => {
    if (busy) return;

    if (!date) return setError('Pick the day you worked.');
    if (waiting.has(date)) return setError('Work for that day is already waiting for approval.');
    if (total < 5) return setError('Add how long you worked.');
    if (total > 960) return setError('A day can hold at most 16 hours.');

    setBusy(true);
    setError(null);

    try {
      await api(`/w/${slug}/leaves/${leave.id}/worked`, 'POST', { date, minutes: total, note: note.trim() || null });
      onSaved();
      onClose();
    } catch (e) {
      const failure = e as ApiError;

      setError(Object.values(failure.errors ?? {})[0]?.[0] ?? failure.message ?? 'Could not send. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      animationType="slide"
      onRequestClose={() => {
        if (!busy) onClose();
      }}
      transparent
      visible
    >
      <Pressable
        onPress={() => {
          if (!busy) onClose();
        }}
        style={styles.backdrop}
      />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ paddingBottom: lift }}>
        <View style={[styles.sheet, { maxHeight: Math.min(700, window.height - lift - insets.top - 24), paddingBottom: lift ? 12 : insets.bottom + 12 }]}>
          <ScrollView bounces={false} contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled" style={styles.scroll}>
            <View style={styles.head}>
              <View style={[styles.badge, { backgroundColor: accent.bg }]}>
                <Text style={styles.badgeIcon}>💼</Text>
              </View>
              <View style={styles.headText}>
                <Text accessibilityRole="header" style={styles.title}>
                  I worked on this leave
                </Text>
                <Text style={styles.hint}>HR or an admin approves it, then it shows on your leave.</Text>
              </View>
            </View>

            {days.length === 0 ? (
              <Text style={styles.empty}>You can add work once a day of this leave has come.</Text>
            ) : (
              <>
                <Text style={styles.label}>Day</Text>
                <View style={styles.chips}>
                  {days.map((day) => {
                    const on = date === day;
                    const held = waiting.has(day);

                    return (
                      <Pressable
                        key={day}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: on, disabled: held }}
                        disabled={held}
                        onPress={() => {
                          setDate(day);
                          setError(null);
                        }}
                        style={[styles.chip, on && { backgroundColor: accent.bg, borderColor: accent.fg }, held && styles.off]}
                      >
                        <Text style={[styles.chipText, on && { color: colors.text }]}>
                          {parseDay(day).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}
                          {held ? ' · waiting' : ''}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={styles.label}>How long</Text>
                <View style={styles.stepper}>
                  <Pressable accessibilityLabel="One hour less" accessibilityRole="button" disabled={hours <= 0} onPress={() => setHours(hours - 1)} style={[styles.round, hours <= 0 && styles.off]}>
                    <Text style={styles.roundText}>−</Text>
                  </Pressable>
                  <Text style={styles.hours}>{hours}h</Text>
                  <Pressable accessibilityLabel="One hour more" accessibilityRole="button" disabled={hours >= 16} onPress={() => setHours(hours + 1)} style={[styles.round, hours >= 16 && styles.off]}>
                    <Text style={styles.roundText}>+</Text>
                  </Pressable>
                  <View style={styles.minutes}>
                    {MINUTES.map((value) => (
                      <Pressable key={value} accessibilityRole="radio" accessibilityState={{ selected: minutes === value }} onPress={() => setMinutes(value)} style={[styles.minute, minutes === value && { backgroundColor: colors.action, borderColor: colors.action }]}>
                        <Text style={[styles.minuteText, minutes === value && styles.minuteTextOn]}>{String(value).padStart(2, '0')}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
                {total >= 5 && <Text style={[styles.total, total > 960 && { color: colors.danger }]}>{total > 960 ? 'Max 16h' : duration(total)}</Text>}

                <Text style={styles.label}>
                  What did you work on? <Text style={styles.optional}>(optional)</Text>
                </Text>
                <TextInput
                  accessibilityLabel="What did you work on"
                  maxLength={500}
                  multiline
                  onChangeText={setNote}
                  placeholder="e.g. Fixed the POS sync issue for a client"
                  placeholderTextColor={colors.muted}
                  style={styles.input}
                  value={note}
                />
              </>
            )}

            {error && (
              <Text accessibilityRole="alert" style={styles.formError}>
                {error}
              </Text>
            )}
          </ScrollView>

          <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={onClose} style={styles.cancel}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            {days.length > 0 && (
              <Pressable accessibilityRole="button" disabled={busy} onPress={submit} style={[styles.submit, busy && styles.off]}>
                <Text style={styles.submitText}>{busy ? 'Sending…' : 'Send for approval'}</Text>
              </Pressable>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { backgroundColor: 'rgba(0,0,0,0.55)', flex: 1 },
    sheet: { backgroundColor: colors.cardBg, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 20, paddingTop: 20 },
    scroll: { flexGrow: 0, flexShrink: 1 },
    scrollBody: { paddingBottom: 8 },
    head: { alignItems: 'center', flexDirection: 'row', gap: 12 },
    badge: { alignItems: 'center', borderRadius: 16, height: 52, justifyContent: 'center', width: 52 },
    badgeIcon: { fontSize: 26 },
    headText: { flex: 1 },
    title: { color: colors.text, fontSize: 20, fontWeight: '800' },
    hint: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, marginTop: 2 },
    empty: { backgroundColor: colors.inputBg, borderRadius: 12, color: colors.textSecondary, fontSize: 14, marginTop: 16, padding: 14 },
    label: { color: colors.text, fontSize: 14, fontWeight: '800', marginBottom: 6, marginTop: 16 },
    optional: { color: colors.muted, fontWeight: '400' },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 9 },
    chipText: { color: colors.textSecondary, fontSize: 14, fontWeight: '700' },
    stepper: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    round: { alignItems: 'center', backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 22, borderWidth: 1, height: 44, justifyContent: 'center', width: 44 },
    roundText: { color: colors.text, fontSize: 24, lineHeight: 28 },
    hours: { color: colors.text, fontSize: 22, fontVariant: ['tabular-nums'], fontWeight: '800', minWidth: 44, textAlign: 'center' },
    minutes: { flexDirection: 'row', gap: 6, marginLeft: 6 },
    minute: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingHorizontal: 11, paddingVertical: 9 },
    minuteText: { color: colors.text, fontSize: 14, fontWeight: '700' },
    minuteTextOn: { color: '#ffffff' },
    total: { color: colors.accent, fontSize: 14, fontWeight: '800', marginTop: 8 },
    input: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, color: colors.text, fontSize: 16, minHeight: 64, padding: 12, textAlignVertical: 'top' },
    formError: { backgroundColor: 'rgba(220,38,38,0.14)', borderRadius: 10, color: colors.danger, fontSize: 14, fontWeight: '600', marginTop: 12, padding: 10 },
    actions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginTop: 10 },
    cancel: { borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 13 },
    cancelText: { color: colors.text, fontSize: 16, fontWeight: '700' },
    submit: { backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 13 },
    submitText: { color: '#ffffff', fontSize: 16, fontWeight: '800' },
    off: { opacity: 0.45 },
  });
