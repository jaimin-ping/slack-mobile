import WorkspaceHeader from '../WorkspaceHeader';
import Ionicons, { IoniconsIconName } from '../Ionicons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Clipboard from '@react-native-clipboard/clipboard';
import { CARD_EVENTS } from '../activity/cardTypes';
import { AttendanceState, STATE_ICON, STATE_LABEL } from '../activity/attendance';
import { presenceOf, usePresenceLive } from '../activity/presence';
import { api, Channel, getSession, groupDmName, Message, personName, SERVER_URL, User, Workspace, saveLastWorkspace } from '../api';
import { getCached, setCached } from '../dataCache';
import { confirmAlert } from '../confirm';
import { activateParkedAccount, getParkedAccounts, parkCurrentAccount, ParkedAccount, removeParkedAccount } from '../accounts';
import { startSessionTasks, stopSessionTasks } from '../bootstrap';
import { RootStack } from '../navigation';
import { getSnapshot as getActiveHuddlesSnapshot, subscribe as subscribeActiveHuddles } from '../activeHuddles';
import { ringHuddle, showHuddleNote } from '../huddleRing';
import { WorkspaceIconImage } from './AdminScreens';
import { listenStream, listenUser } from '../realtime';
import { Avatar, useTheme } from '../ui';
import { ThemeColors } from '../theme';
import { Extras, getChannelMeta, getExtras, setChannelRegistry, setWorkspaceData } from '../workspaceData';

interface Bootstrap {
  workspace: Workspace & { icon_url?: string | null };
  channels: Channel[];
  members: User[];
  extras: Extras;
}

interface SectionState {
  [key: string]: boolean;
}

// A row in the Home list: a tagged union so one SectionList can mix channels, people, group DMs and placeholders.
type HomeRow =
  | { key: string; kind: 'channel'; channel: Channel }
  | { key: string; kind: 'addChannel' }
  | { key: string; kind: 'person'; person: User }
  | { key: string; kind: 'groupDm'; group: Channel; title: string }
  | { key: string; kind: 'addMessage' }
  | { key: string; kind: 'app'; channel: Channel };


// The + button and its menu: the same teal as My Activity.
const FAB_COLOR = '#0f766e';

// Quick Access Card Component
function QuickAccessCard({
  icon,
  title,
  subtitle,
  onPress,
  colors,
}: {
  icon: IoniconsIconName;
  title: string;
  subtitle?: string;
  onPress: () => void;
  colors: ThemeColors;
}) {
  return (
    <Pressable
      style={[styles.quickCard, { backgroundColor: colors.cardBg, borderColor: colors.line }]}
      onPress={onPress}
    >
      <Ionicons name={icon} size={19} color={colors.textSecondary} style={styles.quickCardIcon} />
      <Text style={[styles.quickCardTitle, { color: colors.text }]}>{title}</Text>
      {subtitle && (
        <Text style={[styles.quickCardSubtitle, { color: colors.muted }]}>{subtitle}</Text>
      )}
    </Pressable>
  );
}

