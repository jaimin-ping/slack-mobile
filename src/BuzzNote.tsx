import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { BuzzSummary } from './api';
import { REPLIES, reasonOf, secondsLeft, stopBuzz } from './buzz';
import { ThemeColors } from './theme';
import { useTheme } from './ui';

/**
 * The chat line for a buzz: "Jaimin buzzed Denish", why, and each person's answer. The server keeps it up to date
 * (a "message updated" event), and while it rings the countdown ticks and the sender can stop it.
 */
export default function BuzzNote({
  buzz,
  senderName,
  senderId,
  meId,
  slug,
}: {
  buzz: BuzzSummary;
  senderName: string;
  senderId: number;
  meId: number;
  slug: string;
}) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const reason = reasonOf(buzz.reason);
  const [, setTick] = useState(0);
  const [stopping, setStopping] = useState(false);
  const ringing = buzz.people.some((person) => person.status === 'ringing' && !person.reply && !person.quiet && secondsLeft(buzz.expires_at) > 0);

  useEffect(() => {
    if (!ringing) return;

    const timer = setInterval(() => setTick((n) => n + 1), 1000);

    return () => clearInterval(timer);
  }, [ringing]);

  const names = buzz.people.map((person) => (person.id === meId ? 'you' : person.name));
  const who = names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
  const left = secondsLeft(buzz.expires_at);

  const stop = async () => {
    setStopping(true);
    await stopBuzz(slug, buzz.batch).catch(() => {});
    setStopping(false);
  };

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <View style={[styles.icon, { backgroundColor: reason.to }]}>
          <Text style={styles.iconText}>⚡</Text>
        </View>
        <View style={styles.headText}>
          <Text style={styles.title}>
            <Text style={styles.bold}>{senderId === meId ? 'You' : senderName}</Text> buzzed <Text style={styles.bold}>{who}</Text>
          </Text>
          <View style={styles.line}>
            <View style={[styles.reason, { backgroundColor: reason.to }]}>
              <Text style={styles.reasonText}>
                {reason.icon} {buzz.reason === 'custom' ? 'Buzz' : reason.label}
              </Text>
            </View>
            {!!buzz.message && <Text style={styles.message}>“{buzz.message}”</Text>}
          </View>
        </View>
        {senderId === meId && ringing && (
          <Pressable accessibilityRole="button" disabled={stopping} onPress={stop} style={[styles.stop, stopping && styles.off]}>
            <Text style={styles.stopText}>{stopping ? 'Stopping...' : '✕ Stop'}</Text>
          </Pressable>
        )}
      </View>

      {buzz.people.map((person) => {
        const answer = REPLIES.find((item) => item.key === person.reply);

        return (
          <View key={person.id} style={styles.row}>
            <Text numberOfLines={1} style={styles.name}>
              {person.id === meId ? 'You' : person.name}
            </Text>
            <Text style={[styles.status, answer && person.reply !== 'cant' && styles.good, !answer && left > 0 && !person.quiet && person.status !== 'cancelled' && styles.ringing]}>
              {answer
                ? `${answer.icon} ${answer.done}`
                : person.status === 'cancelled'
                  ? '✕ Stopped'
                  : person.quiet
                    ? '🔕 Notified only'
                    : left > 0
                      ? `Ringing · ${left}s`
                      : 'Not answered'}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    card: {
      backgroundColor: isDark ? 'rgba(245,158,11,0.12)' : '#fffbeb',
      borderColor: isDark ? 'rgba(245,158,11,0.4)' : '#fde68a',
      borderRadius: 14,
      borderWidth: 1,
      marginTop: 2,
      overflow: 'hidden',
    },
    head: { alignItems: 'flex-start', flexDirection: 'row', gap: 10, padding: 12 },
    icon: { alignItems: 'center', borderRadius: 20, height: 38, justifyContent: 'center', width: 38 },
    iconText: { fontSize: 18 },
    headText: { flex: 1, minWidth: 0 },
    title: { color: colors.text, fontSize: 15, lineHeight: 21 },
    bold: { fontWeight: '800' },
    line: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
    reason: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
    reasonText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
    message: { color: colors.textSecondary, fontSize: 14, fontStyle: 'italic' },
    stop: { borderColor: colors.danger, borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5 },
    stopText: { color: colors.danger, fontSize: 12, fontWeight: '800' },
    off: { opacity: 0.5 },
    row: {
      alignItems: 'center',
      borderTopColor: isDark ? 'rgba(245,158,11,0.25)' : '#fef3c7',
      borderTopWidth: 1,
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    name: { color: colors.text, flex: 1, fontSize: 14, fontWeight: '700' },
    status: { color: colors.textSecondary, fontSize: 12, fontWeight: '800' },
    good: { color: '#059669' },
    ringing: { color: '#d97706' },
  });
