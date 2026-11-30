import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { answerBuzz, BuzzItem, dismissMissed, reasonOf, REPLIES, ringOut, secondsLeft, useBuzz } from './buzz';
import { startBuzzAlarm, stopBuzzAlarm } from './buzzAlarm';
import { ThemeColors } from './theme';
import { Avatar, useTheme } from './ui';

const clock = (seconds: number) => `0:${String(seconds).padStart(2, '0')}`;
const ringLength = (buzz: BuzzItem) =>
  Math.max(1, Math.round((new Date(buzz.expires_at).getTime() - new Date(buzz.created_at ?? buzz.expires_at).getTime()) / 1000) || 30);

/**
 * The person being buzzed: a full-screen alert that rings (the web app's buzz alarm) and vibrates until it is
 * answered or its 30 seconds are up; then "You missed a buzz" cards that can still be answered. Mounted once,
 * above the navigator, like the incoming-huddle sheet.
 */
export default function BuzzHost({ onOpenChat }: { onOpenChat: (buzz: BuzzItem) => void }) {
  const { incoming, missed } = useBuzz();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [, setTick] = useState(0);
  const ringing = useRef(false);

  const live = incoming.filter((buzz) => secondsLeft(buzz.expires_at) > 0);
  const current = live[0] ?? null;

  // Count down, and let the ones whose time is up move to "missed".
  useEffect(() => {
    if (incoming.length === 0) return;

    const timer = setInterval(() => setTick((n) => n + 1), 500);

    return () => clearInterval(timer);
  }, [incoming.length]);

  useEffect(() => {
    incoming.filter((buzz) => secondsLeft(buzz.expires_at) <= 0).forEach((buzz) => ringOut(buzz));
  });

  // The alarm runs while an alert is up, and only then.
  useEffect(() => {
    if (current && !ringing.current) {
      ringing.current = true;
      startBuzzAlarm();
    } else if (!current && ringing.current) {
      ringing.current = false;
      stopBuzzAlarm();
    }
  }, [current]);

  useEffect(
    () => () => {
      if (ringing.current) stopBuzzAlarm();
    },
    [],
  );

  const reason = current ? reasonOf(current.reason) : null;
  const left = current ? secondsLeft(current.expires_at) : 0;
  const progress = current ? Math.min(1, left / ringLength(current)) : 0;

  return (
    <>
      <Modal animationType="fade" onRequestClose={() => {}} statusBarTranslucent transparent visible={!!current}>
        {current && reason && (
          <View style={styles.alertRoot}>
            <LinearGradient colors={[reason.from, reason.to]} end={{ x: 1, y: 1 }} start={{ x: 0, y: 0 }} style={StyleSheet.absoluteFill} />
            <View style={styles.shade} />
            <ScrollView contentContainerStyle={[styles.alertContent, { paddingBottom: insets.bottom + 24, paddingTop: insets.top + 24 }]}>
              {live.length > 1 && <Text style={styles.more}>+{live.length - 1} more buzz{live.length > 2 ? 'es' : ''} waiting</Text>}

              <View style={styles.avatarRing}>{current.sender && <Avatar size={112} user={current.sender} />}</View>

              <Text style={styles.label}>⚡ BUZZ</Text>
              <Text accessibilityRole="header" style={styles.title}>
                {current.sender?.name ?? 'Someone'} is buzzing you
              </Text>
              <View style={styles.chip}>
                <Text style={styles.chipText}>
                  {reason.icon} {current.reason === 'custom' ? 'Buzz' : reason.label}
                </Text>
              </View>
              {!!current.message && <Text style={styles.message}>“{current.message}”</Text>}

              <Text style={styles.clock}>{clock(left)}</Text>
              <View style={styles.track}>
                <View style={[styles.bar, { width: `${progress * 100}%` }]} />
              </View>

              <View style={styles.replies}>
                {REPLIES.map((reply) => (
                  <Pressable
                    key={reply.key}
                    accessibilityLabel={reply.label}
                    accessibilityRole="button"
                    onPress={() => answerBuzz(current, reply.key)}
                    style={[styles.reply, reply.key === 'coming' && styles.replyYes]}
                  >
                    <Text style={styles.replyIcon}>{reply.icon}</Text>
                    <Text style={styles.replyText}>{reply.label}</Text>
                  </Pressable>
                ))}
              </View>

              <Pressable accessibilityRole="button" onPress={() => onOpenChat(current)} style={styles.openChat}>
                <Text style={styles.openChatText}>💬 Open chat with {current.sender?.name ?? 'them'}</Text>
              </Pressable>
            </ScrollView>
          </View>
        )}
      </Modal>

      {missed.length > 0 && !current && (
        <View accessibilityRole="alert" pointerEvents="box-none" style={[styles.missedWrap, { top: insets.top + 8 }]}>
          {missed.slice(0, 3).map((buzz) => {
            const tone = reasonOf(buzz.reason);

            return (
              <View key={buzz.id} style={styles.missed}>
                <LinearGradient colors={[tone.from, tone.to]} end={{ x: 1, y: 0 }} start={{ x: 0, y: 0 }} style={styles.missedBar} />
                <View style={styles.missedBody}>
                  <View style={styles.missedHead}>
                    {buzz.sender && <Avatar size={36} user={buzz.sender} />}
                    <View style={styles.missedText}>
                      <Text style={styles.missedTitle}>
                        You missed a buzz from {buzz.sender?.name ?? 'someone'}
                      </Text>
                      <Text numberOfLines={1} style={styles.missedSub}>
                        {tone.icon} {buzz.reason === 'custom' ? 'Buzz' : tone.label}
                        {buzz.message ? ` · “${buzz.message}”` : ''}
                      </Text>
                    </View>
                    <Pressable accessibilityLabel="Dismiss" accessibilityRole="button" hitSlop={10} onPress={() => dismissMissed(buzz.id)}>
                      <Text style={styles.missedClose}>✕</Text>
                    </Pressable>
                  </View>
                  <View style={styles.missedReplies}>
                    {REPLIES.map((reply) => (
                      <Pressable key={reply.key} accessibilityLabel={reply.label} accessibilityRole="button" onPress={() => answerBuzz(buzz, reply.key)} style={styles.missedReply}>
                        <Text style={styles.missedReplyText}>
                          {reply.icon} {reply.label}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              </View>
            );
          })}
        </View>
      )}
    </>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    alertRoot: { backgroundColor: '#020617', flex: 1 },
    shade: { backgroundColor: 'rgba(2,6,23,0.7)', bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 },
    alertContent: { alignItems: 'center', flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24 },
    more: { color: 'rgba(255,255,255,0.75)', fontSize: 14, fontWeight: '600', marginBottom: 16 },
    avatarRing: { borderColor: 'rgba(255,255,255,0.85)', borderRadius: 40, borderWidth: 4, padding: 4 },
    label: { color: 'rgba(255,255,255,0.75)', fontSize: 14, fontWeight: '700', letterSpacing: 3, marginTop: 24 },
    title: { color: '#ffffff', fontSize: 30, fontWeight: '800', marginTop: 6, textAlign: 'center' },
    chip: { backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 20, marginTop: 16, paddingHorizontal: 18, paddingVertical: 8 },
    chipText: { color: '#ffffff', fontSize: 17, fontWeight: '700' },
    message: { color: 'rgba(255,255,255,0.92)', fontSize: 18, lineHeight: 26, marginTop: 16, textAlign: 'center' },
    clock: { color: 'rgba(255,255,255,0.85)', fontSize: 28, fontVariant: ['tabular-nums'], fontWeight: '600', marginTop: 20 },
    track: { backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 3, height: 6, marginTop: 10, overflow: 'hidden', width: 220 },
    bar: { backgroundColor: '#ffffff', height: 6 },
    replies: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center', marginTop: 28 },
    reply: { alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 18, minWidth: 140, paddingHorizontal: 18, paddingVertical: 16 },
    replyYes: { backgroundColor: '#10b981' },
    replyIcon: { fontSize: 26 },
    replyText: { color: '#ffffff', fontSize: 16, fontWeight: '700', marginTop: 4 },
    openChat: { marginTop: 22, padding: 8 },
    openChatText: { color: 'rgba(255,255,255,0.85)', fontSize: 15, fontWeight: '600', textDecorationLine: 'underline' },
    missedWrap: { gap: 8, left: 12, position: 'absolute', right: 12 },
    missed: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 14, borderWidth: 1, elevation: 8, overflow: 'hidden' },
    missedBar: { height: 4 },
    missedBody: { gap: 10, padding: 12 },
    missedHead: { alignItems: 'center', flexDirection: 'row', gap: 10 },
    missedText: { flex: 1, minWidth: 0 },
    missedTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
    missedSub: { color: colors.textSecondary, fontSize: 13, marginTop: 2 },
    missedClose: { color: colors.muted, fontSize: 18, fontWeight: '700' },
    missedReplies: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    missedReply: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 10, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 },
    missedReplyText: { color: colors.text, fontSize: 13, fontWeight: '600' },
  });