// Collapsible Section Header
function SectionHeader({
  title,
  isExpanded,
  onToggle,
  onAdd,
  colors,
}: {
  title: string;
  isExpanded: boolean;
  onToggle: () => void;
  onAdd?: () => void;
  colors: ThemeColors;
}) {
  return (
    <View style={[sectionStyles.header, { backgroundColor: colors.dark, borderTopColor: colors.line }]}>
      <Pressable style={sectionStyles.headerLeft} onPress={onToggle}>
        <Text style={[sectionStyles.hashIcon, { color: colors.muted }]}>#</Text>
        <Text style={[sectionStyles.headerTitle, { color: colors.text }]}>{title}</Text>
        <Ionicons name="chevron-forward" size={14} color={colors.muted} style={sectionStyles.arrow} />
      </Pressable>
      <View style={sectionStyles.headerRight}>
        {onAdd && (
          <Pressable style={sectionStyles.headerBtn} onPress={onAdd}>
            <Ionicons name="add" size={22} color={colors.muted} />
          </Pressable>
        )}
        <Pressable style={sectionStyles.headerBtn} onPress={onToggle}>
          <Ionicons
            name={isExpanded ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={colors.muted}
          />
        </Pressable>
      </View>
    </View>
  );
}

// Profile Menu Modal
const PAUSES: [number, string][] = [
  [30, '30 minutes'],
  [60, '1 hour'],
  [480, '8 hours'],
  [1440, '24 hours'],
  [0, 'Resume notifications'],
];

function ProfileMenu({
  visible,
  onClose,
  user,
  colors,
  onPreferences,
  onChanged,
}: {
  visible: boolean;
  onClose: () => void;
  user: User | undefined;
  colors: ThemeColors;
  onPreferences: () => void;
  onChanged: () => void;
}) {
  const [pauseOpen, setPauseOpen] = useState(false);
  const away = !!user?.is_away;

  const run = async (work: () => Promise<unknown>) => {
    try {
      await work();
      onChanged();
      setPauseOpen(false);
      onClose();
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Something went wrong');
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={menuStyles.backdrop} onPress={onClose}>
        <View style={[menuStyles.menu, { backgroundColor: colors.cardBg }]}>
          {/* User Info */}
          <View style={menuStyles.userSection}>
            {user && <Avatar user={user} size={48} />}
            <View style={menuStyles.userInfo}>
              <Text style={[menuStyles.userName, { color: colors.text }]}>
                {user?.name || 'User'}
              </Text>
              <View style={menuStyles.statusRow}>
                <View style={[menuStyles.statusDot, { backgroundColor: away ? colors.warning : colors.online }]} />
                <Text style={[menuStyles.statusText, { color: colors.muted }]}>{away ? 'Away' : 'Active'}</Text>
              </View>
            </View>
          </View>

          <View style={[menuStyles.divider, { backgroundColor: colors.line }]} />

          {/* Menu Items */}
          {user?.status_text === 'Working' ? (
            <Pressable
              style={menuStyles.menuItem}
              onPress={() => run(() => api('/me/status', 'PATCH', { status_emoji: null, status_text: null }))}
            >
              <Text style={menuStyles.menuIcon}>💻</Text>
              <Text style={[menuStyles.menuText, { color: colors.text }]}>Clear “Working” status</Text>
            </Pressable>
          ) : (
            <Pressable
              style={menuStyles.menuItem}
              onPress={() => run(() => api('/me/status', 'PATCH', { status_emoji: '💻', status_text: 'Working' }))}
            >
              <Text style={menuStyles.menuIcon}>💻</Text>
              <Text style={[menuStyles.menuText, { color: colors.text }]}>Working</Text>
            </Pressable>
          )}

          <Pressable style={menuStyles.menuItem} onPress={() => run(() => api('/me/away', 'POST'))}>
            <Ionicons name="remove-circle-outline" size={20} color={colors.textSecondary} style={menuStyles.menuIcon} />
            <Text style={[menuStyles.menuText, { color: colors.text }]}>
              {away ? 'Set yourself as active' : 'Set yourself as away'}
            </Text>
          </Pressable>

          <Pressable style={menuStyles.menuItem} onPress={() => setPauseOpen(!pauseOpen)}>
            <Ionicons name="notifications-off-outline" size={20} color={colors.textSecondary} style={menuStyles.menuIcon} />
            <Text style={[menuStyles.menuText, { color: colors.text }]}>Pause notifications</Text>
            <Ionicons name={pauseOpen ? 'chevron-down' : 'chevron-forward'} size={18} color={colors.muted} style={menuStyles.menuArrow} />
          </Pressable>

          {pauseOpen &&
            PAUSES.map(([minutes, label]) => (
              <Pressable
                key={minutes}
                style={[menuStyles.menuItem, { paddingLeft: 52 }]}
                onPress={() => run(() => api('/me/pause', 'POST', { minutes }))}
              >
                <Text style={[menuStyles.menuText, { color: colors.text }]}>{label}</Text>
              </Pressable>
            ))}

          <View style={[menuStyles.divider, { backgroundColor: colors.line }]} />

          <Pressable
            style={menuStyles.menuItem}
            onPress={() => {
              onClose();
              onPreferences();
            }}
          >
            <Ionicons name="settings-outline" size={20} color={colors.textSecondary} style={menuStyles.menuIcon} />
            <Text style={[menuStyles.menuText, { color: colors.text }]}>Preferences</Text>
          </Pressable>
        </View>
      </Pressable>
    </Modal>
  );
}

export default function HomeTab({ slug }: { slug: string }) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const me = getSession()?.user;

  const activeHuddles = useSyncExternalStore(subscribeActiveHuddles, getActiveHuddlesSnapshot);
  const [data, setData] = useState<Bootstrap | null>(() => getCached<Bootstrap>(`home:${slug}`) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [sections, setSections] = useState<SectionState>({});
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showFabMenu, setShowFabMenu] = useState(false);
  const [showWorkspaceSwitcher, setShowWorkspaceSwitcher] = useState(false);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [parkedAccounts, setParkedAccounts] = useState<ParkedAccount[]>([]);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [unreadActivity, setUnreadActivity] = useState(0);
  // My own My Activity state, for the little icon beside my photo (like the web app's rail); it looks again whenever Home comes back.
  const [myState, setMyState] = useState<AttendanceState | null>(null);
  const [showTodo, setShowTodo] = useState(false);
  const [todoTitle, setTodoTitle] = useState('');
  const [savingTodo, setSavingTodo] = useState(false);
  const stops = useRef(new Map<number, () => void>());
  // Long-pressed a conversation in the sidebar: which one, and its display name for Copy name / Copy link.
  const [actionsFor, setActionsFor] = useState<{ channel: Channel; name: string } | null>(null);
  const [sectionPickerFor, setSectionPickerFor] = useState<Channel | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dynamicStyles = useMemo(() => createDynamicStyles(colors), [colors]);

  // Shows whatever was cached for this workspace at once, if this screen is reused for a different one
  // without unmounting (load() below still runs and brings it current either way).
  useEffect(() => {
    setData(getCached<Bootstrap>(`home:${slug}`) ?? null);
  }, [slug]);

  // Keeps the cache current for next time, whatever changed it just now (the initial load, a realtime
  // sidebar change, presence...) -- no need to touch each of those separately.
  useEffect(() => {
    if (data) setCached(`home:${slug}`, data);
  }, [slug, data]);

  // "Catch up" shows how many mentions and replies are still unread.
  const refreshActivity = useCallback(() => {
    api<{ read: boolean }[]>(`/w/${slug}/activity`, 'GET', undefined, true)
      .then((items) => setUnreadActivity(Array.isArray(items) ? items.filter((item) => !item.read).length : 0))
      .catch(() => {});
  }, [slug]);

  useEffect(() => {
    const look = () => {
      api<{ state: AttendanceState }>(`/w/${slug}/attendance`, 'GET', undefined, true)
        .then((now) => setMyState(now.state))
        .catch(() => {});
    };

    look();

    return navigation.addListener('focus', look);
  }, [slug, navigation]);

  // Names' state icons stay current without reloading Home (collapsed sections and scroll stay as they are).
  usePresenceLive(slug, (members) => {
    setWorkspaceData(members, getExtras());
    setData((current) => (current ? { ...current, members } : current));
  });

  const load = useCallback(async () => {
    try {
      // With the list already on screen, bring it up to date without the loading bar.
      const next = await api<Bootstrap>(`/w/${slug}`, 'GET', undefined, !!getCached(`home:${slug}`));
      setWorkspaceData(next.members, next.extras);
      setChannelRegistry(slug, next.channels, next.members);
      setData(next);
      setError(null);

      // Initialize sections as expanded
      const initialSections: SectionState = { channels: true, dms: true, apps: true };
      next.extras.sections.forEach((s) => {
        initialSections[`section-${s.id}`] = true;
      });
      setSections(initialSections);

      refreshActivity();
    } catch (e) {
      setError((e as Error).message);
    }
  }, [slug, refreshActivity]);

  const addTodo = async () => {
    const title = todoTitle.trim();
    if (!title || savingTodo) return;

    setSavingTodo(true);
    try {
      await api('/todos', 'POST', { title });
      setTodoTitle('');
      setShowTodo(false);
      navigation.navigate('Todos');
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Could not add the to-do');
    } finally {
      setSavingTodo(false);
    }
  };

  useEffect(() => {
    load();
  }, [load]);

  // Load all workspaces for switcher
  useEffect(() => {
    api<Workspace[]>('/workspaces', 'GET', undefined, true)
      .then(setWorkspaces)
      .catch(() => {});
  }, []);

  // Other signed-in accounts, parked while this one is on screen (Chat-desktop style switching).
  useEffect(() => {
    if (showWorkspaceSwitcher) getParkedAccounts().then(setParkedAccounts).catch(() => {});
  }, [showWorkspaceSwitcher]);

  const switchToAccount = async (account: ParkedAccount) => {
    setShowWorkspaceSwitcher(false);
    setSwitchingAccount(true);
    try {
      stopSessionTasks();
      await parkCurrentAccount();
      const activated = await activateParkedAccount(account.user.id);

      if (!activated) return;

      await startSessionTasks();
      navigation.reset({
        index: 0,
        routes: [activated.lastSlug ? { name: 'Home', params: { slug: activated.lastSlug } } : { name: 'Workspaces' }],
      });
    } finally {
      setSwitchingAccount(false);
    }
  };

  const addAnotherAccount = async () => {
    setShowWorkspaceSwitcher(false);
    await parkCurrentAccount();
    navigation.navigate('AddAccount');
  };

  const forgetAccount = (account: ParkedAccount) =>
    confirmAlert('Sign out of this account', `${personName(account.user)} will need to sign in again on this phone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: () => removeParkedAccount(account.user.id).then(() => setParkedAccounts((current) => current.filter((item) => item.user.id !== account.user.id))),
      },
    ]);

  // Real-time unread updates
  useEffect(() => {
    data?.channels.forEach(({ id }) => {
      if (stops.current.has(id)) return;

      const stopMessages = listenStream<Message>(id, 'message.sent', (message) => {
        // Join and leave lines are never unread; the Ping Team cards (leave, tasks, ...) are. Neither moves the
        // conversation to the top -- same rule the server uses for "last message" previews.
        if (message.parent_id !== null || (message.event && !CARD_EVENTS.includes(message.event))) return;

        const mine = message.user.id === me?.id;

        setData((current) =>
          current && {
            ...current,
            channels: current.channels.map((c) =>
              c.id === id
                ? { ...c, unread: mine ? c.unread : c.unread + 1, hidden: false, last_message_at: message.created_at }
                : c
            ),
          }
        );
      });

      // Somebody started a huddle here: ring, unless this conversation is muted or set to "Nothing".
      const stopHuddle = listenStream<{ by: { id: number; name: string } }>(id, 'huddle.started', ({ by }) => {
        const meta = getChannelMeta(id);

        if (by.id === me?.id || !meta || meta.muted || meta.notifyLevel === 'nothing') return;

        ringHuddle({ slug, channelId: id, title: meta.title, by: by.name, byId: by.id, invited: false });
      });

      // Someone answered the ring this person started: tell them.
      const stopReply = listenStream<{ to: number; status: 'declined' | 'soon'; by: { name: string } }>(id, 'huddle.replied', (event) => {
        if (event.to !== me?.id) return;

        showHuddleNote(event.status === 'soon' ? `${event.by.name} will be there soon` : `${event.by.name} declined the huddle`);
      });

      stops.current.set(id, () => {
        stopMessages();
        stopHuddle();
        stopReply();
      });
    });
  }, [data?.channels, me?.id, slug]);

  // The person's own channel: the sidebar changed, they were removed, or something new needs their attention.
  useEffect(() => {
    const stopsOwn = [
      listenUser('sidebar.changed', () => load()),
      listenUser('member.removed', () => load()),
      listenUser('activity.created', () => refreshActivity()),
      // A channel was read (or marked unread), here or on another of this person's devices: the exact
      // unread counts come from the server, same as the desktop app, rather than guessed locally.
      listenUser<{ kind?: 'channel' | 'thread' | 'activity' | 'all' }>('read.changed', (event) => {
        if (event?.kind === 'channel' || event?.kind === 'all' || !event?.kind) load();
      }),
    ];

    return () => stopsOwn.forEach((stop) => stop());
  }, [load, refreshActivity]);

  useEffect(() => {
    const all = stops.current;
    return () => {
      all.forEach((stop) => stop());
      all.clear();
    };
  }, []);

  const toggleSection = (key: string) => {
    setSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // The Ping Team conversation (an app, read-only), once the server has made it for this person.
  const pingTeam = (data?.channels ?? []).find((channel) => channel.app === 'ping_team');

  const openChannel = (channel: Channel, title: string, dmUser?: User) => {
    // Opening it reads it (ChatScreen tells the server); clear the badge here too, so it is gone
    // the moment you come back instead of waiting on a realtime round trip.
    if (channel.unread > 0) {
      setData((current) =>
        current && {
          ...current,
          channels: current.channels.map((c) => (c.id === channel.id ? { ...c, unread: 0 } : c)),
        },
      );
    }

    navigation.navigate('Chat', {
      slug,
      channelId: channel.id,
      title,
      channelType: channel.type,
      dmUser: dmUser ? {
        id: dmUser.id,
        name: dmUser.name,
        avatar_url: dmUser.avatar_url,
        status_emoji: dmUser.status_emoji,
      } : undefined,
    });
  };

  const openPerson = async (person: User) => {
    const existing = data?.channels.find((c) => c.dm_user_id === person.id);
    if (existing) {
      openChannel(existing, person.name, person);
      return;
    }
    const { channel_id } = await api<{ channel_id: number }>(`/w/${slug}/dm/${person.id}`, 'POST');
    navigation.navigate('Chat', {
      slug,
      channelId: channel_id,
      title: person.name,
      channelType: 'dm',
      dmUser: {
        id: person.id,
        name: person.name,
        avatar_url: person.avatar_url,
        status_emoji: person.status_emoji,
      },
    });
  };

  const say = (message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  };

  const patchChannel = (channelId: number, patch: Partial<Channel>) =>
    setData((current) =>
      current && { ...current, channels: current.channels.map((c) => (c.id === channelId ? { ...c, ...patch } : c)) },
    );

  const base = (channelId: number) => `/w/${slug}/c/${channelId}`;

  const markConversationUnread = (channel: Channel) => {
    setActionsFor(null);
    patchChannel(channel.id, { unread: Math.max(channel.unread, 1) });
    api(base(channel.id) + '/unread', 'POST').catch(() => {});
  };

  const toggleMuteConversation = (channel: Channel) => {
    setActionsFor(null);
    const nextMuted = !channel.muted;
    patchChannel(channel.id, { muted: nextMuted });
    api(base(channel.id) + '/notify', 'POST', { level: nextMuted ? 'nothing' : 'mentions' }).catch(() => {});
  };

  const toggleStarConversation = (channel: Channel) => {
    setActionsFor(null);
    const nextStarred = !channel.starred;
    patchChannel(channel.id, { starred: nextStarred });
    api(base(channel.id) + '/star', 'POST').catch(() => {});
  };

  const moveConversationToSection = (channel: Channel, sectionId: number | null) => {
    setSectionPickerFor(null);
    patchChannel(channel.id, { section_id: sectionId });
    api(base(channel.id) + '/section', 'POST', { section_id: sectionId }).catch(() => {});
  };

  const copyConversationName = (name: string) => {
    setActionsFor(null);
    Clipboard.setString(name);
    say('Copied name.');
  };

  const copyConversationLink = (channel: Channel) => {
    setActionsFor(null);
    Clipboard.setString(`${SERVER_URL}/w/${slug}/c/${channel.id}`);
    say('Copied link.');
  };

  const leaveChannel = (channel: Channel, name: string) => {
    setActionsFor(null);
    confirmAlert('Leave channel', `You will stop getting messages from ${name}.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: () => api(base(channel.id) + '/leave', 'POST').then(load).catch(() => {}),
      },
    ]);
  };

  // Most recently active first, so a new message moves its conversation to the top (like every other chat app).
  // A channel with no messages yet sorts by when it was joined/created instead; one with neither sorts last.
  const recency = (channel: Pick<Channel, 'last_message_at' | 'joined_at'> | undefined) => {
    const at = channel?.last_message_at ?? channel?.joined_at;

    return at ? new Date(at).getTime() : -1;
  };

  // A channel whose section has since been deleted would match no section and vanish from the list,
  // so it counts as an ordinary channel instead.
  const knownSections = new Set((data?.extras.sections ?? []).map((section) => section.id));
  const namedChannels = (data?.channels.filter((c) => c.type !== 'dm') ?? [])
    .map((c) => (c.section_id && !knownSections.has(c.section_id) ? { ...c, section_id: null } : c))
    .sort((a, b) => recency(b) - recency(a));
  // Include current user in people list (for self-DM), put them first; everyone else by most recent message.
  const otherPeople = (data?.members.filter((m) => m.id !== me?.id) ?? []).sort(
    (a, b) => recency(data?.channels.find((c) => c.dm_user_id === b.id)) - recency(data?.channels.find((c) => c.dm_user_id === a.id)),
  );
  const selfUser = data?.members.find((m) => m.id === me?.id);
  // Self-DM (notes to self) always sits at the very bottom of the Direct messages list, like the web app --
  // not sorted by recency with everyone else, so sending yourself a note doesn't move it up the list.
  const people = otherPeople;
  // Guests cannot create channels (or add people); the server refuses, so the buttons are hidden.
  const isGuest = selfUser?.role === 'guest';

  const renderChannel = (channel: Channel) => (
    <Pressable
      key={channel.id}
      style={dynamicStyles.channelRow}
      onPress={() => openChannel(channel, `#${channel.name}`)}
      onLongPress={() => setActionsFor({ channel, name: `#${channel.name}` })}
    >
      <Text style={dynamicStyles.channelIcon}>
        {channel.type === 'private' ? '🔒' : '#'}
      </Text>
      <Text
        style={[
          dynamicStyles.channelName,
          channel.unread > 0 && !channel.muted && dynamicStyles.unreadText,
          channel.muted && dynamicStyles.mutedText,
        ]}
      >
        {channel.name}
      </Text>
      {activeHuddles.has(channel.id) && (
        <View style={dynamicStyles.liveHuddleBadge}>
          <Ionicons color="#ffffff" name="headset" size={13} />
          <Text style={dynamicStyles.liveHuddleBadgeText}>{activeHuddles.get(channel.id)}</Text>
        </View>
      )}
      {channel.unread > 0 && !channel.muted && (
        <View style={dynamicStyles.unreadBadge}>
          <Text style={dynamicStyles.unreadBadgeText}>{channel.unread}</Text>
        </View>
      )}
    </Pressable>
  );

  const renderPerson = (person: User) => {
    const dm = data?.channels.find((c) => c.dm_user_id === person.id);
    const isSelf = person.id === me?.id;
    const liveCount = dm ? activeHuddles.get(dm.id) : undefined;
    return (
      <Pressable
        key={person.id}
        style={dynamicStyles.channelRow}
        onPress={() => openPerson(person)}
        onLongPress={dm && !isSelf ? () => setActionsFor({ channel: dm, name: personName(person) }) : undefined}
      >
        <Avatar user={person} size={24} />
        <View style={dynamicStyles.channelNameRow}>
          <Text
            numberOfLines={1}
            style={[
              dynamicStyles.channelName,
              dynamicStyles.channelNameShrink,
              !!dm?.unread && dynamicStyles.unreadText,
            ]}
          >
            {personName(person)}{isSelf ? ' (you)' : ''}
          </Text>
          {person.status_emoji && <Text>{person.status_emoji}</Text>}
          {presenceOf(person) && <Text accessibilityLabel={presenceOf(person)?.label}>{presenceOf(person)?.icon}</Text>}
        </View>
        <View style={dynamicStyles.channelRowSpacer} />
        {liveCount !== undefined && (
          <View style={dynamicStyles.liveHuddleBadge}>
            <Ionicons color="#ffffff" name="headset" size={13} />
            <Text style={dynamicStyles.liveHuddleBadgeText}>{liveCount}</Text>
          </View>
        )}
        {!!dm?.unread && (
          <View style={dynamicStyles.unreadBadge}>
            <Text style={dynamicStyles.unreadBadgeText}>{dm.unread}</Text>
          </View>
        )}
      </Pressable>
    );
  };

  const renderRow = (item: HomeRow) => {
    switch (item.kind) {
      case 'channel':
        return renderChannel(item.channel);
      case 'addChannel':
        return (
          <Pressable style={dynamicStyles.addChannelRow} onPress={() => navigation.navigate('NewChannel', { slug })}>
            <Text style={dynamicStyles.addIcon}>+</Text>
            <Text style={dynamicStyles.addText}>Add channel</Text>
          </Pressable>
        );
      case 'person':
        return renderPerson(item.person);
      case 'groupDm':
        return (
          <Pressable
            style={dynamicStyles.channelRow}
            onPress={() => openChannel(item.group, item.title)}
            onLongPress={() => setActionsFor({ channel: item.group, name: item.title })}
          >
            <Ionicons name="people" size={20} color={colors.textSecondary} />
            <Text style={[dynamicStyles.channelName, !!item.group.unread && dynamicStyles.unreadText]} numberOfLines={1}>
              {item.title}
            </Text>
            {activeHuddles.has(item.group.id) && (
              <View style={dynamicStyles.liveHuddleBadge}>
                <Ionicons color="#ffffff" name="headset" size={13} />
                <Text style={dynamicStyles.liveHuddleBadgeText}>{activeHuddles.get(item.group.id)}</Text>
              </View>
            )}
            {!!item.group.unread && (
              <View style={dynamicStyles.unreadBadge}>
                <Text style={dynamicStyles.unreadBadgeText}>{item.group.unread}</Text>
              </View>
            )}
          </Pressable>
        );
      case 'addMessage':
        return (
          <Pressable style={dynamicStyles.addChannelRow} onPress={() => navigation.navigate('NewMessage', { slug })}>
            <Text style={dynamicStyles.addIcon}>+</Text>
            <Text style={dynamicStyles.addText}>Start a conversation</Text>
          </Pressable>
        );
      case 'app':
        return (
          <Pressable style={dynamicStyles.channelRow} onPress={() => openChannel(item.channel, 'Ping Team')}>
            <Ionicons name="notifications-outline" size={20} color={colors.textSecondary} />
            <Text style={[dynamicStyles.channelName, !!item.channel.unread && dynamicStyles.unreadText]} numberOfLines={1}>
              Ping Team
            </Text>
            {!!item.channel.unread && (
              <View style={dynamicStyles.unreadBadge}>
                <Text style={dynamicStyles.unreadBadgeText}>{item.channel.unread}</Text>
              </View>
            )}
          </Pressable>
        );
    }
  };

  // Each section sticks to the top (below the workspace header) while its own rows scroll, then hands off to the next one.
  const customSections = (data?.extras.sections ?? []).map((section) => {
    const isExpanded = sections[`section-${section.id}`] ?? true;

    return {
      key: `section-${section.id}`,
      title: section.name,
      isExpanded,
      onToggle: () => toggleSection(`section-${section.id}`),
      onAdd: isGuest ? undefined : () => navigation.navigate('NewChannel', { slug }),
      data: isExpanded
        ? namedChannels
            .filter((c) => c.section_id === section.id)
            .map((channel): HomeRow => ({ key: `ch-${channel.id}`, kind: 'channel', channel }))
        : [],
    };
  });

  const channelsExpanded = sections.channels ?? true;
  const channelsSection = {
    key: 'channels',
    title: 'Channels',
    isExpanded: channelsExpanded,
    onToggle: () => toggleSection('channels'),
    onAdd: isGuest ? undefined : () => navigation.navigate('NewChannel', { slug }),
    data: channelsExpanded
      ? ([
          ...namedChannels.filter((c) => !c.section_id).map((channel): HomeRow => ({ key: `ch-${channel.id}`, kind: 'channel', channel })),
          ...(isGuest ? [] : [{ key: 'add-channel', kind: 'addChannel' } as HomeRow]),
        ])
      : [],
  };

  const dmsExpanded = sections.dms ?? true;
  const groupDms = (data?.channels ?? [])
    .filter(
      (channel) =>
        channel.type === 'dm' &&
        channel.dm_user_id === null &&
        !!channel.dm_user_ids?.length &&
        (!channel.hidden || channel.unread > 0),
    )
    .sort((a, b) => recency(b) - recency(a));
  const dmsSection = {
    key: 'dms',
    title: 'Direct messages',
    isExpanded: dmsExpanded,
    onToggle: () => toggleSection('dms'),
    onAdd: () => navigation.navigate('NewMessage', { slug }),
    data: dmsExpanded
      ? ([
          ...people.map((person): HomeRow => ({ key: `person-${person.id}`, kind: 'person', person })),
          ...groupDms.map((group): HomeRow => ({ key: `gdm-${group.id}`, kind: 'groupDm', group, title: groupDmName(group, data?.members ?? []) })),
          ...(selfUser ? [{ key: `person-${selfUser.id}`, kind: 'person', person: selfUser } as HomeRow] : []),
          ...(people.length === 0 && !selfUser ? [{ key: 'add-message', kind: 'addMessage' } as HomeRow] : []),
        ])
      : [],
  };

  const appsExpanded = sections.apps ?? true;
  const appsSection = pingTeam
    ? {
        key: 'apps',
        title: 'Apps',
        isExpanded: appsExpanded,
        onToggle: () => toggleSection('apps'),
        onAdd: undefined as (() => void) | undefined,
        data: appsExpanded ? [{ key: `app-${pingTeam.id}`, kind: 'app', channel: pingTeam } as HomeRow] : [],
      }
    : null;

  const homeSections = [...customSections, channelsSection, dmsSection, ...(appsSection ? [appsSection] : [])];

  return (
    <View style={dynamicStyles.container}>
      {/* Header */}
      <WorkspaceHeader style={[dynamicStyles.header, { paddingTop: insets.top + 12 }]}>
        <Pressable style={dynamicStyles.headerLeft} onPress={() => setShowWorkspaceSwitcher(true)}>
          <View style={[dynamicStyles.workspaceIcon, styles.iconClip]}>
            {data?.workspace.icon_url ? (
              <WorkspaceIconImage iconUrl={data.workspace.icon_url} style={styles.iconFill} />
            ) : (
              <Text style={dynamicStyles.workspaceIconText}>
                {data?.workspace.name?.charAt(0) || 'P'}
              </Text>
            )}
          </View>
          <Text style={dynamicStyles.workspaceName} numberOfLines={1}>
            {data?.workspace.name || 'Ping Chat'}
          </Text>
          <Ionicons name="chevron-down" size={20} color={colors.textBright} style={dynamicStyles.dropdownArrow} />
        </Pressable>
        <View style={dynamicStyles.headerRight}>
          <Pressable
            style={dynamicStyles.headerIcon}
            onPress={() => navigation.navigate('Search', { slug })}
          >
            <Ionicons name="search" size={22} color={colors.textBright} />
          </Pressable>
          {(() => {
            // Leave / late / early (from the member list) come first; otherwise my state now, "not working" included.
            const mine = data?.members.find((member) => member.id === me?.id);
            const flag = mine?.attendance?.flag ?? null;
            const state = myState ?? mine?.attendance?.state ?? 'off';
            const shown = flag ?? { icon: STATE_ICON[state], label: STATE_LABEL[state] };

            return shown ? (
              <Pressable
                accessibilityLabel={`My Activity: ${shown.label}`}
                accessibilityRole="button"
                onPress={() => navigation.navigate('MyActivity', { slug })}
                style={{ alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 8, height: 30, justifyContent: 'center', width: 30 }}
              >
                <Text style={{ fontSize: 16 }}>{shown.icon}</Text>
              </Pressable>
            ) : null;
          })()}
          <Pressable
            style={dynamicStyles.headerIcon}
            onPress={() => setShowProfileMenu(true)}
          >
            {me && <Avatar user={me} size={28} />}
            <View style={[dynamicStyles.statusIndicator, { backgroundColor: colors.online }]} />
          </Pressable>
        </View>
      </WorkspaceHeader>

      {/* Content: a SectionList so each section's header sticks to the top while its own rows scroll underneath. */}
      <SectionList
        style={dynamicStyles.content}
        sections={homeSections}
        keyExtractor={(item: HomeRow) => item.key}
        stickySectionHeadersEnabled
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
            tintColor={colors.text}
          />
        }
        ListHeaderComponent={
          <>
            {error && <Text style={dynamicStyles.error}>{error}</Text>}

            {/* Quick Access Cards */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={dynamicStyles.quickCardsContainer}
              contentContainerStyle={dynamicStyles.quickCardsContent}
            >
              <QuickAccessCard
                icon="time-outline"
                title="My Activity"
                subtitle="Time & leave"
                onPress={() => navigation.navigate('MyActivity', { slug })}
                colors={colors}
              />
              <QuickAccessCard
                icon="download-outline"
                title="Catch up"
                subtitle={unreadActivity > 0 ? `${unreadActivity} new` : 'Caught up'}
                onPress={() => navigation.navigate('Activity', { slug })}
                colors={colors}
              />
              <QuickAccessCard
                icon="chatbubbles-outline"
                title="Threads"
                onPress={() => navigation.navigate('Threads', { slug })}
                colors={colors}
              />
              <QuickAccessCard
                icon="checkmark-circle-outline"
                title="To-dos"
                onPress={() => navigation.navigate('Todos')}
                colors={colors}
              />
              <QuickAccessCard
                icon="folder-outline"
                title="Files"
                subtitle=""
                onPress={() => navigation.navigate('Files', { slug })}
                colors={colors}
              />
            </ScrollView>
          </>
        }
        renderSectionHeader={({ section }) => (
          <SectionHeader
            title={section.title}
            isExpanded={section.isExpanded}
            onToggle={section.onToggle}
            onAdd={section.onAdd}
            colors={colors}
          />
        )}
        renderItem={({ item }: { item: HomeRow }) => renderRow(item)}
        ListFooterComponent={<View style={{ height: 100 }} />}
      />

      {/* FAB */}
      <Pressable
        style={[dynamicStyles.fab, { backgroundColor: FAB_COLOR }]}
        onPress={() => setShowFabMenu(true)}
      >
        <Text style={dynamicStyles.fabIcon}>+</Text>
      </Pressable>

      {/* FAB Menu Modal */}
      <Modal visible={showFabMenu} transparent animationType="fade" onRequestClose={() => setShowFabMenu(false)}>
        <Pressable style={fabMenuStyles.backdrop} onPress={() => setShowFabMenu(false)}>
          <View style={[fabMenuStyles.menu, { backgroundColor: colors.cardBg }]}>
            {/* Add to-do */}
            <Pressable
              style={fabMenuStyles.menuItem}
              onPress={() => {
                setShowFabMenu(false);
                setShowTodo(true);
              }}
            >
              <View style={[fabMenuStyles.iconContainer, { backgroundColor: FAB_COLOR }]}>
                <Ionicons name="checkmark-circle-outline" size={22} color="#fff" />
              </View>
              <View style={fabMenuStyles.textContainer}>
                <Text style={[fabMenuStyles.menuTitle, { color: colors.text }]}>Add to-do</Text>
                <Text style={[fabMenuStyles.menuSubtitle, { color: colors.muted }]}>Create a task</Text>
              </View>
            </Pressable>

            {/* Channel (guests cannot create one) */}
            {!isGuest && (
            <Pressable
              style={fabMenuStyles.menuItem}
              onPress={() => {
                setShowFabMenu(false);
                navigation.navigate('CreateChannel', { slug });
              }}
            >
              <View style={[fabMenuStyles.iconContainer, { backgroundColor: FAB_COLOR }]}>
                <Text style={fabMenuStyles.hashIcon}>#</Text>
              </View>
              <View style={fabMenuStyles.textContainer}>
                <Text style={[fabMenuStyles.menuTitle, { color: colors.text }]}>Channel</Text>
                <Text style={[fabMenuStyles.menuSubtitle, { color: colors.muted }]}>Organize teams and work</Text>
              </View>
            </Pressable>
            )}

            {/* Message Button */}
            <Pressable
              style={[fabMenuStyles.messageButton, { backgroundColor: FAB_COLOR }]}
              onPress={() => {
                setShowFabMenu(false);
                navigation.navigate('NewMessage', { slug });
              }}
            >
              <Ionicons name="create-outline" size={20} color="#fff" />
              <Text style={fabMenuStyles.messageButtonText}>Message</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {/* Long-pressed a conversation in the sidebar */}
      <Modal visible={!!actionsFor} transparent animationType="fade" onRequestClose={() => setActionsFor(null)}>
        <Pressable style={fabMenuStyles.backdrop} onPress={() => setActionsFor(null)}>
          <View style={[fabMenuStyles.menu, { backgroundColor: colors.cardBg }]}>
            <Text style={[fabMenuStyles.menuTitle, { color: colors.text, marginBottom: 6 }]} numberOfLines={1}>
              {actionsFor?.name}
            </Text>

            <Pressable style={fabMenuStyles.menuItem} onPress={() => actionsFor && markConversationUnread(actionsFor.channel)}>
              <Ionicons name="mail-unread-outline" size={22} color={colors.text} />
              <Text style={[fabMenuStyles.menuTitle, { color: colors.text }]}>Mark as unread</Text>
            </Pressable>

            <Pressable style={fabMenuStyles.menuItem} onPress={() => actionsFor && toggleMuteConversation(actionsFor.channel)}>
              <Ionicons name={actionsFor?.channel.muted ? 'notifications-outline' : 'notifications-off-outline'} size={22} color={colors.text} />
              <Text style={[fabMenuStyles.menuTitle, { color: colors.text }]}>
                {actionsFor?.channel.muted ? 'Unmute conversation' : 'Mute conversation'}
              </Text>
            </Pressable>

            <Pressable style={fabMenuStyles.menuItem} onPress={() => actionsFor && toggleStarConversation(actionsFor.channel)}>
              <Ionicons name={actionsFor?.channel.starred ? 'star' : 'star-outline'} size={22} color={colors.text} />
              <Text style={[fabMenuStyles.menuTitle, { color: colors.text }]}>
                {actionsFor?.channel.starred ? 'Unstar conversation' : 'Star conversation'}
              </Text>
            </Pressable>

            <Pressable
              style={fabMenuStyles.menuItem}
              onPress={() => {
                if (!actionsFor) return;
                setSectionPickerFor(actionsFor.channel);
                setActionsFor(null);
              }}
            >
              <Ionicons name="folder-outline" size={22} color={colors.text} />
              <Text style={[fabMenuStyles.menuTitle, { color: colors.text }]}>Move to section</Text>
            </Pressable>

            <Pressable style={fabMenuStyles.menuItem} onPress={() => actionsFor && copyConversationName(actionsFor.name)}>
              <Ionicons name="copy-outline" size={22} color={colors.text} />
              <Text style={[fabMenuStyles.menuTitle, { color: colors.text }]}>Copy name</Text>
            </Pressable>

            <Pressable style={fabMenuStyles.menuItem} onPress={() => actionsFor && copyConversationLink(actionsFor.channel)}>
              <Ionicons name="link-outline" size={22} color={colors.text} />
              <Text style={[fabMenuStyles.menuTitle, { color: colors.text }]}>Copy link</Text>
            </Pressable>

            {actionsFor?.channel.type !== 'dm' && (
              <Pressable
                style={fabMenuStyles.menuItem}
                onPress={() => actionsFor && leaveChannel(actionsFor.channel, actionsFor.name)}
              >
                <Ionicons name="exit-outline" size={22} color={colors.danger} />
                <Text style={[fabMenuStyles.menuTitle, { color: colors.danger }]}>Leave channel</Text>
              </Pressable>
            )}
          </View>
        </Pressable>
      </Modal>

      {/* Which section to move it to */}
      <Modal visible={!!sectionPickerFor} transparent animationType="fade" onRequestClose={() => setSectionPickerFor(null)}>
        <Pressable style={fabMenuStyles.backdrop} onPress={() => setSectionPickerFor(null)}>
          <View style={[fabMenuStyles.menu, { backgroundColor: colors.cardBg }]}>
            <Text style={[fabMenuStyles.menuTitle, { color: colors.text, marginBottom: 6 }]}>Move to section</Text>

            <Pressable
              style={fabMenuStyles.menuItem}
              onPress={() => sectionPickerFor && moveConversationToSection(sectionPickerFor, null)}
            >
              <Ionicons name="home-outline" size={22} color={colors.text} />
              <Text style={[fabMenuStyles.menuTitle, { color: colors.text }]}>Direct messages</Text>
            </Pressable>

            {(data?.extras.sections ?? []).map((section) => (
              <Pressable
                key={section.id}
                style={fabMenuStyles.menuItem}
                onPress={() => sectionPickerFor && moveConversationToSection(sectionPickerFor, section.id)}
              >
                <Ionicons name="folder-outline" size={22} color={colors.text} />
                <Text style={[fabMenuStyles.menuTitle, { color: colors.text }]} numberOfLines={1}>
                  {section.name}
                </Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>

      {!!toast && (
        <View pointerEvents="none" style={[dynamicStyles.toast, { bottom: 24 + insets.bottom }]}>
          <Text style={dynamicStyles.toastText}>{toast}</Text>
        </View>
      )}

      {/* Profile Menu */}
      <ProfileMenu
        visible={showProfileMenu}
        onClose={() => setShowProfileMenu(false)}
        user={data?.members.find((member) => member.id === me?.id) ?? me}
        colors={colors}
        onPreferences={() => navigation.navigate('Preferences')}
        onChanged={load}
      />

      {/* Add to-do */}
      <Modal visible={showTodo} transparent animationType="fade" onRequestClose={() => setShowTodo(false)}>
        <Pressable
          style={[fabMenuStyles.backdrop, { justifyContent: 'flex-start', paddingBottom: 0, paddingTop: 120 }]}
          onPress={() => setShowTodo(false)}
        >
          <Pressable style={[fabMenuStyles.menu, { backgroundColor: colors.cardBg }]} onPress={() => {}}>
            <Text style={[fabMenuStyles.menuTitle, { color: colors.text, marginBottom: 10 }]}>Add to-do</Text>
            <TextInput
              accessibilityLabel="To-do"
              autoFocus
              maxLength={255}
              onChangeText={setTodoTitle}
              onSubmitEditing={addTodo}
              placeholder="What do you need to do?"
              placeholderTextColor={colors.muted}
              returnKeyType="done"
              style={{ color: colors.text, backgroundColor: colors.inputBg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 }}
              value={todoTitle}
            />
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <Pressable onPress={() => setShowTodo(false)} style={{ paddingHorizontal: 14, paddingVertical: 8 }}>
                <Text style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}>Cancel</Text>
              </Pressable>
              <Pressable disabled={!todoTitle.trim() || savingTodo} onPress={addTodo} style={{ paddingHorizontal: 14, paddingVertical: 8 }}>
                <Text style={{ color: todoTitle.trim() ? colors.primary : colors.muted, fontSize: 16, fontWeight: '600' }}>
                  {savingTodo ? 'Adding…' : 'Add'}
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Workspace Switcher Modal */}
      <Modal
        visible={showWorkspaceSwitcher}
        transparent
        animationType="fade"
        onRequestClose={() => setShowWorkspaceSwitcher(false)}
      >
        <Pressable style={workspaceSwitcherStyles.backdrop} onPress={() => setShowWorkspaceSwitcher(false)}>
          <View style={[workspaceSwitcherStyles.menu, { backgroundColor: colors.cardBg }]}>
            <Text style={[workspaceSwitcherStyles.title, { color: colors.text }]}>Workspaces</Text>

            {workspaces.map((workspace) => (
              <Pressable
                key={workspace.id}
                style={[
                  workspaceSwitcherStyles.workspaceRow,
                  workspace.slug === slug && { backgroundColor: colors.soft },
                ]}
                onPress={async () => {
                  setShowWorkspaceSwitcher(false);
                  if (workspace.slug !== slug) {
                    await saveLastWorkspace(workspace.slug);
                    navigation.reset({
                      index: 0,
                      routes: [{ name: 'Home', params: { slug: workspace.slug } }],
                    });
                  }
                }}
              >
                <View style={[workspaceSwitcherStyles.workspaceIcon, { backgroundColor: colors.brand }, styles.iconClip]}>
                  {/* The list from the server may not carry icons; the open workspace's own icon is always known. */}
                  {(workspace as Workspace & { icon_url?: string | null }).icon_url ||
                  (workspace.slug === slug && data?.workspace.icon_url) ? (
                    <WorkspaceIconImage
                      iconUrl={
                        workspace.slug === slug && data?.workspace.icon_url
                          ? data.workspace.icon_url
                          : (workspace as Workspace & { icon_url?: string | null }).icon_url
                      }
                      style={styles.iconFill}
                    />
                  ) : (
                    <Text style={workspaceSwitcherStyles.workspaceIconText}>
                      {workspace.name.charAt(0)}
                    </Text>
                  )}
                </View>
                <Text style={[workspaceSwitcherStyles.workspaceName, { color: colors.text }]}>
                  {workspace.name}
                </Text>
                {workspace.slug === slug && (
                  <Ionicons name="checkmark" size={20} color={colors.primary} />
                )}
              </Pressable>
            ))}

            <View style={[workspaceSwitcherStyles.divider, { backgroundColor: colors.line }]} />

            <Pressable
              style={workspaceSwitcherStyles.addRow}
              onPress={() => {
                setShowWorkspaceSwitcher(false);
                navigation.navigate('Workspaces');
              }}
            >
              <Ionicons name="add-circle-outline" size={22} color={colors.textSecondary} />
              <Text style={[workspaceSwitcherStyles.addText, { color: colors.textSecondary }]}>
                Add a workspace
              </Text>
            </Pressable>

            {parkedAccounts.length > 0 && (
              <>
                <View style={[workspaceSwitcherStyles.divider, { backgroundColor: colors.line }]} />
                <Text style={[workspaceSwitcherStyles.title, workspaceSwitcherStyles.accountsTitle, { color: colors.text }]}>Accounts</Text>
                {parkedAccounts.map((account) => (
                  <Pressable
                    key={account.user.id}
                    disabled={switchingAccount}
                    onLongPress={() => forgetAccount(account)}
                    onPress={() => switchToAccount(account)}
                    style={workspaceSwitcherStyles.workspaceRow}
                  >
                    <View style={[workspaceSwitcherStyles.workspaceIcon, { backgroundColor: colors.brand }]}>
                      <Text style={workspaceSwitcherStyles.workspaceIconText}>{account.user.name.charAt(0)}</Text>
                    </View>
                    <View style={workspaceSwitcherStyles.accountText}>
                      <Text numberOfLines={1} style={[workspaceSwitcherStyles.workspaceName, { color: colors.text }]}>
                        {personName(account.user)}
                      </Text>
                      {!!account.user.email && (
                        <Text numberOfLines={1} style={[workspaceSwitcherStyles.accountEmail, { color: colors.textSecondary }]}>
                          {account.user.email}
                        </Text>
                      )}
                    </View>
                  </Pressable>
                ))}
              </>
            )}

            <Pressable style={workspaceSwitcherStyles.addRow} onPress={addAnotherAccount}>
              <Ionicons name="person-add-outline" size={22} color={colors.textSecondary} />
              <Text style={[workspaceSwitcherStyles.addText, { color: colors.textSecondary }]}>
                Add another account
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  // A workspace icon picture fills its tile and is cut to the tile's rounded corners.
  iconClip: { overflow: 'hidden' },
  iconFill: { height: '100%', width: '100%' },
  quickCard: {
    width: 108,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginRight: 8,
  },
  quickCardIcon: {
    marginBottom: 5,
  },
  quickCardTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  quickCardSubtitle: {
    fontSize: 11,
    marginTop: 1,
  },
});

