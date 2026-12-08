import { ComponentRef, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError } from '../api';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import { ENTRY_COLOR, ENTRY_ICON, ENTRY_LABEL, Entry, Place } from './attendance';
import { useKeyboardLift } from './keyboardLift';
import TimePickerSheet from './TimePickerSheet';
import { clock, ClockTime, clockText, deviceZone, toClockTime, toServerTime } from './time';

/** What a field's wrong answer from the server looks like, per field. */
type FieldErrors = Partial<Record<'start_time' | 'end_time' | 'note' | 'form', string>>;

/** Take back a fix that is still waiting (it is already decided if the server says so; the refresh shows how). */
export async function takeBackFix(slug: string, changeId: number): Promise<void> {
  try {
    await api(`/w/${slug}/attendance/changes/${changeId}/cancel`, 'POST', {});
  } catch {
    // Decided meanwhile: the refresh that follows shows the decision instead.
  }
}

/**
 * Fix a check-in, a break or a check-out: new times and WFO / WFH. A member's fix goes to HR and the admins (a reason is
 * needed, and their time stays as it is until it is approved); HR, an admin or the owner (`asHr`) changes it straight away.
 * The same rules as the web app: a running entry only has its start to change, and the phone's time zone is sent along.
 */
export default function TimeFixSheet(props: {
  entry: Entry | null;
  slug: string;
  asHr: boolean;
  /** Opened from the WFO / WFH chip: the place is what they want to change. */
  focus?: 'place' | null;
  /** Someone else's time (HR fixing it). */
  personName?: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  // Built while open and keyed by the entry, so every opening starts from that entry's own times.
  return props.entry ? <Sheet key={props.entry.id} {...props} entry={props.entry} /> : null;
}

function Sheet({ entry, slug, asHr, focus, personName, onClose, onSaved }: { entry: Entry; slug: string; asHr: boolean; focus?: 'place' | null; personName?: string | null; onClose: () => void; onSaved: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  // On Android the dialog does not move for the keyboard by itself: the sheet is lifted above it and shortened to fit (it scrolls).
  const lift = useKeyboardLift();
  const window = useWindowDimensions();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);

  const isDay = entry.type === 'day';
  const running = !entry.ended_at;
  const hasPlace = isDay || Boolean(entry.location);
  const firstStart = useMemo(() => toClockTime(new Date(entry.started_at)), [entry.started_at]);
  const firstEnd = useMemo(() => (entry.ended_at ? toClockTime(new Date(entry.ended_at)) : null), [entry.ended_at]);
  const firstPlace: Place | null = entry.location ?? (isDay ? 'office' : null);

  const [start, setStart] = useState<ClockTime>(firstStart);
  const [end, setEnd] = useState<ClockTime | null>(firstEnd);
  const [place, setPlace] = useState<Place | null>(firstPlace);
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState<'start' | 'end' | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});

  const accent = ENTRY_COLOR[entry.type];
  const day = new Date(entry.started_at).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  const startLabel = isDay ? 'Checked in at' : 'Started at';
  const endLabel = isDay ? 'Checked out at' : 'Back at';
  // The same minute is "nothing changed" (the server says so too, but there is no need to ask).
  const changed = toServerTime(start) !== toServerTime(firstStart) || (end && firstEnd ? toServerTime(end) !== toServerTime(firstEnd) : false) || (hasPlace && place !== firstPlace);
  const needsNote = !asHr && note.trim() === '';

  const save = async () => {
    setBusy(true);
    setErrors({});

    try {
      await api(`/w/${slug}/attendance/logs/${entry.id}/change`, 'POST', {
        start_time: toServerTime(start),
        end_time: running || !end ? null : toServerTime(end),
        location: hasPlace ? place : null,
        note: note.trim() || null,
        // The times above are this phone's clock; the server reads them in the same zone.
        timezone: deviceZone(),
      });
      onSaved();
      onClose();
    } catch (e) {
      const failure = e as ApiError;
      const first = (field: string) => failure.errors?.[field]?.[0];
      const fields: FieldErrors = { start_time: first('start_time'), end_time: first('end_time'), note: first('note') };

      setErrors(fields.start_time || fields.end_time || fields.note ? fields : { form: failure.message || 'Could not save. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  const timeCard = (which: 'start' | 'end', label: string, value: ClockTime, was: string, error?: string) => (
    <View style={styles.timeCell}>
      <Pressable accessibilityLabel={`${label} ${clockText(value)}`} accessibilityRole="button" onPress={() => setPicking(which)} style={[styles.timeCard, error && styles.timeCardBad]}>
        <Text style={styles.timeLabel}>{label}</Text>
        <Text style={[styles.time, { color: accent }]}>{clockText(value)}</Text>
        <Text style={styles.was}>Was {was}</Text>
      </Pressable>
      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  );

  const placeButton = (where: Place) => {
    const on = place === where;
    const tone = where === 'home' ? '#0ea5e9' : '#10b981';

    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: on }}
        onPress={() => setPlace(where)}
        style={[styles.place, on && { backgroundColor: `${tone}26`, borderColor: tone }]}
      >
        <Text style={[styles.placeText, on && { color: colors.text }]}>{where === 'home' ? '🏠 Work from home' : '🏢 Work from office'}</Text>
      </Pressable>
    );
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
      <Pressable onPress={() => !busy && onClose()} style={styles.backdrop} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ paddingBottom: lift }}>
        {/* The buttons sit under the scrolling part, so the keyboard can never hide them. */}
        <View style={[styles.sheet, { maxHeight: Math.min(680, window.height - lift - insets.top - 24), paddingBottom: lift ? 12 : insets.bottom + 12 }]}>
        <ScrollView ref={scroller} bounces={false} contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled" style={styles.scroll}>
          <View style={styles.head}>
            <View style={[styles.badge, { backgroundColor: `${accent}29` }]}>
              <Text style={styles.badgeIcon}>{ENTRY_ICON[entry.type]}</Text>
            </View>
            <View style={styles.headText}>
              <Text accessibilityRole="header" style={styles.title}>
                {focus === 'place' ? 'Change WFO / WFH' : `Edit ${isDay ? 'working day' : ENTRY_LABEL[entry.type].toLowerCase()}`}
                {personName ? `  · ${personName}` : ''}
              </Text>
              <Text style={styles.hint}>
                {day} · {asHr ? 'Saved straight away.' : 'HR or an admin approves it; until then your time stays as it is.'}
              </Text>
            </View>
          </View>

          <View style={styles.times}>
            {timeCard('start', startLabel, start, clock(entry.started_at), errors.start_time)}
            {!running && end && timeCard('end', endLabel, end, clock(entry.ended_at), errors.end_time)}
          </View>
          {running && <Text style={styles.small}>{isDay ? 'You are still checked in, so only the check-in time can change.' : 'This break is still running, so only its start can change.'}</Text>}

          {hasPlace && (
            <View style={styles.block}>
              <Text style={styles.label}>{isDay ? 'Where you worked' : 'Where you worked after this break'}</Text>
              <View style={styles.places}>
                {placeButton('office')}
                {placeButton('home')}
              </View>
            </View>
          )}

          <View style={styles.block}>
            <Text style={styles.label}>Why{asHr ? ' (optional)' : ''}</Text>
            <TextInput
              accessibilityLabel="Why"
              maxLength={300}
              multiline
              onChangeText={setNote}
              // The reason is at the bottom: keep it (and the buttons) in view once the keyboard is up.
              onFocus={() => setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 250)}
              placeholder={isDay ? 'e.g. Forgot to check in when I arrived' : 'e.g. Pressed lunch late'}
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={note}
            />
            {errors.note && (
              <Text accessibilityRole="alert" style={styles.error}>
                {errors.note}
              </Text>
            )}
          </View>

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
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || !changed || needsNote }}
              disabled={busy || !changed || needsNote}
              onPress={save}
              style={[styles.save, (busy || !changed || needsNote) && styles.off]}
            >
              <Text style={styles.saveText}>{busy ? 'Saving…' : asHr ? 'Save' : 'Send for approval'}</Text>
            </Pressable>
          </View>
          {!changed ? <Text style={styles.small}>Change a time or the place to save.</Text> : needsNote ? <Text style={styles.small}>Say why, so HR knows what happened.</Text> : null}
        </View>
      </KeyboardAvoidingView>

      {/* Inline, not a window of its own: this sheet already is one (a window opened inside another can leave a black one behind on Android). */}
      <TimePickerSheet
        inline
        onCancel={() => setPicking(null)}
        onDone={(value) => {
          setErrors({});

          if (picking === 'start') setStart(value);
          else setEnd(value);

          setPicking(null);
        }}
        title={picking === 'end' ? endLabel : startLabel}
        value={(picking === 'end' ? end : start) ?? start}
        visible={picking !== null}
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
    times: { flexDirection: 'row', gap: 10, marginTop: 16 },
    timeCell: { flex: 1 },
    timeCard: { alignItems: 'center', backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, padding: 12 },
    timeCardBad: { borderColor: colors.danger },
    timeLabel: { color: colors.muted, fontSize: 12, fontWeight: '700' },
    time: { fontSize: 26, fontVariant: ['tabular-nums'], fontWeight: '800', marginTop: 4 },
    was: { color: colors.muted, fontSize: 12, marginTop: 2 },
    small: { color: colors.textSecondary, fontSize: 12, lineHeight: 17, marginTop: 8 },
    block: { marginTop: 14 },
    label: { color: colors.muted, fontSize: 12, fontWeight: '700', marginBottom: 6 },
    places: { flexDirection: 'row', gap: 8 },
    place: { alignItems: 'center', backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, flex: 1, paddingVertical: 12 },
    placeText: { color: colors.textSecondary, fontSize: 14, fontWeight: '700' },
    input: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, color: colors.text, fontSize: 16, minHeight: 64, padding: 12, textAlignVertical: 'top' },
    error: { color: colors.danger, fontSize: 12, fontWeight: '600', marginTop: 4 },
    formError: { backgroundColor: 'rgba(220,38,38,0.14)', borderRadius: 10, color: colors.danger, fontSize: 14, fontWeight: '600', marginTop: 12, padding: 10 },
    actions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginTop: 10 },
    cancel: { borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 13 },
    cancelText: { color: colors.text, fontSize: 16, fontWeight: '700' },
    save: { backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 22, paddingVertical: 13 },
    saveText: { color: '#ffffff', fontSize: 16, fontWeight: '800' },
    off: { opacity: 0.45 },
  });
