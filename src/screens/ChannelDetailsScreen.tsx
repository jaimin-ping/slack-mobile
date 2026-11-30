import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ComponentProps, useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Linking, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import Ionicons from '../Ionicons';
import { api, Channel, getSession, Message, personName, User } from '../api';
import { CHANNEL_NAME_MAX, formatChannelName } from '../channelName';
import { RootStack } from '../navigation';
import { Avatar, RichText, useKeyboardHeight, useTheme } from '../ui';
import { ThemeColors } from '../theme';
import { localTimeFor } from '../timezone';
import { Extras, getExtras } from '../workspaceData';

interface Bookmark {
  id: number;
  title: string;
  url: string;
}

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
  can_manage?: boolean;
  can_delete?: boolean;
  can_leave?: boolean;
  archived?: boolean;
  /** "Get suggestions to add people who aren't in the channel when you @mention them". */
  member_suggestions?: boolean;
  member_ids: number[];
}

type NotifyLevel = 'all' | 'mentions' | 'nothing';
type Tab = 'about' | 'members' | 'settings';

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

  const [tab, setTab] = useState<Tab>('about');
  const [details, setDetails] = useState<Details | null>(null);
  const [people, setPeople] = useState<User[]>([]);
  const [channel, setChannel] = useState<Channel | null>(null);
  const [pins, setPins] = useState<Message[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<null | 'topic' | 'description' | 'bookmark' | 'section' | 'name'>(null);
  const [draft, setDraft] = useState('');
  const [draftTitle, setDraftTitle] = useState('');
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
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
    } else if (kind === 'section') {
      await run(async () => {
        const { id } = await api<{ id: number }>(`/w/${slug}/sections`, 'POST', { name: text });
        await api(`${base}/section`, 'POST', { section_id: id });
      }, 'Moved. It shows on the home screen.');
    }
  };

  const confirm = (heading: string, message: string, action: string, onYes: () => void) =>
    Alert.alert(heading, message, [{ text: 'Cancel', style: 'cancel' }, { text: action, style: 'destructive', onPress: onYes }]);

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
          <Field label="Topic" value={details?.topic} empty="Add a topic" onEdit={() => openEditor('topic', details?.topic ?? '')} styles={styles} />
          {!isDm && (
            <Field
              label="Description"
              value={details?.description}
              empty="Add a description"
              onEdit={() => openEditor('description', details?.description ?? '')}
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
              <Text style={styles.section}>Links</Text>
              {details?.bookmarks.length === 0 && <Text style={styles.label}>No links yet.</Text>}
              {details?.bookmarks.map((bookmark) => (
                <View key={bookmark.id} style={styles.rowLine}>
                  <Pressable style={styles.grow} onPress={() => Linking.openURL(bookmark.url).catch(() => {})}>
                    <Text style={styles.link}>{bookmark.title}</Text>
                    <Text numberOfLines={1} style={styles.label}>{bookmark.url}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Remove ${bookmark.title}`}
                    onPress={() => run(() => api(`${base}/bookmarks/${bookmark.id}`, 'DELETE'), 'Link removed.')}
                  >
                    <Ionicons name="close-circle" size={20} color={colors.muted} />
                  </Pressable>
                </View>
              ))}
              <Button icon="link-outline" label="Add a link" onPress={() => openEditor('bookmark')} styles={styles} />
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
              onPress={() => {
                setPicked([]);
                setAdding(true);
              }}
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
              <Avatar user={person} size={36} />
              <View style={styles.grow}>
                <Text style={styles.title}>
                  {personName(person)}
                  {person.id === me?.id ? ' (you)' : ''}
                </Text>
                {!!person.title && <Text style={styles.label}>{person.title}</Text>}
              </View>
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
              {{ topic: 'Edit topic', description: 'Edit description', bookmark: 'Add a link', section: 'New section', name: 'Rename channel' }[editing ?? 'topic']}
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
              maxLength={editing === 'description' ? 500 : editing === 'topic' ? 250 : 200}
              multiline={editing === 'description' || editing === 'topic'}
              onChangeText={setDraft}
              placeholder={editing === 'bookmark' ? 'https://…' : ''}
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

      <Modal animationType="fade" onRequestClose={() => setAdding(false)} transparent visible={adding}>
        <View style={styles.backdrop}>
          <View style={[styles.sheet, styles.tall]}>
            <Text style={styles.sheetTitle}>Add people</Text>
            <ScrollView>
              {outside.length === 0 && <Text style={styles.label}>Everyone in the workspace is already here.</Text>}
              {outside.map((person) => {
                const on = picked.includes(person.id);

                return (
                  <Pressable
                    key={person.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    onPress={() => setPicked((current) => (on ? current.filter((id) => id !== person.id) : [...current, person.id]))}
                    style={styles.rowLine}
                  >
                    <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.accent : colors.textSecondary} />
                    <Text style={styles.title}>{personName(person)}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <View style={styles.sheetActions}>
              <Pressable onPress={() => setAdding(false)} style={styles.sheetButton}>
                <Text style={styles.sheetButtonText}>Cancel</Text>
              </Pressable>
              <Pressable
                disabled={picked.length === 0}
                onPress={() => {
                  setAdding(false);
                  run(() => api(`${base}/members`, 'POST', { member_ids: picked }), `Added ${picked.length} ${picked.length === 1 ? 'person' : 'people'}.`);
                }}
                style={styles.sheetButton}
              >
                <Text style={[styles.sheetButtonText, { color: picked.length ? colors.accent : colors.muted }]}>Add</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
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
  icon,
  chevron,
  styles,
}: {
  label: string;
  onPress: () => void;
  danger?: boolean;
  icon?: ComponentProps<typeof Ionicons>['name'];
  chevron?: boolean;
  styles: Styles;
}) {
  const { colors } = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.actionButton, danger && styles.actionDanger, pressed && styles.actionPressed]}
    >
      {icon && <Ionicons name={icon} size={20} color={danger ? colors.danger : colors.accent} />}
      <Text style={[styles.actionText, danger && styles.actionDangerText]}>{label}</Text>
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
    actionPressed: { opacity: 0.7 },
    actionText: { color: colors.text, flex: 1, fontSize: 16, fontWeight: '600' },
    actionDangerText: { color: colors.danger, flex: 0 },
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
  });