const sectionStyles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  hashIcon: {
    fontSize: 16,
    fontWeight: '700',
    marginRight: 8,
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  arrow: {
    fontSize: 14,
    marginLeft: 4,
  },
  headerRight: {
    flexDirection: 'row',
    gap: 4,
  },
  headerBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBtnText: {
    fontSize: 18,
  },
});

const fabMenuStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
    paddingBottom: 100,
  },
  menu: {
    marginHorizontal: 20,
    borderRadius: 16,
    padding: 16,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    gap: 14,
  },
  iconContainer: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hashIcon: {
    color: '#fff',
    fontSize: 20,
    fontWeight: '700',
  },
  textContainer: {
    flex: 1,
  },
  menuTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  menuSubtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  messageButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 12,
    marginTop: 12,
  },
  messageButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
});

const workspaceSwitcherStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-start',
    paddingTop: 80,
  },
  menu: {
    marginHorizontal: 20,
    borderRadius: 16,
    padding: 16,
    maxHeight: '70%',
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 16,
  },
  workspaceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 8,
    gap: 12,
  },
  workspaceIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  workspaceIconText: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
  },
  workspaceName: {
    flex: 1,
    fontSize: 16,
    fontWeight: '600',
  },
  divider: {
    height: 1,
    marginVertical: 12,
  },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 8,
  },
  addText: {
    fontSize: 16,
  },
  accountText: {
    flex: 1,
    minWidth: 0,
  },
  accountEmail: {
    fontSize: 13,
    marginTop: 1,
  },
  accountsTitle: {
    marginBottom: 8,
  },
});

const menuStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-start',
    paddingTop: 100,
  },
  menu: {
    marginHorizontal: 20,
    borderRadius: 12,
    padding: 16,
  },
  userSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
  },
  userInfo: {
    flex: 1,
  },
  userName: {
    fontSize: 18,
    fontWeight: '700',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  statusText: {
    fontSize: 14,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 12,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    gap: 12,
  },
  menuIcon: {
    width: 28,
  },
  menuText: {
    fontSize: 16,
    flex: 1,
  },
  menuArrow: {
  },
});

const createDynamicStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.dark,
    },
    toast: { alignItems: 'center', left: 16, position: 'absolute', right: 16 },
    toastText: {
      alignSelf: 'center',
      backgroundColor: colors.text,
      borderRadius: 20,
      color: colors.dark,
      fontSize: 14,
      overflow: 'hidden',
      paddingHorizontal: 16,
      paddingVertical: 10,
      textAlign: 'center',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    headerLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
    },
    workspaceIcon: {
      width: 36,
      height: 36,
      borderRadius: 10,
      backgroundColor: colors.brand,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 10,
    },
    workspaceIconText: {
      color: '#fff',
      fontSize: 18,
      fontWeight: '700',
    },
    workspaceName: {
      color: colors.textBright,
      fontSize: 18,
      fontWeight: '700',
      maxWidth: 150,
    },
    dropdownArrow: {
      marginLeft: 6,
    },
    headerRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    headerIcon: {
      position: 'relative',
    },
    headerIconText: {
      fontSize: 22,
    },
    statusIndicator: {
      position: 'absolute',
      bottom: -2,
      right: -2,
      width: 12,
      height: 12,
      borderRadius: 6,
      borderWidth: 2,
      borderColor: colors.sidebar,
    },
    content: {
      flex: 1,
    },
    error: {
      color: colors.danger,
      padding: 16,
    },
    quickCardsContainer: {
      marginVertical: 10,
    },
    quickCardsContent: {
      paddingHorizontal: 16,
    },
    channelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 10,
      gap: 10,
    },
    channelIcon: {
      fontSize: 16,
      width: 24,
      textAlign: 'center',
      color: colors.muted,
    },
    channelName: {
      flex: 1,
      fontSize: 16,
      color: colors.text,
    },
    channelNameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      flexShrink: 1,
    },
    channelNameShrink: {
      flex: undefined,
      flexShrink: 1,
    },
    channelRowSpacer: {
      flex: 1,
    },
    unreadText: {
      color: colors.text,
      fontWeight: '700',
    },
    mutedText: {
      opacity: 0.5,
    },
    unreadBadge: {
      backgroundColor: colors.danger,
      borderRadius: 10,
      paddingHorizontal: 7,
      paddingVertical: 2,
    },
    unreadBadgeText: {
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
      paddingHorizontal: 7,
      paddingVertical: 2,
    },
    liveHuddleBadgeText: {
      color: '#fff',
      fontSize: 12,
      fontWeight: '700',
    },
    addChannelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 10,
      gap: 10,
    },
    addIcon: {
      fontSize: 18,
      width: 24,
      textAlign: 'center',
      color: colors.muted,
    },
    addText: {
      fontSize: 16,
      color: colors.muted,
    },
    fab: {
      position: 'absolute',
      bottom: 20,
      right: 20,
      width: 56,
      height: 56,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      elevation: 4,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 4,
    },
    fabIcon: {
      color: '#fff',
      fontSize: 28,
      fontWeight: '300',
    },
  });
