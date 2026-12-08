import { useMemo, useRef, useState, ComponentRef } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError, personName, User } from '../api';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import { LeaveItem } from './cardTypes';
import DatePickerSheet, { longDay, parseDay } from './DatePickerSheet';
import { useKeyboardLift } from './keyboardLift';
import { daysLabel, HALF_TIMES, LEAVE_TYPES } from './leaveConfig';
import PeoplePickerSheet from './PeoplePickerSheet';
import { toneStyle } from './PingTeamCards';
import TimePickerSheet from './TimePickerSheet';
import { clockText, fromServerTime, isoDay, toServerTime } from './time';

type FieldErrors = Partial<Record<'type' | 'half' | 'from_time' | 'to_time' | 'start_date' | 'end_date' | 'reason' | 'inform_ids' | 'form', string>>;
type Picking = 'start' | 'end' | 'time' | 'people' | null;

/** Leave days between two "YYYY-MM-DD" dates: Sundays are off anyway, so they do not count. */
const countDays = (start: string, end: string) => {
  let count = 0;

  for (const day = parseDay(start); isoDay(day) <= end; day.setDate(day.getDate() + 1)) {
    if (day.getDay() !== 0) count++;
  }

  return count;
};

/**
 * "Apply for Leave", and editing one. A pending leave is changed straight away; an approved one is sent to HR as a change request
 * (until they approve it, the leave stays as it is); HR, admins and the owner editing someone else's leave (`asHr`) save straight
 * away. The same fields and rules as the web app.
 */
