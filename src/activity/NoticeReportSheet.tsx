import { ComponentRef, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError, personName, User } from '../api';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import DatePickerSheet, { longDay } from './DatePickerSheet';
import { useKeyboardLift } from './keyboardLift';
import { NOTICE_CONFIG, NoticeKind } from './noticeConfig';
import PeoplePickerSheet from './PeoplePickerSheet';
import { toneStyle } from './PingTeamCards';
import TimePickerSheet from './TimePickerSheet';
import { clockText, fromServerTime, isoDay, toServerTime } from './time';

type FieldErrors = Partial<Record<'date' | 'time' | 'reason' | 'inform_ids' | 'form', string>>;

/**
 * "Report late coming" / "Report early going": the day, when, why, and who to tell. HR and the people picked are told in Ping Team;
 * there is nothing to approve. The same rules as the web app (a day from a week back to two months ahead, a reason of 3 letters or
 * more, at least one person to inform).
 */
export default function NoticeReportSheet({ kind, slug, meId, people, onClose, onSaved }: { kind: NoticeKind; slug: string; meId: number; people: User[]; onClose: () => void; onSaved: () => void }) {
  const config = NOTICE_CONFIG[kind];
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  // On Android the dialog does not move for the keyboard by itself: the sheet is lifted above it and shortened to fit (it scrolls).
  const lift = useKeyboardLift();
  const window = useWindowDimensions();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);

  const [date, setDate] = useState(() => isoDay(new Date()));
  const [time, setTime] = useState('');
  const [reason, setReason] = useState('');
  const [informs, setInforms] = useState<number[]>([]);
  const [picking, setPicking] = useState<'date' | 'time' | 'people' | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});

  const others = useMemo(() => people.filter((person) => person.id !== meId && person.id > 0), [people, meId]);
  const names = informs.map((id) => others.find((person) => person.id === id)).filter((person): person is User => Boolean(person)).map((person) => personName(person));
  const weekBack = isoDay(new Date(Date.now() - 7 * 86_400_000));
  const twoMonths = isoDay(new Date(Date.now() + 60 * 86_400_000));
  const accent = toneStyle(config.tone, colors, isDark);

  // Fixing a field takes its error away at once.
  const pickTime = (value: string) => {
    setTime(value);
    setErrors((current) => ({ ...current, time: undefined }));
  };
  const writeReason = (value: string) => {
    setReason(value);
    setErrors((current) => ({ ...current, reason: undefined }));
  };

  const submit = async () => {
    const local: FieldErrors = {};

    if (!date) local.date = 'Pick the day.';
    if (!time) local.time = kind === 'late' ? 'When will you arrive?' : 'When will you leave?';
    if (reason.trim().length < 3) local.reason = 'Tell us briefly why.';
    if (informs.length === 0) local.inform_ids = 'Pick at least one team member to inform.';

    setErrors(local);

    if (Object.keys(local).length) return;

    setBusy(true);

    try {
      await api(`/w/${slug}/time-notices`, 'POST', { type: kind, date, time, reason: reason.trim(), inform_ids: informs });
      onSaved();
      onClose();
    } catch (e) {
      const failure = e as ApiError;
      const next: FieldErrors = {};

      Object.entries(failure.errors ?? {}).forEach(([key, messages]) => {
        next[(key.startsWith('inform_ids') ? 'inform_ids' : key) as keyof FieldErrors] = messages[0];
      });

      setErrors(Object.keys(next).length ? next : { form: failure.message || 'Could not send. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  const error = (key: keyof FieldErrors) =>
    errors[key] ? (
      <Text accessibilityRole="alert" style={styles.error}>
        {errors[key]}
      </Text>
    ) : null;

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
        {/* The buttons sit under the scrolling part, so the keyboard can never hide them. */}
        <View style={[styles.sheet, { maxHeight: Math.min(720, window.height - lift - insets.top - 24), paddingBottom: lift ? 12 : insets.bottom + 12 }]}>
        <ScrollView ref={scroller} bounces={false} contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled" style={styles.scroll}>
          <View style={styles.head}>
            <View style={[styles.badge, { backgroundColor: accent.bg }]}>
              <Text style={styles.badgeIcon}>{config.icon}</Text>
            </View>
            <View style={styles.headText}>
              <Text accessibilityRole="header" style={styles.title}>
                Report {config.lower}
              </Text>
              <Text style={styles.hint}>{kind === 'late' ? 'Let HR and your team know you’ll be in later.' : 'Let HR and your team know you’ll leave early.'}</Text>
            </View>
          </View>

          <Text style={styles.label}>Date *</Text>
          <Pressable accessibilityLabel={`Date ${longDay(date)}`} accessibilityRole="button" onPress={() => setPicking('date')} style={styles.field}>
            <Text style={styles.fieldText}>📅 {longDay(date)}</Text>
          </Pressable>
          {error('date')}

          <Text style={styles.label}>{config.timeTitle} *</Text>
          <View style={styles.chips}>
            {config.times.map((value) => {
              const on = time === value;

              return (
                <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => pickTime(value)} style={[styles.chip, on && { backgroundColor: colors.action, borderColor: colors.action }]}>
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{clockText(fromServerTime(value))}</Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable accessibilityRole="button" onPress={() => setPicking('time')} style={styles.exact}>
            <Text style={styles.exactText}>🕒 {time && !config.times.includes(time) ? `Exactly ${clockText(fromServerTime(time))}` : 'Or pick an exact time'}</Text>
          </Pressable>
          {error('time')}

          <Text style={styles.label}>Reason *</Text>
          <View style={styles.chips}>
            {config.reasons.map((value) => (
              <Pressable key={value} accessibilityRole="button" onPress={() => writeReason(value.replace(/^\S+\s/, ''))} style={styles.reasonChip}>
                <Text style={styles.reasonText}>{value}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            accessibilityLabel="Reason"
            maxLength={1000}
            multiline
            onChangeText={writeReason}
            // The reason is low on the sheet: keep it in view once the keyboard is up.
            onFocus={() => setTimeout(() => scroller.current?.scrollTo({ y: 260, animated: true }), 250)}
            placeholder={config.placeholder}
            placeholderTextColor={colors.muted}
            style={styles.input}
            value={reason}
          />
          {error('reason')}

          <Text style={styles.label}>Team members to inform *</Text>
          <Pressable accessibilityRole="button" onPress={() => setPicking('people')} style={[styles.field, errors.inform_ids && styles.fieldBad]}>
            <Text numberOfLines={2} style={[styles.fieldText, informs.length === 0 && { color: colors.muted }]}>
              {informs.length === 0 ? '👥 Pick team members' : `👥 ${names.join(', ')}`}
            </Text>
          </Pressable>
          {error('inform_ids')}
          <Text style={styles.small}>• They, and HR, will be notified in Ping Team automatically.</Text>

          {errors.form && (
            <Text accessibilityRole="alert" style={styles.formError}>
              {errors.form}
            </Text>
          )}

        </ScrollView>
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={onClose} style={styles.cancel}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={submit} style={[styles.submit, busy && styles.off]}>
              <Text style={styles.submitText}>{busy ? 'Sending…' : 'Submit'}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>

      {/* The pickers are drawn inline: this sheet already is a window (a window opened inside another can leave a black one behind on Android). */}
      <DatePickerSheet
        inline
        max={twoMonths}
        min={weekBack}
        onCancel={() => setPicking(null)}
        onDone={(value) => {
          setDate(value);
          setErrors((current) => ({ ...current, date: undefined, form: undefined }));
          setPicking(null);
        }}
        title="Date"
        value={date}
        visible={picking === 'date'}
      />
      <TimePickerSheet
        inline
        onCancel={() => setPicking(null)}
        onDone={(value) => {
          setTime(toServerTime(value));
          setErrors((current) => ({ ...current, time: undefined, form: undefined }));
          setPicking(null);
        }}
        title={config.timeTitle}
        value={fromServerTime(time || config.defaultTime)}
        visible={picking === 'time'}
      />
      <PeoplePickerSheet
        inline
        onCancel={() => setPicking(null)}
        onDone={(ids) => {
          setInforms(ids);
          setErrors((current) => ({ ...current, inform_ids: undefined, form: undefined }));
          setPicking(null);
        }}
        people={others}
        title="Team members to inform"
        value={informs}
        visible={picking === 'people'}
      />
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
    label: { color: colors.text, fontSize: 14, fontWeight: '800', marginBottom: 6, marginTop: 16 },
    field: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, padding: 12 },
    fieldBad: { borderColor: colors.danger },
    fieldText: { color: colors.text, fontSize: 15, fontWeight: '600' },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 18, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8 },
    chipText: { color: colors.text, fontSize: 14, fontWeight: '700' },
    chipTextOn: { color: '#ffffff' },
    exact: { paddingVertical: 10 },
    exactText: { color: colors.accent, fontSize: 15, fontWeight: '700' },
    reasonChip: { borderColor: colors.line, borderRadius: 14, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5 },
    reasonText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
    input: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, color: colors.text, fontSize: 16, marginTop: 8, minHeight: 80, padding: 12, textAlignVertical: 'top' },
    error: { color: colors.danger, fontSize: 12, fontWeight: '600', marginTop: 4 },
    small: { color: colors.textSecondary, fontSize: 12, marginTop: 6 },
    formError: { backgroundColor: 'rgba(220,38,38,0.14)', borderRadius: 10, color: colors.danger, fontSize: 14, fontWeight: '600', marginTop: 12, padding: 10 },
    actions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginTop: 10 },
    cancel: { borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 13 },
    cancelText: { color: colors.text, fontSize: 16, fontWeight: '700' },
    submit: { backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 28, paddingVertical: 13 },
    submitText: { color: '#ffffff', fontSize: 16, fontWeight: '800' },
    off: { opacity: 0.45 },
  });
