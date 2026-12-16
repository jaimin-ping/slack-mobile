import { useEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from './Ionicons';
import * as engine from './huddleEngine';
import { useTheme } from './ui';

/**
 * A slim "ongoing call" banner, the mobile equivalent of the web app's huddle bar: shown whenever a
 * huddle is connected but its full screen isn't the one on screen right now, so leaving the call screen
 * for any other part of the app (back, another tab, a different chat) does not hang up.
 */
export default function HuddleMiniBar({ onReopen }: { onReopen: (params: { slug: string; channelId: number; title: string }) => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const call = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (call.connectedAt === null) return;

    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [call.connectedAt]);

  console.log('[HuddleDebug] MiniBar render open=', call.open, 'fullscreen=', call.fullscreen);
  if (!call.open || call.fullscreen) return null;

  const duration = call.connectedAt === null ? null : Math.max(0, Math.floor((now - call.connectedAt) / 1000));
  const durationText =
    duration === null
      ? null
      : duration >= 3600
        ? `${Math.floor(duration / 3600)}:${String(Math.floor((duration % 3600) / 60)).padStart(2, '0')}:${String(duration % 60).padStart(2, '0')}`
        : `${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, '0')}`;
  const subtitle = !call.joined
    ? 'Joining…'
    : call.ringing
      ? 'Ringing the others…'
      : `${call.people.length <= 1 ? 'Just you' : `${call.people.length} in huddle`}${durationText ? ` · ${durationText}` : ''}`;

  return (
    <Pressable
      accessibilityLabel="Return to huddle"
      accessibilityRole="button"
      onPress={() => onReopen({ slug: call.slug, channelId: call.channelId, title: call.title })}
      style={[styles.bar, { backgroundColor: colors.cardBg, borderColor: colors.line, top: insets.top + 6 }]}
    >
      <View style={styles.icon}>
        <Ionicons name="headset" size={16} color="#ffffff" />
      </View>
      <View style={styles.texts}>
        <Text numberOfLines={1} style={[styles.title, { color: colors.text }]}>{call.title}</Text>
        <Text numberOfLines={1} style={[styles.subtitle, { color: colors.textSecondary }]}>{subtitle}</Text>
      </View>
      <Pressable
        accessibilityLabel="Leave huddle"
        accessibilityRole="button"
        hitSlop={8}
        onPress={() => engine.close()}
        style={styles.leave}
      >
        <Ionicons name="close" size={16} color="#ffffff" />
      </Pressable>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    elevation: 4,
    flexDirection: 'row',
    gap: 10,
    left: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    position: 'absolute',
    right: 10,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
  },
  icon: {
    alignItems: 'center',
    backgroundColor: '#1b2a2e',
    borderRadius: 16,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  texts: { flex: 1 },
  title: { fontSize: 14, fontWeight: '700' },
  subtitle: { fontSize: 12, marginTop: 1 },
  leave: {
    alignItems: 'center',
    backgroundColor: '#e0245e',
    borderRadius: 14,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
});
