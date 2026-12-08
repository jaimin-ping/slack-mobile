import { useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import { BreakType, ENTRY_COLOR, ENTRY_ICON } from './attendance';
import { useKeyboardLift } from './keyboardLift';
import TimePickerSheet from './TimePickerSheet';
import { clock, minutesUntil, toClockTime } from './time';

const COPY: Record<BreakType, { title: string; button: string; hint: string; placeholder?: string }> = {
  lunch: { title: 'Start Lunch Break', button: 'Start Lunch Break', hint: 'Default duration is {n} minutes. You can adjust the back time.' },
  tea: { title: 'Start Tea Break', button: 'Start Tea Break', hint: 'Default duration is {n} minutes. You can adjust the back time.' },
  away: { title: 'Set yourself Away', button: 'Go Away', hint: 'Tell people why, and when you expect to be back.', placeholder: 'Reason (e.g. Doctor)' },
  out_for_work: { title: 'Out for work', button: 'Start', hint: 'Where are you going, and when do you expect to be back?', placeholder: 'Where (e.g. Client visit)' },
};

/** Quick lengths in minutes, so the usual choices are one tap. */
const QUICK: Record<BreakType, number[]> = {
  lunch: [30, 45, 60, 90],
  tea: [10, 15, 20, 30],
  away: [15, 30, 60, 120],
  out_for_work: [30, 60, 120, 180],
};

/** The server accepts a break of 1 to 720 minutes; the steppers keep it between 5 minutes and 12 hours. */
const MIN = 5;
const MAX = 720;
const STEP = 5;

const length = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`);

/**
 * Starting a break: when you expect to be back (a big "Back at" time with minus / plus, quick lengths, or an exact time on the
 * wheels) and, for Away and Out for work, a short note. The phone always sends the planned minutes, so the countdown, the "over"
 * mark and the "time is up" reminder all work, the same as the web app.
 */
export default function BreakSheet({
  type,
  defaultMinutes,
  busy,
  onCancel,
  onStart,
}: {
  type: BreakType | null;
  /** Lunch and tea lengths from the workspace; Away and Out for work start at 30. */
  defaultMinutes: number;
  busy: boolean;
  onCancel: () => void;
  onStart: (minutes: number, note: string | null) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const lift = useKeyboardLift();
  const [minutes, setMinutes] = useState(defaultMinutes);
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Every time it opens it starts from the default length.
  useEffect(() => {
    if (!type) return;

    setMinutes(defaultMinutes);
    setNote('');
    setPicking(false);
    setError(null);
  }, [type, defaultMinutes]);

  if (!type) return null;

  // The sheet never grows taller than the room above the keyboard, so the buttons stay on screen.
  const fit = { maxHeight: Math.min(640, window.height - lift - insets.top - 24), paddingBottom: lift ? 12 : insets.bottom + 16 };
  const copy = COPY[type];
  const accent = ENTRY_COLOR[type];
  const backAt = new Date(Date.now() + minutes * 60_000);
  // A time of day (not a length) for the wheels: the one shown now, so they open on what is on screen.
  const chips =Array.from(new Set([...QUICK[type], defaultMinutes])).sort((a, b) => a - b);
  const change = (next: number) => {
    setError(null);
    setMinutes(Math.min(MAX, Math.max(MIN, next)));
  };

  return (
    <Modal animationType="slide" onRequestClose={onCancel} transparent visible>
      <Pressable onPress={onCancel} style={styles.backdrop} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ paddingBottom: lift }}>
        <View style={[styles.sheet, fit]}>
        <ScrollView bounces={false} contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled" style={styles.scroll}>
          <View style={styles.head}>
            <View style={[styles.badge, { backgroundColor: `${accent}29` }]}>
              <Text style={styles.badgeIcon}>{ENTRY_ICON[type]}</Text>
            </View>
            <View style={styles.headText}>
              <Text accessibilityRole="header" style={styles.title}>
                {copy.title}
              </Text>
              <Text style={styles.hint}>{copy.hint.replace('{n}', String(defaultMinutes))}</Text>
            </View>
          </View>

          {copy.placeholder && (
            <TextInput
              accessibilityLabel="Note"
              maxLength={150}
              onChangeText={setNote}
              placeholder={copy.placeholder}
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={note}
            />
          )}

          {/* When you expect to be back */}
          <View style={styles.backCard}>
            <Text style={styles.label}>Expected back time</Text>
            <View style={styles.stepper}>
              <Pressable accessibilityLabel="5 minutes less" accessibilityRole="button" disabled={minutes <= MIN} onPress={() => change(minutes - STEP)} style={[styles.round, minutes <= MIN && styles.off]}>
                <Text style={styles.roundText}>−</Text>
              </Pressable>
              <View style={styles.timeBox}>
                <Text style={[styles.time, { color: accent }]}>{clock(backAt)}</Text>
                <Text style={styles.timeSub}>in {length(minutes)}</Text>
              </View>
              <Pressable accessibilityLabel="5 minutes more" accessibilityRole="button" disabled={minutes >= MAX} onPress={() => change(minutes + STEP)} style={[styles.round, minutes >= MAX && styles.off]}>
                <Text style={styles.roundText}>+</Text>
              </Pressable>
            </View>

            <View style={styles.chips}>
              {chips.map((value) => (
                <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: value === minutes }} onPress={() => setMinutes(value)} style={[styles.chip, value === minutes && { backgroundColor: accent, borderColor: accent }]}>
                  <Text style={[styles.chipText, value === minutes && styles.chipTextOn]}>{length(value)}</Text>
                </Pressable>
              ))}
            </View>

            <Pressable accessibilityRole="button" onPress={() => setPicking(true)} style={styles.exact}>
              <Text style={styles.exactText}>🕒 Pick an exact time</Text>
            </Pressable>
            {error && (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            )}
          </View>

        </ScrollView>

          {/* Fixed below the scrolling part, so the keyboard never hides the buttons. */}
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" onPress={onCancel} style={styles.cancel}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => onStart(minutes, note.trim() || null)} style={[styles.start, { backgroundColor: accent }, busy && styles.off]}>
              <Text style={styles.startText}>{busy ? 'Starting…' : copy.button}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>

      <TimePickerSheet
        inline
        onCancel={() => setPicking(false)}
        onDone={(value) => {
          // A time that has already passed today means tomorrow, as on the web; more than 12 hours away is not allowed.
          const wait = minutesUntil(value);

          setPicking(false);

          if (wait > MAX) {
            setError('Pick a back time within the next 12 hours.');

            return;
          }

          setError(null);
          setMinutes(wait);
        }}
        title="Expected back time"
        value={toClockTime(backAt)}
        visible={picking}
      />
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { backgroundColor: 'rgba(0,0,0,0.55)', flex: 1 },
    sheet: { backgroundColor: colors.cardBg, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 20, paddingTop: 20 },
    scroll: { flexShrink: 1 },
    scrollBody: { paddingBottom: 4 },
    head: { alignItems: 'center', flexDirection: 'row', gap: 12 },
    badge: { alignItems: 'center', borderRadius: 16, height: 52, justifyContent: 'center', width: 52 },
    badgeIcon: { fontSize: 26 },
    headText: { flex: 1 },
    title: { color: colors.text, fontSize: 20, fontWeight: '800' },
    hint: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, marginTop: 2 },
    input: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, color: colors.text, fontSize: 16, marginTop: 14, padding: 12 },
    backCard: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, marginTop: 16, padding: 16 },
    label: { color: colors.muted, fontSize: 12, fontWeight: '700', textAlign: 'center', textTransform: 'uppercase' },
    stepper: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
    round: { alignItems: 'center', backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 26, borderWidth: 1, height: 52, justifyContent: 'center', width: 52 },
    roundText: { color: colors.text, fontSize: 28, fontWeight: '600', lineHeight: 32 },
    timeBox: { alignItems: 'center', flex: 1 },
    time: { fontSize: 38, fontVariant: ['tabular-nums'], fontWeight: '800' },
    timeSub: { color: colors.textSecondary, fontSize: 14, fontWeight: '600', marginTop: 2 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center', marginTop: 14 },
    chip: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 18, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 8 },
    chipText: { color: colors.text, fontSize: 14, fontWeight: '700' },
    chipTextOn: { color: '#ffffff' },
    exact: { alignItems: 'center', marginTop: 12, padding: 8 },
    exactText: { color: colors.accent, fontSize: 15, fontWeight: '700' },
    error: { color: colors.danger, fontSize: 14, fontWeight: '600', marginTop: 4, textAlign: 'center' },
    actions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginTop: 16 },
    cancel: { borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 13 },
    cancelText: { color: colors.text, fontSize: 16, fontWeight: '700' },
    start: { borderRadius: 12, paddingHorizontal: 22, paddingVertical: 13 },
    startText: { color: '#ffffff', fontSize: 16, fontWeight: '800' },
    off: { opacity: 0.45 },
  });
