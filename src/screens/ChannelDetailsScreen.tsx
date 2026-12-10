import { errorCodes, isErrorWithCode, pick as pickDocument } from '@react-native-documents/picker';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ComponentProps, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '../Ionicons';
import { api, Channel, getSession, Message, personName, User } from '../api';
import { CHANNEL_NAME_MAX, formatChannelName } from '../channelName';
import { confirmAlert } from '../confirm';
import { openAttachment } from '../files';
import { RootStack } from '../navigation';
import { Avatar, RichText, useKeyboardHeight, useTheme } from '../ui';
import { ThemeColors } from '../theme';
import { localTimeFor } from '../timezone';
import { Extras, getExtras } from '../workspaceData';
import { getCached, setCached } from '../dataCache';

interface Bookmark {
  id: number;
  title: string;
  url: string;
  type: 'link' | 'file';
  folder_id: number | null;
  file: { name: string; size: number; is_image: boolean } | null;
}

interface BookmarkFolder {
  id: number;
  name: string;
}

const BOOKMARK_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

interface Details {
  id: number;
  name: string | null;
  type: 'public' | 'private' | 'dm';
  dm_user_id: number | null;
  dm_user_ids?: number[] | null;
  topic: string | null;
  description: string | null;
  created_by_name?: string | null;
  created_at?: string | null;
  is_default?: boolean;
  pinned_count?: number;
  has_canvas?: boolean;
  bookmarks: Bookmark[];
  bookmark_folders: BookmarkFolder[];
  can_manage?: boolean;
  can_delete?: boolean;
  can_leave?: boolean;
  archived?: boolean;
  /** "Get suggestions to add people who aren't in the channel when you @mention them". */
  member_suggestions?: boolean;
  member_ids: number[];
  starred?: boolean;
}

type NotifyLevel = 'all' | 'mentions' | 'nothing';
type Tab = 'about' | 'members' | 'settings';

// What ChannelDetailsScreen's own load() fills, cached together under one key (it is loaded together, so it is cached together).
interface ChannelDetailsCache {
  details: Details | null;
  people: User[];
  channel: Channel | null;
  pins: Message[];
}

// What ChannelSettingsScreen's own load() fills, cached together under one key for the same reason.
interface ChannelSettingsCache {
  details: Details | null;
  channel: Channel | null;
  people: User[];
  sections: Extras['sections'];
}

const NOTIFY_LEVELS: [NotifyLevel, string][] = [
  ['all', 'All messages'],
  ['mentions', 'Mentions'],
  ['nothing', 'Nothing'],
];