export default function LeaveApplySheet({
  slug,
  meId,
  people,
  editing = null,
  asHr = false,
  onClose,
  onSaved,
}: {
  slug: string;
  meId: number;
  people: User[];
  /** Editing this leave. */
  editing?: LeaveItem | null;
  /** HR editing someone else's leave: saved straight away. */
  asHr?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const lift = useKeyboardLift();
  const window = useWindowDimensions();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);

  const [type, setType] = useState<string>(() => (editing && LEAVE_TYPES.some((item) => item.key === editing.type) ? editing.type : ''));
  const [halfDay, setHalfDay] = useState(() => Boolean(editing?.half));
  const [half, setHalf] = useState<'first' | 'second'>(() => editing?.half ?? 'first');
  // A half day says when you are away and when you are available again; the usual half is filled in.
  const [fromTime, setFromTime] = useState<string>(() => editing?.from_time?.slice(0, 5) ?? HALF_TIMES[editing?.half ?? 'first'].from);
  const [toTime, setToTime] = useState<string>(() => editing?.to_time?.slice(0, 5) ?? HALF_TIMES[editing?.half ?? 'first'].to);
  const [start, setStart] = useState(() => editing?.start_date ?? '');
  const [end, setEnd] = useState(() => editing?.end_date ?? '');
  const [reason, setReason] = useState(() => (editing && !editing.auto ? editing.reason : ''));
  const [informs, setInforms] = useState<number[]>(() => editing?.informs.map((person) => person.id) ?? []);
  const [picking, setPicking] = useState<Picking>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);

  const others = useMemo(() => people.filter((person) => person.id !== meId && person.id > 0), [people, meId]);
  const names = informs.map((id) => others.find((person) => person.id === id)).filter((person): person is User => Boolean(person)).map((person) => personName(person));
  const today = isoDay(new Date());
  // Editing can reach back (a leave already going on); a new one starts today or later.
  const earliest = editing ? isoDay(new Date(Date.now() - 60 * 86_400_000)) : today;
  const latest = isoDay(new Date(Date.now() + 365 * 86_400_000));
  const days = halfDay ? (start ? 0.5 : 0) : start && end && end >= start ? countDays(start, end) : 0;
  const accent = toneStyle('emerald', colors, isDark);

  const clear = (key: keyof FieldErrors) => setErrors((current) => ({ ...current, [key]: undefined, form: undefined }));

  const pickHalf = (value: 'first' | 'second') => {
    setHalf(value);
    setFromTime(HALF_TIMES[value].from);
    setToTime(HALF_TIMES[value].to);
    clear('half');
  };

  const submit = async () => {
    const local: FieldErrors = {};

    if (!type) local.type = 'Pick a leave type.';
    if (!start) local.start_date = 'Pick a start date.';
    if (!halfDay && !end) local.end_date = 'Pick an end date.';
    if (reason.trim().length < 3) local.reason = 'Tell us briefly why.';
    if (!editing && informs.length === 0) local.inform_ids = 'Pick at least one team member to inform.';
    if (halfDay && half === 'first' && !toTime) local.to_time = 'Add the time you are back.';
    if (halfDay && half === 'second' && !fromTime) local.from_time = 'Add the time you will be away from.';

    setErrors(local);

    if (Object.keys(local).length) return;

    setBusy(true);

    try {
      await api(editing ? `/w/${slug}/leaves/${editing.id}/edit` : `/w/${slug}/leaves`, 'POST', {
        type,
        half: halfDay ? half : null,
        // First half: only when they are back. Second half: only from when they are away.
        from_time: halfDay && half === 'second' ? fromTime : null,
        to_time: halfDay && half === 'first' ? toTime : null,
        start_date: start,
        end_date: halfDay ? start : end,
        reason: reason.trim(),
        inform_ids: informs,
      });
      onSaved();
      onClose();
    } catch (e) {
      const failure = e as ApiError;
      const next: FieldErrors = {};

      Object.entries(failure.errors ?? {}).forEach(([key, messages]) => {
        const field = key.startsWith('inform_ids') ? 'inform_ids' : key === 'leave' ? 'form' : key;

        next[field as keyof FieldErrors] = messages[0];
      });

      setErrors(Object.keys(next).length ? next : { form: failure.message || 'Could not send the request. Try again.' });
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

  const dateField = (label: string, value: string, which: 'start' | 'end', problem?: string) => (
    <View style={styles.dateCell}>
      {!halfDay && <Text style={styles.small}>{label}</Text>}
      <Pressable accessibilityLabel={`${label} ${value ? longDay(value) : 'not picked'}`} accessibilityRole="button" onPress={() => setPicking(which)} style={[styles.field, problem && styles.fieldBad]}>
        <Text style={[styles.fieldText, !value && { color: colors.muted }]}>{value ? `📅 ${parseDay(value).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}` : '📅 Pick a date'}</Text>
      </Pressable>
      {problem && (
        <Text accessibilityRole="alert" style={styles.error}>
          {problem}
        </Text>
      )}
    </View>
  );

  const title = editing ? (asHr ? `Edit ${editing.user?.name ?? 'their'}’s leave` : editing.status === 'pending' ? 'Edit leave request' : 'Request a change') : 'Apply for Leave';
  const subtitle =
    editing && asHr
      ? 'Saved straight away (no approval needed); they are told in Ping Team.'
      : editing
        ? editing.status === 'pending'
          ? 'Changes save straight away; HR sees the new version.'
          : 'HR or an admin approves the change; until then your leave stays as it is.'
        : 'Fill in the details for your leave request';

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
        <View style={[styles.sheet, { maxHeight: Math.min(760, window.height - lift - insets.top - 24), paddingBottom: lift ? 12 : insets.bottom + 12 }]}>
          <ScrollView ref={scroller} bounces={false} contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled" style={styles.scroll}>
            <View style={styles.head}>
              <View style={[styles.badge, { backgroundColor: accent.bg }]}>
                <Text style={styles.badgeIcon}>🌴</Text>
              </View>
              <View style={styles.headText}>
                <Text accessibilityRole="header" style={styles.title}>
                  {title}
                </Text>
                <Text style={styles.hint}>{subtitle}</Text>
              </View>
            </View>

            <Text style={styles.label}>Leave type *</Text>
            <View style={styles.types}>
              {LEAVE_TYPES.map((item) => {
                const on = type === item.key;

                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    onPress={() => {
                      setType(item.key);
                      clear('type');
                    }}
                    style={[styles.type, on && { backgroundColor: accent.bg, borderColor: accent.fg }]}
                  >
                    <Text style={styles.typeIcon}>{item.icon}</Text>
                    <Text style={[styles.typeText, on && { color: colors.text }]}>{item.label.replace(' leave', '')}</Text>
                  </Pressable>
                );
              })}
            </View>
            {error('type')}

            <Pressable accessibilityRole="switch" accessibilityState={{ checked: halfDay }} onPress={() => setHalfDay(!halfDay)} style={styles.switchRow}>
              <Text style={styles.switchLabel}>Half day leave</Text>
              <Switch accessibilityLabel="Half day leave" onValueChange={setHalfDay} trackColor={{ true: colors.action }} value={halfDay} />
            </Pressable>
            {halfDay && (
              <View style={styles.halfBox}>
                <View style={styles.segment}>
                  {(['first', 'second'] as const).map((value) => (
                    <Pressable key={value} accessibilityRole="radio" accessibilityState={{ selected: half === value }} onPress={() => pickHalf(value)} style={[styles.segmentItem, half === value && styles.segmentOn]}>
                      <Text style={[styles.segmentText, half === value && styles.segmentTextOn]}>{value === 'first' ? 'First half' : 'Second half'}</Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={styles.small}>{half === 'first' ? 'Back at *' : 'Away from *'}</Text>
                <Pressable accessibilityRole="button" onPress={() => setPicking('time')} style={styles.field}>
                  <Text style={styles.fieldText}>🕐 {clockText(fromServerTime(half === 'first' ? toTime : fromTime))}</Text>
                </Pressable>
                <Text style={styles.small}>{half === 'first' ? 'Your team sees this, so they know when you are available again.' : 'Your team sees this, so they know from when you are not available.'}</Text>
              </View>
            )}
            {error('half')}
            {error('to_time')}
            {error('from_time')}

            <Text style={styles.label}>{halfDay ? 'Date *' : 'Dates *'}</Text>
            <View style={styles.dates}>
              {dateField(halfDay ? 'Date' : 'From', start, 'start', errors.start_date)}
              {!halfDay && dateField('To', end, 'end', errors.end_date)}
            </View>
            {days > 0 && <Text style={styles.days}>{daysLabel(days)}{halfDay ? '' : ' · Sundays are off, so they are not counted'}</Text>}

            <Text style={styles.label}>Reason *</Text>
            <TextInput
              accessibilityLabel="Reason"
              maxLength={1000}
              multiline
              onChangeText={(value) => {
                setReason(value);
                clear('reason');
              }}
              onFocus={() => setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 250)}
              placeholder="Briefly explain the reason for leave"
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={reason}
            />
            {error('reason')}

            {!editing && (
              <>
                <Text style={styles.label}>👥 Team members to inform *</Text>
                <Pressable accessibilityRole="button" onPress={() => setPicking('people')} style={[styles.field, errors.inform_ids && styles.fieldBad]}>
                  <Text numberOfLines={2} style={[styles.fieldText, informs.length === 0 && { color: colors.muted }]}>
                    {informs.length === 0 ? 'Pick team members' : names.join(', ')}
                  </Text>
                </Pressable>
                {error('inform_ids')}
                <Text style={styles.small}>• They are told in Ping Team. HR and admins always get the request to approve, so you don’t need to add them here.</Text>
              </>
            )}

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
              <Text style={styles.submitText}>{busy ? 'Saving…' : editing ? (editing.status === 'pending' || asHr ? 'Save changes' : 'Send for approval') : 'Submit Request'}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>

      {/* The pickers are drawn inline: this sheet already is a window (a window opened inside another can leave a black one behind on Android). */}
      <DatePickerSheet
        inline
        max={latest}
        min={picking === 'end' && start ? start : earliest}
        onCancel={() => setPicking(null)}
        onDone={(value) => {
          if (picking === 'end') {
            setEnd(value);
            clear('end_date');
          } else {
            setStart(value);
            // The end never sits before the start.
            if (!end || end < value) setEnd(value);

            clear('start_date');
          }

          setPicking(null);
        }}
        title={picking === 'end' ? 'To' : halfDay ? 'Date' : 'From'}
        value={(picking === 'end' ? end : start) || (picking === 'end' && start ? start : today)}
        visible={picking === 'start' || picking === 'end'}
      />
      <TimePickerSheet
        inline
        onCancel={() => setPicking(null)}
        onDone={(value) => {
          if (half === 'first') setToTime(toServerTime(value));
          else setFromTime(toServerTime(value));

          clear(half === 'first' ? 'to_time' : 'from_time');
          setPicking(null);
        }}
        title={half === 'first' ? 'Back at' : 'Away from'}
        value={fromServerTime(half === 'first' ? toTime : fromTime)}
        visible={picking === 'time'}
      />
      <PeoplePickerSheet
        inline
        onCancel={() => setPicking(null)}
        onDone={(ids) => {
          setInforms(ids);
          clear('inform_ids');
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
    types: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    type: { alignItems: 'center', backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 14, borderWidth: 1, gap: 2, minWidth: '30%', paddingHorizontal: 12, paddingVertical: 10 },
    typeIcon: { fontSize: 22 },
    typeText: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
    switchRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 16 },
    switchLabel: { color: colors.text, fontSize: 15, fontWeight: '700' },
    halfBox: { gap: 8, marginTop: 8 },
    segment: { alignSelf: 'flex-start', borderColor: colors.line, borderRadius: 12, borderWidth: 1, flexDirection: 'row', overflow: 'hidden' },
    segmentItem: { paddingHorizontal: 16, paddingVertical: 9 },
    segmentOn: { backgroundColor: colors.action },
    segmentText: { color: colors.textSecondary, fontSize: 14, fontWeight: '700' },
    segmentTextOn: { color: '#ffffff' },
    small: { color: colors.textSecondary, fontSize: 12, lineHeight: 17, marginTop: 4 },
    field: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, padding: 12 },
    fieldBad: { borderColor: colors.danger },
    fieldText: { color: colors.text, fontSize: 15, fontWeight: '600' },
    dates: { gap: 10 },
    dateCell: { gap: 4 },
    days: { color: colors.accent, fontSize: 13, fontWeight: '700', marginTop: 8 },
    input: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, color: colors.text, fontSize: 16, minHeight: 80, padding: 12, textAlignVertical: 'top' },
    error: { color: colors.danger, fontSize: 12, fontWeight: '600', marginTop: 4 },
    formError: { backgroundColor: 'rgba(220,38,38,0.14)', borderRadius: 10, color: colors.danger, fontSize: 14, fontWeight: '600', marginTop: 12, padding: 10 },
    actions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginTop: 10 },
    cancel: { borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 13 },
    cancelText: { color: colors.text, fontSize: 16, fontWeight: '700' },
    submit: { backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 13 },
    submitText: { color: '#ffffff', fontSize: 16, fontWeight: '800' },
    off: { opacity: 0.45 },
  });
