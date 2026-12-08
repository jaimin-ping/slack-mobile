import { ComponentRef, ReactNode, useMemo, useRef, useState } from 'react';
import { Modal, NativeScrollEvent, NativeSyntheticEvent, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import { ClockTime, clockText } from './time';

const ROW = 48;
const ROWS = 5;
const HOURS = Array.from({ length: 12 }, (_, i) => i + 1);
const MERIDIEM = [0, 1];

/**
 * A time of day, picked on three wheels (hour, minute, AM/PM) that snap to a row, with the chosen row held in the middle band.
 * There is no time-picker library in the app, so this one is its own; it follows the theme.
 */
export default function TimePickerSheet(props: {
  visible: boolean;
  value: ClockTime;
  title: string;
  minuteStep?: number;
  /**
   * Draw it over the screen it is on instead of in a window of its own. Inside another sheet (which is already a window)
   * this is a must: a window opened and closed inside another one can leave a black, empty window behind on Android.
   */
  inline?: boolean;
  onCancel: () => void;
  onDone: (value: ClockTime) => void;
}) {
  // The sheet is only built while it is open, so every opening starts the wheels from the value it was given.
  return props.visible ? <PickerSheet {...props} /> : null;
}

function PickerSheet({
  value,
  title,
  minuteStep = 1,
  inline = false,
  onCancel,
  onDone,
}: {
  visible: boolean;
  value: ClockTime;
  title: string;
  minuteStep?: number;
  inline?: boolean;
  onCancel: () => void;
  onDone: (value: ClockTime) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState(value);
  const [start] = useState(value);
  const minutes = useMemo(() => {
    const list = Array.from({ length: Math.ceil(60 / minuteStep) }, (_, i) => i * minuteStep);

    // A saved minute that is not on the step (07 with steps of 5) still shows, so nothing silently changes.
    return list.includes(start.minute) ? list : [...list, start.minute].sort((a, b) => a - b);
  }, [minuteStep, start.minute]);

  const body: ReactNode = (
    <>
      <Pressable onPress={onCancel} style={styles.backdrop} />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        <Text style={styles.preview}>{clockText(draft)}</Text>

        <View style={styles.wheels}>
          {/* The band the chosen row sits in. */}
          <View pointerEvents="none" style={styles.band} />
          <Wheel data={HOURS} format={(n) => String(n)} onPick={(hour) => setDraft((d) => ({ ...d, hour }))} selected={draft.hour} styles={styles} />
          <Wheel data={minutes} format={(n) => String(n).padStart(2, '0')} onPick={(minute) => setDraft((d) => ({ ...d, minute }))} selected={draft.minute} styles={styles} />
          <Wheel data={MERIDIEM} format={(n) => (n ? 'PM' : 'AM')} onPick={(n) => setDraft((d) => ({ ...d, pm: n === 1 }))} selected={draft.pm ? 1 : 0} styles={styles} />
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

/** One wheel: scrolls and snaps; the row in the middle is the choice. Tapping a row brings it to the middle. */
function Wheel({
  data,
  selected,
  format,
  onPick,
  styles,
}: {
  data: number[];
  selected: number;
  format: (n: number) => string;
  onPick: (n: number) => void;
  styles: ReturnType<typeof createStyles>;
}) {
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const index = Math.max(0, data.indexOf(selected));

  // Starts with the chosen row in the middle (once the wheel has its size, so the offset is not lost).
  const placed = useRef(false);
  const place = () => {
    if (placed.current) return;

    placed.current = true;
    scroller.current?.scrollTo({ y: index * ROW, animated: false });
  };

  const settle = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const row = Math.min(data.length - 1, Math.max(0, Math.round(event.nativeEvent.contentOffset.y / ROW)));

    if (data[row] !== selected) onPick(data[row]);
  };

  return (
    <ScrollView
      ref={scroller}
      contentContainerStyle={{ paddingVertical: ROW * Math.floor(ROWS / 2) }}
      decelerationRate="fast"
      nestedScrollEnabled
      onContentSizeChange={place}
      onMomentumScrollEnd={settle}
      onScrollEndDrag={settle}
      showsVerticalScrollIndicator={false}
      snapToInterval={ROW}
      style={styles.wheel}
    >
      {data.map((item, row) => (
        <Pressable
          key={item}
          accessibilityRole="button"
          accessibilityState={{ selected: item === selected }}
          onPress={() => {
            scroller.current?.scrollTo({ y: row * ROW, animated: true });
            onPick(item);
          }}
          style={styles.cell}
        >
          <Text style={[styles.cellText, item === selected && styles.cellTextOn]}>{format(item)}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    overlay: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 },
    backdrop: { backgroundColor: 'rgba(0,0,0,0.55)', flex: 1 },
    sheet: { backgroundColor: colors.cardBg, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 20, paddingTop: 18 },
    title: { color: colors.text, fontSize: 18, fontWeight: '800' },
    preview: { color: colors.accent, fontSize: 30, fontWeight: '800', marginTop: 6, textAlign: 'center' },
    wheels: { flexDirection: 'row', gap: 8, height: ROW * ROWS, marginTop: 8 },
    band: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 14, borderWidth: 1, height: ROW, left: 0, position: 'absolute', right: 0, top: ROW * Math.floor(ROWS / 2) },
    wheel: { flex: 1 },
    cell: { alignItems: 'center', height: ROW, justifyContent: 'center' },
    cellText: { color: colors.muted, fontSize: 20, fontWeight: '600' },
    cellTextOn: { color: colors.text, fontSize: 26, fontWeight: '800' },
    actions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginTop: 12 },
    cancel: { borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 12 },
    cancelText: { color: colors.text, fontSize: 16, fontWeight: '700' },
    done: { backgroundColor: colors.action, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12 },
    doneText: { color: '#ffffff', fontSize: 16, fontWeight: '800' },
  });
