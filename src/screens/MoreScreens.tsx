import { NativeStackScreenProps } from '@react-navigation/native-stack';
import Ionicons, { IoniconsIconName } from '../Ionicons';
import { openAttachment } from '../files';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, Channel, getSession, groupDmName, Message, User } from '../api';
import { RootStack } from '../navigation';
import { RichText, time, useKeyboardHeight, useTheme } from '../ui';
import { ThemeColors } from '../theme';
import { getCached, setCached } from '../dataCache';

const errorText = (e: unknown) => (e as Error).message;


function Button({ label, onPress, danger }: { label: string; onPress: () => void; danger?: boolean }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={[styles.button, danger && styles.dangerButton]}>
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

interface BrowseItem {
  id: number;
  name: string;
  type: 'public' | 'private';
  topic: string | null;
  member_count: number;
  joined: boolean;
  archived: boolean;
}

export function BrowseScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'Browse'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug } = route.params;
  const [items, setItems] = useState<BrowseItem[]>(() => getCached<BrowseItem[]>(`browse:${slug}`) ?? []);
  const [error, setError] = useState<string | null>(null);

  // Shows whatever was cached for this workspace at once, if this screen is reused for a different one
  // without unmounting (the fetch below still runs and brings it current either way).
  useEffect(() => {
    setItems(getCached<BrowseItem[]>(`browse:${slug}`) ?? []);
  }, [slug]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (items.length) setCached(`browse:${slug}`, items);
  }, [slug, items]);

  useEffect(() => {
    api<BrowseItem[]>(`/w/${slug}/browse`).then(setItems).catch((e) => setError(errorText(e)));
  }, [slug]);

  const open = (item: BrowseItem) => navigation.replace('Chat', { slug, channelId: item.id, title: `#${item.name}` });

  const join = async (item: BrowseItem) => {
    try {
      await api(`/w/${slug}/c/${item.id}/join`, 'POST');
      open(item);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <View style={styles.screen}>
      {error && <Text style={styles.error}>{error}</Text>}
      <FlatList
        data={items.filter((item) => !item.archived)}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => (
          <View style={styles.rowLine}>
            <View style={styles.grow}>
              <Text style={styles.title}>{item.type === 'private' ? '🔒 ' : '# '}{item.name}</Text>
              <Text style={styles.label}>
                {item.member_count} {item.member_count === 1 ? 'member' : 'members'}
                {item.topic ? ` · ${item.topic}` : ''}
              </Text>
            </View>
            <Button label={item.joined ? 'Open' : 'Join'} onPress={() => (item.joined ? open(item) : join(item))} />
          </View>
        )}
      />
    </View>
  );
}

export function NewChannelScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'NewChannel'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug } = route.params;
  const [name, setName] = useState('');
  const [isPrivate, setPrivate] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    setError(null);
    try {
      const { channel_id } = await api<{ channel_id: number }>(`/w/${slug}/channels`, 'POST', { name, is_private: isPrivate });
      navigation.replace('Chat', { slug, channelId: channel_id, title: `#${name.trim().toLowerCase().replace(/\s+/g, '-')}` });
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <View style={[styles.screen, styles.padded]}>
      <Text style={styles.label}>Channel name</Text>
      <TextInput accessibilityLabel="Channel name" autoCapitalize="none" onChangeText={setName} style={styles.input} value={name} />
      <View style={styles.switchRow}>
        <Text style={styles.body}>Make private</Text>
        <Switch accessibilityLabel="Make private" onValueChange={setPrivate} value={isPrivate} />
      </View>
      {error && <Text style={styles.error}>{error}</Text>}
      <Button label="Create channel" onPress={create} />
    </View>
  );
}

