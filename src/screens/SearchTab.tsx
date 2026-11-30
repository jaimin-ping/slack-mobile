import WorkspaceHeader from '../WorkspaceHeader';
import Ionicons from '../Ionicons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, getSession, Message } from '../api';
import { getMembers } from '../workspaceData';
import { RootStack } from '../navigation';
import { storage } from '../storage';
import { Avatar, useTheme } from '../ui';
import { ThemeColors } from '../theme';

// The server answers with a plain list of messages, each with the label of its conversation.
type SearchResult = Message & { channel_label: string };

const MAX_RECENT = 5;

// Slack's search modifiers, understood by the server.
const SEARCH_TIPS: [string, string][] = [
  ['from:@name', 'Messages from a person (from:me for yours)'],
  ['in:#channel', 'Only in a channel (in:@person for a DM)'],
  ['has:file', 'Messages with a file (also has:link, has:pin)'],
  ['before:2026-11-01', 'Before a date (also after: and on:)'],
  ['during:week', 'today, yesterday, week or month'],
  ['is:thread', 'Messages that are part of a thread'],
];

export default function SearchTab({ slug }: { slug: string }) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  const styles = useMemo(() => createStyles(colors), [colors]);
  // Guests cannot browse channels.
  const isGuest = getMembers().find((member) => member.id === getSession()?.user.id)?.role === 'guest';
  const recentKey = `recent-searches:${slug}`;

  useEffect(() => {
    storage
      .get(recentKey)
      .then((saved) => {
        if (!saved) return;
        const list = JSON.parse(saved);
        if (Array.isArray(list)) setRecentSearches(list.filter((item) => typeof item === 'string').slice(0, MAX_RECENT));
      })
      .catch(() => {});
  }, [recentKey]);

  const remember = (term: string) => {
    const next = [term, ...recentSearches.filter((item) => item.toLowerCase() !== term.toLowerCase())].slice(0, MAX_RECENT);
    setRecentSearches(next);
    storage.set(recentKey, JSON.stringify(next)).catch(() => {});
  };

  const search = async (text: string = query) => {
    const term = text.trim();
    if (!term) return;

    setSearching(true);
    try {
      const data = await api<SearchResult[]>(`/w/${slug}/search?q=${encodeURIComponent(term)}`);
      setResults(Array.isArray(data) ? data : []);
      remember(term);
    } catch {
      setResults([]);
    }
    setSearched(true);
    setSearching(false);
  };

  const changeQuery = (text: string) => {
    setQuery(text);
    setSearched(false);
  };

  // The full page also searches files and people, pages through every message, and has filters.
  const openAll = () => navigation.navigate('SearchResults', { slug, q: query.trim() });

  const formatTime = (iso: string) => {
    const date = new Date(iso);
    return date.toLocaleDateString();
  };

  return (
    <View style={styles.container}>
      <WorkspaceHeader style={[styles.header, { paddingTop: insets.top + 16 }]}>
        <Text style={styles.title}>Search</Text>

        {/* Search Input */}
        <View style={styles.searchContainer}>
          <Ionicons name="search" size={17} color={colors.muted} style={styles.searchIcon} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search messages, files, and more"
            placeholderTextColor={colors.muted}
            value={query}
            onChangeText={changeQuery}
            onSubmitEditing={() => search()}
            returnKeyType="search"
          />
          {query.length > 0 && (
            <Pressable onPress={() => { changeQuery(''); setResults([]); }}>
              <Text style={styles.clearBtn}>✕</Text>
            </Pressable>
          )}
        </View>
      </WorkspaceHeader>

      <ScrollView style={styles.content}>
        {query.length === 0 ? (
          <>
            {/* Recent Searches: only what this person really searched for */}
            {recentSearches.length > 0 && <Text style={styles.sectionTitle}>Recent searches</Text>}
            {recentSearches.map((item) => (
              <Pressable
                key={item}
                style={styles.recentRow}
                onPress={() => {
                  setQuery(item);
                  search(item);
                }}
              >
                <Text style={styles.recentIcon}>🕐</Text>
                <Text style={styles.recentText}>{item}</Text>
              </Pressable>
            ))}

            {/* Quick Filters */}
            <Text style={styles.sectionTitle}>Browse</Text>
            <Pressable style={styles.browseRow} onPress={() => navigation.navigate('Files', { slug })}>
              <Ionicons name="folder-outline" size={22} color={colors.textSecondary} style={styles.browseIcon} />
              <Text style={styles.browseText}>Files</Text>
            </Pressable>
            {!isGuest && (
            <Pressable style={styles.browseRow} onPress={() => navigation.navigate('Browse', { slug })}>
              <Text style={styles.browseIcon}>#</Text>
              <Text style={styles.browseText}>Channels</Text>
            </Pressable>
            )}
            <Pressable style={styles.browseRow} onPress={() => navigation.navigate('NewMessage', { slug })}>
              <Ionicons name="people-outline" size={22} color={colors.textSecondary} style={styles.browseIcon} />
              <Text style={styles.browseText}>People</Text>
            </Pressable>

            {/* The same modifiers as the web app */}
            <Text style={styles.sectionTitle}>Search tips</Text>
            <View style={styles.tips}>
              {SEARCH_TIPS.map(([example, hint]) => (
                <Pressable key={example} onPress={() => changeQuery(`${example} `)} style={styles.tipRow}>
                  <Text style={styles.tipExample}>{example}</Text>
                  <Text style={styles.tipHint}>{hint}</Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : !searched && !searching ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyText}>Press search on the keyboard to look for “{query.trim()}”.</Text>
          </View>
        ) : results.length === 0 && !searching ? (
          <View style={styles.emptyState}>
            <Ionicons name="search-outline" size={44} color={colors.muted} style={styles.emptyIcon} />
            <Text style={styles.emptyTitle}>No results found</Text>
            <Text style={styles.emptyText}>
              Try different keywords or check your spelling
            </Text>
            <Pressable accessibilityRole="button" onPress={openAll} style={styles.seeAll}>
              <Text style={styles.seeAllText}>Search files and people too</Text>
            </Pressable>
          </View>
        ) : (
          <>
          {results.map((result) => (
            <Pressable
              key={result.id}
              style={styles.resultRow}
              onPress={() => navigation.navigate('Chat', {
                slug,
                channelId: result.channel_id,
                title: result.channel_label,
                parentId: result.parent_id ?? undefined,
              })}
            >
              <Avatar user={result.user} size={36} />
              <View style={styles.resultContent}>
                <View style={styles.resultHeader}>
                  <Text style={styles.resultUser}>{result.user.name}</Text>
                  <Text style={styles.resultChannel}>{result.channel_label}</Text>
                  <Text style={styles.resultTime}>{formatTime(result.created_at)}</Text>
                </View>
                <Text style={styles.resultBody} numberOfLines={2}>
                  {result.body}
                </Text>
              </View>
            </Pressable>
          ))}
          <Pressable accessibilityRole="button" onPress={openAll} style={styles.seeAll}>
            <Text style={styles.seeAllText}>See all results (messages, files, people)</Text>
          </Pressable>
          </>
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
    searchContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.inputBg,
      borderRadius: 10,
      paddingHorizontal: 14,
      gap: 10,
    },
    searchIcon: {
    },
    searchInput: {
      flex: 1,
      color: colors.text,
      fontSize: 16,
      paddingVertical: 12,
    },
    clearBtn: {
      color: colors.muted,
      fontSize: 16,
      padding: 4,
    },
    content: {
      flex: 1,
    },
    sectionTitle: {
      color: colors.muted,
      fontSize: 13,
      fontWeight: '600',
      textTransform: 'uppercase',
      marginTop: 20,
      marginBottom: 8,
      marginHorizontal: 16,
    },
    recentRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      gap: 12,
    },
    recentIcon: {
      fontSize: 16,
    },
    recentText: {
      color: colors.text,
      fontSize: 16,
    },
    browseRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      gap: 12,
    },
    browseIcon: {
      fontSize: 20,
      width: 28,
      textAlign: 'center',
    },
    browseText: {
      color: colors.text,
      fontSize: 16,
    },
    tips: { marginHorizontal: 16 },
    tipRow: { paddingVertical: 8 },
    tipExample: { color: colors.accent, fontFamily: 'monospace', fontSize: 14, fontWeight: '700' },
    tipHint: { color: colors.muted, fontSize: 13, marginTop: 2 },
    seeAll: { alignItems: 'center', margin: 16, paddingVertical: 12, borderColor: colors.line, borderRadius: 10, borderWidth: 1 },
    seeAllText: { color: colors.accent, fontSize: 15, fontWeight: '700' },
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
    },
    resultRow: {
      flexDirection: 'row',
      paddingHorizontal: 16,
      paddingVertical: 12,
      gap: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    resultContent: {
      flex: 1,
    },
    resultHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 4,
    },
    resultUser: {
      color: colors.text,
      fontWeight: '700',
      fontSize: 14,
    },
    resultChannel: {
      color: colors.muted,
      fontSize: 13,
    },
    resultTime: {
      color: colors.muted,
      fontSize: 12,
      marginLeft: 'auto',
    },
    resultBody: {
      color: colors.text,
      fontSize: 14,
      lineHeight: 20,
    },
  });
