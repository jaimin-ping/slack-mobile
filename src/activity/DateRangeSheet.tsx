import { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import DatePickerSheet, { longDay, parseDay } from './DatePickerSheet';
import { isoDay } from './time';

const dayShift = (days: number) => isoDay(new Date(Date.now() + days * 86_400_000));

/**
 * The dates Team activity looks at: a quick choice (Today, Yesterday, the last 7 or 30 days, this month) or any From and To. One day
 * is From = To. The server reads at most 62 days at a time, so a longer range is cut to its last 62 days; the sheet says so.
 */
export default function DateRangeSheet(props: {
  visible: boolean;
  from: string;
  to: string;
  /** The last day that can be picked (the Time view stops at today; the others can look ahead). */
  max?: string;
  onCancel: () => void;
  onDone: (from: string, to: string) => void;
}) {
  return props.visible ? <Sheet {...props} /> : null;
}

function Sheet({ from, to, max, onCancel, onDone }: { from: string; to: string; max?: string; onCancel: () => void; onDone: (from: string, to: string) => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const today = isoDay(new Date());
  const month = `${today.slice(0, 8)}01`;

  const presets: { label: string; from: string; to: string }[] = [
    { label: 'Today', from: today, to: today },
    { label: 'Yesterday', from: dayShift(-1), to: dayShift(-1) },
    { label: 'Last 7 days', from: dayShift(-6), to: today },
    { label: 'This month', from: month, to: today },
    { label: 'Last 30 days', from: dayShift(-29), to: today },
  ];
  const long = start < end && Math.round((parseDay(end).getTime() - parseDay(start).getTime()) / 86_400_000) > 62;

  return (
    <Modal animationType="slide" onRequestClose={onCancel} transparent visible>
      <Pressable onPress={onCancel} style={styles.backdrop} />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
        <Text accessibilityRole="header" style={styles.title}>
          Dates
        </Text>

        <View style={styles.chips}>
          {presets.map((preset) => {
            const on = preset.from === start && preset.to === end;

            return (
              <Pressable
                key={preset.label}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => {
                  setStart(preset.from);
                  setEnd(preset.to);
                }}
                style={[styles.chip, on && styles.chipOn]}
              >
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{preset.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.fields}>
          {(['from', 'to'] as const).map((which) => (
            <View key={which} style={styles.cell}>
              <Text style={styles.label}>{which === 'from' ? 'From' : 'To'}</Text>
              <Pressable accessibilityLabel={`${which === 'from' ? 'From' : 'To'} ${longDay(which === 'from' ? start : end)}`} accessibilityRole="button" onPress={() => setPicking(which)} style={styles.field}>
                <Text style={styles.fieldText}>📅 {parseDay(which === 'from' ? start : end).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</Text>
              </Pressable>
            </View>
          ))}
        </View>
        {long && <Text style={styles.note}>The server reads at most 62 days: the last 62 days of this range are shown.</Text>}

        <View style={styles.actions}>
          <Pressable accessibilityRole="button" onPress={onCancel} style={styles.cancel}>
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => onDone(start, end)} style={styles.done}>
            <Text style={styles.doneText}>Apply</Text>
          </Pressable>
        </View>
      </View>

      {/* Inline: this sheet already is a window (a window opened inside another can leave a black one behind on Android). */}
      <DatePickerSheet
        inline
        max={max}
        min={picking === 'to' ? start : undefined}
        onCancel={() => setPicking(null)}
        onDone={(value) => {
          if (picking === 'from') {
            setStart(value);
            // The end never sits before the start.
            if (end < value) setEnd(value);
          } else {
            setEnd(value);
          }

          setPicking(null);
        }}
        title={picking === 'to' ? 'To' : 'From'}
        value={picking === 'to' ? end : start}
        visible={picking !== null}
      />
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { backgroundColor: 'rgba(0,0,0,0.55)', flex: 1 },
    sheet: { backgroundColor: colors.cardBg, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 20, paddingTop: 18 },
    title: { color: colors.text, fontSize: 18, fontWeight: '800' },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
    chip: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 18, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8 },
    chipOn: { backgroundColor: colors.action, borderColor: colors.action },
    chipText: { color: colors.text, fontSize: 14, fontWeight: '700' },
    chipTextOn: { color: '#ffffff' },
    fields: { gap: 10, marginTop: 16 },
    cell: { gap: 4 },
    label: { color: colors.muted, fontSize: 12, fontWeight: '700' },
    field: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, padding: 12 },
    fieldText: { color: colors.text, fontSize: 15, fontWeight: '600' },
    note: { color: colors.textSecondary, fontSize: 12, marginTop: 8 },
    actions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginTop: 16 },
    cancel: { borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 13 },
    cancelText: { color: colors.text, fontSize: 16, fontWeight: '700' },
    done: { backgroundColor: colors.action, borderRadius: 12, paddingHorizontal: 26, paddingVertical: 13 },
    doneText: { color: '#ffffff', fontSize: 16, fontWeight: '800' },
  });
