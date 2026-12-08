import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import { answerStillWorking, expireStillWorking, useStillWorking } from './stillWorking';

/** The question that cannot be dismissed: answer it, or the day ends by itself. Mounted once, above the navigator. */
export default function StillWorkingPrompt() {
  const ask = useStillWorking();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [left, setLeft] = useState(0);

  useEffect(() => {
    if (!ask) return;

    const tick = () => {
      const seconds = Math.ceil((new Date(ask.until).getTime() - Date.now()) / 1000);

      setLeft(Math.max(0, seconds));

      if (seconds <= 0) expireStillWorking();
    };

    tick();

    const timer = setInterval(tick, 500);

    return () => clearInterval(timer);
  }, [ask]);

  if (!ask) return null;

  return (
    <Modal animationType="fade" onRequestClose={() => {}} statusBarTranslucent transparent visible>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.icon}>{ask.reason === 'midnight' ? '🌙' : '⏰'}</Text>
          <Text accessibilityRole="header" style={styles.title}>
            Are you still working?
          </Text>
          <Text style={styles.text}>
            {ask.reason === 'midnight'
              ? "It's past midnight and you are still checked in. If you don't answer, your day will end automatically."
              : "You checked in 11 hours ago and are still checked in. If you don't answer, your day will end automatically."}
          </Text>
          <Text style={[styles.clock, left <= 30 && { color: colors.danger }]}>
            {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
          </Text>

          <Pressable accessibilityRole="button" onPress={() => answerStillWorking(true)} style={styles.yes}>
            <Text style={styles.yesText}>Yes, still working</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => answerStillWorking(false)} style={styles.no}>
            <Text style={styles.noText}>No, end my day</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.65)', flex: 1, justifyContent: 'center', padding: 24 },
    card: { alignItems: 'center', backgroundColor: colors.cardBg, borderRadius: 20, padding: 24, width: '100%' },
    icon: { fontSize: 44 },
    title: { color: colors.text, fontSize: 22, fontWeight: '800', marginTop: 8, textAlign: 'center' },
    text: { color: colors.textSecondary, fontSize: 15, lineHeight: 22, marginTop: 10, textAlign: 'center' },
    clock: { color: colors.text, fontSize: 40, fontVariant: ['tabular-nums'], fontWeight: '800', marginTop: 14 },
    yes: { alignItems: 'center', backgroundColor: colors.action, borderRadius: 14, marginTop: 18, paddingVertical: 15, width: '100%' },
    yesText: { color: '#ffffff', fontSize: 17, fontWeight: '800' },
    no: { alignItems: 'center', borderColor: colors.line, borderRadius: 14, borderWidth: 1, marginTop: 10, paddingVertical: 14, width: '100%' },
    noText: { color: colors.text, fontSize: 16, fontWeight: '700' },
  });