export function SavedScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'Saved'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug } = route.params;
  const [items, setItems] = useState<(Message & { channel_label: string })[] | null>(() => getCached<(Message & { channel_label: string })[]>(`saved:${slug}`) ?? null);

  // Shows whatever was cached for this workspace at once, if this screen is reused for a different one
  // without unmounting (the fetch below still runs and brings it current either way).
  useEffect(() => {
    setItems(getCached<(Message & { channel_label: string })[]>(`saved:${slug}`) ?? null);
  }, [slug]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (items && items.length) setCached(`saved:${slug}`, items);
  }, [slug, items]);

  useEffect(() => {
    api<(Message & { channel_label: string })[]>(`/w/${slug}/saved`).then(setItems).catch(() => setItems([]));
  }, [slug]);

  return (
    <FlatList
      data={items ?? []}
      keyExtractor={(item) => String(item.id)}
      ListEmptyComponent={items ? <Text style={styles.empty}>Messages you save show up here.</Text> : undefined}
      renderItem={({ item }) => (
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            navigation.navigate('Chat', {
              slug,
              channelId: item.channel_id,
              title: item.channel_label,
              parentId: item.parent_id ?? undefined,
            })
          }
          style={styles.row}
        >
          <Text style={styles.label}>{item.channel_label} · {time(item.created_at)}</Text>
          <Text style={styles.title}>{item.user.name}</Text>
          <Text numberOfLines={2} style={styles.body}>{item.body || item.cards[0]?.title}</Text>
        </Pressable>
      )}
      style={styles.screen}
    />
  );
}

interface DraftItem {
  id: number;
  channel_id: number;
  channel_label: string;
  body: string;
}

export function DraftsScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'Drafts'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug } = route.params;
  const [items, setItems] = useState<DraftItem[] | null>(() => getCached<DraftItem[]>(`drafts:${slug}`) ?? null);

  // Shows whatever was cached for this workspace at once, if this screen is reused for a different one
  // without unmounting (the fetch below still runs and brings it current either way).
  useEffect(() => {
    setItems(getCached<DraftItem[]>(`drafts:${slug}`) ?? null);
  }, [slug]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (items && items.length) setCached(`drafts:${slug}`, items);
  }, [slug, items]);

  useEffect(() => {
    api<DraftItem[]>(`/w/${slug}/drafts`).then(setItems).catch(() => setItems([]));
  }, [slug]);

  return (
    <FlatList
      data={items ?? []}
      keyExtractor={(item) => String(item.id)}
      ListEmptyComponent={items ? <Text style={styles.empty}>Unsent messages are saved here.</Text> : undefined}
      renderItem={({ item }) => (
        <Pressable
          accessibilityRole="button"
          onPress={() => navigation.navigate('Chat', { slug, channelId: item.channel_id, title: item.channel_label })}
          style={styles.row}
        >
          <Text style={styles.label}>{item.channel_label}</Text>
          <Text numberOfLines={2} style={styles.body}>{item.body}</Text>
        </Pressable>
      )}
      style={styles.screen}
    />
  );
}

interface ReminderItem {
  id: number;
  text: string;
  remind_at: string;
}

interface ScheduledItem {
  id: number;
  channel_label: string;
  body: string;
  send_at: string;
  failed: boolean;
}

// What ScheduledScreen's own load() fills, cached together under one key (it is loaded together, so it is cached together).
interface ScheduledCache {
  items: ScheduledItem[];
  reminders: ReminderItem[];
}

const nextMondayAtNine = () => {
  const at = new Date();
  at.setDate(at.getDate() + (((8 - at.getDay()) % 7) || 7));
  at.setHours(9, 0, 0, 0);

  return at;
};

const tomorrowAtNine = () => {
  const at = new Date();
  at.setDate(at.getDate() + 1);
  at.setHours(9, 0, 0, 0);

  return at;
};

const RESCHEDULE: [string, () => Date][] = [
  ['In 1 hour', () => new Date(Date.now() + 3600000)],
  ['In 3 hours', () => new Date(Date.now() + 10800000)],
  ['Tomorrow at 9:00 AM', tomorrowAtNine],
  ['Next Monday at 9:00 AM', nextMondayAtNine],
];