/** About, Members and Settings for one conversation, the way the web app's details panel works. */
export default function ChannelDetailsScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'ChannelInfo'>) {
  const { colors } = useTheme();
  const keyboardHeight = useKeyboardHeight();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug, channelId, title } = route.params;
  const base = `/w/${slug}/c/${channelId}`;
  const me = getSession()?.user;

  const [tab, setTab] = useState<Tab>(route.params.tab ?? 'about');
  const [details, setDetails] = useState<Details | null>(() => getCached<ChannelDetailsCache>(`channelDetails:${channelId}`)?.details ?? null);
  const [people, setPeople] = useState<User[]>(() => getCached<ChannelDetailsCache>(`channelDetails:${channelId}`)?.people ?? []);
  const [channel, setChannel] = useState<Channel | null>(() => getCached<ChannelDetailsCache>(`channelDetails:${channelId}`)?.channel ?? null);
  const [pins, setPins] = useState<Message[]>(() => getCached<ChannelDetailsCache>(`channelDetails:${channelId}`)?.pins ?? []);
  const [note, setNote] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<null | 'topic' | 'description' | 'bookmark' | 'bookmarkFolder' | 'section' | 'name'>(null);
  const [uploadingBookmark, setUploadingBookmark] = useState(false);
  const [draft, setDraft] = useState('');
  const [draftTitle, setDraftTitle] = useState('');
  // Settings tab: what is typed in the Name and Topic boxes, the people ticked to add, and a new section's name.
  const [nameDraft, setNameDraft] = useState('');
  const [topicDraft, setTopicDraft] = useState('');
  const [settingsPicked, setSettingsPicked] = useState<number[]>([]);
  const [newSection, setNewSection] = useState('');
  const [sections, setSections] = useState<Extras['sections']>(getExtras().sections);

  const isDm = details?.type === 'dm' || route.params.title.indexOf('#') !== 0;
  const isGroupDm = !!details?.dm_user_ids?.length;
  // Guests cannot add people to a conversation.
  const isGuest = people.find((person) => person.id === me?.id)?.role === 'guest';
  const partner = details?.type === 'dm' && details.dm_user_id ? people.find((person) => person.id === details.dm_user_id) : undefined;
  const partnerTime = localTimeFor(partner?.timezone);
  const notifyLevel: NotifyLevel = channel?.notify_level ?? 'mentions';

  const load = useCallback(async () => {
    try {
      const [info, bootstrap] = await Promise.all([
        api<Details>(base),
        api<{ channels: Channel[]; members: User[]; extras?: Extras }>(`/w/${slug}`),
      ]);
      setDetails(info);
      setPeople(bootstrap.members);
      // The sections list is read fresh, so one deleted (or added) elsewhere shows up here at once.
      if (bootstrap.extras) setSections(bootstrap.extras.sections);
      setChannel(bootstrap.channels.find((candidate) => candidate.id === channelId) ?? null);
    } catch (e) {
      setNote((e as Error).message);
    }
  }, [base, slug, channelId]);

  useEffect(() => {
    load();
    api<Message[]>(`${base}/pins`).then(setPins).catch(() => {});
  }, [load, base]);

  // Shows whatever was cached for this channel at once, if this screen is reused for a different one
  // without unmounting (load() above still runs and brings it current either way).
  useEffect(() => {
    const cached = getCached<ChannelDetailsCache>(`channelDetails:${channelId}`);
    setDetails(cached?.details ?? null);
    setPeople(cached?.people ?? []);
    setChannel(cached?.channel ?? null);
    setPins(cached?.pins ?? []);
  }, [channelId]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (details) setCached(`channelDetails:${channelId}`, { details, people, channel, pins });
  }, [channelId, details, people, channel, pins]);

  // The Settings boxes start from what the channel has now, and follow it after a save.
  const savedName = details?.name ?? '';
  const savedTopic = details?.topic ?? '';

  useEffect(() => {
    setNameDraft(savedName);
    setTopicDraft(savedTopic);
  }, [savedName, savedTopic]);

  const run = async (work: () => Promise<unknown>, done?: string) => {
    try {
      await work();
      if (done) setNote(done);
      await load();
    } catch (e) {
      setNote((e as Error).message);
    }
  };

  const openEditor = (kind: NonNullable<typeof editing>, value = '') => {
    setDraft(value);
    setDraftTitle('');
    setEditing(kind);
  };

  const saveEditor = async () => {
    const text = draft.trim();
    const kind = editing;
    setEditing(null);

    if (kind === 'topic') await run(() => api(base, 'PATCH', { topic: text || null }), 'Topic saved.');
    else if (kind === 'description') await run(() => api(base, 'PATCH', { description: text || null }), 'Description saved.');
    else if (kind === 'name') await run(() => api(base, 'PATCH', { name: text }), 'Channel renamed.');
    else if (kind === 'bookmark') {
      await run(() => api(`${base}/bookmarks`, 'POST', { url: text, title: draftTitle.trim() || undefined }), 'Link added.');
    } else if (kind === 'bookmarkFolder') {
      await run(() => api(`${base}/bookmark-folders`, 'POST', { name: text }), 'Folder added.');
    } else if (kind === 'section') {
      await run(async () => {
        const { id } = await api<{ id: number }>(`/w/${slug}/sections`, 'POST', { name: text });
        await api(`${base}/section`, 'POST', { section_id: id });
      }, 'Moved. It shows on the home screen.');
    }
  };

  const openBookmark = (bookmark: Bookmark) => {
    if (bookmark.type === 'file') {
      openAttachment({ url: bookmark.url, name: bookmark.file?.name ?? bookmark.title }).catch((e) => setNote((e as Error).message));
    } else {
      Linking.openURL(bookmark.url).catch(() => setNote('Could not open that link.'));
    }
  };

  const moveBookmark = (bookmark: Bookmark, folderId: number | null) =>
    run(() => api(`${base}/bookmarks/${bookmark.id}`, 'PATCH', { folder_id: folderId }), folderId ? 'Moved into the folder.' : 'Moved out of its folder.');

  const removeBookmarkFolder = (folder: BookmarkFolder) =>
    confirm('Delete folder', `"${folder.name}" and the bookmarks in it will be removed. Any uploaded files stay available.`, 'Delete', () =>
      run(() => api(`${base}/bookmark-folders/${folder.id}`, 'DELETE'), 'Folder deleted.'),
    );

  const uploadBookmark = async () => {
    try {
      const [asset] = await pickDocument({ mode: 'import', allowMultiSelection: false });

      if (!asset) return;
      if (asset.size && asset.size > BOOKMARK_UPLOAD_MAX_BYTES) {
        setNote('That file is bigger than 10 MB.');
        return;
      }

      const form = new FormData();
      form.append('type', 'upload');
      form.append('file', { uri: asset.uri, name: asset.name ?? 'file', type: asset.type ?? 'application/octet-stream' } as unknown as Blob);

      setUploadingBookmark(true);
      await run(() => api(`${base}/bookmarks`, 'POST', form), 'File bookmarked.');
    } catch (e) {
      if (isErrorWithCode(e) && e.code === errorCodes.OPERATION_CANCELED) return;
      setNote((e as Error).message);
    } finally {
      setUploadingBookmark(false);
    }
  };

  const confirm = (heading: string, message: string, action: string, onYes: () => void) =>
    confirmAlert(heading, message, [{ text: 'Cancel', style: 'cancel' }, { text: action, style: 'destructive', onPress: onYes }]);

  const memberIds = details?.member_ids ?? [];
  const members = people
    .filter((person) => memberIds.includes(person.id))
    .filter((person) => !search.trim() || personName(person).toLowerCase().includes(search.trim().toLowerCase()));
  const outside = people.filter((person) => !memberIds.includes(person.id));
  // Typing in the Members search also finds people who are not in the channel yet, with a one-tap "Add to Channel".
  const needle = search.trim().toLowerCase();
  const outsideMatches = needle ? outside.filter((person) => personName(person).toLowerCase().includes(needle)) : [];

  const channelName = details?.name ?? title.replace(/^#/, '');
  // Everyone in the channel sees Settings (mute, sections, suggestions); naming and archiving stay with managers.
  const tabs: [Tab, string][] = [
    ['about', 'About'],
    ['members', `Members${memberIds.length ? ` ${memberIds.length}` : ''}`],
    ...(!isDm ? ([['settings', 'Settings']] as [Tab, string][]) : []),
  ];

  // Swiping the screen sideways moves to the next tab (left) or the previous one (right), same as My Activity.
  const tabKeys = tabs.map(([key]) => key);
  const moveTabBy = useRef((_by: number) => {});

  moveTabBy.current = (by: number) => {
    const next = tabKeys[tabKeys.indexOf(tab) + by];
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

  const addToChannel = (ids: number[], done: string) => run(() => api(`${base}/members`, 'POST', { member_ids: ids }), done);

  const addSection = async () => {
    const name = newSection.trim();

    if (!name) return;

    setNewSection('');
    await run(async () => {
      const { id } = await api<{ id: number }>(`/w/${slug}/sections`, 'POST', { name });
      await api(`${base}/section`, 'POST', { section_id: id });
    }, 'Moved. It shows on the home screen.');
  };

  const leaveChannel = () =>
    confirm('Leave channel', `You will stop getting messages from #${channelName}.`, 'Leave', () =>
      run(async () => {
        await api(`${base}/leave`, 'POST');
        navigation.navigate('Home', { slug });
      }),
    );

  const archiveChannel = () =>
    confirm('Archive channel', `#${channelName} becomes read-only for everyone. You can restore it later.`, 'Archive', () =>
      run(async () => {
        await api(`${base}/archive`, 'POST');
        navigation.navigate('Home', { slug });
      }),
    );

  const deleteChannel = () =>
    confirm('Delete channel', `#${channelName} and everything in it will be deleted for everyone. This cannot be undone.`, 'Delete', () =>
      run(async () => {
        await api(base, 'DELETE');
        navigation.navigate('Home', { slug });
      }),
    );

  return (
    <View style={styles.swipe} {...swipe.panHandlers}>
    <ScrollView contentContainerStyle={styles.padded} keyboardShouldPersistTaps="handled" style={styles.screen}>
      <Text style={styles.heading}>{isDm ? title : `${details?.type === 'private' ? '🔒' : '#'} ${channelName}`}</Text>

      <View style={styles.tabs}>
        {tabs.map(([value, label]) => (
          <Pressable key={value} accessibilityRole="tab" onPress={() => setTab(value)} style={[styles.tab, tab === value && styles.tabOn]}>
            <Text style={[styles.tabText, tab === value && styles.tabTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>

      {note && <Text style={styles.note}>{note}</Text>}

      {tab === 'about' && (
        <>
          {!!partner && (
            <View style={styles.personCard}>
              <Avatar user={partner} size={56} />
              <View style={styles.grow}>
                <Text style={styles.title}>{personName(partner)}</Text>
                {!!partner.title && <Text style={styles.label}>{partner.title}</Text>}
                {!!partnerTime && <Text style={styles.label}>{partnerTime} local time</Text>}
              </View>
              <Pressable accessibilityRole="button" onPress={() => navigation.navigate('UserProfile', { slug, userId: partner.id })}>
                <Text style={styles.link}>View full profile</Text>
              </Pressable>
            </View>
          )}
          <Field
            label="Topic"
            value={details?.topic}
            empty="Add a topic"
            onEdit={() => navigation.navigate('EditChannelDetails', { slug, channelId, title })}
            styles={styles}
          />
          {!isDm && (
            <Field
              label="Description"
              value={details?.description}
              empty="Add a description"
              onEdit={() => navigation.navigate('EditChannelDetails', { slug, channelId, title })}
              styles={styles}
            />
          )}
          {!isDm && !!details?.created_by_name && (
            <Text style={styles.label}>
              Created by {details.created_by_name}
              {details.created_at ? ` on ${new Date(details.created_at).toLocaleDateString()}` : ''}
            </Text>
          )}

          <Text style={styles.section}>Notify me about</Text>
          <View style={styles.wrapRow}>
            {NOTIFY_LEVELS.map(([value, label]) => (
              <Pressable
                key={value}
                accessibilityRole="radio"
                accessibilityState={{ selected: notifyLevel === value }}
                onPress={() => run(() => api(`${base}/notify`, 'POST', { level: value }), `Notifications: ${label}.`)}
                style={[styles.chip, notifyLevel === value && styles.chipOn]}
              >
                <Text style={[styles.chipText, notifyLevel === value && styles.chipTextOn]}>{label}</Text>
              </Pressable>
            ))}
          </View>
          <Button icon={channel?.muted ? 'notifications-outline' : 'notifications-off-outline'} label={channel?.muted ? 'Unmute' : 'Mute'} onPress={() => run(() => api(`${base}/mute`, 'POST'), 'Mute setting changed.')} styles={styles} />

          {!isDm && (
            <>
              <Text style={styles.section}>Bookmarks</Text>
              {(details?.bookmarks.length ?? 0) === 0 && <Text style={styles.label}>No bookmarks yet.</Text>}

              {(details?.bookmark_folders ?? []).map((folder) => {
                const inside = (details?.bookmarks ?? []).filter((bookmark) => bookmark.folder_id === folder.id);

                if (inside.length === 0) return null;

                return (
                  <View key={folder.id} style={styles.folderBlock}>
                    <View style={styles.folderHead}>
                      <Ionicons name="folder-outline" size={16} color={colors.textSecondary} />
                      <Text style={styles.folderName}>{folder.name}</Text>
                      <Pressable accessibilityLabel={`Delete folder ${folder.name}`} onPress={() => removeBookmarkFolder(folder)}>
                        <Text style={styles.remove}>Delete</Text>
                      </Pressable>
                    </View>
                    {inside.map((bookmark) => (
                      <BookmarkRow bookmark={bookmark} folders={details?.bookmark_folders ?? []} key={bookmark.id} onMove={moveBookmark} onOpen={openBookmark} onRemove={(b) => run(() => api(`${base}/bookmarks/${b.id}`, 'DELETE'), 'Bookmark removed.')} styles={styles} />
                    ))}
                  </View>
                );
              })}

              {(details?.bookmarks ?? [])
                .filter((bookmark) => bookmark.folder_id === null)
                .map((bookmark) => (
                  <BookmarkRow bookmark={bookmark} folders={details?.bookmark_folders ?? []} key={bookmark.id} onMove={moveBookmark} onOpen={openBookmark} onRemove={(b) => run(() => api(`${base}/bookmarks/${b.id}`, 'DELETE'), 'Bookmark removed.')} styles={styles} />
                ))}

              <View style={styles.wrapRow}>
                <Button compact icon="link-outline" label="Add a link" onPress={() => openEditor('bookmark')} styles={styles} />
                <Button compact icon="cloud-upload-outline" label={uploadingBookmark ? 'Uploading…' : 'Upload a file'} onPress={uploadBookmark} styles={styles} />
                <Button compact icon="folder-outline" label="New folder" onPress={() => openEditor('bookmarkFolder')} styles={styles} />
              </View>
            </>
          )}

          <Text style={styles.section}>Open</Text>
          <Button chevron icon="document-text-outline" label={details?.has_canvas ? 'Canvas' : 'Add canvas'} onPress={() => navigation.navigate('Canvas', { slug, channelId, title })} styles={styles} />
          <Button chevron icon="folder-open-outline" label="Files & links shared here" onPress={() => navigation.navigate('ChannelFiles', { slug, channelId, title })} styles={styles} />

          {isDm && !!details && (
            <>
              <Text style={styles.section}>Conversation</Text>
              <Button
                danger
                label="Close conversation"
                onPress={() =>
                  confirm('Close conversation', 'It leaves your sidebar until someone writes in it again. Nothing is deleted.', 'Close', () =>
                    run(async () => {
                      await api(`${base}/hide`, 'POST');
                      navigation.navigate('Home', { slug });
                    }),
                  )
                }
                styles={styles}
              />
            </>
          )}

          {!isDm && (
            <>
              <Text style={styles.section}>Sidebar section</Text>
              <View style={styles.wrapRow}>
                <Pressable style={styles.chip} onPress={() => run(() => api(`${base}/section`, 'POST', { section_id: null }), 'Moved. It shows on the home screen.')}>
                  <Text style={styles.chipText}>Channels</Text>
                </Pressable>
                {sections.map((section) => (
                  <Pressable
                    key={section.id}
                    style={styles.chip}
                    onPress={() => run(() => api(`${base}/section`, 'POST', { section_id: section.id }), 'Moved. It shows on the home screen.')}
                  >
                    <Text style={styles.chipText}>{section.name}</Text>
                  </Pressable>
                ))}
                <Pressable style={styles.chip} onPress={() => openEditor('section')}>
                  <Text style={styles.chipText}>+ New section</Text>
                </Pressable>
              </View>
            </>
          )}

          <Text style={styles.section}>Pinned messages</Text>
          {pins.length === 0 && <Text style={styles.label}>Nothing is pinned yet.</Text>}
          {pins.map((pin) => (
            <View key={pin.id} style={styles.pin}>
              <Text style={styles.title}>{personName(pin.user)}</Text>
              <RichText text={pin.body || pin.cards[0]?.title || ''} />
            </View>
          ))}

          {!isDm && details?.can_leave && (
            <View style={styles.leave}>
              <Button
                danger
                label="Leave channel"
                onPress={() =>
                  confirm('Leave channel', `You will stop getting messages from #${channelName}.`, 'Leave', () =>
                    run(async () => {
                      await api(`${base}/leave`, 'POST');
                      navigation.navigate('Home', { slug });
                    }),
                  )
                }
                styles={styles}
              />
            </View>
          )}
        </>
      )}

      {tab === 'members' && (
        <>
          <TextInput
            accessibilityLabel="Search members"
            onChangeText={setSearch}
            placeholder="Search members"
            placeholderTextColor={colors.muted}
            style={styles.input}
            value={search}
          />
          {!isGroupDm && details?.type !== 'dm' && !isGuest && (
            <Pressable
              accessibilityRole="button"
              onPress={() => navigation.navigate('AddChannelPeople', { slug, channelId, title })}
              style={styles.addRow}
            >
              <View style={styles.addIcon}>
                <Ionicons name="person-add-outline" size={20} color={colors.accent} />
              </View>
              <Text style={styles.title}>Add people</Text>
            </Pressable>
          )}
          {!isDm && <Text style={styles.section}>Members in this channel</Text>}
          {members.map((person) => (
            <View key={person.id} style={styles.rowLine}>
              <Pressable
                accessibilityRole="button"
                onPress={() => navigation.navigate('UserProfile', { slug, userId: person.id })}
                style={{ alignItems: 'center', flex: 1, flexDirection: 'row', gap: 10 }}
              >
                <Avatar user={person} size={36} />
                <View style={styles.grow}>
                  <Text style={styles.title}>
                    {personName(person)}
                    {person.id === me?.id ? ' (you)' : ''}
                  </Text>
                  {!!person.title && <Text style={styles.label}>{person.title}</Text>}
                </View>
              </Pressable>
              {!!person.role && person.role !== 'member' && (
                <Text style={styles.badge}>{person.role.charAt(0).toUpperCase() + person.role.slice(1)}</Text>
              )}
              {!isDm && details?.can_manage && person.id !== me?.id && !details.is_default && (
                <Pressable
                  accessibilityLabel={`Remove ${personName(person)}`}
                  onPress={() =>
                    confirm('Remove from channel', `${personName(person)} will lose access to #${channelName}.`, 'Remove', () =>
                      run(() => api(`${base}/members/${person.id}`, 'DELETE'), `${personName(person)} was removed.`),
                    )
                  }
                >
                  <Text style={styles.remove}>Remove</Text>
                </Pressable>
              )}
            </View>
          ))}
          {members.length === 0 && (
            <View style={styles.rowLine}>
              <View style={styles.addIcon}>
                <Ionicons name="person-outline" size={20} color={colors.textSecondary} />
              </View>
              <Text style={styles.label}>No matches</Text>
            </View>
          )}

          {!isDm && !isGuest && outsideMatches.length > 0 && (
            <>
              <Text style={styles.section}>Not in this channel</Text>
              {outsideMatches.map((person) => (
                <View key={person.id} style={styles.rowLine}>
                  <Avatar user={person} size={36} />
                  <View style={styles.grow}>
                    <Text style={styles.title}>{personName(person)}</Text>
                    {!!person.title && <Text style={styles.label}>{person.title}</Text>}
                  </View>
                  <Pressable
                    accessibilityLabel={`Add ${personName(person)} to the channel`}
                    accessibilityRole="button"
                    onPress={() => addToChannel([person.id], `${personName(person)} was added.`)}
                    style={styles.outlineButton}
                  >
                    <Text style={styles.outlineButtonText}>Add to Channel</Text>
                  </Pressable>
                </View>
              ))}
            </>
          )}
        </>
      )}

      {tab === 'settings' && !isDm && !!details && (
        <>
          {details.can_manage && (
            <>
              <Text style={styles.section}>Name</Text>
              <View style={styles.inlineRow}>
                <TextInput
                  accessibilityLabel="Channel name"
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={CHANNEL_NAME_MAX}
                  onChangeText={(text) => setNameDraft(formatChannelName(text))}
                  style={[styles.input, styles.grow]}
                  value={nameDraft}
                />
                <InlineButton
                  disabled={!nameDraft.trim() || nameDraft.trim() === (details.name ?? '')}
                  label="Rename"
                  onPress={() => run(() => api(base, 'PATCH', { name: nameDraft.trim() }), 'Channel renamed.')}
                  styles={styles}
                />
              </View>

              <Text style={styles.section}>Topic</Text>
              <View style={styles.inlineRow}>
                <TextInput
                  accessibilityLabel="Channel topic"
                  maxLength={250}
                  onChangeText={setTopicDraft}
                  placeholder="What is this channel about?"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, styles.grow]}
                  value={topicDraft}
                />
                <InlineButton
                  disabled={topicDraft.trim() === (details.topic ?? '')}
                  label="Save"
                  onPress={() => run(() => api(base, 'PATCH', { topic: topicDraft.trim() || null }), 'Topic saved.')}
                  styles={styles}
                />
              </View>
            </>
          )}

          {!isGuest && !details.archived && (
            <>
              <Text style={styles.section}>Add people</Text>
              <View style={styles.pickList}>
                <ScrollView nestedScrollEnabled>
                  {outside.length === 0 && <Text style={[styles.label, styles.pad]}>Everyone in the workspace is already here.</Text>}
                  {outside.map((person) => {
                    const on = settingsPicked.includes(person.id);

                    return (
                      <Pressable
                        key={person.id}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on }}
                        onPress={() => setSettingsPicked((current) => (on ? current.filter((id) => id !== person.id) : [...current, person.id]))}
                        style={styles.pickRow}
                      >
                        <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.accent : colors.textSecondary} />
                        <Text style={styles.body}>{personName(person)}</Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
              <InlineButton
                disabled={settingsPicked.length === 0}
                label="Add"
                onPress={() => {
                  const ids = settingsPicked;

                  setSettingsPicked([]);
                  addToChannel(ids, `Added ${ids.length} ${ids.length === 1 ? 'person' : 'people'}.`);
                }}
                styles={styles}
              />
            </>
          )}

          <Text style={styles.section}>Sidebar section</Text>
          <View style={styles.wrapRow}>
            {[{ id: null as number | null, name: 'Channels' }, ...sections].map((section) => {
              // A section that no longer exists leaves the channel in the main list, so "Channels" shows as chosen.
              const current = channel?.section_id ?? null;
              const known = current !== null && sections.some((candidate) => candidate.id === current);
              const on = (known ? current : null) === section.id;

              return (
                <Pressable
                  key={section.id ?? 'channels'}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  onPress={() => run(() => api(`${base}/section`, 'POST', { section_id: section.id }), 'Moved. It shows on the home screen.')}
                  style={[styles.chip, on && styles.chipOn]}
                >
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{section.name}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.inlineRow}>
            <TextInput
              accessibilityLabel="New section"
              maxLength={60}
              onChangeText={setNewSection}
              placeholder="New section"
              placeholderTextColor={colors.muted}
              style={[styles.input, styles.grow]}
              value={newSection}
            />
            <InlineButton disabled={!newSection.trim()} label="Add" onPress={addSection} styles={styles} />
          </View>

          <View style={styles.switchRow}>
            <View style={styles.grow}>
              <Text style={styles.body}>Mute this channel</Text>
              <Text style={styles.label}>You still hear about @mentions.</Text>
            </View>
            <Switch
              accessibilityLabel="Mute this channel"
              onValueChange={() => run(() => api(`${base}/mute`, 'POST'), 'Mute setting changed.')}
              thumbColor="#ffffff"
              trackColor={{ false: colors.line, true: colors.accent }}
              value={!!channel?.muted}
            />
          </View>

          <View style={styles.switchRow}>
            <View style={styles.grow}>
              <Text style={styles.body}>Channel member suggestions</Text>
              <Text style={styles.label}>Get suggestions to add people who aren’t in the channel when you @mention them.</Text>
            </View>
            <Switch
              accessibilityLabel="Channel member suggestions"
              onValueChange={(value) => run(() => api(base, 'PATCH', { member_suggestions: value }))}
              thumbColor="#ffffff"
              trackColor={{ false: colors.line, true: colors.accent }}
              value={details.member_suggestions !== false}
            />
          </View>

          {details.can_manage && details.type === 'public' && !details.is_default && (
            <>
              <Text style={styles.section}>Privacy</Text>
              <Text style={styles.label}>Anyone can find and join this channel. You can make it private, but not back.</Text>
              <Button
                danger
                label="Change to a private channel"
                onPress={() =>
                  confirm('Make this channel private?', 'Only people already in it will see it. This cannot be undone.', 'Make private', () =>
                    run(() => api(base, 'PATCH', { make_private: true }), 'This channel is now private.'),
                  )
                }
                styles={styles}
              />
            </>
          )}

          <View style={styles.leave}>
            {details.can_leave && <Button danger icon="exit-outline" label="Leave channel" onPress={leaveChannel} styles={styles} />}
            {details.can_manage && !details.is_default && !details.archived && (
              <Button danger icon="archive-outline" label="Archive channel for everyone" onPress={archiveChannel} styles={styles} />
            )}
            {details.can_delete && <Button danger icon="trash-outline" label="Delete channel" onPress={deleteChannel} styles={styles} />}
          </View>
        </>
      )}

      <Modal animationType="fade" onRequestClose={() => setEditing(null)} transparent visible={editing !== null}>
        <View style={[styles.backdrop, { paddingBottom: Math.max(24, keyboardHeight) }]}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>
              {{ topic: 'Edit topic', description: 'Edit description', bookmark: 'Add a link', bookmarkFolder: 'New folder', section: 'New section', name: 'Rename channel' }[editing ?? 'topic']}
            </Text>
            {editing === 'bookmark' && (
              <TextInput
                accessibilityLabel="Link title"
                onChangeText={setDraftTitle}
                placeholder="Title (optional)"
                placeholderTextColor={colors.muted}
                style={[styles.input, styles.gap]}
                value={draftTitle}
              />
            )}
            <TextInput
              accessibilityLabel="Value"
              autoCapitalize={editing === 'bookmark' || editing === 'name' ? 'none' : 'sentences'}
              autoFocus
              keyboardType={editing === 'bookmark' ? 'url' : 'default'}
              maxLength={editing === 'description' ? 500 : editing === 'topic' ? 250 : editing === 'bookmarkFolder' ? 60 : 200}
              multiline={editing === 'description' || editing === 'topic'}
              onChangeText={setDraft}
              placeholder={editing === 'bookmark' ? 'https://…' : editing === 'bookmarkFolder' ? 'Folder name' : ''}
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={draft}
            />
            <View style={styles.sheetActions}>
              <Pressable onPress={() => setEditing(null)} style={styles.sheetButton}>
                <Text style={styles.sheetButtonText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={saveEditor} style={styles.sheetButton}>
                <Text style={[styles.sheetButtonText, { color: colors.accent }]}>Save</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

    </ScrollView>
    </View>
  );
}

/** A dedicated full-screen "Edit channel" page (description + topic together), the way Chat's own app does it. */
export function EditChannelScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'EditChannelDetails'>) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug, channelId } = route.params;
  const base = `/w/${slug}/c/${channelId}`;

  const [description, setDescription] = useState('');
  const [topic, setTopic] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<{ description: string | null; topic: string | null }>(base)
      .then((info) => {
        setDescription(info.description ?? '');
        setTopic(info.topic ?? '');
      })
      .catch(() => {});
  }, [base]);

  const save = async () => {
    setSaving(true);
    try {
      await api(base, 'PATCH', { description: description.trim() || null, topic: topic.trim() || null });
      navigation.goBack();
    } catch (e) {
      confirmAlert('Error', (e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={[styles.fullScreen, { paddingTop: insets.top }]}>
      <View style={styles.fullHeader}>
        <Pressable accessibilityLabel="Back" accessibilityRole="button" onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </Pressable>
        <Text style={styles.fullHeaderTitle}>Edit channel</Text>
        <Pressable disabled={saving} onPress={save}>
          <Text style={[styles.fullHeaderAction, saving && styles.fullHeaderActionDisabled]}>Save</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.fullBody} keyboardShouldPersistTaps="handled">
        <TextInput
          accessibilityLabel="Description"
          maxLength={500}
          multiline
          onChangeText={setDescription}
          placeholder="Description"
          placeholderTextColor={colors.muted}
          style={styles.underlineInput}
          value={description}
        />
        <TextInput
          accessibilityLabel="Topic"
          maxLength={250}
          multiline
          onChangeText={setTopic}
          placeholder="Topic"
          placeholderTextColor={colors.muted}
          style={styles.underlineInput}
          value={topic}
        />
      </ScrollView>
    </View>
  );
}

/** A dedicated full-screen "Add people" page, the way Chat's own app does it, instead of a bottom sheet. */
export function AddPeopleScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'AddChannelPeople'>) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug, channelId } = route.params;
  const base = `/w/${slug}/c/${channelId}`;

  const [outside, setOutside] = useState<User[]>([]);
  const [picked, setPicked] = useState<number[]>([]);
  const [search, setSearch] = useState('');
  const [tipDismissed, setTipDismissed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([api<{ member_ids: number[] }>(base), api<{ members: User[] }>(`/w/${slug}`)])
      .then(([details, bootstrap]) => setOutside(bootstrap.members.filter((person) => !details.member_ids.includes(person.id))))
      .catch(() => {});
  }, [base, slug]);

  const add = async () => {
    setSaving(true);
    try {
      await api(`${base}/members`, 'POST', { member_ids: picked });
      navigation.goBack();
    } catch (e) {
      confirmAlert('Error', (e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const filtered = outside.filter(
    (person) => !search.trim() || personName(person).toLowerCase().includes(search.trim().toLowerCase())
  );

  return (
    <View style={[styles.fullScreen, { paddingTop: insets.top }]}>
      <View style={styles.fullHeader}>
        <Pressable accessibilityLabel="Back" accessibilityRole="button" onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </Pressable>
        <Text style={styles.fullHeaderTitle}>Add people</Text>
        <Pressable disabled={picked.length === 0 || saving} onPress={add}>
          <Text style={[styles.fullHeaderAction, (picked.length === 0 || saving) && styles.fullHeaderActionDisabled]}>Add</Text>
        </Pressable>
      </View>

      <View style={styles.addPeopleSearchRow}>
        <Ionicons name="search" size={18} color={colors.textSecondary} />
        <TextInput
          accessibilityLabel="Search people to add"
          onChangeText={setSearch}
          placeholder="ex. Nathalie, or name@company.com"
          placeholderTextColor={colors.muted}
          style={styles.addPeopleSearchInput}
          value={search}
        />
      </View>

      {!tipDismissed && (
        <View style={styles.tipBanner}>
          <Ionicons name="bulb-outline" size={20} color={colors.textSecondary} />
          <View style={styles.grow}>
            <Text style={styles.tipTitle}>Working with people outside this workspace?</Text>
            <Text style={styles.tipBody}>Ask a workspace admin to invite them first.</Text>
          </View>
          <Pressable accessibilityLabel="Dismiss" accessibilityRole="button" onPress={() => setTipDismissed(true)}>
            <Ionicons name="close" size={18} color={colors.textSecondary} />
          </Pressable>
        </View>
      )}

      <ScrollView keyboardShouldPersistTaps="handled" style={styles.grow}>
        {filtered.length === 0 && <Text style={[styles.label, styles.pad]}>Everyone in the workspace is already here.</Text>}
        {filtered.map((person) => {
          const on = picked.includes(person.id);

          return (
            <Pressable
              key={person.id}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              onPress={() => setPicked((current) => (on ? current.filter((id) => id !== person.id) : [...current, person.id]))}
              style={[styles.rowLine, styles.pad]}
            >
              <Avatar user={person} size={32} />
              <Text style={[styles.title, styles.grow]}>{personName(person)}</Text>
              <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.accent : colors.textSecondary} />
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

interface CredentialData {
  body: string;
  version: number;
}

/** The channel menu's "Credentials" row: a channel-scoped secure note, edited the same way as Canvas. */
export function CredentialsScreen({ route }: NativeStackScreenProps<RootStack, 'Credentials'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug, channelId } = route.params;
  const url = `/w/${slug}/c/${channelId}/credentials`;
  const [credential, setCredential] = useState<CredentialData | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<CredentialData>(url).then(setCredential).catch((e) => setError((e as Error).message));
  }, [url]);

  const save = async () => {
    if (!credential || draft === null) return;

    setError(null);
    try {
      setCredential(await api<CredentialData>(url, 'PUT', { body: draft, version: credential.version }));
      setDraft(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.padded} keyboardShouldPersistTaps="handled" style={styles.screen}>
      {error && <Text style={styles.note}>{error}</Text>}
      {!credential ? (
        !error && <Text style={styles.label}>Loading…</Text>
      ) : draft === null ? (
        <>
          {credential.body ? <RichText text={credential.body} /> : <Text style={styles.label}>No credentials saved for this channel yet.</Text>}
          <Button icon="create-outline" label="Edit" onPress={() => setDraft(credential.body)} styles={styles} />
        </>
      ) : (
        <>
          <TextInput accessibilityLabel="Credentials text" multiline onChangeText={setDraft} style={[styles.input, styles.canvas]} value={draft} />
          <View style={styles.wrapRow}>
            <InlineButton label="Cancel" onPress={() => setDraft(null)} styles={styles} />
            <InlineButton label="Save" onPress={save} styles={styles} />
          </View>
        </>
      )}
    </ScrollView>
  );
}

/** The channel menu's "Notifications" row: a dedicated page, matching Chat's own "Channel notifications" screen. */
export function ChannelNotificationsScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'ChannelNotifications'>) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug, channelId, title } = route.params;
  const base = `/w/${slug}/c/${channelId}`;
  const [channel, setChannel] = useState<Channel | null>(() => getCached<Channel>(`channelNotifications:${channelId}`) ?? null);

  const load = useCallback(() => {
    api<{ channels: Channel[] }>(`/w/${slug}`)
      .then((data) => setChannel(data.channels.find((candidate) => candidate.id === channelId) ?? null))
      .catch(() => {});
  }, [slug, channelId]);

  useEffect(load, [load]);

  // Shows whatever was cached for this channel at once, if this screen is reused for a different one
  // without unmounting (load() above still runs and brings it current either way).
  useEffect(() => {
    setChannel(getCached<Channel>(`channelNotifications:${channelId}`) ?? null);
  }, [channelId]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (channel) setCached(`channelNotifications:${channelId}`, channel);
  }, [channelId, channel]);

  const notifyLevel: NotifyLevel = channel?.notify_level ?? 'mentions';
  const mobileOn = !channel?.muted;

  const NOTIFY_OPTIONS: [NotifyLevel, string, string][] = [
    ['all', 'All new posts', 'Messages and threads you follow'],
    ['mentions', 'Just mentions', '@you, @channel, @here'],
    ['nothing', 'Mute conversation', 'Only get notified if someone @mentions you personally'],
  ];

  return (
    <View style={[styles.fullScreen, { paddingTop: insets.top }]}>
      <View style={styles.fullHeader}>
        <Pressable accessibilityLabel="Back" accessibilityRole="button" onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </Pressable>
        <View style={styles.grow}>
          <Text style={styles.fullHeaderTitle}>Channel notifications</Text>
          <Text style={styles.label}>{title}</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.padded}>
        <Text style={styles.sectionHeading}>How to notify you</Text>
        <Text style={styles.label}>Choose if you want to get push notifications.</Text>

        <View style={styles.switchRow}>
          <Text style={[styles.body, styles.grow]}>Mobile notifications</Text>
          <Switch
            accessibilityLabel="Mobile notifications"
            onValueChange={() => api(`${base}/mute`, 'POST').then(load).catch(() => {})}
            thumbColor="#ffffff"
            trackColor={{ false: colors.line, true: colors.accent }}
            value={mobileOn}
          />
        </View>

        <Text style={styles.sectionHeading}>Let you know about</Text>
        {NOTIFY_OPTIONS.map(([value, label, description]) => (
          <Pressable
            key={value}
            accessibilityRole="radio"
            accessibilityState={{ selected: notifyLevel === value }}
            onPress={() => api(`${base}/notify`, 'POST', { level: value }).then(load).catch(() => {})}
            style={styles.notifyRow}
          >
            <View style={styles.grow}>
              <Text style={styles.body}>{label}</Text>
              <Text style={styles.label}>{description}</Text>
            </View>
            <View style={[styles.radioOuter, notifyLevel === value && styles.radioOuterOn]}>
              {notifyLevel === value && <View style={styles.radioInner} />}
            </View>
          </Pressable>
        ))}

        <Pressable onPress={() => navigation.navigate('Notifications')} style={styles.notifyRow}>
          <View style={styles.grow}>
            <Text style={styles.body}>Advanced options</Text>
            <Text style={styles.label}>Customize your defaults</Text>
          </View>
          <Ionicons color={colors.textSecondary} name="chevron-forward" size={18} />
        </Pressable>
      </ScrollView>
    </View>
  );
}

/** The channel menu's "Members" row: a dedicated page (All Members / Channel Managers), matching Chat's own app. */
export function ChannelMembersScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'ChannelMembers'>) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug, channelId, title } = route.params;
  const base = `/w/${slug}/c/${channelId}`;
  const me = getSession()?.user;

  const [memberTab, setMemberTab] = useState<'all' | 'managers'>('all');
  const [people, setPeople] = useState<User[]>([]);
  const [memberIds, setMemberIds] = useState<number[]>([]);
  const [isGuest, setIsGuest] = useState(false);
  const [search, setSearch] = useState('');

  useEffect(() => {
    Promise.all([api<{ member_ids: number[] }>(base), api<{ members: User[] }>(`/w/${slug}`)])
      .then(([details, bootstrap]) => {
        setMemberIds(details.member_ids);
        setPeople(bootstrap.members);
        setIsGuest(bootstrap.members.find((person) => person.id === me?.id)?.role === 'guest');
      })
      .catch(() => {});
  }, [base, slug, me?.id]);

  const needle = search.trim().toLowerCase();
  // "Channel Managers" has no dedicated per-channel role on the backend yet, so this is approximated from
  // each person's workspace role (admin/owner) — the same proxy the "Settings" tab already uses elsewhere.
  const members = people
    .filter((person) => memberIds.includes(person.id))
    .filter((person) => memberTab === 'all' || (person.role === 'admin' || person.role === 'owner'))
    .filter((person) => !needle || personName(person).toLowerCase().includes(needle));

  // Swiping the list sideways moves to the next tab (left) or the previous one (right), same as My Activity.
  const memberTabs: ('all' | 'managers')[] = ['all', 'managers'];
  const moveMemberTabBy = useRef((_by: number) => {});

  moveMemberTabBy.current = (by: number) => {
    const next = memberTabs[memberTabs.indexOf(memberTab) + by];
    if (next) setMemberTab(next);
  };

  const memberSwipe = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) > 24 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 2,
      onPanResponderRelease: (_event, gesture) => {
        if (Math.abs(gesture.dx) > 60 || Math.abs(gesture.vx) > 0.5) moveMemberTabBy.current(gesture.dx < 0 ? 1 : -1);
      },
    }),
  ).current;

  return (
    <View style={[styles.fullScreen, { paddingTop: insets.top }]}>
      <View style={styles.fullHeader}>
        <Pressable accessibilityLabel="Back" accessibilityRole="button" onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </Pressable>
        <Text style={styles.fullHeaderTitle}>{title}</Text>
        <View style={styles.headerSpacer} />
      </View>

      <View style={styles.tabs}>
        {([['all', 'All Members'], ['managers', 'Channel Managers']] as const).map(([value, label]) => (
          <Pressable key={value} accessibilityRole="tab" onPress={() => setMemberTab(value)} style={[styles.tab, memberTab === value && styles.tabOn]}>
            <Text style={[styles.tabText, memberTab === value && styles.tabTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.addPeopleSearchRow}>
        <Ionicons name="search" size={18} color={colors.textSecondary} />
        <TextInput
          accessibilityLabel="Search"
          onChangeText={setSearch}
          placeholder="Search"
          placeholderTextColor={colors.muted}
          style={styles.addPeopleSearchInput}
          value={search}
        />
      </View>

      <View style={styles.swipe} {...memberSwipe.panHandlers}>
        <ScrollView contentContainerStyle={styles.pad} keyboardShouldPersistTaps="handled">
          {members.length === 0 && <Text style={styles.label}>No matches</Text>}
          {members.map((person) => (
            <View key={person.id} style={styles.rowLine}>
              <Avatar user={person} size={36} />
              <Text style={[styles.title, styles.grow]}>
                {personName(person)}
                {person.id === me?.id ? ' (you)' : ''}
              </Text>
              <Text style={styles.label}>{personName(person)}</Text>
            </View>
          ))}
        </ScrollView>
      </View>

      {!isGuest && (
        <Pressable
          accessibilityLabel="Add people"
          accessibilityRole="button"
          onPress={() => navigation.navigate('AddChannelPeople', { slug, channelId, title })}
          style={styles.fab}
        >
          <Ionicons color="#ffffff" name="person-add" size={18} />
          <Text style={styles.fabText}>Add</Text>
        </Pressable>
      )}
    </View>
  );
}

/** The channel menu's "Settings & details" row: a dedicated page, matching Chat's own app, instead of a tab. */
export function ChannelSettingsScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'ChannelSettings'>) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug, channelId, title } = route.params;
  const base = `/w/${slug}/c/${channelId}`;

  const keyboardHeight = useKeyboardHeight();
  const [details, setDetails] = useState<Details | null>(() => getCached<ChannelSettingsCache>(`channelSettings:${channelId}`)?.details ?? null);
  const [channel, setChannel] = useState<Channel | null>(() => getCached<ChannelSettingsCache>(`channelSettings:${channelId}`)?.channel ?? null);
  const [people, setPeople] = useState<User[]>(() => getCached<ChannelSettingsCache>(`channelSettings:${channelId}`)?.people ?? []);
  const [sections, setSections] = useState<Extras['sections']>(() => getCached<ChannelSettingsCache>(`channelSettings:${channelId}`)?.sections ?? getExtras().sections);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [sectionPrompt, setSectionPrompt] = useState(false);
  const [newSection, setNewSection] = useState('');

  const load = useCallback(() => {
    Promise.all([api<Details>(base), api<{ channels: Channel[]; members: User[]; extras?: Extras }>(`/w/${slug}`)])
      .then(([info, bootstrap]) => {
        setDetails(info);
        setPeople(bootstrap.members);
        setChannel(bootstrap.channels.find((candidate) => candidate.id === channelId) ?? null);
        if (bootstrap.extras) setSections(bootstrap.extras.sections);
      })
      .catch(() => {});
  }, [base, slug, channelId]);

  useEffect(load, [load]);

  // Shows whatever was cached for this channel at once, if this screen is reused for a different one
  // without unmounting (load() above still runs and brings it current either way).
  useEffect(() => {
    const cached = getCached<ChannelSettingsCache>(`channelSettings:${channelId}`);
    setDetails(cached?.details ?? null);
    setChannel(cached?.channel ?? null);
    setPeople(cached?.people ?? []);
    setSections(cached?.sections ?? getExtras().sections);
  }, [channelId]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (details) setCached(`channelSettings:${channelId}`, { details, channel, people, sections });
  }, [channelId, details, channel, people, sections]);

  const channelName = details?.name ?? title.replace(/^#/, '');
  const memberIds = details?.member_ids ?? [];
  const members = people.filter((person) => memberIds.includes(person.id));
  const notifyLabel = { all: 'All new posts', mentions: 'Just mentions', nothing: 'Mute conversation' }[channel?.notify_level ?? 'mentions'];

  const confirm = (heading: string, message: string, action: string, onYes: () => void) =>
    confirmAlert(heading, message, [{ text: 'Cancel', style: 'cancel' }, { text: action, style: 'destructive', onPress: onYes }]);

  const toggleStar = () => {
    setOverflowOpen(false);
    api(`${base}/star`, 'POST').then(load).catch(() => {});
  };

  const moveToSection = (sectionId: number | null) => {
    setSectionPrompt(false);
    api(`${base}/section`, 'POST', { section_id: sectionId }).catch(() => {});
  };

  const addSection = async () => {
    const name = newSection.trim();

    if (!name) return;

    setNewSection('');
    setSectionPrompt(false);
    try {
      const { id } = await api<{ id: number }>(`/w/${slug}/sections`, 'POST', { name });
      await api(`${base}/section`, 'POST', { section_id: id });
    } catch {
      // Best effort — the sidebar section is a convenience, not critical state.
    }
  };

  return (
    <View style={[styles.fullScreen, { paddingTop: insets.top }]}>
      <View style={styles.fullHeader}>
        <Pressable accessibilityLabel="Back" accessibilityRole="button" onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </Pressable>
        <Text numberOfLines={1} style={[styles.fullHeaderTitle, styles.grow]}>
          {details?.type === 'private' ? `🔒 ${channelName}` : isDmTitle(title) ? title : `#${channelName}`}
        </Text>
        <View style={styles.headerActions}>
          {details?.can_manage && (
            <Pressable accessibilityLabel="Rename or edit channel" onPress={() => navigation.navigate('ChannelInfo', { slug, channelId, title, tab: 'settings' })}>
              <Ionicons name="create-outline" size={22} color={colors.text} />
            </Pressable>
          )}
          <Pressable accessibilityLabel="More options" onPress={() => setOverflowOpen(true)}>
            <Ionicons name="ellipsis-vertical" size={22} color={colors.text} />
          </Pressable>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.padded}>
        <View style={styles.membersHeadRow}>
          <Text style={styles.sectionHeading}>Members ({members.length})</Text>
          <Pressable onPress={() => navigation.navigate('ChannelMembers', { slug, channelId, title })}>
            <Text style={styles.link}>See all</Text>
          </Pressable>
        </View>
        <View style={styles.memberStrip}>
          {members.slice(0, 8).map((person) => (
            <Pressable
              key={person.id}
              onPress={() => navigation.navigate('ChannelMembers', { slug, channelId, title })}
              style={styles.memberTile}
            >
              <Avatar user={person} size={44} />
              <Text numberOfLines={1} style={styles.memberTileName}>
                {personName(person)}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.sectionHeading}>Settings</Text>
        <Pressable onPress={() => navigation.navigate('ChannelNotifications', { slug, channelId, title })} style={styles.notifyRow}>
          <Ionicons color={colors.textSecondary} name="notifications-outline" size={20} />
          <View style={styles.grow}>
            <Text style={styles.body}>Notifications</Text>
            <Text style={styles.label}>{notifyLabel}</Text>
          </View>
          <Ionicons color={colors.textSecondary} name="chevron-forward" size={18} />
        </Pressable>

        <View style={styles.switchRow}>
          <View style={styles.grow}>
            <Text style={styles.body}>Mute channel</Text>
            <Text style={styles.label}>Muted channels will always appear read and you won’t receive any notifications from them.</Text>
          </View>
          <Switch
            accessibilityLabel="Mute channel"
            onValueChange={() => api(`${base}/mute`, 'POST').then(load).catch(() => {})}
            thumbColor="#ffffff"
            trackColor={{ false: colors.line, true: colors.accent }}
            value={!!channel?.muted}
          />
        </View>

        <View style={styles.switchRow}>
          <View style={styles.grow}>
            <Text style={styles.body}>Channel member suggestions</Text>
            <Text style={styles.label}>Remind me to add people who aren’t in the channel when I @mention them.</Text>
          </View>
          <Switch
            accessibilityLabel="Channel member suggestions"
            onValueChange={(value) => api(base, 'PATCH', { member_suggestions: value }).then(load).catch(() => {})}
            thumbColor="#ffffff"
            trackColor={{ false: colors.line, true: colors.accent }}
            value={details?.member_suggestions !== false}
          />
        </View>

        {details?.can_leave && (
          <Button
            danger
            filled
            icon="exit-outline"
            label="Leave channel"
            onPress={() =>
              confirm('Leave channel', `You will stop getting messages from #${channelName}.`, 'Leave', () =>
                api(`${base}/leave`, 'POST').then(() => navigation.navigate('Home', { slug })).catch(() => {}),
              )
            }
            styles={styles}
          />
        )}

        {details?.can_manage && !details.is_default && !details.archived && (
          <Button
            icon="archive-outline"
            label="Archive"
            onPress={() =>
              confirm('Archive channel', `#${channelName} becomes read-only for everyone. You can restore it later.`, 'Archive', () =>
                api(`${base}/archive`, 'POST').then(() => navigation.navigate('Home', { slug })).catch(() => {}),
              )
            }
            styles={styles}
          />
        )}

        {!!details?.created_by_name && (
          <Text style={styles.label}>
            {details.created_by_name} created this channel{details.created_at ? ` on ${new Date(details.created_at).toLocaleDateString()}` : ''}.
          </Text>
        )}
      </ScrollView>

      <Modal animationType="fade" onRequestClose={() => setOverflowOpen(false)} transparent visible={overflowOpen}>
        <Pressable onPress={() => setOverflowOpen(false)} style={styles.backdrop}>
          <Pressable style={styles.sheet}>
            <Pressable onPress={toggleStar} style={styles.overflowItem}>
              <Ionicons color={colors.text} name={details?.starred ? 'star' : 'star-outline'} size={20} />
              <Text style={styles.body}>{details?.starred ? 'Unstar conversation' : 'Star conversation'}</Text>
            </Pressable>
            <Pressable onPress={() => { setOverflowOpen(false); setSectionPrompt(true); }} style={styles.overflowItem}>
              <Ionicons color={colors.text} name="folder-outline" size={20} />
              <Text style={styles.body}>Move to new section</Text>
            </Pressable>
            <View style={styles.overflowItemDisabled}>
              <View style={styles.overflowItem}>
                <Ionicons color={colors.textSecondary} name="people-outline" size={20} />
                <Text style={styles.body}>Invite External Connections</Text>
              </View>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal animationType="fade" onRequestClose={() => setSectionPrompt(false)} transparent visible={sectionPrompt}>
        <View style={[styles.backdrop, { paddingBottom: Math.max(24, keyboardHeight) }]}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Move to section</Text>
            {sections.length > 0 && (
              <View style={[styles.wrapRow, styles.gap]}>
                <Pressable onPress={() => moveToSection(null)} style={styles.chip}>
                  <Text style={styles.chipText}>Channels</Text>
                </Pressable>
                {sections.map((section) => (
                  <Pressable key={section.id} onPress={() => moveToSection(section.id)} style={styles.chip}>
                    <Text style={styles.chipText}>{section.name}</Text>
                  </Pressable>
                ))}
              </View>
            )}
            <TextInput
              accessibilityLabel="New section name"
              onChangeText={setNewSection}
              placeholder="New section"
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={newSection}
            />
            <View style={styles.sheetActions}>
              <Pressable onPress={() => setSectionPrompt(false)} style={styles.sheetButton}>
                <Text style={styles.sheetButtonText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={addSection} style={styles.sheetButton}>
                <Text style={[styles.sheetButtonText, { color: colors.accent }]}>Add & move</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

/** A DM's title is the other person's name (no "#"), unlike a channel's; used to render the right header style. */
function isDmTitle(title: string) {
  return title.indexOf('#') !== 0;
}

type Styles = ReturnType<typeof createStyles>;

/**
 * An action row: outlined, with an icon, so a screen full of actions reads as a tidy list and the one
 * filled purple button (if any) stays the main call to action. `danger` makes it a red outlined button.
 */
function Button({
  label,
  onPress,
  danger,
  filled,
  icon,
  chevron,
  compact,
  styles,
}: {
  label: string;
  onPress: () => void;
  danger?: boolean;
  /** A solid filled button instead of the usual outlined one — used for "Leave channel" in the Settings & details screen. */
  filled?: boolean;
  icon?: ComponentProps<typeof Ionicons>['name'];
  chevron?: boolean;
  /** Sized to its own label instead of stretching full-width — for several of these side by side in a wrapRow. */
  compact?: boolean;
  styles: Styles;
}) {
  const { colors } = useTheme();
  const iconColor = filled ? '#ffffff' : danger ? colors.danger : colors.accent;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionButton,
        compact && styles.actionButtonCompact,
        danger && styles.actionDanger,
        danger && filled && styles.actionDangerFilled,
        pressed && styles.actionPressed,
      ]}
    >
      {icon && <Ionicons name={icon} size={20} color={iconColor} />}
      <Text
        style={[styles.actionText, compact && styles.actionTextCompact, danger && styles.actionDangerText, danger && filled && styles.actionDangerFilledText]}
      >
        {label}
      </Text>
      {chevron && <Ionicons name="chevron-forward" size={18} color={colors.muted} />}
    </Pressable>
  );
}

/** The small button beside a text box ("Rename", "Save", "Add"), greyed out until there is something to do. */
function InlineButton({ label, onPress, disabled, styles }: { label: string; onPress: () => void; disabled?: boolean; styles: Styles }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.inlineButton, disabled && styles.inlineButtonOff]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

/** One bookmark: open it, see which folder it's in (tap to move, including back out to "no folder"), remove it. */
function BookmarkRow({
  bookmark,
  folders,
  onOpen,
  onMove,
  onRemove,
  styles,
}: {
  bookmark: Bookmark;
  folders: BookmarkFolder[];
  onOpen: (bookmark: Bookmark) => void;
  onMove: (bookmark: Bookmark, folderId: number | null) => void;
  onRemove: (bookmark: Bookmark) => void;
  styles: Styles;
}) {
  const { colors } = useTheme();
  const [showFolders, setShowFolders] = useState(false);

  return (
    <View style={styles.bookmarkBlock}>
      <View style={styles.rowLine}>
        <Pressable onPress={() => onOpen(bookmark)} style={styles.grow}>
          <Text style={styles.link}>{bookmark.title}</Text>
          <Text numberOfLines={1} style={styles.label}>
            {bookmark.type === 'file' ? `File${bookmark.file ? ` · ${Math.ceil(bookmark.file.size / 1024)} KB` : ''}` : bookmark.url}
          </Text>
        </Pressable>
        {folders.length > 0 && (
          <Pressable accessibilityLabel={`Move ${bookmark.title}`} onPress={() => setShowFolders((current) => !current)}>
            <Ionicons name="folder-outline" size={20} color={colors.muted} />
          </Pressable>
        )}
        <Pressable accessibilityLabel={`Remove ${bookmark.title}`} onPress={() => onRemove(bookmark)}>
          <Ionicons name="close-circle" size={20} color={colors.muted} />
        </Pressable>
      </View>
      {showFolders && (
        <View style={styles.wrapRow}>
          <Pressable
            onPress={() => {
              onMove(bookmark, null);
              setShowFolders(false);
            }}
            style={[styles.chip, bookmark.folder_id === null && styles.chipOn]}
          >
            <Text style={[styles.chipText, bookmark.folder_id === null && styles.chipTextOn]}>No folder</Text>
          </Pressable>
          {folders.map((folder) => (
            <Pressable
              key={folder.id}
              onPress={() => {
                onMove(bookmark, folder.id);
                setShowFolders(false);
              }}
              style={[styles.chip, bookmark.folder_id === folder.id && styles.chipOn]}
            >
              <Text style={[styles.chipText, bookmark.folder_id === folder.id && styles.chipTextOn]}>{folder.name}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

function Field({ label, value, empty, onEdit, styles }: { label: string; value?: string | null; empty: string; onEdit: () => void; styles: Styles }) {
  return (
    <View style={styles.field}>
      <View style={styles.fieldHead}>
        <Text style={styles.label}>{label}</Text>
        <Pressable accessibilityRole="button" onPress={onEdit}>
          <Text style={styles.link}>Edit</Text>
        </Pressable>
      </View>
      <Text style={value ? styles.body : styles.label}>{value || empty}</Text>
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { backgroundColor: colors.dark, flex: 1 },
    swipe: { flex: 1 },
    padded: { gap: 10, padding: 16 },
    heading: { color: colors.text, fontSize: 20, fontWeight: '700' },
    tabs: { borderBottomColor: colors.line, borderBottomWidth: 1, flexDirection: 'row', gap: 4 },
    tab: { paddingHorizontal: 12, paddingVertical: 10 },
    tabOn: { borderBottomColor: colors.accent, borderBottomWidth: 2 },
    tabText: { color: colors.textSecondary, fontSize: 15, fontWeight: '600' },
    tabTextOn: { color: colors.text },
    note: { color: colors.accent },
    field: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, gap: 4, padding: 14 },
    personCard: { alignItems: 'center', backgroundColor: colors.cardBg, borderRadius: 8, flexDirection: 'row', gap: 12, padding: 12 },
    fieldHead: { flexDirection: 'row', justifyContent: 'space-between' },
    section: { color: colors.textSecondary, fontSize: 13, fontWeight: '700', marginTop: 12 },
    label: { color: colors.textSecondary, fontSize: 13 },
    body: { color: colors.text, fontSize: 15 },
    title: { color: colors.text, fontSize: 16, fontWeight: '700' },
    link: { color: colors.accent, fontWeight: '600' },
    grow: { flex: 1, minWidth: 0 },
    rowLine: { alignItems: 'center', borderBottomColor: colors.line, borderBottomWidth: 1, flexDirection: 'row', gap: 10, paddingVertical: 10 },
    wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    // inputBg is white in the light theme (the same as the page), so the pill needs its own outline to be seen.
    chip: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8 },
    chipOn: { backgroundColor: colors.action, borderColor: colors.action },
    chipText: { color: colors.text, fontSize: 14, fontWeight: '600' },
    chipTextOn: { color: '#ffffff' },
    // Action rows (outlined, icon + label); the filled purple style is kept for the small inline buttons.
    actionButton: {
      alignItems: 'center',
      backgroundColor: colors.cardBg,
      borderColor: colors.line,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: 'row',
      gap: 12,
      minHeight: 52,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    actionDanger: { backgroundColor: 'transparent', borderColor: colors.danger, justifyContent: 'center' },
    actionDangerFilled: { backgroundColor: colors.danger },
    actionPressed: { opacity: 0.7 },
    // "flex: 1" on actionText relies on a full-width button; several of these side by side (bookmarks) need to
    // size to their own label instead, or the label collapses to nothing.
    actionButtonCompact: { alignSelf: 'flex-start', minHeight: 44 },
    actionTextCompact: { flex: 0 },
    actionText: { color: colors.text, flex: 1, fontSize: 16, fontWeight: '600' },
    actionDangerText: { color: colors.danger, flex: 0 },
    actionDangerFilledText: { color: '#ffffff' },
    buttonText: { color: '#ffffff', fontWeight: '700' },
    input: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 8, borderWidth: 1, color: colors.text, fontSize: 16, padding: 10 },
    gap: { marginBottom: 8 },
    pin: { borderLeftColor: colors.accent, borderLeftWidth: 3, paddingLeft: 10 },
    badge: { backgroundColor: colors.inputBg, borderRadius: 10, color: colors.textSecondary, fontSize: 12, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 2 },
    remove: { color: colors.danger, fontWeight: '600' },
    leave: { gap: 8, marginTop: 16 },
    inlineRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
    inlineButton: { alignItems: 'center', backgroundColor: colors.action, borderRadius: 8, justifyContent: 'center', minWidth: 76, paddingHorizontal: 14, paddingVertical: 11 },
    inlineButtonOff: { opacity: 0.45 },
    pickList: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 8, borderWidth: 1, maxHeight: 190 },
    pickRow: { alignItems: 'center', flexDirection: 'row', gap: 10, paddingHorizontal: 12, paddingVertical: 9 },
    pad: { padding: 12 },
    switchRow: { alignItems: 'center', backgroundColor: colors.cardBg, borderRadius: 8, flexDirection: 'row', gap: 12, padding: 12 },
    addRow: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingVertical: 6 },
    addIcon: { alignItems: 'center', backgroundColor: colors.inputBg, borderRadius: 8, height: 36, justifyContent: 'center', width: 36 },
    outlineButton: { borderColor: colors.line, borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 },
    outlineButtonText: { color: colors.text, fontSize: 13, fontWeight: '600' },
    backdrop: { backgroundColor: 'rgba(0,0,0,0.6)', flex: 1, justifyContent: 'center', padding: 24 },
    sheet: { backgroundColor: colors.cardBg, borderRadius: 14, padding: 18 },
    tall: { maxHeight: '75%' },
    sheetTitle: { color: colors.text, fontSize: 17, fontWeight: '700', marginBottom: 10 },
    sheetActions: { flexDirection: 'row', gap: 8, justifyContent: 'flex-end', marginTop: 12 },
    sheetButton: { paddingHorizontal: 14, paddingVertical: 8 },
    sheetButtonText: { color: colors.text, fontSize: 16, fontWeight: '600' },
    folderBlock: { gap: 2, marginTop: 6 },
    folderHead: { alignItems: 'center', flexDirection: 'row', gap: 6, paddingVertical: 6 },
    folderName: { color: colors.text, flex: 1, fontSize: 14, fontWeight: '700' },
    bookmarkBlock: { gap: 6 },

    // Full-screen pages opened from the empty-channel intro card ("Add description" / "Add people"),
    // the way Chat's own app presents them, instead of a bottom sheet.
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
    fullHeaderActionDisabled: { color: colors.muted },
    fullBody: { gap: 28, padding: 16 },
    underlineInput: {
      borderBottomColor: colors.line,
      borderBottomWidth: 1,
      color: colors.text,
      fontSize: 17,
      paddingVertical: 10,
    },
    addPeopleSearchRow: {
      alignItems: 'center',
      borderBottomColor: colors.line,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: 'row',
      gap: 10,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    addPeopleSearchInput: { color: colors.text, flex: 1, fontSize: 16, padding: 0 },
    tipBanner: {
      backgroundColor: colors.cardBg,
      borderRadius: 10,
      flexDirection: 'row',
      gap: 10,
      margin: 16,
      padding: 14,
    },
    tipTitle: { color: colors.text, fontSize: 14, fontWeight: '700' },
    tipBody: { color: colors.textSecondary, fontSize: 13, marginTop: 2 },

    canvas: { minHeight: 240, textAlignVertical: 'top' },
    sectionHeading: { color: colors.text, fontSize: 15, fontWeight: '700', marginBottom: 2, marginTop: 20 },
    notifyRow: { alignItems: 'center', borderBottomColor: colors.line, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', gap: 12, paddingVertical: 14 },
    radioOuter: { alignItems: 'center', borderColor: colors.muted, borderRadius: 11, borderWidth: 2, height: 22, justifyContent: 'center', width: 22 },
    radioOuterOn: { borderColor: colors.accent },
    radioInner: { backgroundColor: colors.accent, borderRadius: 6, height: 12, width: 12 },
    membersHeadRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 20 },
    memberStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 10 },
    memberTile: { alignItems: 'center', width: 64 },
    memberTileName: { color: colors.text, fontSize: 12, marginTop: 4, textAlign: 'center' },
    fab: {
      alignItems: 'center',
      backgroundColor: colors.action,
      borderRadius: 24,
      bottom: 20,
      flexDirection: 'row',
      gap: 8,
      paddingHorizontal: 18,
      paddingVertical: 12,
      position: 'absolute',
      right: 20,
    },
    fabText: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
    headerSpacer: { width: 24 },
    headerActions: { alignItems: 'center', flexDirection: 'row', gap: 18 },
    overflowItem: { alignItems: 'center', flexDirection: 'row', gap: 14, paddingVertical: 13 },
    overflowItemDisabled: { opacity: 0.4 },
  });
