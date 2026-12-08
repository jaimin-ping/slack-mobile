import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError } from '../api';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import { clockText, fromServerTime, toServerTime } from './time';
import TimePickerSheet from './TimePickerSheet';

interface Settings {
  lunch_minutes: number;
  tea_minutes: number;
  checkin_alert_at: string;
}

/** One length with minus / plus (steps of 5 minutes, inside what the server accepts). */
function Stepper({ label, value, min, max, onChange, colors }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void; colors: ThemeColors }) {
  const button = (text: string, next: number, off: boolean, name: string) => (
    <Pressable accessibilityLabel={name} accessibilityRole="button" disabled={off} onPress={() => onChange(next)} style={{ alignItems: 'center', backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 20, borderWidth: 1, height: 40, justifyContent: 'center', opacity: off ? 0.4 : 1, width: 40 }}>
      <Text style={{ color: colors.text, fontSize: 22, lineHeight: 26 }}>{text}</Text>
    </Pressable>
  );

  return (
    <View style={{ flex: 1, gap: 6 }}>
      <Text style={{ color: colors.muted, fontSize: 12, fontWeight: '700' }}>{label}</Text>
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: 8 }}>
        {button('−', Math.max(min, value - 5), value <= min, `${label} 5 minutes less`)}
        <Text style={{ color: colors.text, fontSize: 18, fontVariant: ['tabular-nums'], fontWeight: '800', minWidth: 36, textAlign: 'center' }}>{value}</Text>
        {button('+', Math.min(max, value + 5), value >= max, `${label} 5 minutes more`)}
      </View>
    </View>
  );
}

/**
 * Admins: how long lunch and tea are, and when "not checked in yet" is sent (at that time anyone with no check-in and no leave, with
 * Sundays off, is told in Ping Team, and so are HR and admins). The same as the web app's "Attendance settings".
 */
export default function AttendanceSettings({ slug, settings, onSaved }: { slug: string; settings: Settings; onSaved: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [lunch, setLunch] = useState(settings.lunch_minutes);
  const [tea, setTea] = useState(settings.tea_minutes);
  const [alertAt, setAlertAt] = useState(settings.checkin_alert_at || '14:00');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const changed = lunch !== settings.lunch_minutes || tea !== settings.tea_minutes || alertAt !== (settings.checkin_alert_at || '14:00');

  const save = async () => {
    setBusy(true);
    setMessage(null);

    try {
      await api(`/w/${slug}/attendance/settings`, 'PATCH', { lunch_minutes: lunch, tea_minutes: tea, checkin_alert_at: alertAt });
      setMessage({ ok: true, text: '✓ Saved' });
      onSaved();
    } catch (e) {
      setMessage({ ok: false, text: `Not saved: ${(e as ApiError).message || 'lunch 5–240 min, tea 5–120 min.'}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Attendance settings</Text>
      <View style={styles.row}>
        <Stepper colors={colors} label="🍴 Lunch (min)" max={240} min={5} onChange={setLunch} value={lunch} />
        <Stepper colors={colors} label="☕ Tea (min)" max={120} min={5} onChange={setTea} value={tea} />
      </View>

      <Text style={styles.label}>⏰ “Not checked in” alert at</Text>
      <Pressable accessibilityRole="button" onPress={() => setPicking(true)} style={styles.field}>
        <Text style={styles.fieldText}>{clockText(fromServerTime(alertAt))}</Text>
      </Pressable>

      <View style={styles.actions}>
        {message && (
          <Text accessibilityRole="alert" style={[styles.message, { color: message.ok ? colors.online : colors.danger }]}>
            {message.text}
          </Text>
        )}
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || !changed }} disabled={busy || !changed} onPress={save} style={[styles.save, (busy || !changed) && styles.off]}>
          <Text style={styles.saveText}>{busy ? 'Saving…' : 'Save'}</Text>
        </Pressable>
      </View>
      <Text style={styles.hint}>At this time, anyone with no check-in and no leave (Sundays off) is told in Ping Team, and so are HR and admins. A whole day with no check-in becomes a “No check-in” leave the next day, which they can ask HR to change.</Text>

      <TimePickerSheet
        onCancel={() => setPicking(false)}
        onDone={(value) => {
          setAlertAt(toServerTime(value));
          setPicking(false);
        }}
        title="“Not checked in” alert at"
        value={fromServerTime(alertAt)}
        visible={picking}
      />
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, gap: 10, padding: 16 },
    title: { color: colors.text, fontSize: 16, fontWeight: '800' },
    row: { flexDirection: 'row', gap: 12 },
    label: { color: colors.muted, fontSize: 12, fontWeight: '700' },
    field: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, padding: 12 },
    fieldText: { color: colors.text, fontSize: 15, fontWeight: '600' },
    actions: { alignItems: 'center', flexDirection: 'row', gap: 12, justifyContent: 'flex-end' },
    message: { flex: 1, fontSize: 13, fontWeight: '700' },
    save: { backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 11 },
    saveText: { color: '#ffffff', fontSize: 15, fontWeight: '800' },
    off: { opacity: 0.45 },
    hint: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  });