export function ScheduledScreen({ route }: NativeStackScreenProps<RootStack, 'Scheduled'>) {
  const { colors } = useTheme();
  const keyboardHeight = useKeyboardHeight();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug } = route.params;
  const [items, setItems] = useState<ScheduledItem[] | null>(() => getCached<ScheduledCache>(`scheduled:${slug}`)?.items ?? null);
  const [reminders, setReminders] = useState<ReminderItem[]>(() => getCached<ScheduledCache>(`scheduled:${slug}`)?.reminders ?? []);
  const [editing, setEditing] = useState<ScheduledItem | null>(null);
  const [draft, setDraft] = useState('');
  const [sendAt, setSendAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    api<ScheduledItem[]>(`/w/${slug}/scheduled`).then(setItems).catch(() => setItems([]));
    api<ReminderItem[]>(`/w/${slug}/reminders`).then(setReminders).catch(() => setReminders([]));
  };

  useEffect(load, [slug]);

  // Shows whatever was cached for this workspace at once, if this screen is reused for a different one
  // without unmounting (load() above still runs and brings it current either way).
  useEffect(() => {
    const cached = getCached<ScheduledCache>(`scheduled:${slug}`);
    setItems(cached?.items ?? null);
    setReminders(cached?.reminders ?? []);
  }, [slug]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (items && items.length) setCached(`scheduled:${slug}`, { items, reminders });
  }, [slug, items, reminders]);

  const cancelReminder = async (id: number) => {
    await api(`/w/${slug}/reminders/${id}`, 'DELETE');
    setReminders((current) => current.filter((item) => item.id !== id));
  };

  const cancel = async (id: number) => {
    try {
      await api(`/w/${slug}/scheduled/${id}`, 'DELETE');
      setItems((current) => (current ?? []).filter((item) => item.id !== id));
    } catch (e) {
      setError(errorText(e));
    }
  };

  const sendNow = async (item: ScheduledItem) => {
    try {
      await api(`/w/${slug}/scheduled/${item.id}/send`, 'POST');
      setItems((current) => (current ?? []).filter((other) => other.id !== item.id));
    } catch (e) {
      // 409: the scheduler already sent it.
      setError(errorText(e));
      load();
    }
  };

  const openEditor = (item: ScheduledItem) => {
    setEditing(item);
    setDraft(item.body);
    setSendAt(null);
  };

  const saveEdit = async () => {
    if (!editing) return;

    const text = draft.trim();

    if (!text) {
      setError('A scheduled message cannot be empty.');
      return;
    }

    try {
      await api(`/w/${slug}/scheduled/${editing.id}`, 'PATCH', {
        ...(text !== editing.body ? { body: text } : {}),
        ...(sendAt ? { send_at: sendAt.toISOString() } : {}),
      });
      setEditing(null);
      setError(null);
      load();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <>
      <FlatList
        data={items ?? []}
        keyExtractor={(item) => String(item.id)}
        ListEmptyComponent={items ? <Text style={styles.empty}>Messages you schedule show up here.</Text> : undefined}
        ListHeaderComponent={error ? <Text style={styles.error}>{error}</Text> : undefined}
        ListFooterComponent={
          <>
            {reminders.length > 0 && <Text style={styles.section}>Reminders</Text>}
            {reminders.map((reminder) => (
              <View key={reminder.id} style={styles.rowLine}>
                <View style={styles.grow}>
                  <Text style={styles.label}>{new Date(reminder.remind_at).toLocaleString()}</Text>
                  <Text numberOfLines={2} style={styles.body}>{reminder.text}</Text>
                </View>
                <Button label="Cancel" onPress={() => cancelReminder(reminder.id)} />
              </View>
            ))}
          </>
        }
        renderItem={({ item }) => (
          <View style={styles.row}>
            <Text style={styles.label}>
              {item.channel_label} · {item.failed ? 'Could not be sent' : new Date(item.send_at).toLocaleString()}
            </Text>
            <Text numberOfLines={3} style={styles.body}>{item.body}</Text>
            <View style={styles.wrapRow}>
              <Button label="Edit" onPress={() => openEditor(item)} />
              <Button label="Send now" onPress={() => sendNow(item)} />
              <Button danger label="Delete" onPress={() => cancel(item.id)} />
            </View>
          </View>
        )}
        style={styles.screen}
      />

      <Modal animationType="fade" onRequestClose={() => setEditing(null)} transparent visible={editing !== null}>
        <View style={[styles.modalBackdrop, { paddingBottom: Math.max(24, keyboardHeight) }]}>
          <View style={styles.modalSheet}>
            <Text style={styles.title}>Edit scheduled message</Text>
            <TextInput
              accessibilityLabel="Message"
              autoFocus
              maxLength={4000}
              multiline
              onChangeText={setDraft}
              style={[styles.input, styles.canvas]}
              value={draft}
            />
            <Text style={styles.label}>
              Send at: {(sendAt ?? (editing ? new Date(editing.send_at) : new Date())).toLocaleString()}
            </Text>
            <View style={styles.wrapRow}>
              {RESCHEDULE.map(([label, at]) => (
                <Pressable key={label} accessibilityRole="button" onPress={() => setSendAt(at())} style={styles.chipButton}>
                  <Text style={styles.chipButtonText}>{label}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.wrapRow}>
              <Button label="Save" onPress={saveEdit} />
              <Button danger label="Cancel" onPress={() => setEditing(null)} />
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}
export function ThreadsScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'Threads'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug } = route.params;
  const [items, setItems] = useState<(Message & { channel_label: string })[] | null>(() => getCached<(Message & { channel_label: string })[]>(`threads:${slug}`) ?? null);

  // Shows whatever was cached for this workspace at once, if this screen is reused for a different one
  // without unmounting (the fetch below still runs and brings it current either way).
  useEffect(() => {
    setItems(getCached<(Message & { channel_label: string })[]>(`threads:${slug}`) ?? null);
  }, [slug]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (items && items.length) setCached(`threads:${slug}`, items);
  }, [slug, items]);

  useEffect(() => {
    api<(Message & { channel_label: string })[]>(`/w/${slug}/threads`).then(setItems).catch(() => setItems([]));
  }, [slug]);

  return (
    <FlatList
      data={items ?? []}
      keyExtractor={(item) => String(item.id)}
      ListEmptyComponent={items ? <Text style={styles.empty}>Threads you join show up here.</Text> : undefined}
      renderItem={({ item }) => (
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            navigation.navigate('Chat', { slug, channelId: item.channel_id, title: item.channel_label, parentId: item.id })
          }
          style={styles.row}
        >
          <Text style={styles.label}>
            {item.channel_label} · {item.reply_count} {item.reply_count === 1 ? 'reply' : 'replies'}
          </Text>
          <Text style={styles.title}>{item.user.name}</Text>
          <Text numberOfLines={2} style={styles.body}>{item.removed ? 'This message was deleted.' : item.body}</Text>
        </Pressable>
      )}
      style={styles.screen}
    />
  );
}

