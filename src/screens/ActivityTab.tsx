import WorkspaceHeader from '../WorkspaceHeader';
import Ionicons from '../Ionicons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, Message } from '../api';
import { RootStack } from '../navigation';
import { Avatar, useTheme } from '../ui';
import { ThemeColors } from '../theme';
import { getCached, setCached } from '../dataCache';

// The server answers with a plain list: { id, type, read, message, channel_label }.
interface ActivityItem {
  id: number;
  type: 'mention' | 'reply' | 'keyword';
  read: boolean;
  message: Message;
  channel_label: string;
}

type Filter = 'all' | 'mention' | 'reply';

const FILTERS: [Filter, string][] = [
  ['all', 'All'],
  ['mention', 'Mentions'],
  ['reply', 'Threads'],
];

const VERB: Record<ActivityItem['type'], string> = {
  mention: 'mentioned you in',
  reply: 'replied in',
  keyword: 'keyword in',
};

export default function ActivityTab({ slug }: { slug: string }) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();

  const [activities, setActivities] = useState<ActivityItem[]>(() => getCached<ActivityItem[]>(`activity:${slug}`) ?? []);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const styles = useMemo(() => createStyles(colors), [colors]);
  const visible = filter === 'all' ? activities : activities.filter((item) => item.type === filter);

  // Shows whatever was cached for this workspace at once, if this screen is reused for a different one
  // without unmounting (load() below still runs and brings it current either way).
  useEffect(() => {
    setActivities(getCached<ActivityItem[]>(`activity:${slug}`) ?? []);
  }, [slug]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (activities.length) setCached(`activity:${slug}`, activities);
  }, [slug, activities]);

  const load = useCallback(async () => {
    try {
      const data = await api<ActivityItem[]>(`/w/${slug}/activity`, 'GET', undefined, !!getCached(`activity:${slug}`));
      setActivities(Array.isArray(data) ? data : []);
      // Looking at the list counts as reading it, the same as the Catch up screen.
      api(`/w/${slug}/activity/read`, 'POST', undefined, true).catch(() => {});
    } catch {
      // Show empty state
      setActivities([]);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  const formatTime = (iso: string) => {
    const date = new Date(iso);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const hours = Math.floor(diff / (1000 * 60 * 60));

    if (hours < 1) return 'Just now';
    if (hours < 24) return `${hours}h ago`;
    return date.toLocaleDateString();
  };

  return (
    <View style={styles.container}>
      <WorkspaceHeader style={[styles.header, { paddingTop: insets.top + 16 }]}>
        <Text style={styles.title}>Activity</Text>
        <View style={styles.tabs}>
          {FILTERS.map(([value, label]) => (
            <Pressable key={value} accessibilityRole="tab" onPress={() => setFilter(value)}>
              <Text style={[styles.tab, filter === value && styles.tabActive]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </WorkspaceHeader>

      <ScrollView
        style={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }} tintColor={colors.text} />
        }
      >
        {visible.length === 0 ? (
          <View style={styles.emptyState}>
            <Ionicons name="notifications-outline" size={44} color={colors.muted} style={styles.emptyIcon} />
            <Text style={styles.emptyTitle}>You're all caught up!</Text>
            <Text style={styles.emptyText}>
              When someone mentions you or replies to your messages, you'll see it here.
            </Text>
          </View>
        ) : (
          visible.map((activity) => (
            <Pressable
              key={activity.id}
              style={styles.activityRow}
              onPress={() => navigation.navigate('Chat', {
                slug,
                channelId: activity.message.channel_id,
                title: activity.channel_label,
                parentId: activity.message.parent_id ?? undefined,
              })}
            >
              <Avatar user={activity.message.user} size={40} />
              <View style={styles.activityContent}>
                <View style={styles.activityHeader}>
                  <Text style={styles.activityUser} numberOfLines={1}>{activity.message.user.name}</Text>
                  <Text style={styles.activityChannel} numberOfLines={1}>{VERB[activity.type] ?? 'in'} {activity.channel_label}</Text>
                  <Text style={styles.activityTime}>{formatTime(activity.message.created_at)}</Text>
                </View>
                <Text style={styles.activityBody} numberOfLines={2}>
                  {activity.message.body}
                </Text>
              </View>
            </Pressable>
          ))
        )}

        <View style={{ height: 100 }} />
      </ScrollView>
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.dark,
    },
    header: {
      paddingHorizontal: 16,
      
      paddingBottom: 12,
    },
    title: {
      color: colors.textBright,
      fontSize: 20,
      fontWeight: '700',
      marginBottom: 12,
    },
    tabs: {
      flexDirection: 'row',
      gap: 20,
    },
    tab: {
      color: colors.muted,
      fontSize: 15,
      fontWeight: '600',
    },
    tabActive: {
      color: colors.textBright,
    },
    content: {
      flex: 1,
    },
    emptyState: {
      alignItems: 'center',
      paddingVertical: 60,
      paddingHorizontal: 40,
    },
    emptyIcon: {
      marginBottom: 16,
    },
    emptyTitle: {
      color: colors.text,
      fontSize: 18,
      fontWeight: '700',
      marginBottom: 8,
    },
    emptyText: {
      color: colors.muted,
      fontSize: 15,
      textAlign: 'center',
      lineHeight: 22,
    },
    activityRow: {
      flexDirection: 'row',
      paddingHorizontal: 16,
      paddingVertical: 12,
      gap: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    activityContent: {
      flex: 1,
    },
    activityHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 4,
    },
    activityUser: {
      color: colors.text,
      // Kept whole; only an unusually long name is cut, so the date still fits.
      maxWidth: '55%',
      fontWeight: '700',
      fontSize: 15,
    },
    activityChannel: {
      color: colors.muted,
      // Gives way to the date on long rows, so the date is never pushed off screen.
      flexShrink: 1,
      fontSize: 13,
    },
    activityTime: {
      color: colors.muted,
      fontSize: 12,
      marginLeft: 'auto',
    },
    activityBody: {
      color: colors.text,
      fontSize: 15,
      lineHeight: 20,
    },
  });
