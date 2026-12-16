import WorkspaceHeader from '../WorkspaceHeader';
import Ionicons from '../Ionicons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, Channel, getSession, groupDmName, personName, User } from '../api';
import { RootStack } from '../navigation';
import { getSnapshot as getActiveHuddlesSnapshot, subscribe as subscribeActiveHuddles } from '../activeHuddles';
import { presenceOf, usePresenceLive } from '../activity/presence';
import { listenUser } from '../realtime';
import { getCached, setCached } from '../dataCache';
import { Avatar, useTheme } from '../ui';
import { ThemeColors } from '../theme';
import { setChannelRegistry } from '../workspaceData';

interface DMData {
  channels: Channel[];
  members: User[];
}

export default function DMsTab({ slug }: { slug: string }) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const me = getSession()?.user;

  const activeHuddles = useSyncExternalStore(subscribeActiveHuddles, getActiveHuddlesSnapshot);
  const [data, setData] = useState<DMData | null>(() => getCached<DMData>(`dms:${slug}`) ?? null);
  const [refreshing, setRefreshing] = useState(false);
  const [term, setTerm] = useState('');
  const styles = useMemo(() => createStyles(colors), [colors]);

  // Shows whatever was cached for this workspace at once, if this screen is reused for a different one
  // without unmounting (load() below still runs and brings it current either way).
  useEffect(() => {
    setData(getCached<DMData>(`dms:${slug}`) ?? null);
  }, [slug]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (data) setCached(`dms:${slug}`, data);
  }, [slug, data]);

  const load = useCallback(async () => {
    try {
      const result = await api<{ channels: Channel[]; members: User[] }>(`/w/${slug}`, 'GET', undefined, !!getCached(`dms:${slug}`));
      setChannelRegistry(slug, result.channels, result.members);
      setData({
        channels: result.channels.filter((c) => c.type === 'dm'),
        members: result.members,
      });
    } catch {
      // Ignore
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  // Their My Activity state (working, lunch, leave...) changes all day: only the member list is fetched again.
  usePresenceLive(slug, (members) => setData((current) => (current ? { ...current, members } : current)));

  // A DM was read (or marked unread), here or on another of this person's devices: the exact unread
  // counts come from the server, same as the desktop app, rather than guessed locally.
  useEffect(() => {
    return listenUser<{ kind?: 'channel' | 'thread' | 'activity' | 'all' }>('read.changed', (event) => {
      if (event?.kind === 'channel' || event?.kind === 'all' || !event?.kind) load();
    });
  }, [load]);

  // Clears the badge the moment you open it, instead of waiting for the next full reload.
  const markOpened = (channelId: number) =>
    setData((current) =>
      current && { ...current, channels: current.channels.map((c) => (c.id === channelId ? { ...c, unread: 0 } : c)) },
    );

  const openDM = async (person: User) => {
    const dmUser = {
      id: person.id,
      name: person.name,
      avatar_url: person.avatar_url,
      status_emoji: person.status_emoji,
    };
    const existing = data?.channels.find((c) => c.dm_user_id === person.id);
    if (existing) {
      if (existing.unread > 0) markOpened(existing.id);
      navigation.navigate('Chat', { slug, channelId: existing.id, title: person.name, channelType: 'dm', dmUser });
      return;
    }
    const { channel_id } = await api<{ channel_id: number }>(`/w/${slug}/dm/${person.id}`, 'POST');
    navigation.navigate('Chat', { slug, channelId: channel_id, title: person.name, channelType: 'dm', dmUser });
  };

  // Most recently active first, so a new message moves its conversation to the top. One with no messages
  // yet (and no DM channel at all for a person never messaged) sorts by when it was joined, then last.
  const recency = (channel: Pick<Channel, 'last_message_at' | 'joined_at'> | undefined) => {
    const at = channel?.last_message_at ?? channel?.joined_at;

    return at ? new Date(at).getTime() : -1;
  };

  const otherPeople = (data?.members.filter((m) => m.id !== me?.id) ?? []).sort(
    (a, b) => recency(data?.channels.find((c) => c.dm_user_id === b.id)) - recency(data?.channels.find((c) => c.dm_user_id === a.id)),
  );
  const selfUser = data?.members.find((m) => m.id === me?.id);
  // Self-DM (notes to self) always sits at the very bottom of the list, like the web app -- not sorted
  // by recency with everyone else, so sending yourself a note doesn't move it up the list.
  const everyone = selfUser ? [...otherPeople, selfUser] : otherPeople;
  const needle = term.trim().toLowerCase();
  const groups = (data?.channels ?? [])
    .filter(
      (channel) =>
        channel.dm_user_id === null &&
        !!channel.dm_user_ids?.length &&
        (!channel.hidden || channel.unread > 0) &&
        (!needle || groupDmName(channel, data?.members ?? []).toLowerCase().includes(needle)),
    )
    .sort((a, b) => recency(b) - recency(a));
  const people = needle
    ? everyone.filter((person) => person.name.toLowerCase().includes(needle) || person.email?.toLowerCase().includes(needle))
    : everyone;

  return (
    <View style={styles.container}>
      <WorkspaceHeader style={[styles.header, { paddingTop: insets.top + 16 }]}>
        <Text style={styles.title}>Direct Messages</Text>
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
        {/* Search Bar */}
        <View style={styles.searchBar}>
          <Ionicons name="search" size={17} color={colors.muted} style={styles.searchIcon} />
          <TextInput
            accessibilityLabel="Search DMs"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setTerm}
            placeholder="Search DMs"
            placeholderTextColor={colors.muted}
            style={styles.searchInput}
            value={term}
          />
          {term.length > 0 && (
            <Pressable accessibilityLabel="Clear search" onPress={() => setTerm('')}>
              <Ionicons name="close-circle" size={17} color={colors.muted} />
            </Pressable>
          )}
        </View>

        {term.trim() !== '' && people.length === 0 && groups.length === 0 && (
          <Text style={styles.noMatch}>No one matches “{term.trim()}”.</Text>
        )}

        {/* Group messages */}
        {groups.map((group) => {
          const title = groupDmName(group, data?.members ?? []);

          return (
            <Pressable
              key={group.id}
              style={styles.dmRow}
              onPress={() => {
                if (group.unread > 0) markOpened(group.id);
                navigation.navigate('Chat', { slug, channelId: group.id, title, channelType: 'dm' });
              }}
            >
              <View style={[styles.groupAvatar, { backgroundColor: colors.inputBg }]}>
                <Ionicons name="people" size={22} color={colors.textSecondary} />
              </View>
              <View style={styles.dmInfo}>
                <Text style={[styles.dmName, !!group.unread && styles.unread]} numberOfLines={1}>{title}</Text>
              </View>
              {activeHuddles.has(group.id) && (
                <View style={styles.liveHuddleBadge}>
                  <Ionicons color="#ffffff" name="headset" size={13} />
                  <Text style={styles.liveHuddleBadgeText}>{activeHuddles.get(group.id)}</Text>
                </View>
              )}
              {!!group.unread && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{group.unread}</Text>
                </View>
              )}
            </Pressable>
          );
        })}

        {/* DM List */}
        {people.map((person) => {
          const dm = data?.channels.find((c) => c.dm_user_id === person.id);
          const isSelf = person.id === me?.id;
          const liveCount = dm ? activeHuddles.get(dm.id) : undefined;
          return (
            <Pressable
              key={person.id}
              style={styles.dmRow}
              onPress={() => openDM(person)}
            >
              <View style={styles.avatarContainer}>
                <Avatar user={person} size={44} />
                <View style={[styles.statusDot, { backgroundColor: person.is_away ? colors.warning : colors.online }]} />
              </View>
              <View style={styles.dmInfo}>
                <Text style={[styles.dmName, !!dm?.unread && styles.unread]}>
                  {personName(person)}{isSelf ? ' (you)' : ''}
                  {presenceOf(person) ? `  ${presenceOf(person)?.icon}` : ''}
                </Text>
                {person.status_text && (
                  <Text style={styles.dmStatus} numberOfLines={1}>
                    {person.status_emoji} {person.status_text}
                  </Text>
                )}
              </View>
              {liveCount !== undefined && (
                <View style={styles.liveHuddleBadge}>
                  <Ionicons color="#ffffff" name="headset" size={13} />
                  <Text style={styles.liveHuddleBadgeText}>{liveCount}</Text>
                </View>
              )}
              {!!dm?.unread && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{dm.unread}</Text>
                </View>
              )}
            </Pressable>
          );
        })}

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
      paddingBottom: 16,
    },
    title: {
      color: colors.textBright,
      fontSize: 20,
      fontWeight: '700',
    },
    content: {
      flex: 1,
    },
    searchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.inputBg,
      marginHorizontal: 16,
      marginVertical: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 10,
      gap: 10,
    },
    searchIcon: {
    },
    searchInput: {
      flex: 1,
      color: colors.text,
      fontSize: 16,
      paddingVertical: 0,
    },
    groupAvatar: {
      width: 44,
      height: 44,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    noMatch: {
      color: colors.muted,
      fontSize: 15,
      marginHorizontal: 16,
      marginTop: 8,
    },
    dmRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 10,
      gap: 12,
    },
    avatarContainer: {
      position: 'relative',
    },
    statusDot: {
      position: 'absolute',
      bottom: 0,
      right: 0,
      width: 14,
      height: 14,
      borderRadius: 7,
      borderWidth: 2,
      borderColor: colors.dark,
    },
    dmInfo: {
      flex: 1,
    },
    dmName: {
      color: colors.text,
      fontSize: 16,
    },
    unread: {
      color: colors.text,
      fontWeight: '700',
    },
    dmStatus: {
      color: colors.muted,
      fontSize: 14,
      marginTop: 2,
    },
    badge: {
      backgroundColor: colors.danger,
      borderRadius: 10,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    badgeText: {
      color: '#fff',
      fontSize: 12,
      fontWeight: '700',
    },
    liveHuddleBadge: {
      alignItems: 'center',
      backgroundColor: colors.online,
      borderRadius: 10,
      flexDirection: 'row',
      gap: 3,
      marginRight: 6,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    liveHuddleBadgeText: {
      color: '#fff',
      fontSize: 12,
      fontWeight: '700',
    },
  });