type FileKind = 'image' | 'pdf' | 'video' | 'audio' | 'file';

interface FileItem {
  id: number;
  name: string;
  url: string;
  sender: string;
  channel_label: string;
  kind?: FileKind;
  mime?: string;
  size?: number;
  is_image?: boolean;
  user_id?: number;
  saved?: boolean;
}

const FILE_KIND_ICONS: Record<string, IoniconsIconName> = {
  image: 'image-outline',
  video: 'videocam-outline',
  audio: 'musical-notes-outline',
  pdf: 'document-text-outline',
  file: 'document-outline',
};

const FILE_TYPE_OPTIONS: { key: FileKind; label: string }[] = [
  { key: 'file', label: 'Documents' },
  { key: 'pdf', label: 'PDFs' },
  { key: 'image', label: 'Images' },
  { key: 'video', label: 'Video' },
  { key: 'audio', label: 'Audio' },
];

const FILE_SCOPE_OPTIONS: { key: 'all' | 'mine' | 'shared' | 'starred'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'mine', label: 'Created by you' },
  { key: 'shared', label: 'Shared with you' },
  { key: 'starred', label: 'Starred' },
];

const FILE_SCOPES = FILE_SCOPE_OPTIONS.map((option) => option.key);

const fileSize = (bytes?: number) => {
  if (!bytes) return '';

  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

export function FilesScreen({ route }: NativeStackScreenProps<RootStack, 'Files'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { slug } = route.params;
  const me = getSession()?.user;
  const [items, setItems] = useState<FileItem[] | null>(() => getCached<FileItem[]>(`files:${slug}:`) ?? null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [selectedTypes, setSelectedTypes] = useState<Set<FileKind>>(() => new Set(FILE_TYPE_OPTIONS.map((option) => option.key)));
  const [scope, setScope] = useState<(typeof FILE_SCOPE_OPTIONS)[number]['key']>('all');
  const [showTypes, setShowTypes] = useState(false);
  const filesCacheKey = `files:${slug}:${search.trim()}`;

  // Shows whatever was cached for this workspace/search at once, if this screen is reused for a
  // different one without unmounting (the fetch below still runs and brings it current either way).
  useEffect(() => {
    setItems(getCached<FileItem[]>(filesCacheKey) ?? null);
  }, [filesCacheKey]);

  // Keeps the cache current for next time, keyed by the search term actually fetched so a search
  // never shows another search's results.
  useEffect(() => {
    if (items && items.length) setCached(filesCacheKey, items);
  }, [filesCacheKey, items]);

  useEffect(() => {
    // Searching by name is done by the server (the same list the web Files page uses).
    const handle = setTimeout(() => {
      const term = search.trim();

      api<FileItem[]>(`/w/${slug}/files?limit=100${term ? `&q=${encodeURIComponent(term)}` : ''}`)
        .then(setItems)
        .catch(() => setItems([]));
    }, term400(search));

    return () => clearTimeout(handle);
  }, [slug, search]);

  // The file needs the sign-in token, which a browser cannot send, so it is downloaded here and opened
  // in whatever app on the phone shows that kind of file.
  const open = (item: FileItem) => {
    setError(null);
    openAttachment({ url: item.url, name: item.name, kind: item.kind, mime: item.mime }).catch((e) =>
      setError((e as Error).message || 'Could not open the file.'),
    );
  };

  const toggleType = (key: FileKind) => {
    setSelectedTypes((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const filtered = (items ?? []).filter((item) => {
    if (!selectedTypes.has(item.kind ?? 'file')) return false;
    if (scope === 'mine') return item.user_id === me?.id;
    if (scope === 'shared') return item.user_id !== undefined && item.user_id !== me?.id;
    if (scope === 'starred') return !!item.saved;
    return true;
  });

  // Swiping the list sideways moves to the next scope (left) or the previous one (right), same as My Activity.
  const moveScopeBy = useRef((_by: number) => {});

  moveScopeBy.current = (by: number) => {
    const next = FILE_SCOPES[FILE_SCOPES.indexOf(scope) + by];
    if (next) setScope(next);
  };

  const swipe = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) > 24 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 2,
      onPanResponderRelease: (_event, gesture) => {
        if (Math.abs(gesture.dx) > 60 || Math.abs(gesture.vx) > 0.5) moveScopeBy.current(gesture.dx < 0 ? 1 : -1);
      },
    }),
  ).current;

  return (
    <View style={styles.screen}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filterScroll}
        contentContainerStyle={styles.filterRow}
      >
        <Pressable accessibilityRole="button" onPress={() => setShowTypes(true)} style={styles.chipButton}>
          <Text style={styles.chipButtonText}>{selectedTypes.size} Types</Text>
        </Pressable>
        {FILE_SCOPE_OPTIONS.map((option) => {
          const active = scope === option.key;

          return (
            <Pressable
              key={option.key}
              accessibilityRole="button"
              onPress={() => setScope(option.key)}
              style={[styles.chipButton, active && styles.chipButtonActive]}
            >
              <Text style={[styles.chipButtonText, active && styles.chipButtonTextActive]}>{option.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <TextInput
        accessibilityLabel="Search files"
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={setSearch}
        placeholder="Search files by name"
        placeholderTextColor={colors.muted}
        style={[styles.input, { margin: 12 }]}
        value={search}
      />
      {!!error && <Text style={[styles.error, { marginHorizontal: 12 }]}>{error}</Text>}
      <View style={styles.swipe} {...swipe.panHandlers}>
        <FlatList
          data={filtered}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(item) => String(item.id)}
          ListEmptyComponent={
            items ? (
              <Text style={styles.empty}>
                {search.trim() ? 'No files match.' : items.length ? 'No files match these filters.' : 'Files shared in your channels show up here.'}
              </Text>
            ) : undefined
          }
          renderItem={({ item }) => (
            <Pressable accessibilityHint="Opens the file" accessibilityRole="button" onPress={() => open(item)} style={styles.row}>
              <View style={styles.fileRow}>
                <Ionicons name={FILE_KIND_ICONS[item.kind ?? 'file'] ?? 'document-outline'} size={19} color={colors.textSecondary} />
                <Text style={styles.title}>{item.name}</Text>
                {item.saved && <Ionicons name="star" size={15} color={colors.warning} />}
              </View>
              <Text style={styles.label}>
                {item.sender} · {item.channel_label}
                {item.size ? ` · ${fileSize(item.size)}` : ''}
              </Text>
            </Pressable>
          )}
          style={styles.screen}
        />
      </View>

      <Modal animationType="slide" onRequestClose={() => setShowTypes(false)} visible={showTypes}>
        <View style={[styles.fullScreen, { paddingTop: insets.top }]}>
          <View style={styles.fullHeader}>
            <Pressable accessibilityLabel="Back" accessibilityRole="button" onPress={() => setShowTypes(false)}>
              <Ionicons name="arrow-back" size={24} color={colors.text} />
            </Pressable>
            <Text style={styles.fullHeaderTitle}>File types</Text>
            <Pressable accessibilityRole="button" onPress={() => setShowTypes(false)}>
              <Text style={styles.fullHeaderAction}>Done</Text>
            </Pressable>
          </View>

          {FILE_TYPE_OPTIONS.map((option) => {
            const on = selectedTypes.has(option.key);

            return (
              <Pressable
                key={option.key}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                onPress={() => toggleType(option.key)}
                style={styles.rowLine}
              >
                <Text style={[styles.body, styles.grow]}>{option.label}</Text>
                <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.accent : colors.textSecondary} />
              </Pressable>
            );
          })}
        </View>
      </Modal>
    </View>
  );
}

/** Wait a moment after typing before asking the server; the first load is immediate. */
const term400 = (search: string) => (search ? 400 : 0);
interface CanvasData {
  body: string;
  version: number;
}

export function CanvasScreen({ route }: NativeStackScreenProps<RootStack, 'Canvas'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug, channelId } = route.params;
  const url = `/w/${slug}/c/${channelId}/canvas`;
  const [canvas, setCanvas] = useState<CanvasData | null>(() => getCached<CanvasData>(`canvas:${channelId}`) ?? null);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Shows whatever was cached for this channel at once, if this screen is reused for a different one
  // without unmounting (the fetch below still runs and brings it current either way).
  useEffect(() => {
    setCanvas(getCached<CanvasData>(`canvas:${channelId}`) ?? null);
  }, [channelId]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (canvas) setCached(`canvas:${channelId}`, canvas);
  }, [channelId, canvas]);

  useEffect(() => {
    api<CanvasData>(url).then(setCanvas).catch((e) => setError(errorText(e)));
  }, [url]);

  const save = async () => {
    if (!canvas || draft === null) return;

    setError(null);
    try {
      setCanvas(await api<CanvasData>(url, 'PUT', { body: draft, version: canvas.version }));
      setDraft(null);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.padded} keyboardShouldPersistTaps="handled" style={styles.screen}>
      {error && <Text style={styles.error}>{error}</Text>}
      {!canvas ? (
        !error && <Text style={styles.label}>Loading…</Text>
      ) : draft === null ? (
        <>
          {canvas.body ? <RichText text={canvas.body} /> : <Text style={styles.label}>This canvas is empty.</Text>}
          <Button label="Edit" onPress={() => setDraft(canvas.body)} />
        </>
      ) : (
        <>
          <TextInput accessibilityLabel="Canvas text" multiline onChangeText={setDraft} style={[styles.input, styles.canvas]} value={draft} />
          <Button label="Save" onPress={save} />
        </>
      )}
    </ScrollView>
  );
}

export function ForwardScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'Forward'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug, channelId, messageId } = route.params;
  const [channels, setChannels] = useState<Channel[]>([]);
  const [members, setMembers] = useState<User[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ channels: Channel[]; members: User[] }>(`/w/${slug}`)
      .then((data) => {
        setChannels(data.channels);
        setMembers(data.members);
      })
      .catch((e) => setError(errorText(e)));
  }, [slug]);

  const label = (channel: Channel) => {
    if (channel.type !== 'dm') return `#${channel.name}`;
    if (channel.dm_user_id === null && channel.dm_user_ids?.length) return groupDmName(channel, members);

    return members.find((m) => m.id === channel.dm_user_id)?.name ?? 'Direct message';
  };

  const forward = async (target: Channel) => {
    try {
      await api(`/w/${slug}/c/${channelId}/messages/${messageId}/forward`, 'POST', { channel_id: target.id });
      navigation.goBack();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <View style={styles.screen}>
      {error && <Text style={styles.error}>{error}</Text>}
      <FlatList
        data={channels}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" onPress={() => forward(item)} style={styles.row}>
            <Text style={styles.title}>{label(item)}</Text>
          </Pressable>
        )}
      />
    </View>
  );
}

