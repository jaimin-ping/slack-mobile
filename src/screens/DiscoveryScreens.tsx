import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  PanResponder,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Ionicons from '../Ionicons';
import { api, Attachment, Channel, Message, personName, User } from '../api';
import { confirmAlert } from '../confirm';
import { openAttachment } from '../files';
import { RootStack } from '../navigation';
import { isCalendarDate } from '../dates';
import { Avatar, RichText, time, useKeyboardHeight, useTheme } from '../ui';
import { ThemeColors } from '../theme';
import { getMembers } from '../workspaceData';
import { getCached, setCached } from '../dataCache';

// ---------------------------------------------------------------------------
// Search modifiers: from:@name in:#channel before:2026-11-01 has:file ...
// The server understands them inside the query text; these helpers read and rewrite them.
// ---------------------------------------------------------------------------

const MODIFIER = /(?<![\w])(from|in|before|after|on|during|has|is):([@#]?"[^"]*"|\S+)/gi;

type Filters = Record<string, string>;

function parseQuery(raw: string): { text: string; filters: Filters } {
  const filters: Filters = {};
  const text = raw
    .replace(MODIFIER, (_match, key: string, value: string) => {
      // from:@"Dev Test1" is stored as "@Dev Test1".
      filters[key.toLowerCase()] = value.replace(/^([@#]?)"([\s\S]*)"$/, '$1$2');

      return ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();

  return { text, filters };
}

/** Names with spaces are quoted again: from:@"Dev Test1". */
const quote = (value: string) => {
  if (!/\s/.test(value)) return value;

  const prefix = /^[@#]/.test(value) ? value[0] : '';

  return `${prefix}"${value.slice(prefix.length)}"`;
};

const buildQuery = (text: string, filters: Filters) =>
  [text, ...Object.entries(filters).map(([key, value]) => `${key}:${quote(value)}`)].filter(Boolean).join(' ');

const DATE_KEYS = ['during', 'on', 'before', 'after'];

const DATE_WORDS: Record<string, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'This week',
  month: 'This month',
};

const dateLabel = (filters: Filters): string | null => {
  const key = DATE_KEYS.find((candidate) => filters[candidate]);

  if (!key) return null;

  const value = filters[key];

  if (key === 'during') return DATE_WORDS[value.toLowerCase()] ?? value;

  return `${key === 'on' ? 'On' : key === 'before' ? 'Before' : 'After'} ${value}`;
};

// ---------------------------------------------------------------------------
// Search results
// ---------------------------------------------------------------------------

type Hit = Message & { channel_label: string };

type FileHit = Attachment & {
  message_id: number;
  channel_id: number;
  parent_id: number | null;
  channel_label: string;
  sender: string;
  created_at: string;
};

interface SearchResponse {
  messages: Hit[];
  files: FileHit[];
  people: number[];
  has_more: boolean;
  filters: Filters;
  text?: string;
}

type Tab = 'messages' | 'files' | 'people';
type Chooser = null | 'from' | 'in' | 'date' | 'has';

const SEARCH_TABS: Tab[] = ['messages', 'files', 'people'];

const day = (iso: string) => new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });

const DATE_PRESETS: [string, string][] = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['week', 'This week'],
  ['month', 'This month'],
];

const HAS_OPTIONS: [string, string][] = [
  ['file', 'A file'],
  ['link', 'A link'],
  ['pin', 'Pinned'],
];

/** Messages, files and people for one search, with the same filters as the web search page. */
export function SearchResultsScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'SearchResults'>) {
  const { colors } = useTheme();
  const keyboardHeight = useKeyboardHeight();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug, q } = route.params;

  const [input, setInput] = useState(q);
  const [tab, setTab] = useState<Tab>('messages');
  const [messages, setMessages] = useState<Hit[]>([]);
  const [files, setFiles] = useState<FileHit[]>([]);
  const [peopleIds, setPeopleIds] = useState<number[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [members, setMembers] = useState<User[]>(getMembers());
  const [channels, setChannels] = useState<Channel[]>([]);
  const [chooser, setChooser] = useState<Chooser>(null);
  const [exactDate, setExactDate] = useState('');
  const latest = useRef(0);
  const active = useRef('');

  const filters = parseQuery(input).filters;

  const run = useCallback(
    async (query: string, nextPage = 1) => {
      const term = query.trim();

      if (!term) return;

      const id = (latest.current += 1);
      setLoading(true);
      setError(null);

      try {
        const data = await api<SearchResponse>(`/w/${slug}/search/full?q=${encodeURIComponent(term)}&page=${nextPage}`);

        // A newer search started while this one was on its way: ignore this answer.
        if (id !== latest.current) return;

        active.current = term;
        setHasMore(!!data.has_more);
        setPage(nextPage);
        setSearched(true);

        if (nextPage === 1) {
          setMessages(data.messages ?? []);
          setFiles(data.files ?? []);
          setPeopleIds(data.people ?? []);
        } else {
          // Files and people only come with the first page.
          setMessages((current) => {
            const seen = new Set(current.map((message) => message.id));

            return [...current, ...(data.messages ?? []).filter((message) => !seen.has(message.id))];
          });
        }
      } catch (e) {
        if (id === latest.current) setError((e as Error).message || 'Could not search.');
      } finally {
        if (id === latest.current) setLoading(false);
      }
    },
    [slug],
  );

  useEffect(() => {
    run(q);
    api<{ members: User[]; channels: Channel[] }>(`/w/${slug}`)
      .then((data) => {
        setMembers(data.members);
        setChannels(data.channels);
      })
      .catch(() => {});
  }, [q, slug, run]);

  const submit = () => {
    setTab('messages');
    run(input);
  };

  /** Puts a modifier into the query (or takes it out when value is null), then searches again. */
  const setFilter = (changes: Record<string, string | null>) => {
    const parsed = parseQuery(input);
    const next: Filters = { ...parsed.filters };

    for (const [key, value] of Object.entries(changes)) {
      if (value === null) delete next[key];
      else next[key] = value;
    }

    const query = buildQuery(parsed.text, next);
    setInput(query);
    setChooser(null);
    setTab('messages');
    if (query.trim()) run(query);
  };

  const open = (hit: { channel_id: number; channel_label: string; parent_id: number | null }) =>
    navigation.navigate('Chat', {
      slug,
      channelId: hit.channel_id,
      title: hit.channel_label,
      parentId: hit.parent_id ?? undefined,
    });

  const message = async (person: User) => {
    try {
      const { channel_id } = await api<{ channel_id: number }>(`/w/${slug}/dm/${person.id}`, 'POST');

      navigation.navigate('Chat', {
        slug,
        channelId: channel_id,
        title: personName(person),
        channelType: 'dm',
        dmUser: { id: person.id, name: person.name, avatar_url: person.avatar_url, status_emoji: person.status_emoji },
      });
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Could not open the conversation');
    }
  };

  const people = peopleIds.map((id) => members.find((member) => member.id === id)).filter((person): person is User => !!person);
  const dates = dateLabel(filters);

  const chips: { key: Chooser & string; label: string; on: boolean }[] = [
    { key: 'from', label: filters.from ? `From: ${filters.from}` : 'From', on: !!filters.from },
    { key: 'in', label: filters.in ? `In: ${filters.in}` : 'In', on: !!filters.in },
    { key: 'date', label: dates ?? 'Date', on: !!dates },
    {
      key: 'has',
      label: filters.has ? `Has: ${filters.has}` : filters.is ? 'Threads' : 'Has',
      on: !!(filters.has || filters.is),
    },
  ];

  const tabs: [Tab, string][] = [
    ['messages', `Messages${searched ? ` ${messages.length}${hasMore ? '+' : ''}` : ''}`],
    ['files', `Files${searched ? ` ${files.length}` : ''}`],
    ['people', `People${searched ? ` ${people.length}` : ''}`],
  ];

  const empty = (text: string) =>
    loading ? (
      <ActivityIndicator color={colors.accent} style={styles.spinner} />
    ) : (
      <View style={styles.emptyState}>
        <Ionicons name="search-outline" size={40} color={colors.muted} />
        <Text style={styles.empty}>{error ?? (searched ? text : 'Type something to search.')}</Text>
      </View>
    );

  const listProps = { keyboardShouldPersistTaps: 'handled' as const, style: styles.list };

  // Swiping the results sideways moves to the next tab (left) or the previous one (right), same as My Activity.
  const moveTabBy = useRef((_by: number) => {});

  moveTabBy.current = (by: number) => {
    const next = SEARCH_TABS[SEARCH_TABS.indexOf(tab) + by];
    if (next) setTab(next);
  };

  const swipe = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) > 24 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 2,
      onPanResponderRelease: (_event, gesture) => {
        if (Math.abs(gesture.dx) > 60 || Math.abs(gesture.vx) > 0.5) moveTabBy.current(gesture.dx < 0 ? 1 : -1);
      },
    }),
  ).current;

  return (
    <View style={styles.screen}>
      <View style={styles.searchBox}>
        <Ionicons name="search" size={17} color={colors.muted} />
        <TextInput
          accessibilityLabel="Search"
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setInput}
          onSubmitEditing={submit}
          placeholder="Search. Try from:@name in:#channel has:file"
          placeholderTextColor={colors.muted}
          returnKeyType="search"
          style={styles.searchInput}
          value={input}
        />
        {input.length > 0 && (
          <Pressable accessibilityLabel="Clear search" onPress={() => setInput('')}>
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </Pressable>
        )}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={styles.chipScroll}>
        {chips.map((chip) => (
          <Pressable key={chip.key} accessibilityRole="button" onPress={() => setChooser(chip.key)} style={[styles.chip, chip.on && styles.chipOn]}>
            <Text style={[styles.chipText, chip.on && styles.chipTextOn]} numberOfLines={1}>
              {chip.label}
            </Text>
            <Ionicons name="chevron-down" size={14} color={chip.on ? '#ffffff' : colors.muted} />
          </Pressable>
        ))}
      </ScrollView>

      <View style={styles.tabs}>
        {tabs.map(([value, label]) => (
          <Pressable key={value} accessibilityRole="tab" onPress={() => setTab(value)} style={[styles.tab, tab === value && styles.tabOn]}>
            <Text style={[styles.tabText, tab === value && styles.tabTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.swipe} {...swipe.panHandlers}>
      {tab === 'messages' && (
        <FlatList
          {...listProps}
          data={messages}
          keyExtractor={(item) => String(item.id)}
          ListEmptyComponent={empty('No messages found. Try other words or remove a filter.')}
          ListFooterComponent={
            hasMore ? (
              <Pressable accessibilityRole="button" disabled={loading} onPress={() => run(active.current || input, page + 1)} style={styles.more}>
                {loading ? <ActivityIndicator color={colors.accent} /> : <Text style={styles.moreText}>Load more</Text>}
              </Pressable>
            ) : undefined
          }
          onEndReached={() => {
            if (hasMore && !loading) run(active.current || input, page + 1);
          }}
          onEndReachedThreshold={0.4}
          renderItem={({ item }) => (
            <Pressable accessibilityRole="button" onPress={() => open({ channel_id: item.channel_id, channel_label: item.channel_label, parent_id: item.parent_id })} style={styles.hit}>
              <Avatar user={item.user} size={36} />
              <View style={styles.grow}>
                <View style={styles.hitHead}>
                  <Text style={styles.name}>{personName(item.user)}</Text>
                  <Text style={styles.label} numberOfLines={1}>{item.channel_label}</Text>
                  <Text style={styles.label}>{day(item.created_at)}</Text>
                </View>
                <Text numberOfLines={3} style={styles.body}>
                  {item.body || item.attachments.map((file) => file.name).join(', ')}
                </Text>
              </View>
            </Pressable>
          )}
        />
      )}

      {tab === 'files' && (
        <FlatList
          {...listProps}
          data={files}
          keyExtractor={(item) => String(item.id)}
          ListEmptyComponent={empty('No files found. File names are searched when you type at least 2 letters.')}
          renderItem={({ item }) => (
            <View style={styles.hit}>
              <Pressable
                accessibilityHint="Opens the file in another app"
                onPress={() => openAttachment(item).catch((e) => confirmAlert('Error', (e as Error).message))}
                style={styles.fileMain}
              >
                <Ionicons name={item.is_image ? 'image-outline' : 'document-outline'} size={22} color={colors.textSecondary} />
                <View style={styles.grow}>
                  <Text numberOfLines={1} style={styles.name}>{item.name}</Text>
                  <Text numberOfLines={1} style={styles.label}>{item.sender} · {item.channel_label} · {day(item.created_at)}</Text>
                </View>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => open({ channel_id: item.channel_id, channel_label: item.channel_label, parent_id: item.parent_id })}>
                <Text style={styles.link}>View message</Text>
              </Pressable>
            </View>
          )}
        />
      )}

      {tab === 'people' && (
        <FlatList
          {...listProps}
          data={people}
          keyExtractor={(item) => String(item.id)}
          ListEmptyComponent={empty('No people found. Names, emails and titles are searched when you type at least 2 letters.')}
          renderItem={({ item }) => (
            <View style={styles.hit}>
              <Pressable
                accessibilityRole="button"
                onPress={() => navigation.navigate('UserProfile', { slug, userId: item.id })}
                style={styles.fileMain}
              >
                <Avatar user={item} size={40} />
                <View style={styles.grow}>
                  <Text numberOfLines={1} style={styles.name}>{personName(item)}</Text>
                  {!!item.title && <Text numberOfLines={1} style={styles.label}>{item.title}</Text>}
                </View>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => message(item)} style={styles.dm}>
                <Text style={styles.dmText}>Message</Text>
              </Pressable>
            </View>
          )}
        />
      )}
      </View>

      <Modal animationType="fade" onRequestClose={() => setChooser(null)} transparent visible={chooser !== null}>
        <Pressable onPress={() => setChooser(null)} style={[styles.backdrop, { paddingBottom: keyboardHeight }]}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            {chooser === 'from' && (
              <>
                <Text style={styles.sheetTitle}>From</Text>
                <ScrollView style={styles.sheetList}>
                  <Option label="Anyone" on={!filters.from} onPress={() => setFilter({ from: null })} styles={styles} colors={colors} />
                  <Option label="Me" on={filters.from === 'me'} onPress={() => setFilter({ from: 'me' })} styles={styles} colors={colors} />
                  {members.map((member) => (
                    <Option
                      key={member.id}
                      label={personName(member)}
                      on={filters.from === `@${member.name}`}
                      onPress={() => setFilter({ from: `@${member.name}` })}
                      styles={styles}
                      colors={colors}
                    />
                  ))}
                </ScrollView>
              </>
            )}

            {chooser === 'in' && (
              <>
                <Text style={styles.sheetTitle}>In</Text>
                <ScrollView style={styles.sheetList}>
                  <Option label="Any conversation" on={!filters.in} onPress={() => setFilter({ in: null })} styles={styles} colors={colors} />
                  {channels
                    .filter((channel) => channel.type !== 'dm')
                    .map((channel) => (
                      <Option
                        key={channel.id}
                        label={`#${channel.name}`}
                        on={filters.in === `#${channel.name}`}
                        onPress={() => setFilter({ in: `#${channel.name}` })}
                        styles={styles}
                        colors={colors}
                      />
                    ))}
                  {members.map((member) => (
                    <Option
                      key={`dm${member.id}`}
                      label={`Direct messages with ${personName(member)}`}
                      on={filters.in === `@${member.name}`}
                      onPress={() => setFilter({ in: `@${member.name}` })}
                      styles={styles}
                      colors={colors}
                    />
                  ))}
                </ScrollView>
              </>
            )}

            {chooser === 'date' && (
              <>
                <Text style={styles.sheetTitle}>Date</Text>
                <Option label="Any time" on={!dates} onPress={() => setFilter({ during: null, on: null, before: null, after: null })} styles={styles} colors={colors} />
                {DATE_PRESETS.map(([value, label]) => (
                  <Option
                    key={value}
                    label={label}
                    on={filters.during === value}
                    onPress={() => setFilter({ during: value, on: null, before: null, after: null })}
                    styles={styles}
                    colors={colors}
                  />
                ))}
                <Text style={styles.hint}>A specific date (year-month-day)</Text>
                <TextInput
                  accessibilityLabel="Date"
                  autoCapitalize="none"
                  keyboardType="numbers-and-punctuation"
                  maxLength={10}
                  onChangeText={setExactDate}
                  placeholder="2026-11-20"
                  placeholderTextColor={colors.muted}
                  style={styles.dateInput}
                  value={exactDate}
                />
                {exactDate.length === 10 && !isCalendarDate(exactDate) && (
                  <Text style={{ color: colors.danger, marginTop: 4 }}>Enter a real date like 2026-11-20.</Text>
                )}
                <View style={styles.dateRow}>
                  {(['on', 'before', 'after'] as const).map((key) => (
                    <Pressable
                      key={key}
                      accessibilityRole="button"
                      disabled={!isCalendarDate(exactDate)}
                      onPress={() => setFilter({ during: null, on: null, before: null, after: null, [key]: exactDate })}
                      style={[styles.dateButton, !isCalendarDate(exactDate) && styles.off]}
                    >
                      <Text style={styles.dateButtonText}>{key === 'on' ? 'On' : key === 'before' ? 'Before' : 'After'}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}

            {chooser === 'has' && (
              <>
                <Text style={styles.sheetTitle}>Has</Text>
                <Option label="Anything" on={!filters.has && !filters.is} onPress={() => setFilter({ has: null, is: null })} styles={styles} colors={colors} />
                {HAS_OPTIONS.map(([value, label]) => (
                  <Option
                    key={value}
                    label={label}
                    on={filters.has === value}
                    onPress={() => setFilter({ has: value })}
                    styles={styles}
                    colors={colors}
                  />
                ))}
                <Option
                  label="Only threads"
                  on={filters.is === 'thread'}
                  onPress={() => setFilter({ is: filters.is === 'thread' ? null : 'thread' })}
                  styles={styles}
                  colors={colors}
                />
              </>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

function Option({
  label,
  on,
  onPress,
  styles,
  colors,
}: {
  label: string;
  on: boolean;
  onPress: () => void;
  styles: ReturnType<typeof createStyles>;
  colors: ThemeColors;
}) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={onPress} style={styles.option}>
      <Text numberOfLines={1} style={styles.optionText}>{label}</Text>
      {on && <Ionicons name="checkmark" size={20} color={colors.accent} />}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// All unreads
// ---------------------------------------------------------------------------

interface UnreadGroup {
  channel_id: number;
  type: 'public' | 'private' | 'dm';
  label: string;
  dm_user_id: number | null;
  unread: number;
  messages: Message[];
}

/** Every conversation with something you have not read, newest first, so you can catch up in one place. */
export function UnreadsScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'Unreads'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug } = route.params;

  const [groups, setGroups] = useState<UnreadGroup[] | null>(() => getCached<UnreadGroup[]>(`unreads:${slug}`) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Shows whatever was cached for this workspace at once, if this screen is reused for a different one
  // without unmounting (load() below still runs and brings it current either way).
  useEffect(() => {
    setGroups(getCached<UnreadGroup[]>(`unreads:${slug}`) ?? null);
  }, [slug]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (groups && groups.length) setCached(`unreads:${slug}`, groups);
  }, [slug, groups]);

  const load = useCallback(async () => {
    try {
      const data = await api<UnreadGroup[]>(`/w/${slug}/unreads`);
      setGroups(Array.isArray(data) ? data : []);
      setError(null);
    } catch (e) {
      setGroups((current) => current ?? []);
      setError((e as Error).message || 'Could not load your unreads.');
    }
  }, [slug]);

  // Opening a conversation marks it read, so the list is fresh each time we come back.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const markRead = async (group: UnreadGroup) => {
    try {
      await api(`/w/${slug}/c/${group.channel_id}/read`, 'POST');
      setGroups((current) => (current ?? []).filter((item) => item.channel_id !== group.channel_id));
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Could not mark it as read');
    }
  };

  const markAll = async () => {
    try {
      await api(`/w/${slug}/read-all`, 'POST');
      setGroups([]);
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Could not mark everything as read');
    }
  };

  const openGroup = (group: UnreadGroup, parentId?: number | null) =>
    navigation.navigate('Chat', {
      slug,
      channelId: group.channel_id,
      title: group.label,
      channelType: group.type,
      parentId: parentId ?? undefined,
    });

  return (
    <FlatList
      data={groups ?? []}
      keyExtractor={(item) => String(item.channel_id)}
      ListEmptyComponent={
        groups ? (
          <View style={styles.emptyState}>
            <Ionicons name="checkmark-done-outline" size={44} color={colors.muted} />
            <Text style={styles.empty}>{error ?? "You're all caught up"}</Text>
          </View>
        ) : (
          <ActivityIndicator color={colors.accent} style={styles.spinner} />
        )
      }
      ListHeaderComponent={
        groups && groups.length > 0 ? (
          <View style={styles.unreadTop}>
            {error ? <Text style={styles.error}>{error}</Text> : <Text style={styles.label}>{groups.length} {groups.length === 1 ? 'conversation' : 'conversations'}</Text>}
            <Pressable accessibilityRole="button" onPress={markAll}>
              <Text style={styles.link}>Mark all as read</Text>
            </Pressable>
          </View>
        ) : undefined
      }
      refreshControl={
        <RefreshControl
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
          refreshing={refreshing}
          tintColor={colors.text}
        />
      }
      renderItem={({ item }) => (
        <View style={styles.group}>
          <View style={styles.groupHead}>
            <Pressable accessibilityRole="button" onPress={() => openGroup(item)} style={styles.groupTitle}>
              <Text numberOfLines={1} style={styles.name}>{item.label}</Text>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{item.unread}</Text>
              </View>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => markRead(item)}>
              <Text style={styles.link}>Mark as read</Text>
            </Pressable>
          </View>

          {item.messages.map((entry) => (
            <Pressable key={entry.id} accessibilityRole="button" onPress={() => openGroup(item, entry.parent_id)} style={styles.unreadMessage}>
              <Avatar user={entry.user} size={28} />
              <View style={styles.grow}>
                <View style={styles.hitHead}>
                  <Text style={styles.name}>{personName(entry.user)}</Text>
                  <Text style={styles.label}>{time(entry.created_at)}</Text>
                </View>
                {entry.body ? (
                  <RichText text={entry.body} />
                ) : (
                  <Text style={styles.body}>{entry.attachments.map((file) => file.name).join(', ') || 'Sent something'}</Text>
                )}
              </View>
            </Pressable>
          ))}

          {item.unread > item.messages.length && (
            <Pressable accessibilityRole="button" onPress={() => openGroup(item)}>
              <Text style={styles.moreText}>+ {item.unread - item.messages.length} more unread</Text>
            </Pressable>
          )}
        </View>
      )}
      style={styles.screen}
    />
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { backgroundColor: colors.dark, flex: 1 },
    swipe: { flex: 1 },
    list: { flex: 1 },
    searchBox: {
      alignItems: 'center',
      backgroundColor: colors.inputBg,
      borderRadius: 10,
      flexDirection: 'row',
      gap: 10,
      margin: 12,
      marginBottom: 6,
      paddingHorizontal: 12,
    },
    searchInput: { color: colors.text, flex: 1, fontSize: 16, paddingVertical: 10 },
    chipScroll: { flexGrow: 0 },
    chips: { gap: 8, paddingHorizontal: 12, paddingVertical: 6 },
    chip: {
      alignItems: 'center',
      backgroundColor: colors.inputBg,
      borderRadius: 16,
      flexDirection: 'row',
      gap: 4,
      maxWidth: 220,
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    chipOn: { backgroundColor: colors.action },
    chipText: { color: colors.text, fontSize: 14, fontWeight: '600', flexShrink: 1 },
    chipTextOn: { color: '#ffffff' },
    tabs: { borderBottomColor: colors.line, borderBottomWidth: 1, flexDirection: 'row', paddingHorizontal: 8 },
    tab: { paddingHorizontal: 12, paddingVertical: 10 },
    tabOn: { borderBottomColor: colors.accent, borderBottomWidth: 2 },
    tabText: { color: colors.textSecondary, fontSize: 14, fontWeight: '600' },
    tabTextOn: { color: colors.text },
    hit: {
      alignItems: 'center',
      borderBottomColor: colors.line,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    hitHead: { alignItems: 'center', flexDirection: 'row', gap: 6, marginBottom: 2 },
    fileMain: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 12, minWidth: 0 },
    grow: { flex: 1, minWidth: 0 },
    name: { color: colors.text, fontSize: 15, fontWeight: '700', flexShrink: 1 },
    label: { color: colors.textSecondary, fontSize: 12, flexShrink: 1 },
    body: { color: colors.textSecondary, fontSize: 14 },
    link: { color: colors.accent, fontSize: 13, fontWeight: '600' },
    dm: { backgroundColor: colors.action, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7 },
    dmText: { color: '#ffffff', fontWeight: '700' },
    more: { alignItems: 'center', padding: 16 },
    moreText: { color: colors.accent, fontSize: 14, fontWeight: '600', paddingHorizontal: 16, paddingVertical: 8 },
    emptyState: { alignItems: 'center', gap: 10, padding: 40 },
    empty: { color: colors.muted, fontSize: 15, textAlign: 'center' },
    spinner: { marginTop: 40 },
    error: { color: colors.danger, fontSize: 13 },
    backdrop: { backgroundColor: 'rgba(0,0,0,0.6)', flex: 1, justifyContent: 'center', padding: 24 },
    sheet: { backgroundColor: colors.cardBg, borderRadius: 14, maxHeight: '75%', padding: 16 },
    sheetTitle: { color: colors.text, fontSize: 17, fontWeight: '700', marginBottom: 6 },
    sheetList: { flexGrow: 0 },
    option: { alignItems: 'center', flexDirection: 'row', gap: 10, justifyContent: 'space-between', paddingVertical: 12 },
    optionText: { color: colors.text, flex: 1, fontSize: 16 },
    hint: { color: colors.muted, fontSize: 13, marginTop: 10 },
    dateInput: {
      backgroundColor: colors.inputBg,
      borderColor: colors.line,
      borderRadius: 8,
      borderWidth: 1,
      color: colors.text,
      fontSize: 16,
      marginTop: 6,
      padding: 10,
    },
    dateRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
    dateButton: { alignItems: 'center', backgroundColor: colors.action, borderRadius: 8, flex: 1, paddingVertical: 10 },
    dateButtonText: { color: '#ffffff', fontWeight: '700' },
    off: { opacity: 0.4 },
    unreadTop: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', padding: 14 },
    group: { borderBottomColor: colors.line, borderBottomWidth: 1, paddingBottom: 6 },
    groupHead: { alignItems: 'center', flexDirection: 'row', gap: 10, justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
    groupTitle: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 8, minWidth: 0 },
    badge: { backgroundColor: colors.danger, borderRadius: 10, minWidth: 20, paddingHorizontal: 6, paddingVertical: 1 },
    badgeText: { color: '#ffffff', fontSize: 12, fontWeight: '700', textAlign: 'center' },
    unreadMessage: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingVertical: 6 },
  });
