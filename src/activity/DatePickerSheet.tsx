import { ReactNode, useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import { isoDay } from './time';

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/** "2026-11-30" as a date in the phone's own time (no zone shifts: a day is a day). */
export const parseDay = (value: string): Date => {
  const [y, m, d] = value.split('-').map(Number);

  return new Date(y, m - 1, d);
};

/** "Monday, 30 November 2026". */
export const longDay = (value: string) => parseDay(value).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/**
 * A day picked on a month calendar (there is no date-picker library in the app, so this one is its own). Days outside
 * `min` .. `max` are greyed out and the month arrows stop at them; it follows the theme.
 */
export default function DatePickerSheet(props: {
  visible: boolean;
  /** "YYYY-MM-DD". */
  value: string;
  min?: string;
  max?: string;
  title: string;
  /** Draw it over the screen it is on instead of in a window of its own (inside another sheet this is a must, as with the time picker). */
  inline?: boolean;
  onCancel: () => void;
  onDone: (value: string) => void;
}) {
  // Built only while open, so every opening starts on the value it was given.
  return props.visible ? <Sheet {...props} /> : null;
}

function Sheet({ value, min, max, title, inline = false, onCancel, onDone }: { value: string; min?: string; max?: string; title: string; inline?: boolean; onCancel: () => void; onDone: (value: string) => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState(value);
  const [month, setMonth] = useState(() => {
    const start = parseDay(value);

    return new Date(start.getFullYear(), start.getMonth(), 1);
  });
  const today = isoDay(new Date());

  const cells = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const list: (string | null)[] = Array.from({ length: first.getDay() }, () => null);

    for (let day = 1; day <= count; day++) list.push(isoDay(new Date(month.getFullYear(), month.getMonth(), day)));

    return list;
  }, [month]);

  const allowed = (day: string) => (!min || day >= min) && (!max || day <= max);
  const canGo = (by: number) => {
    const target = new Date(month.getFullYear(), month.getMonth() + by, 1);
    const last = isoDay(new Date(target.getFullYear(), target.getMonth() + 1, 0));

    return (!min || last >= min) && (!max || isoDay(target) <= max);
  };
  const move = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));

  const body: ReactNode = (
    <>
      <Pressable onPress={onCancel} style={styles.backdrop} />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        <Text style={styles.preview}>{longDay(draft)}</Text>

        <View style={styles.nav}>
          <Pressable accessibilityLabel="Previous month" accessibilityRole="button" disabled={!canGo(-1)} onPress={() => move(-1)} style={[styles.arrow, !canGo(-1) && styles.off]}>
            <Text style={styles.arrowText}>‹</Text>
          </Pressable>
          <Text style={styles.month}>{month.toLocaleDateString([], { month: 'long', year: 'numeric' })}</Text>
          <Pressable accessibilityLabel="Next month" accessibilityRole="button" disabled={!canGo(1)} onPress={() => move(1)} style={[styles.arrow, !canGo(1) && styles.off]}>
            <Text style={styles.arrowText}>›</Text>
          </Pressable>
        </View>

        <View style={styles.grid}>
          {WEEKDAYS.map((letter, index) => (
            <View key={`h${index}`} style={styles.cell}>
              <Text style={styles.weekday}>{letter}</Text>
            </View>
          ))}
          {cells.map((day, index) => {
            if (!day) return <View key={`b${index}`} style={styles.cell} />;

            const on = day === draft;
            const ok = allowed(day);

            return (
              <Pressable
                key={day}
                accessibilityLabel={longDay(day)}
                accessibilityRole="button"
                accessibilityState={{ disabled: !ok, selected: on }}
                disabled={!ok}
                onPress={() => setDraft(day)}
                style={styles.cell}
              >
                <View style={[styles.day, on && styles.dayOn, !on && day === today && styles.dayToday]}>
                  <Text style={[styles.dayText, !ok && styles.dayOff, on && styles.dayTextOn]}>{Number(day.slice(8))}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.actions}>
          <Pressable accessibilityRole="button" onPress={onCancel} style={styles.cancel}>
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => onDone(draft)} style={styles.done}>
            <Text style={styles.doneText}>Done</Text>
          </Pressable>
        </View>
      </View>
    </>
  );

  return inline ? (
    <View style={styles.overlay}>{body}</View>
  ) : (
    <Modal animationType="slide" onRequestClose={onCancel} transparent visible>
      {body}
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    overlay: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 },
    backdrop: { backgroundColor: 'rgba(0,0,0,0.55)', flex: 1 },
    sheet: { backgroundColor: colors.cardBg, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 20, paddingTop: 18 },
    title: { color: colors.text, fontSize: 18, fontWeight: '800' },
    preview: { color: colors.accent, fontSize: 18, fontWeight: '800', marginTop: 4, textAlign: 'center' },
    nav: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 },
    arrow: { alignItems: 'center', borderColor: colors.line, borderRadius: 20, borderWidth: 1, height: 40, justifyContent: 'center', width: 40 },
    arrowText: { color: colors.text, fontSize: 24, lineHeight: 28 },
    month: { color: colors.text, fontSize: 16, fontWeight: '800' },
    grid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 },
    cell: { alignItems: 'center', height: 44, justifyContent: 'center', width: `${100 / 7}%` },
    weekday: { color: colors.muted, fontSize: 12, fontWeight: '700' },
    day: { alignItems: 'center', borderColor: 'transparent', borderRadius: 20, borderWidth: 1, height: 38, justifyContent: 'center', width: 38 },
    dayOn: { backgroundColor: colors.action, borderColor: colors.action },
    dayToday: { borderColor: colors.action },
    dayText: { color: colors.text, fontSize: 15, fontWeight: '600' },
    dayTextOn: { color: '#ffffff', fontWeight: '800' },
    dayOff: { color: colors.muted, opacity: 0.4 },
    off: { opacity: 0.35 },
    actions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginTop: 12 },
    cancel: { borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 12 },
    cancelText: { color: colors.text, fontSize: 16, fontWeight: '700' },
    done: { backgroundColor: colors.action, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12 },
    doneText: { color: '#ffffff', fontSize: 16, fontWeight: '800' },
  });