interface TodoItem {
  id: number;
  title: string;
  status: 'pending' | 'completed';
  due_date: string | null;
  linked_item?: { name?: string; body?: string } | null;
}

export function TodosScreen() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [items, setItems] = useState<TodoItem[] | null>(() => getCached<TodoItem[]>('todos') ?? null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (items && items.length) setCached('todos', items);
  }, [items]);

  const load = async () => {
    try {
      const result = await api<{ data: TodoItem[] }>('/todos?per_page=100');
      setItems(result.data ?? []);
      setError(null);
    } catch (e) {
      setItems((current) => current ?? []);
      setError(errorText(e));
    }
  };

  useEffect(() => {
    load();
  }, []);

  const toggle = async (item: TodoItem) => {
    const status = item.status === 'completed' ? 'pending' : 'completed';
    setItems((current) => (current ?? []).map((todo) => (todo.id === item.id ? { ...todo, status } : todo)));
    try {
      await api(`/todos/${item.id}`, 'PATCH', { status });
    } catch (e) {
      setItems((current) => (current ?? []).map((todo) => (todo.id === item.id ? item : todo)));
      setError(errorText(e));
    }
  };

  const remove = async (item: TodoItem) => {
    try {
      await api(`/todos/${item.id}`, 'DELETE');
      setItems((current) => (current ?? []).filter((todo) => todo.id !== item.id));
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <FlatList
      data={items ?? []}
      keyExtractor={(item) => String(item.id)}
      ListHeaderComponent={error ? <Text style={styles.error}>{error}</Text> : undefined}
      ListEmptyComponent={items ? <Text style={styles.empty}>Your to-dos show up here. Add one from the + button on Home.</Text> : undefined}
      onRefresh={async () => {
        setRefreshing(true);
        await load();
        setRefreshing(false);
      }}
      refreshing={refreshing}
      renderItem={({ item }) => {
        const done = item.status === 'completed';

        return (
          <View style={styles.rowLine}>
            <Pressable accessibilityLabel={done ? 'Mark as not done' : 'Mark as done'} accessibilityRole="checkbox" onPress={() => toggle(item)}>
              <Ionicons
                name={done ? 'checkmark-circle' : 'ellipse-outline'}
                size={24}
                color={done ? colors.online : colors.textSecondary}
              />
            </Pressable>
            <View style={styles.grow}>
              <Text style={[styles.title, done && { color: colors.muted, textDecorationLine: 'line-through' }]}>{item.title}</Text>
              {!!(item.linked_item?.name || item.linked_item?.body) && (
                <Text numberOfLines={1} style={styles.label}>{item.linked_item.name ?? item.linked_item.body}</Text>
              )}
              {!!item.due_date && <Text style={styles.label}>Due {new Date(item.due_date).toLocaleDateString()}</Text>}
            </View>
            <Pressable accessibilityLabel="Delete to-do" onPress={() => remove(item)}>
              <Ionicons name="trash-outline" size={20} color={colors.danger} />
            </Pressable>
          </View>
        );
      }}
      style={styles.screen}
    />
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { backgroundColor: colors.dark, flex: 1 },
    padded: { gap: 10, padding: 16 },
    row: { borderBottomColor: colors.line, borderBottomWidth: 1, padding: 14 },
    rowLine: {
      alignItems: 'center',
      borderBottomColor: colors.line,
      borderBottomWidth: 1,
      flexDirection: 'row',
      gap: 10,
      padding: 14,
    },
    grow: { flex: 1, minWidth: 0 },
    label: { color: colors.textSecondary, fontSize: 13 },
    title: { color: colors.text, fontSize: 16, fontWeight: '700' },
    body: { color: colors.text, fontSize: 15 },
    fileRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
    input: {
      backgroundColor: colors.inputBg,
      borderColor: colors.line,
      borderRadius: 8,
      borderWidth: 1,
      color: colors.text,
      fontSize: 16,
      padding: 10,
    },
    button: { alignItems: 'center', backgroundColor: colors.action, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 10 },
    dangerButton: { backgroundColor: colors.danger },
    buttonText: { color: '#ffffff', fontWeight: '700' },
    switchRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 },
    error: { color: colors.danger, padding: 8 },
    empty: { color: colors.muted, padding: 24, textAlign: 'center' },
    section: { color: colors.textSecondary, fontSize: 13, fontWeight: '700', marginTop: 12 },
    profileHead: { alignItems: 'center', flexDirection: 'row', gap: 12 },
    statusRow: { flexDirection: 'row', gap: 8 },
    emojiInput: { textAlign: 'center', width: 56 },
    wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    note: { color: colors.accent, marginTop: 8 },
    signOut: { marginTop: 24 },
    pin: { borderLeftColor: colors.accent, borderLeftWidth: 3, paddingLeft: 10 },
    canvas: { minHeight: 240, textAlignVertical: 'top' },
    modalBackdrop: { backgroundColor: 'rgba(0,0,0,0.6)', flex: 1, justifyContent: 'center', padding: 20 },
    modalSheet: { backgroundColor: colors.cardBg, borderRadius: 14, gap: 10, padding: 16 },
    chipButton: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },
    chipButtonText: { color: colors.text, fontSize: 13, fontWeight: '600' },
    chipButtonActive: { backgroundColor: colors.accent, borderColor: colors.accent },
    chipButtonTextActive: { color: '#ffffff' },
    filterRow: { alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingTop: 12 },
    filterScroll: { flexGrow: 0 },
    swipe: { flex: 1 },
    fullScreen: { backgroundColor: colors.dark, flex: 1 },
    fullHeader: {
      alignItems: 'center',
      borderBottomColor: colors.line,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    fullHeaderTitle: { color: colors.text, fontSize: 18, fontWeight: '700' },
    fullHeaderAction: { color: colors.accent, fontSize: 16, fontWeight: '700' },
  });
