import { useHeaderHeight } from '@react-navigation/elements';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { errorCodes, isErrorWithCode, pick as pickDocument } from '@react-native-documents/picker';
import Clipboard from '@react-native-clipboard/clipboard';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import { afterModalClose } from '../afterModalClose';
import { cancelClip, startClip, stopClip } from '../audioClips';
import { stopClipPlayback } from '../audioPlayback';
import { AudioClipChip, AudioMessageCard, RecordingPill, VideoClipTile, VideoMessageCard } from '../ClipViews';
import Ionicons, { IoniconsIconName } from '../Ionicons';
import { useDisplay, withTone } from '../displaySettings';
import { openAttachment } from '../files';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  FlatList,
  Image,
  ImageStyle,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { setActiveChat } from '../activeChat';
import { getSnapshot as getActiveHuddlesSnapshot, subscribe as subscribeActiveHuddles } from '../activeHuddles';
import BuzzNote from '../BuzzNote';
import { CheckinAlertCard, LeaveCard, LeaveChangeCard, LogChangeCard, NoticeCard, TaskRequestCard } from '../activity/PingTeamCards';
import { CARD_EVENTS } from '../activity/cardTypes';
import ActivityTheme from '../activity/ActivityTheme';
import BuzzSend from '../BuzzSend';
import { api, Attachment, fileSource, getSession, Message, personName, User } from '../api';
import { confirmAlert } from '../confirm';
import { RootStack } from '../navigation';
import { listenStream, whisperStream } from '../realtime';
import EmojiPicker from '../EmojiPicker';
import { AuthImage, Avatar, RichText, time, useKeyboardHeight, useTheme } from '../ui';
import { ThemeColors } from '../theme';
import { matchCommands } from '../slashCommands';
import { searchShortcodes } from '../emojiShortcodes';
import { deviceTimezone, localTimeFor, timezonesDiffer } from '../timezone';
import { getChannelMeta, getExtras, getMembers, listChannels, mentionNames } from '../workspaceData';
import { getCachedMessages, markLoaded, setCachedMessages, wasLoaded } from '../messageCache';
import StartHuddleConfirm from '../StartHuddleConfirm';

const personNameById = (id: number) => {
  const member = getMembers().find((candidate) => candidate.id === id);

  return member ? personName(member) : undefined;
};

const EMOJIS = ['👍', '❤️', '😂', '🎉', '😮', '😢', '👀', '✅', '🙏', '🔥'];
const DRAFT_DELAY_MS = 800;
// How often we tell everyone else we're typing, and how long one of their "typing" whispers stays
// shown before it's assumed stale (e.g. they closed the app without a last whisper saying they stopped).
const TYPING_THROTTLE_MS = 2500;
const TYPING_TIMEOUT_MS = 3500;

const tomorrowMorning = () => {
  const at = new Date();
  at.setDate(at.getDate() + 1);
  at.setHours(9, 0, 0, 0);
  return at;
};

/** "today at 8:30 PM", "tomorrow at 9:00 AM", or "Mon, Nov 30 at 9:00 AM". */
const whenText = (at: Date) => {
  const days = Math.round((startOfDay(at).getTime() - startOfDay(new Date()).getTime()) / 86400000);
  const clock = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  if (days === 0) return `today at ${clock}`;
  if (days === 1) return `tomorrow at ${clock}`;

  return `${at.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} at ${clock}`;
};

/** The coming Monday at 9:00 (a week from now when today is Monday). */
const nextMonday = () => {
  const at = new Date();
  at.setDate(at.getDate() + (((8 - at.getDay()) % 7) || 7));
  at.setHours(9, 0, 0, 0);

  return at;
};

const SCHEDULES: [string, () => Date][] = [
  ['In 1 hour', () => new Date(Date.now() + 3600000)],
  ['In 3 hours', () => new Date(Date.now() + 10800000)],
  ['Tomorrow at 9:00 AM', tomorrowMorning],
  ['Next Monday at 9:00 AM', nextMonday],
];

const REMINDERS: [string, () => Date][] = [
  ['In 30 minutes', () => new Date(Date.now() + 1800000)],
  ['In 1 hour', () => new Date(Date.now() + 3600000)],
  ['In 3 hours', () => new Date(Date.now() + 10800000)],
  ['Tomorrow at 9:00 AM', tomorrowMorning],
  ['Monday at 9:00 AM', nextMonday],
];

/** Today and the next seven days, for the custom schedule dialog. */
const upcomingDays = () =>
  Array.from({ length: 8 }, (_, index) => {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() + index);

    return day;
  });

const dayChipLabel = (day: Date, index: number) =>
  index === 0 ? 'Today' : index === 1 ? 'Tomorrow' : day.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

/** Half-hour slots of one day that are still in the future. */
const slotsFor = (day: Date) => {
  const slots: Date[] = [];

  for (let minutes = 0; minutes < 24 * 60; minutes += 30) {
    const slot = new Date(day);
    slot.setHours(0, minutes, 0, 0);

    if (slot.getTime() > Date.now() + 60000) slots.push(slot);
  }

  return slots;
};


/** Chat folds a run of messages from one person into a single block. */
const GROUP_WINDOW_MS = 5 * 60 * 1000;

const HEADINGS: [number, string][] = [
  [0, 'Paragraph'],
  [1, 'Big heading'],
  [2, 'Medium heading'],
  [3, 'Small heading'],
];

/** A message that is only a Tenor GIF link (the server accepts media.tenor.com addresses only). */
const TENOR_GIF = /^\s*https:\/\/media\.tenor\.com\/\S+\.gif\s*$/i;

const FILE_ICONS: Record<string, IoniconsIconName> = {
  video: 'videocam-outline',
  audio: 'musical-notes-outline',
  pdf: 'document-text-outline',
  file: 'document-outline',
};

/** "19m", "1h 5m"; under a minute reads as "less than a minute". */
const durationText = (seconds: number) => {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  if (hours > 0) return `${hours}h ${minutes}m`;

  return minutes > 0 ? `${minutes}m` : 'less than a minute';
};
const AVATAR_SIZE = 36;
const AVATAR_GAP = 10;

const startOfDay = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate());

/** The day written by `dayKey`, as a date again. */
const parseKey = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);

  return new Date(y, m - 1, d);
};

/** "2026-11-30": the phone's own calendar day of a moment (sorts as text, oldest first). */
const dayKey = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;

/** "Today" / "Yesterday" / "Monday, March 3" for the divider between days. */
const dayLabel = (value: Date) => {
  const days = Math.round((startOfDay(new Date()).getTime() - startOfDay(value).getTime()) / 86400000);

  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';

  return value.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
};

interface ChannelInfo {
  type: 'public' | 'private' | 'dm';
  dmUser?: { id: number; name: string; avatar_url?: string | null; status_emoji?: string | null };
  createdByName?: string | null;
  createdAt?: string | null;
  description?: string | null;
}

type Row =
  | { kind: 'day'; key: string; label: string; at: Date }
  | { kind: 'replies'; key: string; count: number }
  | { kind: 'message'; key: string; message: Message; grouped: boolean }
  | { kind: 'unread'; key: string }
  | { kind: 'conversation_start'; key: string; channelInfo: ChannelInfo; title: string };

/** Turns the flat message list into day dividers plus messages that know whether they continue a block. */
function buildRows(
  messages: Message[],
  firstUnreadId?: number | null,
  channelInfo?: ChannelInfo | null,
  title?: string,
  hasMore?: boolean,
  thread = false,
): Row[] {
  const rows: Row[] = [];
  let day = '';
  let previous: Message | null = null;
  let unreadInserted = false;

  // Add conversation start at the beginning if no more messages to load
  if (channelInfo && title && !hasMore) {
    rows.push({ kind: 'conversation_start', key: 'conversation-start', channelInfo, title });
  }

  for (const message of messages) {
    // Insert unread divider before the first unread message
    if (firstUnreadId && message.id === firstUnreadId && !unreadInserted) {
      rows.push({ kind: 'unread', key: 'unread-divider' });
      unreadInserted = true;
      previous = null; // Reset grouping after unread divider
    }

    const at = new Date(message.created_at);
    const key = at.toDateString();

    // A thread has no day chips; the divider after its first message says how many replies there are.
    if (!thread && key !== day) {
      rows.push({ kind: 'day', key: `day-${key}`, label: dayLabel(at), at });
      day = key;
      previous = null; // a new day always opens a fresh block
    }

    const grouped =
      previous !== null &&
      previous.user.id === message.user.id &&
      previous.is_bot === message.is_bot &&
      !previous.removed &&
      !message.removed &&
      at.getTime() - new Date(previous.created_at).getTime() < GROUP_WINDOW_MS;

    rows.push({ kind: 'message', key: `message-${message.id}`, message, grouped });
    previous = message;

    if (thread && rows.filter((row) => row.kind === 'message').length === 1 && messages.length > 1) {
      rows.push({ kind: 'replies', key: 'replies-divider', count: messages.length - 1 });
    }
  }

  return rows;
}

interface Upload {
  uri: string;
  name: string;
  type: string;
  /** For recorded clips: how long it is, and its waveform (shown on the clip in the composer). */
  seconds?: number;
  levels?: number[];
}

export default function ChatScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'Chat'>) {
  const { slug, channelId, title, parentId, channelType, dmUser } = route.params;
  const me = getSession()?.user;
  const { colors } = useTheme();
  const display = useDisplay();

  // Tell the notification code which conversation is on screen, so a push for it is not shown on top of it.
  useEffect(() => {
    const show = () => setActiveChat(channelId, parentId ?? null);

    show();
    const offFocus = navigation.addListener('focus', show);
    const offBlur = navigation.addListener('blur', () => setActiveChat(null));

    return () => {
      offFocus();
      offBlur();
      setActiveChat(null);
    };
  }, [navigation, channelId, parentId]);
  // "Compact" message display: small avatars and tighter lines.
  const avatarSize = display.density === 'compact' ? 22 : AVATAR_SIZE;
  // With edge-to-edge the app draws behind the system navigation bar (three-button phones), so the composer
  // and the bottom sheets keep clear of it. While the keyboard is open it already sits above that bar.
  const bottomInset = useSafeAreaInsets().bottom;
  const keyboardHeight = useKeyboardHeight();
  const styles = useMemo(
    () => createStyles(colors, avatarSize, display.density === 'compact', bottomInset),
    [colors, avatarSize, display.density, bottomInset],
  );
  const headerHeight = useHeaderHeight();
  const [keyboardUp, setKeyboardUp] = useState(false);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardUp(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardUp(false));

    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const base = `/w/${slug}/c/${channelId}/messages`;

  const listRef = useRef<FlatList<Row>>(null);
  const [messages, setMessages] = useState<Message[]>(() => getCachedMessages(slug, channelId, parentId)?.messages ?? []);
  const [hasMore, setHasMore] = useState(() => getCachedMessages(slug, channelId, parentId)?.hasMore ?? false);
  const [firstUnreadId, setFirstUnreadId] = useState<number | null>(null);
  const [confirmingHuddle, setConfirmingHuddle] = useState(false);
  const activeHuddles = useSyncExternalStore(subscribeActiveHuddles, getActiveHuddlesSnapshot);
  // A loaded message is more precise (it has who's actually in it right now); fall back to the global
  // tracker (fed by huddle.started/huddle.ended) for someone who hasn't loaded this chat's messages yet.
  const liveHuddleCount = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].huddle?.active) return messages[i].huddle!.active_ids.length;
    }

    return activeHuddles.get(channelId) ?? null;
  }, [messages, activeHuddles, channelId]);
  const [channelInfo, setChannelInfo] = useState<ChannelInfo | null>(
    channelType ? { type: channelType, dmUser } : null
  );
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<Upload[]>([]);
  const [selected, setSelected] = useState<Message | null>(null);
  const [profileUser, setProfileUser] = useState<User | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showFormat, setShowFormat] = useState(false);
  const [cursor, setCursor] = useState({ start: 0, end: 0 });
  const [forcedCaret, setForcedCaret] = useState<{ start: number; end: number } | undefined>();
  const [emojiFor, setEmojiFor] = useState<'text' | Message | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [focused, setFocused] = useState(false);
  const [attaching, setAttaching] = useState(false);
  // Voice clip being recorded (seconds so far), or null when not recording.
  const [clipSeconds, setClipSeconds] = useState<number | null>(null);
  const [clipLevels, setClipLevels] = useState<number[]>([]);

  // Leaving the conversation silences any clip still playing.
  useEffect(
    () => () => {
      stopClipPlayback();
    },
    [],
  );
  const [alsoSend, setAlsoSend] = useState(false);
  const [pinnedCount, setPinnedCount] = useState(0);
  const [channelMenuOpen, setChannelMenuOpen] = useState(false);
  const [channelMemberCount, setChannelMemberCount] = useState<number | null>(null);
  const [showHeading, setShowHeading] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkText, setLinkText] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [pollOpen, setPollOpen] = useState(false);
  // Buzz: an urgent full-screen alert to the people in this direct or group message.
  const [buzzOpen, setBuzzOpen] = useState(false);
  const buzzIds = getChannelMeta(channelId)?.dmUserIds ?? (dmUser ? [dmUser.id] : []);
  const isGuest = getMembers().find((member) => member.id === me?.id)?.role === 'guest';
  // Ping Team (and any other app) is read-only.
  const isApp = !!getChannelMeta(channelId)?.app;
  const canBuzz = !parentId && channelInfo?.type === 'dm' && buzzIds.length > 0 && !isGuest;
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [pollMultiple, setPollMultiple] = useState(false);
  const [gifsOn, setGifsOn] = useState(false);
  const [gifOpen, setGifOpen] = useState(false);
  const [gifTerm, setGifTerm] = useState('');
  const [gifs, setGifs] = useState<{ id: string; title: string; preview: string; url: string }[]>([]);
  const [gifError, setGifError] = useState<string | null>(null);
  const [remindFor, setRemindFor] = useState<Message | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Message | null>(null);
  const [customWhen, setCustomWhen] = useState(false);
  const [pickDay, setPickDay] = useState(0);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [typers, setTypers] = useState<{ id: number; name: string }[]>([]);
  const typingTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const lastTypingSent = useRef(0);
  const savedDraft = useRef('');
  const submitting = useRef(false);

  useEffect(() => () => {
    if (blurTimer.current) clearTimeout(blurTimer.current);
  }, []);

  // After changing the text in code, the caret has to be moved by hand too.
  const change = (next: string, position: number) => {
    const caret = { start: position, end: position };
    setBody(next);
    setCursor(caret);
    setForcedCaret(caret);
  };

  const wrap = (mark: string) => {
    const { start, end } = cursor;
    const next = body.slice(0, start) + mark + body.slice(start, end) + mark + body.slice(end);
    change(next, start === end ? start + mark.length : end + mark.length * 2);
  };

  const prefixLine = (prefix: string) => {
    const lineStart = body.lastIndexOf('\n', Math.max(cursor.start - 1, 0)) + 1;
    change(body.slice(0, lineStart) + prefix + body.slice(lineStart), cursor.end + prefix.length);
  };

  /** A heading is a line that starts with "# ", "## " or "### "; level 0 turns it back into a paragraph. */
  const applyHeading = (level: number) => {
    const lineStart = body.lastIndexOf('\n', Math.max(cursor.start - 1, 0)) + 1;
    const lineEnd = body.indexOf('\n', lineStart) === -1 ? body.length : body.indexOf('\n', lineStart);
    const clean = body.slice(lineStart, lineEnd).replace(/^#{1,3} /, '');
    const next = (level ? `${'#'.repeat(level)} ` : '') + clean;

    change(body.slice(0, lineStart) + next + body.slice(lineEnd), lineStart + next.length);
    setShowHeading(false);
  };

  const insertLink = () => {
    const url = linkUrl.trim();
    // The message has to show up in the dialog itself: the chat's own error line sits behind it.
    if (!/^https?:\/\/\S+/i.test(url)) {
      setLinkError('Enter a web address that starts with http:// or https://');
      return;
    }

    // "<", ">" and "|" are the link markup itself; inside the label they would cut the link short.
    const label = linkText.replace(/[<>|]/g, ' ').replace(/\s+/g, ' ').trim();
    const piece = label ? `<${url}|${label}>` : url;
    change(body.slice(0, cursor.start) + piece + body.slice(cursor.end), cursor.start + piece.length);
    setLinkError(null);
    setLinkOpen(false);
  };

  const insert = (text: string) => {
    const { start, end } = cursor;
    change(body.slice(0, start) + text + body.slice(end), start + text.length);
  };

  const mentionQuery = body.slice(0, cursor.end).match(/(?:^|\s)@([^\s@]*)$/)?.[1];
  // Who is in this conversation, so a mention can say "Not in channel" (channels only; a DM is always its people).
  const [memberIds, setMemberIds] = useState<number[] | null>(null);
  const hintFor = (name: string) => {
    if (name === 'channel') return 'Notify everyone in this conversation';
    if (name === 'here') return 'Notify everyone online';

    const person = getMembers().find((member) => member.name === name);

    return person && memberIds && !memberIds.includes(person.id) ? 'Not in channel' : '';
  };
  const suggestions =
    mentionQuery === undefined
      ? []
      : mentionNames(me?.id)
          .filter((name) => name.toLowerCase().includes(mentionQuery.toLowerCase()))
          .slice(0, 8)
          .map((name) => ({ name, hint: hintFor(name) }));

  // ":smi" offers emoji; "#gen" offers channels. Enter or a tap fills it in.
  const emojiQuery = body.slice(0, cursor.end).match(/(?:^|\s):([a-z0-9_+-]{2,})$/i)?.[1];
  const emojiOptions =
    emojiQuery === undefined
      ? []
      : [
          ...getExtras()
            .emojis.filter((emoji) => emoji.name.startsWith(emojiQuery.toLowerCase()))
            .slice(0, 3)
            .map((emoji) => ({ name: emoji.name, char: `:${emoji.name}:` })),
          ...searchShortcodes(emojiQuery, 8),
        ].slice(0, 8);
  const channelQuery = body.slice(0, cursor.end).match(/(?:^|\s)#([a-z0-9_-]*)$/i)?.[1];
  const channelOptions =
    channelQuery === undefined
      ? []
      : listChannels()
          .filter((channel) => channel.name.toLowerCase().includes(channelQuery.toLowerCase()))
          .slice(0, 8);

  const slashOptions = editing || parentId || files.length > 0 ? [] : matchCommands(body);

  const pickMention = (name: string) => {
    const start = cursor.end - (mentionQuery?.length ?? 0) - 1;
    const mention = `@${name} `;
    change(body.slice(0, start) + mention + body.slice(cursor.end), start + mention.length);
  };

  const pickEmoji = (char: string) => {
    const start = cursor.end - (emojiQuery?.length ?? 0) - 1;
    change(body.slice(0, start) + char + body.slice(cursor.end), start + char.length);
  };

  const pickChannel = (name: string) => {
    const start = cursor.end - (channelQuery?.length ?? 0) - 1;
    const text = `#${name} `;
    change(body.slice(0, start) + text + body.slice(cursor.end), start + text.length);
  };

  // Drafts belong to the channel; thread replies and edits are not saved.
  useEffect(() => {
    if (parentId) return;

    api<{ channel_id: number; body: string }[]>(`/w/${slug}/drafts`, 'GET', undefined, true)
      .then((drafts) => {
        const draft = drafts.find((item) => item.channel_id === channelId);
        if (draft) {
          savedDraft.current = draft.body;
          setBody((current) => current || draft.body);
        }
      })
      .catch(() => {});
  }, [channelId, parentId, slug]);

  useEffect(() => {
    if (parentId || editing) return;

    const timer = setTimeout(() => {
      if (submitting.current || body.trim() === savedDraft.current.trim()) return;
      savedDraft.current = body;
      api(`/w/${slug}/c/${channelId}/draft`, 'PUT', { body }).catch(() => {});
    }, DRAFT_DELAY_MS);

    return () => clearTimeout(timer);
  }, [body, channelId, editing, parentId, slug]);

  // Messages waiting to go out in this conversation, for the banner above the composer.
  const [scheduledHere, setScheduledHere] = useState<{ id: number; send_at: string }[]>([]);

  const loadScheduled = useCallback(() => {
    if (parentId) return;

    api<{ id: number; channel_id: number; send_at: string; failed: boolean }[]>(`/w/${slug}/scheduled`, 'GET', undefined, true)
      .then((items) => setScheduledHere(items.filter((item) => item.channel_id === channelId && !item.failed)))
      .catch(() => {});
  }, [slug, channelId, parentId]);

  useEffect(() => {
    loadScheduled();
  }, [loadScheduled]);

  // The other person's clock, shown in a DM only when it is not the same as mine.
  const [, setClockTick] = useState(0);
  const partner = channelInfo?.dmUser ? getMembers().find((member) => member.id === channelInfo.dmUser?.id) : undefined;
  const theirTime = partner && timezonesDiffer(deviceTimezone(), partner.timezone) ? localTimeFor(partner.timezone) : null;

  useEffect(() => {
    if (!partner?.timezone) return;

    const timer = setInterval(() => setClockTick((value) => value + 1), 30000);

    return () => clearInterval(timer);
  }, [partner?.timezone]);

  const schedule = async (at: Date) => {
    setScheduling(false);
    submitting.current = true;
    try {
      await api(`/w/${slug}/c/${channelId}/schedule`, 'POST', { body: body.trim(), send_at: at.toISOString() });
      savedDraft.current = '';
      setBody('');
      setNotice(`Scheduled for ${at.toLocaleString()}.`);
      loadScheduled();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      submitting.current = false;
    }
  };

  const openChannelMenu = () => {
    setChannelMenuOpen(true);
    if (channelMemberCount === null) {
      api<{ member_ids: number[] }>(`/w/${slug}/c/${channelId}`)
        .then((info) => setChannelMemberCount(info.member_ids.length))
        .catch(() => {});
    }
  };

  useLayoutEffect(() => {
    navigation.setOptions({
      title: parentId ? 'Thread' : title,
      headerTitle: parentId
        ? undefined
        : () => (
            <Pressable accessibilityRole="button" onPress={openChannelMenu} style={styles.headerTitleButton}>
              <Text numberOfLines={1} style={styles.headerTitleText}>
                {title}
              </Text>
              <Ionicons color={colors.text} name="chevron-down" size={16} />
            </Pressable>
          ),
      headerRight: parentId
        ? undefined
        : () => (
            <View style={styles.headerLinks}>
              {pinnedCount > 0 && (
                <Pressable
                  accessibilityLabel={`${pinnedCount} pinned`}
                  accessibilityRole="button"
                  onPress={() => navigation.navigate('Pins', { slug, channelId, title })}
                >
                  <Ionicons name="pin-outline" size={22} color={colors.text} />
                </Pressable>
              )}
              {canBuzz && (
                <Pressable accessibilityLabel="Buzz" accessibilityRole="button" onPress={() => setBuzzOpen(true)}>
                  <Ionicons name="flash" size={22} color="#F5B800" />
                </Pressable>
              )}
              {liveHuddleCount !== null ? (
                <Pressable
                  accessibilityLabel={`Huddle happening, ${liveHuddleCount} in it. Tap to join`}
                  accessibilityRole="button"
                  onPress={() => navigation.navigate('Huddle', { slug, channelId, title })}
                  style={styles.liveHuddleBadge}
                >
                  <Ionicons name="headset" size={16} color="#ffffff" />
                  <Text style={styles.liveHuddleBadgeText}>{liveHuddleCount}</Text>
                </Pressable>
              ) : (
                <Pressable
                  accessibilityLabel="Huddle"
                  accessibilityRole="button"
                  onPress={() => setConfirmingHuddle(true)}
                >
                  <Ionicons name="headset-outline" size={22} color={colors.text} />
                </Pressable>
              )}
              <Pressable
                accessibilityLabel="Details"
                accessibilityRole="button"
                onPress={() => navigation.navigate('ChannelInfo', { slug, channelId, title })}
              >
                <Ionicons name="information-circle-outline" size={23} color={colors.text} />
              </Pressable>
            </View>
          ),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigation, title, parentId, slug, channelId, styles, colors, pinnedCount, canBuzz, channelMemberCount, liveHuddleCount]);

  const load = useCallback(async () => {
    // Saved messages are already on screen (or this chat was fetched before and is empty), so bring it up to
    // date without the loading bar.
    const quiet = !!getCachedMessages(slug, channelId, parentId) || wasLoaded(slug, channelId, parentId);

    try {
      if (parentId) {
        const data = await api<{ parent: Message; replies: Message[] }>(`${base}/${parentId}/thread`, 'GET', undefined, quiet);
        setMessages([data.parent, ...data.replies]);
      } else {
        const data = await api<{
          messages: Message[];
          hasMore: boolean;
          first_unread_id?: number | null;
          channel_type?: 'public' | 'private' | 'dm';
          dm_user?: { id: number; name: string; avatar_url?: string | null; status_emoji?: string | null };
        }>(base, 'GET', undefined, quiet);
        setMessages(data.messages);
        setHasMore(data.hasMore);

        // Store first unread message ID for scrolling
        if (data.first_unread_id) {
          setFirstUnreadId(data.first_unread_id);
        }

        // Set channel info if available from API
        if (data.channel_type && !channelInfo) {
          setChannelInfo({ type: data.channel_type, dmUser: data.dm_user });

          // Empty channel: fetch who created it and when, and its description, for the intro card.
          if (data.channel_type !== 'dm' && data.messages.length === 0 && !data.hasMore) {
            api<{ created_by_name?: string | null; created_at?: string | null; description?: string | null }>(
              `/w/${slug}/c/${channelId}`
            )
              .then((info) =>
                setChannelInfo((current) =>
                  current
                    ? { ...current, createdByName: info.created_by_name, createdAt: info.created_at, description: info.description }
                    : current
                )
              )
              .catch(() => {});
          }
        }

        api(`/w/${slug}/c/${channelId}/read`, 'POST', undefined, true).catch(() => {});
      }

      markLoaded(slug, channelId, parentId);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [base, channelId, channelInfo, parentId, slug]);

  // Shows whatever was cached for this conversation at once, if this screen is reused for a different
  // one without unmounting (load() below still runs and brings it current either way).
  useEffect(() => {
    const cached = getCachedMessages(slug, channelId, parentId);
    setMessages(cached?.messages ?? []);
    setHasMore(cached?.hasMore ?? false);
  }, [slug, channelId, parentId]);

  useEffect(() => {
    load();
  }, [load]);

  // Keeps the cache current for next time, whatever changed the list just now (the initial load, a
  // realtime message, pagination, an edit, a reaction...) -- no need to touch each of those separately.
  useEffect(() => {
    setCachedMessages(slug, channelId, parentId, messages, hasMore);
  }, [slug, channelId, parentId, messages, hasMore]);

  // Scroll to first unread message after messages load
  useEffect(() => {
    if (!firstUnreadId || messages.length === 0 || parentId) return;

    // An app's conversation (Ping Team: leave, late coming, tasks...) opens on the newest cards; the older ones load as you scroll up.
    if (getChannelMeta(channelId)?.app) {
      setFirstUnreadId(null);

      return;
    }

    // Find the index of the unread divider in the reversed rows
    const rowsForScroll = buildRows(messagesRef.current, firstUnreadId).reverse();
    const unreadIndex = rowsForScroll.findIndex((row) => row.kind === 'unread');

    if (unreadIndex !== -1 && listRef.current) {
      // Small delay to ensure FlatList is ready
      setTimeout(() => {
        listRef.current?.scrollToIndex({
          index: unreadIndex,
          animated: true,
          viewPosition: 0.5, // Center the unread divider in view
        });
        // Clear firstUnreadId after scrolling to remove the divider
        setTimeout(() => {
          setFirstUnreadId(null);
        }, 2000); // Keep divider visible for 2 seconds after scroll
      }, 300);
    }
  }, [firstUnreadId, messages.length, parentId, channelId]); // Use messages.length to avoid re-triggering on message updates

  const add = useCallback(
    (message: Message) =>
      setMessages((current) => (current.some((m) => m.id === message.id) ? current : [...current, message])),
    [],
  );

  // The channel list also holds replies that were "also sent to the channel"; a thread holds only its own replies.
  const belongsHere = useCallback(
    (message: Message) =>
      parentId ? message.parent_id === parentId : message.parent_id === null || !!message.also_in_channel,
    [parentId],
  );

  useEffect(() => {
    const timers = typingTimers.current;
    const stops = [
      listenStream<Message>(channelId, 'message.sent', (message) => {
        if (belongsHere(message)) {
          add(message);
          if (!parentId && message.user.id !== me?.id) api(`/w/${slug}/c/${channelId}/read`, 'POST').catch(() => {});
        }

        // A reply, wherever it shows, changes the count (and the avatars) on its thread's first message.
        if (message.parent_id !== null) {
          setMessages((current) =>
            current.map((m) =>
              m.id === message.parent_id
                ? {
                    ...m,
                    reply_count: message.parent_reply_count ?? m.reply_count,
                    // The newest replier goes first, and nobody shows twice.
                    reply_user_ids: [message.user.id, ...(m.reply_user_ids ?? []).filter((id) => id !== message.user.id)].slice(0, 5),
                  }
                : m,
            ),
          );
        }
      }),
      listenStream<Message>(channelId, 'message.updated', (message) => {
        // Someone pinned or un-pinned: the pin button and its count follow.
        if (!parentId && messagesRef.current.find((m) => m.id === message.id)?.pinned !== message.pinned) loadDetailsRef.current();

        setMessages((current) => current.map((m) => (m.id === message.id ? message : m)));
      }),
      listenStream<{ id: number }>(channelId, 'message.deleted', ({ id }) =>
        setMessages((current) => current.filter((m) => m.id !== id)),
      ),
      listenStream<{ id: number; reactions: Message['reactions'] }>(channelId, 'reaction.updated', ({ id, reactions }) =>
        setMessages((current) => current.map((m) => (m.id === id ? { ...m, reactions } : m))),
      ),
      listenStream<{ id: number; name: string }>(channelId, 'client-typing', (user) => {
        console.log('[TypingDebug] received client-typing', user, 'me=', me?.id);
        if (user.id === me?.id) return;

        clearTimeout(typingTimers.current.get(user.id));
        typingTimers.current.set(
          user.id,
          setTimeout(() => {
            typingTimers.current.delete(user.id);
            setTypers((current) => current.filter((t) => t.id !== user.id));
          }, TYPING_TIMEOUT_MS),
        );
        setTypers((current) => (current.some((t) => t.id === user.id) ? current : [...current, user]));
      }),
    ];

    return () => {
      stops.forEach((stop) => stop());
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, [add, belongsHere, channelId, me?.id, parentId, slug]);

  // An app's conversation (Ping Team) shows today first; earlier days are added one day at a time ("Show earlier", or scrolling up).
  const [dayFloor, setDayFloor] = useState(() => dayKey(new Date()));
  const appDays = isApp && !parentId;
  const shown = useMemo(() => (appDays ? messages.filter((message) => dayKey(new Date(message.created_at)) >= dayFloor) : messages), [appDays, messages, dayFloor]);
  // The newest day before the one shown that is already loaded (null: nothing earlier is loaded yet).
  const earlierDay = useMemo(() => {
    if (!appDays) return null;

    const before = messages.map((message) => dayKey(new Date(message.created_at))).filter((day) => day < dayFloor);

    return before.length ? before.reduce((a, b) => (a > b ? a : b)) : null;
  }, [appDays, messages, dayFloor]);
  const userScrolled = useRef(false);

  // "Jump to…": load older pages until the day is in the list, then scroll to its first message and flash it.
  const [dayMenu, setDayMenu] = useState(false);
  const [datePrompt, setDatePrompt] = useState(false);
  const [dateText, setDateText] = useState('');
  const [highlightId, setHighlightId] = useState<number | null>(null);
  const [jumping, setJumping] = useState(false);
  const jumpTarget = useRef<number | null>(null);

  const jumpTo = async (target: Date | 'beginning') => {
    setDayMenu(false);
    setDatePrompt(false);
    setJumping(true);

    try {
      let list = messages;
      let more = hasMore;
      const wanted = target === 'beginning' ? null : startOfDay(target);

      // "The very beginning" stops after 60 pages.
      for (let page = 0; page < 60 && more && list[0]; page += 1) {
        if (wanted && new Date(list[0].created_at) <= wanted) break;

        const data = await api<{ messages: Message[]; hasMore: boolean }>(`${base}?before=${list[0].id}`);
        list = [...data.messages, ...list];
        more = data.hasMore;
      }

      const landing = wanted ? list.find((message) => new Date(message.created_at) >= wanted) : list[0];

      setMessages(list);
      setHasMore(more);

      // The day it lands on has to be shown.
      if (appDays) {
        const first = landing ?? list[0];

        if (first) setDayFloor((current) => (dayKey(new Date(first.created_at)) < current ? dayKey(new Date(first.created_at)) : current));
      }

      if (landing) {
        jumpTarget.current = landing.id;
        setHighlightId(landing.id);
      } else {
        setNotice('There are no messages on or after that day.');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setJumping(false);
    }
  };

  useEffect(() => {
    const id = jumpTarget.current;
    if (id === null) return;

    const index = buildRows(shown, null, null, undefined, true, !!parentId)
      .reverse()
      .findIndex((row) => row.kind === 'message' && row.message.id === id);

    if (index === -1) return;

    jumpTarget.current = null;
    setTimeout(() => listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.3 }), 300);
    setTimeout(() => setHighlightId(null), 3000);
  }, [shown, parentId]);

  // The list asks for older messages as it nears the top, possibly twice before the first answer: one page at a time.
  const loadingOlder = useRef(false);

  // An app's conversation: show the next earlier day, loading older pages first when that day is not loaded yet.
  const showEarlier = async () => {
    if (loadingOlder.current) return;

    let list = messages;
    let more = hasMore;
    const earlier = (items: Message[]) => {
      const before = items.map((message) => dayKey(new Date(message.created_at))).filter((day) => day < dayFloor);

      return before.length ? before.reduce((a, b) => (a > b ? a : b)) : null;
    };
    let next = earlier(list);

    if (!next && more && list[0]) {
      loadingOlder.current = true;

      try {
        // A few pages at most: a day with very many cards can take more than one.
        for (let page = 0; page < 10 && !next && more && list[0]; page += 1) {
          const data = await api<{ messages: Message[]; hasMore: boolean }>(`${base}?before=${list[0].id}`);

          list = [...data.messages.filter((message) => !list.some((shown) => shown.id === message.id)), ...list];
          more = data.hasMore;
          next = earlier(list);
        }

        setMessages((current) => [...list.filter((message) => !current.some((shown) => shown.id === message.id)), ...current]);
        setHasMore(more);
      } catch {
        // Tapping again tries once more.
      } finally {
        loadingOlder.current = false;
      }
    }

    if (next) setDayFloor(next);
  };

  const loadOlder = async () => {
    if (appDays) {
      // Only after the person scrolled: a short list of today's cards would otherwise open the earlier days by itself.
      if (userScrolled.current) await showEarlier();

      return;
    }

    if (!hasMore || parentId || !messages[0] || loadingOlder.current) return;

    loadingOlder.current = true;

    try {
      const data = await api<{ messages: Message[]; hasMore: boolean }>(`${base}?before=${messages[0].id}`);

      // A message that is already on screen is not added again.
      setMessages((current) => [...data.messages.filter((message) => !current.some((shown) => shown.id === message.id)), ...current]);
      setHasMore(data.hasMore);
    } catch {
      // Scrolling up again tries once more.
    } finally {
      loadingOlder.current = false;
    }
  };

  const submit = async () => {
    const text = body.trim();
    if ((!text && files.length === 0) || sending) return;

    const outgoing = files;

    setSending(true);
    submitting.current = true;
    setError(null);

    // The box empties now, so anything typed while this is on its way is kept.
    setBody('');
    setFiles([]);

    try {
      if (!editing && !parentId && outgoing.length === 0 && /^\/[a-z]+(\s|$)/i.test(text)) {
        const reply = await api<{ text?: string; message?: Message }>(`/w/${slug}/c/${channelId}/command`, 'POST', { text });
        if (reply.message) add(reply.message);
        setNotice(reply.text ?? null);
      } else if (editing) {
        const updated = await api<Message>(`${base}/${editing.id}`, 'PATCH', { body: text });
        setMessages((current) => current.map((m) => (m.id === updated.id ? updated : m)));
        setEditing(null);
      } else {
        const form = new FormData();
        form.append('body', text);
        if (parentId) {
          form.append('parent_id', String(parentId));
          // The server ignores the flag on a top-level message.
          if (alsoSend) form.append('also_in_channel', '1');
        }
        outgoing.forEach((file) => {
          form.append('files[]', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
        });

        const message = await api<Message>(base, 'POST', form);
        if (belongsHere(message)) add(message);
        setAlsoSend(false);
      }
      savedDraft.current = '';
    } catch (e) {
      setError((e as Error).message);
      setBody((current) => (current ? `${text}\n${current}` : text));
      setFiles((current) => [...outgoing, ...current]);
    } finally {
      submitting.current = false;
      setSending(false);
    }
  };

  const createPoll = async () => {
    const options = pollOptions.map((option) => option.trim()).filter(Boolean);

    // Same wording the server uses; shown inside the dialog, since the chat's own error line sits behind it.
    if (!pollQuestion.trim() || new Set(options.map((option) => option.toLowerCase())).size < 2) {
      setPollError('A poll needs a question and at least two different options.');
      return;
    }

    setPollError(null);

    try {
      const message = await api<Message>(`/w/${slug}/c/${channelId}/polls`, 'POST', {
        question: pollQuestion.trim(),
        options,
        multiple: pollMultiple,
      });

      add(message);
      setPollOpen(false);
      setPollQuestion('');
      setPollOptions(['', '']);
      setPollMultiple(false);
    } catch (e) {
      setPollError((e as Error).message || 'Could not create the poll.');
    }
  };

  // Members (for "Not in channel") and how many messages are pinned (the pin button shows only when there are some).
  const messagesRef = useRef<Message[]>([]);
  const loadDetailsRef = useRef<() => void>(() => {});
  const loadDetails = useCallback(() => {
    if (parentId) return;

    api<{ member_ids?: number[]; pinned_count?: number }>(`/w/${slug}/c/${channelId}`, 'GET', undefined, true)
      .then((details) => {
        setMemberIds(details.member_ids ?? null);
        setPinnedCount(details.pinned_count ?? 0);
      })
      .catch(() => {});
  }, [slug, channelId, parentId]);

  useEffect(() => {
    loadDetailsRef.current = loadDetails;
    loadDetails();
  }, [loadDetails]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // The GIF button shows only when the server has a Tenor key.
  useEffect(() => {
    api<{ gifs_enabled?: boolean }>('/config', 'GET', undefined, true)
      .then((config) => setGifsOn(!!config.gifs_enabled))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!gifOpen) return;

    const timer = setTimeout(() => {
      api<{ id: string; title: string; preview: string; url: string }[]>(`/w/${slug}/gifs?q=${encodeURIComponent(gifTerm.trim())}`)
        .then((results) => {
          setGifs(results);
          setGifError(null);
        })
        .catch((e) => {
          setGifs([]);
          setGifError((e as Error).message);
        });
    }, 350);

    return () => clearTimeout(timer);
  }, [gifOpen, gifTerm, slug]);

  // A GIF goes out as a message whose text is just the Tenor link; messages like that show as an image.
  const sendGif = async (url: string) => {
    setGifOpen(false);

    try {
      const form = new FormData();
      form.append('body', url);
      if (parentId) form.append('parent_id', String(parentId));
      const message = await api<Message>(base, 'POST', form);
      if (belongsHere(message)) add(message);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const pickImage = async () => {
    const result = await launchImageLibrary({ mediaType: 'photo', quality: 0.8, selectionLimit: 1 });
    const asset = result.assets?.[0];

    if (!result.didCancel && asset?.uri) {
      setFiles((current) =>
        [...current, {
          uri: asset.uri as string,
          name: asset.fileName ?? 'photo.jpg',
          type: asset.type ?? 'image/jpeg',
        }].slice(0, 3),
      );
    }
  };

  const pickFile = async () => {
    try {
      const [asset] = await pickDocument({ mode: 'import', allowMultiSelection: false });

      if (!asset) return;

      setFiles((current) =>
        [...current, {
          uri: asset.uri,
          name: asset.name ?? 'file',
          type: asset.type ?? 'application/octet-stream',
        }].slice(0, 3),
      );
    } catch (e) {
      if (isErrorWithCode(e) && e.code === errorCodes.OPERATION_CANCELED) return;
      setError((e as Error).message);
    }
  };

  // Same limits as the web composer: audio up to 5 minutes, video up to 2 minutes, files up to 10 MB.
  const AUDIO_LIMIT = 300;
  const VIDEO_LIMIT = 120;
  const CLIP_BYTES = 10 * 1024 * 1024;

  const recordAudio = async () => {
    try {
      setClipSeconds(0);
      setClipLevels([]);
      await stopClipPlayback();
      await startClip(
        (seconds, level) => {
          setClipSeconds(seconds);
          setClipLevels((current) => [...current.slice(-35), level]);
        },
        AUDIO_LIMIT,
        () => finishAudio(),
      );
    } catch (e) {
      setClipSeconds(null);
      setError((e as Error).message || 'Could not start recording.');
    }
  };

  const finishAudio = async () => {
    try {
      const clip = await stopClip();

      setClipSeconds(null);
      setFiles((current) => [...current, { uri: clip.uri, name: clip.name, type: clip.type, seconds: clip.seconds, levels: clip.levels }].slice(0, 3));
    } catch (e) {
      setClipSeconds(null);
      setError((e as Error).message || 'Could not save the recording.');
    }
  };

  const discardAudio = async () => {
    await cancelClip();
    setClipSeconds(null);
  };

  const recordVideo = async () => {
    // The app declares the camera permission (huddle video), so the picker leaves asking for it to us.
    // The microphone is asked for too, so the clip has sound.
    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.requestMultiple([
        PermissionsAndroid.PERMISSIONS.CAMERA,
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      ]);

      if (granted[PermissionsAndroid.PERMISSIONS.CAMERA] !== PermissionsAndroid.RESULTS.GRANTED) {
        setError('Allow the camera to record a video clip.');

        return;
      }
    }

    const result = await launchCamera({ mediaType: 'video', videoQuality: 'low', durationLimit: VIDEO_LIMIT, saveToPhotos: false });
    const asset = result.assets?.[0];

    if (result.didCancel || !asset?.uri) {
      if (result.errorMessage) setError(result.errorMessage);

      return;
    }

    if (asset.fileSize && asset.fileSize > CLIP_BYTES) {
      setError('That clip is over 10 MB. Record a shorter one.');

      return;
    }

    setFiles((current) =>
      [
        ...current,
        { uri: asset.uri as string, name: `video-clip-${Date.now()}.mp4`, type: asset.type ?? 'video/mp4', seconds: asset.duration },
      ].slice(0, 3),
    );
  };

  const react = async (message: Message, emoji: string) => {
    setSelected(null);
    const data = await api<{ reactions: Message['reactions'] }>(`${base}/${message.id}/reactions`, 'POST', { emoji });
    setMessages((current) => current.map((m) => (m.id === message.id ? { ...m, reactions: data.reactions } : m)));
  };

  const pin = async (message: Message) => {
    setSelected(null);
    const updated = await api<Message>(`${base}/${message.id}/pin`, 'POST');
    setMessages((current) => current.map((m) => (m.id === updated.id ? updated : m)));
    loadDetails();
  };

  const save = async (message: Message) => {
    setSelected(null);
    const { saved } = await api<{ saved: boolean }>(`${base}/${message.id}/save`, 'POST');
    setNotice(saved ? 'Saved for later.' : 'Removed from saved items.');
  };

  const remove = async (message: Message) => {
    setSelected(null);
    try {
      await api(`${base}/${message.id}`, 'DELETE');
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  /**
   * Chat puts several attachments in a row you swipe sideways, with a count
   * above them, rather than stacking them down the page. One image stays large.
   */
  const renderAttachments = (message: Message) => {
    const images = message.attachments.filter((file) => file.is_image);
    const documents = message.attachments.filter((file) => !file.is_image);

    const openImage = (file: Attachment) =>
      navigation.navigate('ImageViewer', {
        slug,
        fileId: file.id,
        fileUrl: file.url,
        fileName: file.name,
        userName: message.user.name,
        userAvatar: message.user.avatar_url ?? undefined,
        timestamp: time(message.created_at),
        sharedIn: `#${title.replace('#', '')}`,
      });

    const thumbnail = (file: Attachment, style: ImageStyle) => (
      <Pressable key={file.id} onPress={() => openImage(file)}>
        <AuthImage
          path={file.url}
          style={style}
          placeholder={
            <View style={styles.placeholderFill}>
              <Ionicons name="image-outline" size={28} color={colors.muted} />
            </View>
          }
        />
      </Pressable>
    );

    return (
      <>
        {message.attachments.length > 1 && (
          <Text style={styles.attachmentCount}>{message.attachments.length} attachments</Text>
        )}

        {images.length === 1 && <View style={styles.imageContainer}>{thumbnail(images[0], styles.image)}</View>}

        {images.length > 1 && (
          <ScrollView
            contentContainerStyle={styles.imageRowContent}
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.imageRow}
          >
            {images.map((file) => thumbnail(file, styles.imageTile))}
          </ScrollView>
        )}

        {documents.map((file) => {
          const openOutside = () => openAttachment(file).catch((e) => setError((e as Error).message || 'Could not open the file.'));

          // Audio plays right in the message; video opens in a full-screen player; neither can, the file opens in the app that plays it.
          if (file.kind === 'audio') return <AudioMessageCard key={file.id} file={file} onFallback={openOutside} />;
          if (file.kind === 'video') {
            return (
              <VideoMessageCard
                key={file.id}
                file={file}
                onPress={() => navigation.navigate('VideoPlayer', { fileUrl: file.url, fileName: file.name })}
              />
            );
          }

          return (
            <Pressable key={file.id} accessibilityHint="Opens the file in another app" onPress={openOutside} style={styles.file}>
              <Ionicons name={FILE_ICONS[file.kind ?? 'file'] ?? 'document-outline'} size={15} color={colors.accent} />
              <Text style={styles.link}>{file.name}</Text>
              {file.kind === 'pdf' && <Text style={styles.fileHint}>Preview</Text>}
            </Pressable>
          );
        })}
      </>
    );
  };

  const nameOfUser = (id: number) => (id === me?.id ? 'You' : (personNameById(id) ?? 'Someone'));

  /** "Name joined #ops." as a grey line; the optional body adds who did it ("Added by Jaimin"). */
  const renderEvent = (message: Message) => {
    // Only join / leave / removed lines are drawn like this; the Ping Team cards have their own renderer.
    if (message.event !== 'joined' && message.event !== 'left' && message.event !== 'removed') return null;

    const verb = message.event === 'joined' ? 'joined' : message.event === 'left' ? 'left' : 'was removed from';
    const where = title.startsWith('#') ? title : `#${title}`;

    return (
      <View style={styles.eventRow}>
        <Text style={styles.eventText}>
          {message.user.name} {verb} {where}.{message.body ? ` ${message.body}` : ''}
        </Text>
      </View>
    );
  };

  const renderHuddle = (message: Message) => {
    const huddle = message.huddle;
    if (!huddle) return null;

    if (huddle.active) {
      const names = huddle.active_ids.map(nameOfUser).join(', ');

      return (
        <View style={styles.huddleCard}>
          <Text style={styles.huddleTitle}>🎧 Huddle in progress</Text>
          {!!names && <Text style={styles.huddleText}>{names}</Text>}
          <Pressable
            accessibilityRole="button"
            onPress={() => navigation.navigate('Huddle', { slug, channelId, title })}
            style={styles.huddleJoin}
          >
            <Text style={styles.huddleJoinText}>Join</Text>
          </Pressable>
        </View>
      );
    }

    // "You" comes first; "were" for two or more people (or just you), "was" for one other person.
    const ordered = [...huddle.participant_ids.filter((id) => id === me?.id), ...huddle.participant_ids.filter((id) => id !== me?.id)];
    const names = ordered.map(nameOfUser);
    const list = names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
    const verb = names.length >= 2 || ordered[0] === me?.id ? 'were' : 'was';

    return (
      <View style={styles.huddleCard}>
        <Text style={styles.huddleText}>
          🎧 A huddle happened.
          {list ? ` ${list} ${verb} in the huddle` : ''}
          {huddle.duration_seconds ? ` for ${durationText(huddle.duration_seconds)}` : ''}.
        </Text>
      </View>
    );
  };

  const votePoll = async (message: Message, option: number) => {
    try {
      const updated = await api<Message>(`/w/${slug}/c/${channelId}/polls/${message.poll?.id}/vote`, 'POST', { option });
      setMessages((current) => current.map((m) => (m.id === updated.id ? updated : m)));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const closePoll = async (message: Message) => {
    try {
      const updated = await api<Message>(`/w/${slug}/c/${channelId}/polls/${message.poll?.id}/close`, 'POST');
      setMessages((current) => current.map((m) => (m.id === updated.id ? updated : m)));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const renderPoll = (message: Message) => {
    const poll = message.poll;
    if (!poll) return null;

    const total = poll.options.reduce((sum, option) => sum + option.voter_ids.length, 0);

    return (
      <View style={styles.poll}>
        <Text style={styles.pollQuestion}>📊 {poll.question}</Text>
        {poll.options.map((option, index) => {
          const count = option.voter_ids.length;
          const mine = option.voter_ids.includes(me?.id ?? 0);

          return (
            <Pressable
              key={`${index}-${option.text}`}
              accessibilityRole="button"
              accessibilityState={{ selected: mine, disabled: poll.closed }}
              disabled={poll.closed}
              onPress={() => votePoll(message, index)}
              style={[styles.pollOption, mine && styles.pollMine]}
            >
              <Text style={styles.pollOptionText}>{option.text}</Text>
              <Text style={styles.pollCount}>
                {count} · {total ? Math.round((count / total) * 100) : 0}%
              </Text>
            </Pressable>
          );
        })}
        <Text style={styles.pollMeta}>
          {poll.voters} {poll.voters === 1 ? 'person' : 'people'} voted{poll.multiple ? ' · multiple choice' : ''}
          {poll.closed ? ' · closed' : ''}
        </Text>
        {message.user.id === me?.id && (
          <Pressable accessibilityRole="button" onPress={() => closePoll(message)}>
            <Text style={styles.link}>{poll.closed ? 'Reopen poll' : 'Close poll'}</Text>
          </Pressable>
        )}
      </View>
    );
  };

  // A buzz line: who was buzzed, why, and each answer (kept live by the server).
  const renderBuzz = (message: Message) =>
    message.buzz ? (
      <View style={styles.buzzRow}>
        <BuzzNote buzz={message.buzz} meId={me?.id ?? 0} senderId={message.user.id} senderName={personName(message.user)} slug={slug} />
      </View>
    ) : null;

  // A Ping Team card (leave, late coming, task request, time fix, not checked in): who sent it and when, then the card.
  const renderCard = (message: Message) => {
    const meIdNow = me?.id ?? 0;
    const card =
      message.event === 'leave' && message.leave ? <LeaveCard leave={message.leave} meId={meIdNow} slug={slug} />
      : message.event === 'leavechange' && message.leavechange ? <LeaveChangeCard change={message.leavechange} meId={meIdNow} slug={slug} />
      : message.event === 'notice' && message.notice ? <NoticeCard meId={meIdNow} notice={message.notice} />
      : message.event === 'taskreq' && message.taskreq ? <TaskRequestCard ask={message.taskreq} meId={meIdNow} />
      : message.event === 'logchange' && message.logchange ? <LogChangeCard change={message.logchange} meId={meIdNow} slug={slug} />
      : message.event === 'attn' && message.attn ? <CheckinAlertCard alert={message.attn} />
      : null;

    // The thing it is about was deleted: nothing to show.
    if (!card) return null;

    return (
      <View style={styles.cardRow}>
        <Text style={styles.cardMeta}>
          <Text style={styles.cardFrom}>Ping Team</Text> · {time(message.created_at)}
        </Text>
        <ActivityTheme>{card}</ActivityTheme>
      </View>
    );
  };

  const renderMessage = (message: Message, grouped: boolean) => message.event === 'buzz' ? renderBuzz(message) : message.event && CARD_EVENTS.includes(message.event) ? renderCard(message) : message.event ? renderEvent(message) : (
    <Pressable
      accessibilityHint="Opens message actions"
      disabled={message.removed}
      onLongPress={() => setSelected(message)}
      style={[
        styles.message,
        grouped && styles.messageGrouped,
        message.pinned && styles.messagePinned,
        (highlightId === message.id || (!!parentId && message.id === parentId)) && styles.messageHighlight,
      ]}
    >
      {grouped ? (
        <View style={styles.avatarSpacer} />
      ) : (
        <Pressable accessibilityHint="View profile" onPress={() => setProfileUser(message.user)}>
          <Avatar user={message.user} size={avatarSize} />
        </Pressable>
      )}
      <View style={styles.messageBody}>
        {!grouped && (
          <View style={styles.meta}>
            <Pressable accessibilityHint="View profile" onPress={() => setProfileUser(message.user)}>
              <Text style={styles.author}>{personName(message.user)}</Text>
            </Pressable>
            {message.is_bot && <Text style={styles.appBadge}>APP</Text>}
            <Text style={styles.time}>{time(message.created_at)}</Text>
          </View>
        )}

        {message.pinned && (
          <View style={styles.pinnedRow}>
            <Ionicons name="pin" size={12} color={colors.muted} />
            <Text style={styles.pinned}>
              {message.pinned_by ? `Pinned by ${message.pinned_by === me?.id ? 'you' : nameOfUser(message.pinned_by)}` : 'Pinned'}
            </Text>
          </View>
        )}

        {!!message.also_in_channel && !!message.thread_parent && !parentId && (
          <Pressable
            accessibilityHint="Opens the thread"
            onPress={() =>
              navigation.push('Chat', { slug, channelId, title, parentId: message.parent_id ?? message.thread_parent?.id })
            }
          >
            <Text numberOfLines={1} style={styles.alsoHeader}>
              Replied to a thread: {message.thread_parent.user_name}: {message.thread_parent.excerpt}
            </Text>
          </Pressable>
        )}

        {message.removed ? (
          <Text style={styles.removed}>This message was deleted.</Text>
        ) : message.huddle ? (
          renderHuddle(message)
        ) : TENOR_GIF.test(message.body) ? (
          <Image resizeMode="contain" source={{ uri: message.body.trim() }} style={styles.gifMessage} />
        ) : (
          !!message.body && (
            <RichText onLongPress={() => setSelected(message)} text={message.poll ? message.poll.question : message.body} />
          )
        )}

        {!message.removed && !message.huddle && renderPoll(message)}
        {message.edited_at && <Text style={styles.time}>(edited)</Text>}

        {message.cards.map((card, index) => (
          <View key={index} style={[styles.card, { borderLeftColor: card.color }]}>
            {!!card.title && <Text style={styles.cardTitle}>{card.title}</Text>}
            {!!card.text && <RichText onLongPress={() => setSelected(message)} text={card.text} />}
            {card.fields.map((field, fieldIndex) => (
              <Text key={fieldIndex} style={styles.field}>
                <Text style={styles.cardTitle}>{field.title}: </Text>
                {field.value}
              </Text>
            ))}
          </View>
        ))}

        {renderAttachments(message)}

        {message.reactions.length > 0 && (
          <View style={styles.reactions}>
            {message.reactions.map((reaction) => (
              <Pressable
                key={reaction.emoji}
                onPress={() => react(message, reaction.emoji)}
                style={[styles.reaction, reaction.user_ids.includes(me?.id ?? 0) && styles.reactionMine]}
              >
                <Text style={styles.reactionText}>{reaction.emoji} {reaction.user_ids.length}</Text>
              </Pressable>
            ))}
            <Pressable onPress={() => setEmojiFor(message)} style={styles.reactionAdd}>
              <Ionicons name="happy-outline" size={15} color={colors.muted} />
              <Ionicons name="add" size={11} color={colors.muted} />
            </Pressable>
          </View>
        )}

        {!parentId && message.reply_count > 0 && (
          <Pressable
            onPress={() => navigation.push('Chat', { slug, channelId, title, parentId: message.id })}
            style={styles.replyRow}
          >
            {(message.reply_user_ids ?? []).slice(0, 5).map((id) => {
              const replier = getMembers().find((member) => member.id === id);

              return replier ? <Avatar key={id} user={replier} size={20} /> : null;
            })}
            <Text style={styles.replyText}>
              {message.reply_count} {message.reply_count === 1 ? 'reply' : 'replies'}
            </Text>
            <Ionicons name="chevron-forward" size={13} color={colors.accent} />
          </Pressable>
        )}
      </View>
    </Pressable>
  );

  const renderRow = ({ item }: { item: Row }) => {
    if (item.kind === 'day') {
      return (
        <View style={styles.dayRow}>
          <View style={styles.dayLine} />
          <Pressable accessibilityHint="Jump to another day" accessibilityRole="button" onPress={() => setDayMenu(true)} style={styles.dayButton}>
            <Text style={styles.dayLabel}>{item.label}</Text>
            <Ionicons name="chevron-down" size={13} color={colors.textSecondary} />
          </Pressable>
          <View style={styles.dayLine} />
        </View>
      );
    }

    if (item.kind === 'replies') {
      return (
        <View style={styles.dayRow}>
          <Text style={styles.dayLabel}>
            {item.count} {item.count === 1 ? 'reply' : 'replies'}
          </Text>
          <View style={styles.dayLine} />
        </View>
      );
    }

    if (item.kind === 'unread') {
      return (
        <View style={styles.unreadRow}>
          <View style={styles.unreadLine} />
          <Text style={styles.unreadLabel}>New</Text>
          <View style={styles.unreadLine} />
        </View>
      );
    }

    if (item.kind === 'conversation_start') {
      const { channelInfo: info, title: channelTitle } = item;
      const isDm = info.type === 'dm' && info.dmUser;
      const displayName = isDm ? info.dmUser!.name : channelTitle.replace('#', '');

      return (
        <View style={styles.conversationStart}>
          {isDm ? (
            <>
              <Pressable
                accessibilityRole="button"
                onPress={() => navigation.navigate('UserProfile', { slug, userId: info.dmUser!.id })}
              >
                <View style={styles.conversationAvatar}>
                  {info.dmUser!.avatar_url ? (
                    <Image
                      source={fileSource(info.dmUser!.avatar_url)}
                      style={styles.conversationAvatarImage}
                    />
                  ) : (
                    <View style={styles.conversationAvatarPlaceholder}>
                      <Ionicons name="person" size={40} color={colors.textSecondary} />
                    </View>
                  )}
                </View>
                <View style={styles.conversationNameRow}>
                  <Text style={styles.conversationName}>{displayName}</Text>
                  {info.dmUser!.status_emoji && (
                    <Text style={styles.conversationStatus}>{info.dmUser!.status_emoji}</Text>
                  )}
                </View>
              </Pressable>
              <Text style={styles.conversationDesc}>
                This is the very beginning of your direct message history with {displayName}. Only the two of you are in this conversation.
              </Text>
            </>
          ) : (
            <>
              <View style={styles.conversationChannelIcon}>
                <Ionicons
                  name={info.type === 'dm' ? 'people' : info.type === 'private' ? 'lock-closed' : 'grid'}
                  size={40}
                  color={colors.textSecondary}
                />
              </View>
              <Text style={styles.conversationName}>
                {info.type === 'public' ? '#' : ''}{displayName.replace(/^#/, '')}
              </Text>
              <Text style={styles.conversationDesc}>
                {info.type === 'dm'
                  ? `This is the very beginning of your group conversation with ${displayName.replace(/^#/, '')}.`
                  : info.createdByName
                  ? `${info.createdByName} created this channel on ${info.createdAt ? new Date(info.createdAt).toLocaleDateString() : 'an earlier date'}. This is the very beginning of the ${channelTitle} channel.`
                  : `This is the very beginning of the ${channelTitle} channel.`}
              </Text>
              {info.type !== 'dm' && (
                <View style={styles.conversationActions}>
                  {!info.description && (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => navigation.navigate('EditChannelDetails', { slug, channelId, title })}
                      style={styles.conversationActionRow}
                    >
                      <Ionicons name="pencil-outline" size={18} color={colors.textSecondary} />
                      <Text style={styles.conversationActionText}>Add description</Text>
                    </Pressable>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => navigation.navigate('AddChannelPeople', { slug, channelId, title })}
                    style={styles.conversationActionRow}
                  >
                    <Ionicons name="person-add-outline" size={18} color={colors.textSecondary} />
                    <Text style={styles.conversationActionText}>Add people</Text>
                  </Pressable>
                </View>
              )}
            </>
          )}
        </View>
      );
    }

    return renderMessage(item.message, item.grouped);
  };

  // The list is inverted, so the newest row has to come first.
  const rows = useMemo(
    () => buildRows(shown, firstUnreadId, parentId ? null : channelInfo, title, hasMore || earlierDay !== null, !!parentId).reverse(),
    [shown, firstUnreadId, channelInfo, title, hasMore, earlierDay, parentId]
  );

  const canEdit = selected && !selected.is_bot && selected.user.id === me?.id;
  const canSend = !!body.trim() || files.length > 0;
  // The pill opens while typing, while a tool sheet is up, or whenever there is content.
  const expanded = focused || canSend || !!editing || showFormat || attaching || emojiFor === 'text';

  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={headerHeight}
      style={styles.screen}
    >
      <FlatList
        ref={listRef}
        data={rows}
        inverted
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item) => item.key}
        onEndReached={loadOlder}
        onEndReachedThreshold={appDays ? 0.5 : 2}
        onScrollBeginDrag={() => {
          userScrolled.current = true;
        }}
        // The top of the list (it is inverted): an app's conversation says if today is empty and offers the earlier days.
        ListFooterComponent={
          appDays ? (
            <View style={styles.earlierBox}>
              {shown.length === 0 && <Text style={styles.earlierNote}>Nothing new today.</Text>}
              {(earlierDay !== null || hasMore) && (
                <Pressable accessibilityRole="button" onPress={showEarlier} style={styles.earlierBtn}>
                  <Text style={styles.earlierText}>{earlierDay ? `Show earlier · ${dayLabel(parseKey(earlierDay))}` : 'Show earlier activity'}</Text>
                </Pressable>
              )}
            </View>
          ) : undefined
        }
        renderItem={renderRow}
        onScrollToIndexFailed={(info) => {
          // If scroll fails (item not yet rendered), wait and retry
          setTimeout(() => {
            listRef.current?.scrollToIndex({
              index: info.index,
              animated: true,
              viewPosition: 0.5,
            });
          }, 500);
        }}
      />

      {error && <Text style={styles.error}>{error}</Text>}
      {notice && (
        <Pressable onPress={() => setNotice(null)}>
          <Text style={styles.pending}>{notice}</Text>
        </Pressable>
      )}

      {editing && (
        <Pressable onPress={() => { setEditing(null); setBody(''); }}>
          <Text style={styles.editing}>Editing a message. Tap to cancel.</Text>
        </Pressable>
      )}

      {files.length > 0 && (
        <View style={styles.filesPreview}>
          {files.map((file, index) => {
            const isImage = file.type.startsWith('image/');
            const remove = () => setFiles(files.filter((_, i) => i !== index));

            if (file.type.startsWith('audio/') && file.seconds) {
              return <AudioClipChip key={`${file.name}-${index}`} levels={file.levels ?? []} onRemove={remove} seconds={file.seconds} uri={file.uri} />;
            }

            if (file.type.startsWith('video/')) {
              return <VideoClipTile key={`${file.name}-${index}`} onRemove={remove} seconds={file.seconds} />;
            }

            return (
              <View key={`${file.name}-${index}`} style={styles.filePreviewItem}>
                {isImage ? (
                  <Image source={{ uri: file.uri }} style={styles.imagePreview} />
                ) : (
                  <View style={styles.fileIconContainer}>
                    <Ionicons name="document-outline" size={24} color={colors.textSecondary} />
                  </View>
                )}
                <Pressable
                  accessibilityLabel={`Remove ${file.name}`}
                  onPress={() => setFiles(files.filter((_, i) => i !== index))}
                  style={styles.removeFileButton}
                >
                  <Ionicons name="close-circle" size={20} color={colors.text} />
                </Pressable>
                <Text style={styles.filePreviewName} numberOfLines={1}>{file.name}</Text>
              </View>
            );
          })}
        </View>
      )}

      {slashOptions.map((option) => (
        <Pressable key={option.insert} accessibilityRole="button" onPress={() => change(option.insert, option.insert.length)} style={styles.suggestion}>
          <Text style={styles.actionText}>{option.insert.trimEnd()}</Text>
          <Text style={styles.hint}>{option.hint}</Text>
        </Pressable>
      ))}

      {suggestions.map(({ name, hint }) => (
        <Pressable key={name} accessibilityRole="button" onPress={() => pickMention(name)} style={styles.suggestion}>
          <Text style={styles.actionText}>@{name}</Text>
          {!!hint && <Text style={styles.hint}>{hint}</Text>}
        </Pressable>
      ))}

      {emojiOptions.map(({ name, char }) => (
        <Pressable key={`e-${name}`} accessibilityRole="button" onPress={() => pickEmoji(char)} style={styles.suggestion}>
          <Text style={styles.actionText}>{char.startsWith(':') ? '🙂' : char}  :{name}:</Text>
        </Pressable>
      ))}

      {channelOptions.map((channel) => (
        <Pressable key={`c-${channel.id}`} accessibilityRole="button" onPress={() => pickChannel(channel.name)} style={styles.suggestion}>
          <Text style={styles.actionText}>
            {channel.type === 'private' ? '🔒' : '#'} {channel.name}
          </Text>
        </Pressable>
      ))}

      {showFormat && (
        <View style={styles.formatRow}>
          <Pressable accessibilityLabel="Bold" onPress={() => wrap('*')} style={styles.tool}>
            <Text style={[styles.formatText, styles.formatBold]}>B</Text>
          </Pressable>
          <Pressable accessibilityLabel="Italic" onPress={() => wrap('_')} style={styles.tool}>
            <Text style={[styles.formatText, styles.formatItalic]}>I</Text>
          </Pressable>
          <Pressable accessibilityLabel="Underline" onPress={() => wrap('__')} style={styles.tool}>
            <Text style={[styles.formatText, styles.formatUnderline]}>U</Text>
          </Pressable>
          <Pressable accessibilityLabel="Strikethrough" onPress={() => wrap('~')} style={styles.tool}>
            <Text style={[styles.formatText, styles.formatStrike]}>S</Text>
          </Pressable>

          <View style={styles.formatDivider} />

          <Pressable accessibilityLabel="Code" onPress={() => wrap('`')} style={styles.tool}>
            <Ionicons name="code-slash" size={19} color={colors.textSecondary} />
          </Pressable>
          <Pressable accessibilityLabel="Bulleted list" onPress={() => prefixLine('- ')} style={styles.tool}>
            <Ionicons name="list" size={19} color={colors.textSecondary} />
          </Pressable>
          <Pressable accessibilityLabel="Numbered list" onPress={() => prefixLine('1. ')} style={styles.tool}>
            <Text style={styles.formatText}>1.</Text>
          </Pressable>
          <Pressable accessibilityLabel="Blockquote" onPress={() => prefixLine('> ')} style={styles.tool}>
            <Text style={styles.formatQuote}>&#8220;</Text>
          </Pressable>
          <Pressable accessibilityLabel="Code block" onPress={() => wrap('```')} style={styles.tool}>
            <Ionicons name="terminal-outline" size={19} color={colors.textSecondary} />
          </Pressable>

          <View style={styles.formatDivider} />

          <Pressable accessibilityLabel="Heading" onPress={() => setShowHeading(!showHeading)} style={styles.tool}>
            <Ionicons name="text" size={19} color={showHeading ? colors.accent : colors.textSecondary} />
          </Pressable>
          <Pressable
            accessibilityLabel="Link"
            onPress={() => {
              setLinkText(body.slice(cursor.start, cursor.end));
              setLinkUrl('');
              setLinkOpen(true);
            }}
            style={styles.tool}
          >
            <Ionicons name="link" size={19} color={colors.textSecondary} />
          </Pressable>
        </View>
      )}

      {showFormat && showHeading && (
        <View style={styles.formatRow}>
          {HEADINGS.map(([level, label]) => (
            <Pressable key={label} accessibilityRole="button" onPress={() => applyHeading(level)} style={styles.headingChip}>
              <Text style={styles.headingChipText}>{label}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {!parentId && scheduledHere.length > 0 && (
        <Pressable accessibilityRole="button" onPress={() => navigation.navigate('Scheduled', { slug })} style={styles.infoBar}>
          <Text style={styles.infoText}>
            🕒 Your message will be sent {whenText(new Date(scheduledHere[0].send_at))}
            {scheduledHere.length > 1 ? ` (+${scheduledHere.length - 1} more)` : ''}. <Text style={styles.link}>See all scheduled messages</Text>
          </Text>
        </Pressable>
      )}

      {!parentId && !!theirTime && partner && (
        <Text style={styles.localTime}>🕒 It's {theirTime} for {personName(partner)}</Text>
      )}

      {parentId && !editing && (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: alsoSend }}
          onPress={() => setAlsoSend(!alsoSend)}
          style={styles.alsoRow}
        >
          <Ionicons name={alsoSend ? 'checkbox' : 'square-outline'} size={20} color={alsoSend ? colors.accent : colors.textSecondary} />
          <Text style={styles.alsoText}>
            {channelInfo?.type === 'dm' ? 'Also send as direct message' : `Also send to ${title.startsWith('#') ? title : `#${title}`}`}
          </Text>
        </Pressable>
      )}

      {typers.length > 0 && (
        <Text style={styles.typingNote}>
          {typers.map((t) => t.name).join(', ')} {typers.length === 1 ? 'is' : 'are'} typing…
        </Text>
      )}

      {/* Chat keeps the composer as one slim pill until you tap it, then opens it
          into a text area with its tool row underneath. */}
      {/* Ping Team (and any other app) is read-only: there is nobody to answer. */}
      {isApp ? (
        <View style={[styles.appNote, { paddingBottom: 14 + (keyboardUp ? 0 : bottomInset) }]}>
          <Text style={styles.appNoteText}>Sending messages to this app has been turned off.</Text>
        </View>
      ) : (
      <View
        style={[
          styles.composer,
          expanded ? styles.composerExpanded : styles.composerCollapsed,
          { paddingBottom: (expanded ? 8 : 10) + (keyboardUp ? 0 : bottomInset) },
        ]}
      >
        {expanded && <View style={styles.grabber} />}

        <View style={expanded ? styles.inputRowExpanded : styles.inputRowCollapsed}>
          {!expanded && (
            <Pressable accessibilityLabel="Attach" onPress={() => setAttaching(true)} style={styles.plusFilled}>
              <Ionicons name="add" size={21} color={colors.textSecondary} />
            </Pressable>
          )}

          <TextInput
            accessibilityLabel={parentId ? 'Reply' : `Message ${title}`}
            multiline
            onBlur={() => {
              // A tap on a tool blurs the field first, so the collapse waits for it.
              blurTimer.current = setTimeout(() => setFocused(false), 150);
            }}
            onChangeText={(text) => {
              setBody(text);
              if (!parentId && me && Date.now() - lastTypingSent.current > TYPING_THROTTLE_MS) {
                lastTypingSent.current = Date.now();
                whisperStream(channelId, 'typing', { id: me.id, name: personName(me) });
              }
            }}
            onFocus={() => {
              if (blurTimer.current) clearTimeout(blurTimer.current);
              setFocused(true);
            }}
            onSelectionChange={(event) => {
              setCursor(event.nativeEvent.selection);
              setForcedCaret(undefined);
            }}
            maxLength={4000}
            placeholder={parentId ? 'Reply…' : `Message ${title}`}
            placeholderTextColor={colors.muted}
            selection={forcedCaret}
            style={[styles.input, expanded && styles.inputExpanded]}
            value={body}
          />

          {!expanded && (
            <Pressable accessibilityLabel="Record audio clip" onPress={recordAudio} style={styles.plusFilled}>
              <Ionicons name="mic-outline" size={20} color={colors.textSecondary} />
            </Pressable>
          )}
        </View>

        {expanded && (
          <View style={styles.toolRow}>
            <Pressable accessibilityLabel="Attach" onPress={() => setAttaching(true)} style={styles.plusOutline}>
              <Ionicons name="add" size={19} color={colors.textSecondary} />
            </Pressable>
            <Pressable accessibilityLabel="Formatting" onPress={() => setShowFormat(!showFormat)} style={styles.tool}>
              <Text style={[styles.formatText, showFormat && styles.toolActive]}>Aa</Text>
            </Pressable>
            <Pressable accessibilityLabel="Emoji" onPress={() => setEmojiFor('text')} style={styles.tool}>
              <Ionicons name="happy-outline" size={21} color={colors.textSecondary} />
            </Pressable>
            <Pressable accessibilityLabel="Mention someone" onPress={() => insert('@')} style={styles.tool}>
              <Ionicons name="at-outline" size={21} color={colors.textSecondary} />
            </Pressable>
            <Pressable accessibilityLabel="Slash command" onPress={() => insert('/')} style={styles.slashButton}>
              <Text style={styles.slashText}>/</Text>
            </Pressable>

            <View style={styles.toolSpacer} />

            {!editing && !parentId && canSend && (
              <Pressable accessibilityLabel="Schedule message" accessibilityRole="button" onPress={() => setScheduling(true)} style={styles.tool}>
                <Ionicons name="chevron-down" size={20} color={colors.textSecondary} />
              </Pressable>
            )}

            <Pressable
              accessibilityHint="Hold to schedule this message"
              accessibilityLabel={editing ? 'Save' : 'Send'}
              accessibilityRole="button"
              disabled={sending || !canSend}
              onLongPress={() => !editing && !parentId && canSend && setScheduling(true)}
              onPress={submit}
              style={styles.tool}
            >
              <Ionicons
                name={editing ? 'checkmark' : 'send'}
                size={21}
                color={canSend && !sending ? colors.primary : colors.muted}
              />
            </Pressable>
          </View>
        )}
      </View>
      )}

      {/* Photos and files live behind the + button, the way Chat hides them. */}
      {canBuzz && <BuzzSend channelId={channelId} initialIds={buzzIds} onClose={() => setBuzzOpen(false)} slug={slug} visible={buzzOpen} />}

      <StartHuddleConfirm
        onCancel={() => setConfirmingHuddle(false)}
        onStart={(choice) => {
          console.log('[HuddleDebug] ChatScreen StartHuddleConfirm onStart -> navigate Huddle', channelId);
          setConfirmingHuddle(false);
          navigation.navigate('Huddle', {
            slug,
            channelId,
            title,
            ...choice,
            invitee: channelInfo?.type === 'dm' && channelInfo.dmUser ? channelInfo.dmUser : undefined,
          });
        }}
        target={
          confirmingHuddle
            ? {
                name: channelInfo?.type === 'dm' && channelInfo.dmUser ? channelInfo.dmUser.name : title,
                isDm: channelInfo?.type === 'dm',
                dmUser: channelInfo?.dmUser,
              }
            : null
        }
      />

      <Modal animationType="fade" onRequestClose={() => setChannelMenuOpen(false)} transparent visible={channelMenuOpen}>
        <Pressable onPress={() => setChannelMenuOpen(false)} style={styles.channelMenuBackdrop}>
          <Pressable style={[styles.channelMenuSheet, { marginTop: headerHeight }]}>
            <View style={styles.channelMenuHeader}>
              <View style={styles.channelMenuIcon}>
                <Ionicons
                  color={colors.textSecondary}
                  name={channelInfo?.type === 'private' ? 'lock-closed' : channelInfo?.type === 'dm' ? 'people' : 'grid'}
                  size={18}
                />
              </View>
              <View style={styles.grow}>
                <Text numberOfLines={1} style={styles.channelMenuTitle}>
                  {title}
                </Text>
                {channelMemberCount !== null && (
                  <Text style={styles.channelMenuSubtitle}>
                    {channelMemberCount} {channelMemberCount === 1 ? 'member' : 'members'}
                  </Text>
                )}
              </View>
            </View>

            <View style={styles.channelMenuQuickRow}>
              <Pressable
                onPress={() => {
                  setChannelMenuOpen(false);
                  navigation.navigate('AddChannelPeople', { slug, channelId, title });
                }}
                style={styles.channelMenuQuickButton}
              >
                <Ionicons color={colors.text} name="person-add-outline" size={20} />
                <Text style={styles.channelMenuQuickText}>Add</Text>
              </Pressable>
              <Pressable onPress={() => setChannelMenuOpen(false)} style={styles.channelMenuQuickButton}>
                <Ionicons color={colors.text} name="star-outline" size={20} />
                <Text style={styles.channelMenuQuickText}>Star</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setChannelMenuOpen(false);
                  navigation.navigate('Search', { slug });
                }}
                style={styles.channelMenuQuickButton}
              >
                <Ionicons color={colors.text} name="search" size={20} />
                <Text style={styles.channelMenuQuickText}>Search</Text>
              </Pressable>
            </View>

            <View style={styles.channelMenuDivider} />

            <Pressable onPress={() => setChannelMenuOpen(false)} style={[styles.channelMenuAction, styles.channelMenuActionSelected]}>
              <Ionicons color={colors.textBright} name="chatbubble" size={20} />
              <Text style={[styles.actionText, styles.channelMenuActionSelectedText]}>Messages</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setChannelMenuOpen(false);
                navigation.navigate('Credentials', { slug, channelId, title });
              }}
              style={styles.channelMenuAction}
            >
              <Ionicons color={colors.textSecondary} name="document-text-outline" size={20} />
              <Text style={styles.actionText}>Credentials</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setChannelMenuOpen(false);
                navigation.navigate('ChannelFiles', { slug, channelId, title });
              }}
              style={styles.channelMenuAction}
            >
              <Ionicons color={colors.textSecondary} name="folder-outline" size={20} />
              <Text style={styles.actionText}>Files & links</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setChannelMenuOpen(false);
                navigation.navigate('ChannelMembers', { slug, channelId, title });
              }}
              style={styles.channelMenuAction}
            >
              <Ionicons color={colors.textSecondary} name="people-outline" size={20} />
              <Text style={[styles.actionText, styles.grow]}>Members</Text>
              {channelMemberCount !== null && <Text style={styles.channelMenuAccessory}>{channelMemberCount}</Text>}
              <Ionicons color={colors.textSecondary} name="chevron-forward" size={18} />
            </Pressable>
            <View style={styles.channelMenuActionDisabled}>
              <Pressable disabled onPress={() => {}} style={styles.channelMenuAction}>
                <Ionicons color={colors.textSecondary} name="apps-outline" size={20} />
                <Text style={[styles.actionText, styles.grow]}>Agents & Apps</Text>
                <Ionicons color={colors.textSecondary} name="chevron-forward" size={18} />
              </Pressable>
            </View>
            <Pressable
              onPress={() => {
                setChannelMenuOpen(false);
                navigation.navigate('ChannelNotifications', { slug, channelId, title });
              }}
              style={styles.channelMenuAction}
            >
              <Ionicons color={colors.textSecondary} name="notifications-outline" size={20} />
              <Text style={[styles.actionText, styles.grow]}>Notifications</Text>
              <Text style={styles.channelMenuAccessory}>All new posts</Text>
              <Ionicons color={colors.textSecondary} name="chevron-forward" size={18} />
            </Pressable>
            <Pressable
              onPress={() => {
                setChannelMenuOpen(false);
                if (channelInfo?.type === 'dm') navigation.navigate('ChannelInfo', { slug, channelId, title, tab: 'about' });
                else navigation.navigate('ChannelSettings', { slug, channelId, title });
              }}
              style={styles.channelMenuAction}
            >
              <Ionicons color={colors.textSecondary} name="settings-outline" size={20} />
              <Text style={[styles.actionText, styles.grow]}>Settings & details</Text>
              <Ionicons color={colors.textSecondary} name="chevron-forward" size={18} />
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal animationType="fade" onRequestClose={() => setProfileUser(null)} transparent visible={!!profileUser}>
        <Pressable onPress={() => setProfileUser(null)} style={styles.backdrop}>
          <Pressable style={styles.sheet}>
            {profileUser && (
              <>
                <View style={styles.profilePopupHead}>
                  <Avatar user={profileUser} size={64} />
                  <View style={styles.profilePopupInfo}>
                    <Text numberOfLines={1} style={styles.profilePopupName}>
                      {personName(profileUser)}
                    </Text>
                    {!!profileUser.title && (
                      <Text numberOfLines={1} style={styles.profilePopupTitle}>
                        {profileUser.title}
                      </Text>
                    )}
                    {!!(profileUser.status_emoji || profileUser.status_text) && (
                      <Text numberOfLines={1} style={styles.profilePopupTitle}>
                        {profileUser.status_emoji ? `${profileUser.status_emoji} ` : ''}
                        {profileUser.status_text}
                      </Text>
                    )}
                  </View>
                </View>
                <View style={styles.channelMenuDivider} />
                {profileUser.id !== me?.id && (
                  <Pressable
                    onPress={async () => {
                      const person = profileUser;
                      setProfileUser(null);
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
                    }}
                    style={styles.action}
                  >
                    <Ionicons color={colors.textSecondary} name="chatbubble-outline" size={20} />
                    <Text style={styles.actionText}>Message</Text>
                  </Pressable>
                )}
                <Pressable
                  onPress={() => {
                    const userId = profileUser.id;
                    setProfileUser(null);
                    navigation.navigate('UserProfile', { slug, userId });
                  }}
                  style={styles.action}
                >
                  <Ionicons color={colors.textSecondary} name="person-outline" size={20} />
                  <Text style={styles.actionText}>View full profile</Text>
                </Pressable>
              </>
            )}
          </Pressable>
        </Pressable>
      </Modal>

      <Modal animationType="fade" onRequestClose={() => setAttaching(false)} transparent visible={attaching}>
        <Pressable onPress={() => setAttaching(false)} style={styles.backdrop}>
          <View style={styles.sheet}>
            <Pressable
              onPress={() => {
                setAttaching(false);
                afterModalClose(pickImage);
              }}
              style={styles.action}
            >
              <Ionicons name="images-outline" size={20} color={colors.textSecondary} />
              <Text style={styles.actionText}>Photo or video</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setAttaching(false);
                afterModalClose(pickFile);
              }}
              style={styles.action}
            >
              <Ionicons name="document-outline" size={20} color={colors.textSecondary} />
              <Text style={styles.actionText}>File</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setAttaching(false);
                afterModalClose(recordAudio);
              }}
              style={styles.action}
            >
              <Ionicons name="mic-outline" size={20} color={colors.textSecondary} />
              <Text style={styles.actionText}>Record audio clip</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setAttaching(false);
                afterModalClose(recordVideo);
              }}
              style={styles.action}
            >
              <Ionicons name="videocam-outline" size={20} color={colors.textSecondary} />
              <Text style={styles.actionText}>Record video clip</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setAttaching(false);
                // A code block with the caret inside it, like the web's "Text snippet".
                const start = cursor.start;
                const block = '```\n\n```';
                change(body.slice(0, start) + block + body.slice(cursor.end), start + 4);
                setFocused(true);
              }}
              style={styles.action}
            >
              <Ionicons name="code-slash-outline" size={20} color={colors.textSecondary} />
              <Text style={styles.actionText}>Text snippet</Text>
            </Pressable>
            {!parentId && (
              <Pressable
                onPress={() => {
                  setAttaching(false);
                  afterModalClose(() => setPollOpen(true));
                }}
                style={styles.action}
              >
                <Ionicons name="stats-chart-outline" size={20} color={colors.textSecondary} />
                <Text style={styles.actionText}>Poll</Text>
              </Pressable>
            )}
            {gifsOn && (
              <Pressable
                onPress={() => {
                  setAttaching(false);
                  afterModalClose(() => setGifOpen(true));
                }}
                style={styles.action}
              >
                <Ionicons name="film-outline" size={20} color={colors.textSecondary} />
                <Text style={styles.actionText}>GIF</Text>
              </Pressable>
            )}
          </View>
        </Pressable>
      </Modal>

      {/* Voice clip recorder, like Chat's: X to throw it away, the waveform as it happens, the timer, a blue tick to keep it */}
      <Modal animationType="fade" onRequestClose={discardAudio} transparent visible={clipSeconds !== null}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <View style={styles.recordingTitle}>
              <Ionicons name="mic" size={18} color={colors.text} />
              <Text style={styles.sheetTitle}>Recording an audio clip..</Text>
            </View>
            <RecordingPill levels={clipLevels} onCancel={discardAudio} onStop={finishAudio} seconds={clipSeconds ?? 0} />
            <Text style={[styles.sheetHint, styles.recordingHint]}>Up to {AUDIO_LIMIT / 60} minutes. It is attached to your message when you stop.</Text>
          </View>
        </View>
      </Modal>

      <Modal animationType="fade" onRequestClose={() => setSelected(null)} transparent visible={selected !== null}>
        <Pressable onPress={() => setSelected(null)} style={styles.backdrop}>
          <View style={styles.sheet}>
            <View style={styles.emojiRow}>
              <Pressable
                accessibilityLabel="More emoji"
                onPress={() => {
                  setEmojiFor(selected);
                  setSelected(null);
                }}
              >
                <Ionicons name="add-circle-outline" size={26} color={colors.textSecondary} />
              </Pressable>
              {EMOJIS.map((base) => {
                // 👍 and 🙏 follow the skin tone chosen in Preferences.
                const emoji = withTone(base, display.tone);

                return (
                  <Pressable key={base} accessibilityLabel={`React with ${emoji}`} onPress={() => selected && react(selected, emoji)}>
                    <Text style={styles.emoji}>{emoji}</Text>
                  </Pressable>
                );
              })}
            </View>
            {!parentId && (
              <Pressable
                onPress={() => {
                  const id = selected?.id;
                  setSelected(null);
                  if (id) navigation.push('Chat', { slug, channelId, title, parentId: id });
                }}
                style={styles.action}
              >
                <Ionicons name="return-down-forward-outline" size={20} color={colors.textSecondary} />
                <Text style={styles.actionText}>Reply in thread</Text>
              </Pressable>
            )}
            {selected && (
              <>
                {/* Mark unread */}
                <Pressable
                  onPress={async () => {
                    try {
                      await api(`/w/${slug}/c/${channelId}/unread`, 'POST', { message_id: selected.id });
                      setSelected(null);
                      setNotice('Marked as unread');
                    } catch (e) {
                      setError((e as Error).message);
                      setSelected(null);
                    }
                  }}
                  style={styles.action}
                >
                  <Ionicons name="mail-unread-outline" size={20} color={colors.textSecondary} />
                  <Text style={styles.actionText}>Mark unread</Text>
                </Pressable>

                {/* Add a reminder */}
                <Pressable
                  onPress={() => {
                    setRemindFor(selected);
                    setSelected(null);
                  }}
                  style={styles.action}
                >
                  <Ionicons name="alarm-outline" size={20} color={colors.textSecondary} />
                  <Text style={styles.actionText}>Remind me about this</Text>
                </Pressable>

                {/* Copy link */}
                <Pressable
                  onPress={async () => {
                    const session = getSession();
                    // The web scrolls to ?message=; a reply opens its thread through ?thread= instead.
                    const root = `${session?.server}/w/${slug}/c/${channelId}`;
                    const link = selected.parent_id ? `${root}?thread=${selected.parent_id}` : `${root}?message=${selected.id}`;
                    Clipboard.setString(link);
                    setSelected(null);
                    setNotice('Link copied to clipboard');
                  }}
                  style={styles.action}
                >
                  <Ionicons name="link-outline" size={20} color={colors.textSecondary} />
                  <Text style={styles.actionText}>Copy link</Text>
                </Pressable>

                {/* Copy message */}
                <Pressable
                  onPress={async () => {
                    Clipboard.setString(selected.body || '');
                    setSelected(null);
                    setNotice('Message copied to clipboard');
                  }}
                  style={styles.action}
                >
                  <Ionicons name="copy-outline" size={20} color={colors.textSecondary} />
                  <Text style={styles.actionText}>Copy text</Text>
                </Pressable>

                <Pressable onPress={() => pin(selected)} style={styles.action}>
                  <Ionicons name={selected.pinned ? 'pin' : 'pin-outline'} size={20} color={colors.textSecondary} />
                  <Text style={styles.actionText}>{selected.pinned ? 'Unpin message' : 'Pin message'}</Text>
                </Pressable>
                <Pressable onPress={() => save(selected)} style={styles.action}>
                  <Ionicons name="bookmark-outline" size={20} color={colors.textSecondary} />
                  <Text style={styles.actionText}>Save for later</Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    const messageId = selected.id;
                    setSelected(null);
                    navigation.navigate('Forward', { slug, channelId, messageId });
                  }}
                  style={styles.action}
                >
                  <Ionicons name="arrow-redo-outline" size={20} color={colors.textSecondary} />
                  <Text style={styles.actionText}>Forward message</Text>
                </Pressable>
              </>
            )}
            {canEdit && (
              <Pressable
                onPress={() => {
                  setEditing(selected);
                  setBody(selected?.body ?? '');
                  setSelected(null);
                }}
                style={styles.action}
              >
                <Ionicons name="create-outline" size={20} color={colors.textSecondary} />
                <Text style={styles.actionText}>Edit message</Text>
              </Pressable>
            )}
            {canEdit && (
              <Pressable
                onPress={() => {
                  setConfirmDelete(selected);
                  setSelected(null);
                }}
                style={styles.action}
              >
                <Ionicons name="trash-outline" size={20} color={colors.danger} />
                <Text style={[styles.actionText, styles.danger]}>Delete message</Text>
              </Pressable>
            )}
          </View>
        </Pressable>
      </Modal>

      {emojiFor && (
        <EmojiPicker
          allowCustom={emojiFor === 'text'}
          onClose={() => setEmojiFor(null)}
          onPick={(emoji) => {
            const target = emojiFor;
            setEmojiFor(null);
            if (target === 'text') insert(emoji);
            else react(target, emoji);
          }}
        />
      )}

      <Modal animationType="fade" onRequestClose={() => setScheduling(false)} transparent visible={scheduling}>
        <Pressable onPress={() => setScheduling(false)} style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Schedule message</Text>
            {SCHEDULES.map(([label, at]) => (
              <Pressable key={label} onPress={() => schedule(at())} style={styles.action}>
                <Ionicons name="time-outline" size={20} color={colors.textSecondary} />
                <Text style={styles.actionText}>{label}</Text>
              </Pressable>
            ))}
            <Pressable
              onPress={() => {
                setScheduling(false);
                setCustomWhen(true);
              }}
              style={styles.action}
            >
              <Ionicons name="calendar-outline" size={20} color={colors.textSecondary} />
              <Text style={styles.actionText}>Custom time…</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {/* Custom time: a day, then a half-hour slot that is still in the future */}
      <Modal animationType="fade" onRequestClose={() => setCustomWhen(false)} transparent visible={customWhen}>
        <Pressable onPress={() => setCustomWhen(false)} style={[styles.backdrop, { paddingBottom: keyboardHeight }]}>
          <Pressable style={[styles.sheet, styles.tallSheet]}>
            <Text style={styles.sheetTitle}>Schedule message</Text>
            <Text style={styles.sheetHint}>Time zone: {Intl.DateTimeFormat().resolvedOptions().timeZone}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.dayStrip}>
              {upcomingDays().map((day, index) => (
                <Pressable key={day.toDateString()} onPress={() => setPickDay(index)} style={[styles.dayChip, pickDay === index && styles.dayChipOn]}>
                  <Text style={[styles.dayChipText, pickDay === index && styles.dayChipTextOn]}>{dayChipLabel(day, index)}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <ScrollView style={styles.slotList}>
              {slotsFor(upcomingDays()[pickDay]).map((slot) => (
                <Pressable
                  key={slot.getTime()}
                  onPress={() => {
                    setCustomWhen(false);
                    schedule(slot);
                  }}
                  style={styles.action}
                >
                  <Text style={styles.actionText}>{slot.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</Text>
                </Pressable>
              ))}
              {slotsFor(upcomingDays()[pickDay]).length === 0 && <Text style={styles.sheetHint}>No time left today. Pick another day.</Text>}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Day chip menu: Today, Yesterday, Last week, Last month, The very beginning, a date */}
      <Modal animationType="fade" onRequestClose={() => setDayMenu(false)} transparent visible={dayMenu}>
        <Pressable onPress={() => setDayMenu(false)} style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Jump to…</Text>
            {(
              [
                ['Today', () => new Date()],
                ['Yesterday', () => new Date(Date.now() - 86400000)],
                ['Last week', () => new Date(Date.now() - 7 * 86400000)],
                ['Last month', () => new Date(new Date().setMonth(new Date().getMonth() - 1))],
              ] as [string, () => Date][]
            ).map(([label, when]) => (
              <Pressable key={label} accessibilityRole="button" onPress={() => jumpTo(when())} style={styles.action}>
                <Text style={styles.actionText}>{label}</Text>
              </Pressable>
            ))}
            <Pressable accessibilityRole="button" onPress={() => jumpTo('beginning')} style={styles.action}>
              <Text style={styles.actionText}>The very beginning</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setDayMenu(false);
                setDateText('');
                setDatePrompt(true);
              }}
              style={styles.action}
            >
              <Text style={styles.actionText}>Jump to a specific date</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      <Modal animationType="fade" onRequestClose={() => setDatePrompt(false)} transparent visible={datePrompt}>
        <View style={[styles.backdrop, { paddingBottom: keyboardHeight }]}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Jump to a specific date</Text>
            <TextInput
              accessibilityLabel="Date"
              autoFocus
              keyboardType="numbers-and-punctuation"
              maxLength={10}
              onChangeText={setDateText}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={colors.muted}
              style={styles.pollInput}
              value={dateText}
            />
            <View style={styles.sheetActions}>
              <Pressable onPress={() => setDatePrompt(false)} style={styles.sheetButton}>
                <Text style={styles.sheetButtonText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  const picked = /^\d{4}-\d{2}-\d{2}$/.test(dateText) ? new Date(`${dateText}T00:00:00`) : null;

                  if (!picked || Number.isNaN(picked.getTime())) {
                    setError('Use the format YYYY-MM-DD, like 2026-11-23.');
                    return;
                  }

                  jumpTo(picked > new Date() ? new Date() : picked);
                }}
                style={styles.sheetButton}
              >
                <Text style={[styles.sheetButtonText, { color: colors.accent }]}>Jump</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {jumping && <Text style={styles.infoText}>Loading older messages…</Text>}

      {/* Link: inserts <url|text> */}
      <Modal animationType="fade" onRequestClose={() => setLinkOpen(false)} transparent visible={linkOpen}>
        <View style={[styles.backdrop, { paddingBottom: keyboardHeight }]}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Add link</Text>
            <TextInput
              accessibilityLabel="Link text"
              onChangeText={setLinkText}
              placeholder="Text to show"
              placeholderTextColor={colors.muted}
              style={styles.pollInput}
              value={linkText}
            />
            <TextInput
              accessibilityLabel="Link address"
              autoCapitalize="none"
              autoFocus
              keyboardType="url"
              onChangeText={(text) => {
                setLinkUrl(text);
                setLinkError(null);
              }}
              placeholder="https://…"
              placeholderTextColor={colors.muted}
              style={styles.pollInput}
              value={linkUrl}
            />
            {!!linkError && <Text style={{ color: colors.danger, marginTop: 6 }}>{linkError}</Text>}
            <View style={styles.sheetActions}>
              <Pressable
                onPress={() => {
                  setLinkOpen(false);
                  setLinkError(null);
                }}
                style={styles.sheetButton}
              >
                <Text style={styles.sheetButtonText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={insertLink} style={styles.sheetButton}>
                <Text style={[styles.sheetButtonText, { color: colors.accent }]}>Add</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* New poll */}
      <Modal animationType="fade" onRequestClose={() => setPollOpen(false)} transparent visible={pollOpen}>
        <View style={[styles.backdrop, { paddingBottom: keyboardHeight }]}>
          <View style={[styles.sheet, styles.tallSheet]}>
            <Text style={styles.sheetTitle}>New poll</Text>
            <ScrollView keyboardShouldPersistTaps="handled">
              <TextInput
                accessibilityLabel="Poll question"
                maxLength={300}
                onChangeText={(text) => {
                  setPollQuestion(text);
                  setPollError(null);
                }}
                placeholder="Ask a question"
                placeholderTextColor={colors.muted}
                style={styles.pollInput}
                value={pollQuestion}
              />
              {pollOptions.map((option, index) => (
                <View key={index} style={styles.pollRow}>
                  <TextInput
                    accessibilityLabel={`Option ${index + 1}`}
                    maxLength={150}
                    onChangeText={(text) => setPollOptions((current) => current.map((item, i) => (i === index ? text : item)))}
                    placeholder={`Option ${index + 1}`}
                    placeholderTextColor={colors.muted}
                    style={[styles.pollInput, styles.pollGrow]}
                    value={option}
                  />
                  {pollOptions.length > 2 && (
                    <Pressable
                      accessibilityLabel={`Remove option ${index + 1}`}
                      onPress={() => setPollOptions((current) => current.filter((_, i) => i !== index))}
                    >
                      <Ionicons name="close-circle" size={22} color={colors.muted} />
                    </Pressable>
                  )}
                </View>
              ))}
              {pollOptions.length < 10 && (
                <Pressable accessibilityRole="button" onPress={() => setPollOptions((current) => [...current, ''])}>
                  <Text style={styles.link}>+ Add an option</Text>
                </Pressable>
              )}
              <View style={styles.pollSwitch}>
                <Text style={styles.actionText}>Allow multiple choices</Text>
                <Switch
                  onValueChange={setPollMultiple}
                  thumbColor="#ffffff"
                  trackColor={{ false: colors.line, true: colors.accent }}
                  value={pollMultiple}
                />
              </View>
            </ScrollView>
            {!!pollError && <Text style={{ color: colors.danger, marginTop: 6 }}>{pollError}</Text>}
            <View style={styles.sheetActions}>
              <Pressable
                onPress={() => {
                  setPollOpen(false);
                  setPollError(null);
                }}
                style={styles.sheetButton}
              >
                <Text style={styles.sheetButtonText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={createPoll} style={styles.sheetButton}>
                <Text style={[styles.sheetButtonText, { color: colors.accent }]}>Create poll</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* GIFs (only when the server has a Tenor key) */}
      <Modal animationType="slide" onRequestClose={() => setGifOpen(false)} transparent visible={gifOpen}>
        <Pressable onPress={() => setGifOpen(false)} style={[styles.backdrop, { paddingBottom: keyboardHeight }]}>
          <Pressable style={[styles.sheet, styles.tallSheet]}>
            <TextInput
              accessibilityLabel="Search GIFs"
              autoCapitalize="none"
              maxLength={50}
              onChangeText={setGifTerm}
              placeholder="Search GIFs"
              placeholderTextColor={colors.muted}
              style={styles.pollInput}
              value={gifTerm}
            />
            <FlatList
              data={gifs}
              keyExtractor={(item) => item.id}
              ListEmptyComponent={<Text style={styles.sheetHint}>{gifError ?? 'No GIFs found.'}</Text>}
              numColumns={2}
              renderItem={({ item }) => (
                <Pressable
                  accessibilityLabel={item.title}
                  onPress={() => sendGif(item.url)}
                  style={styles.gifCell}
                >
                  <Image source={{ uri: item.preview }} style={styles.gifImage} />
                </Pressable>
              )}
            />
          </Pressable>
        </Pressable>
      </Modal>

      {/* Remind me about this message */}
      <Modal animationType="fade" onRequestClose={() => setRemindFor(null)} transparent visible={remindFor !== null}>
        <Pressable onPress={() => setRemindFor(null)} style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Remind me about this</Text>
            {REMINDERS.map(([label, at]) => (
              <Pressable
                key={label}
                onPress={async () => {
                  const target = remindFor;
                  setRemindFor(null);
                  if (!target) return;

                  try {
                    await api(`/w/${slug}/c/${channelId}/messages/${target.id}/remind`, 'POST', { remind_at: at().toISOString() });
                    setNotice(`Reminder set: ${label.toLowerCase()}.`);
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
                style={styles.action}
              >
                <Ionicons name="alarm-outline" size={20} color={colors.textSecondary} />
                <Text style={styles.actionText}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>

      {/* Delete: show what is about to go, then ask */}
      <Modal animationType="fade" onRequestClose={() => setConfirmDelete(null)} transparent visible={confirmDelete !== null}>
        <Pressable onPress={() => setConfirmDelete(null)} style={styles.backdrop}>
          <Pressable style={styles.sheet}>
            <Text style={styles.sheetTitle}>Delete message</Text>
            <Text style={styles.sheetHint}>Are you sure you want to delete this message? This cannot be undone.</Text>
            {confirmDelete && (
              <View style={styles.previewBox}>
                <Avatar user={confirmDelete.user} size={32} />
                <View style={styles.previewBody}>
                  <Text style={styles.author}>
                    {personName(confirmDelete.user)} <Text style={styles.time}>{time(confirmDelete.created_at)}</Text>
                  </Text>
                  {!!confirmDelete.body && <RichText text={confirmDelete.body} />}
                  {confirmDelete.attachments.map((file) => (
                    <Text key={file.id} style={styles.previewFile}>
                      {file.is_image ? '🖼 ' : '📎 '}
                      {file.name}
                    </Text>
                  ))}
                </View>
              </View>
            )}
            <View style={styles.sheetActions}>
              <Pressable onPress={() => setConfirmDelete(null)} style={styles.sheetButton}>
                <Text style={styles.sheetButtonText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  const target = confirmDelete;
                  setConfirmDelete(null);
                  if (target) remove(target);
                }}
                style={styles.sheetButton}
              >
                <Text style={[styles.sheetButtonText, { color: colors.danger }]}>Delete</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const createStyles = (colors: ThemeColors, avatarSize: number = AVATAR_SIZE, compact = false, bottomInset = 0) =>
  StyleSheet.create({
    screen: { backgroundColor: colors.messageBg, flex: 1 },
    headerLinks: { alignItems: 'center', flexDirection: 'row', gap: 16 },
    headerTitleButton: { alignItems: 'center', flexDirection: 'row', gap: 4, maxWidth: 220 },
    headerTitleText: { color: colors.text, fontSize: 17, fontWeight: '700' },
    liveHuddleBadge: {
      alignItems: 'center',
      backgroundColor: colors.online,
      borderRadius: 14,
      flexDirection: 'row',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    liveHuddleBadgeText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },

    // The channel-name menu (Chat's "Add / Star / Search" + sections list), opened by tapping the header title.
    grow: { flex: 1, minWidth: 0 },
    channelMenuHeader: { alignItems: 'center', flexDirection: 'row', gap: 10, marginBottom: 12, paddingHorizontal: 16 },
    channelMenuIcon: { alignItems: 'center', backgroundColor: colors.soft, borderRadius: 8, height: 36, justifyContent: 'center', width: 36 },
    channelMenuTitle: { color: colors.text, flexShrink: 1, fontSize: 17, fontWeight: '800' },
    channelMenuSubtitle: { color: colors.textSecondary, fontSize: 13 },
    channelMenuQuickRow: { flexDirection: 'row', gap: 10, marginBottom: 16, paddingHorizontal: 16 },
    channelMenuQuickButton: {
      alignItems: 'center',
      borderColor: colors.line,
      borderRadius: 10,
      borderWidth: 1,
      flex: 1,
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'center',
      paddingVertical: 12,
    },
    channelMenuQuickText: { color: colors.text, fontSize: 15, fontWeight: '700' },
    channelMenuDivider: { backgroundColor: colors.line, height: StyleSheet.hairlineWidth, marginVertical: 4 },
    channelMenuAction: { alignItems: 'center', flexDirection: 'row', gap: 18, paddingHorizontal: 16, paddingVertical: 15 },
    channelMenuActionDisabled: { opacity: 0.4 },
    channelMenuActionSelected: { backgroundColor: colors.accent },
    channelMenuActionSelectedText: { color: colors.textBright },
    channelMenuAccessory: { color: colors.textSecondary, fontSize: 14 },
    // Anchored right below the header, like Chat's own channel-name dropdown, instead of a bottom sheet.
    channelMenuBackdrop: { backgroundColor: 'rgba(0,0,0,0.45)', flex: 1 },
    channelMenuSheet: { backgroundColor: colors.dark, borderRadius: 16, marginHorizontal: 8, paddingVertical: 16 },
    profilePopupHead: { alignItems: 'center', flexDirection: 'row', gap: 14 },
    profilePopupInfo: { flex: 1 },
    profilePopupName: { color: colors.text, fontSize: 18, fontWeight: '800' },
    profilePopupTitle: { color: colors.textSecondary, fontSize: 14, marginTop: 2 },


    // Day divider: a centred label on a hairline, the way Chat breaks up a channel.
    dayRow: { alignItems: 'center', flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
    dayLine: { backgroundColor: colors.line, flex: 1, height: 1 },
    dayLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: '700' },

    // Unread divider: a red line with "New" label
    unreadRow: { alignItems: 'center', flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingVertical: 8 },
    unreadLine: { backgroundColor: colors.danger, flex: 1, height: 1 },
    unreadLabel: { color: colors.danger, fontSize: 12, fontWeight: '700' },

    // Conversation start header
    conversationStart: {
      alignItems: 'flex-start',
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 8,
    },
    conversationAvatar: {
      marginBottom: 12,
    },
    conversationAvatarImage: {
      width: 72,
      height: 72,
      borderRadius: 8,
      backgroundColor: colors.soft,
    },
    conversationAvatarPlaceholder: {
      width: 72,
      height: 72,
      borderRadius: 8,
      backgroundColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    conversationChannelIcon: {
      width: 72,
      height: 72,
      borderRadius: 8,
      backgroundColor: colors.soft,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 12,
    },
    conversationNameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 8,
    },
    conversationName: {
      fontSize: 20,
      fontWeight: '800',
      color: colors.text,
    },
    conversationStatus: {
      fontSize: 18,
    },
    conversationDesc: {
      fontSize: 15,
      lineHeight: 22,
      color: colors.textSecondary,
      textAlign: 'left',
    },
    conversationActions: {
      marginTop: 12,
      alignSelf: 'stretch',
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
    },
    conversationActionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    conversationActionText: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.accent,
    },

    // A message opens a block; a grouped one tucks under it with no avatar or name.
    message: {
      backgroundColor: colors.messageBg,
      flexDirection: 'row',
      gap: AVATAR_GAP,
      paddingHorizontal: 16,
      paddingTop: compact ? 3 : 8,
      paddingBottom: compact ? 0 : 2,
    },
    messageGrouped: { paddingTop: 1 },
    avatarSpacer: { width: avatarSize },
    messageBody: { flex: 1, minWidth: 0 },
    meta: { alignItems: 'baseline', flexDirection: 'row', gap: 6 },
    author: { color: colors.text, fontSize: 15, fontWeight: '900' },
    appBadge: {
      backgroundColor: colors.line,
      borderRadius: 3,
      color: colors.textSecondary,
      fontSize: 10,
      fontWeight: '700',
      paddingHorizontal: 4,
      paddingVertical: 1,
    },
    time: { color: colors.muted, fontSize: 12 },
    removed: { color: colors.muted, fontStyle: 'italic' },
    tallSheet: { maxHeight: '75%' },
    infoBar: { backgroundColor: colors.soft, paddingHorizontal: 16, paddingVertical: 8 },
    infoText: { color: colors.textSecondary, fontSize: 13 },
    localTime: { color: colors.muted, fontSize: 12, paddingHorizontal: 16, paddingVertical: 4 },
    headingChip: { backgroundColor: colors.inputBg, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 6 },
    headingChipText: { color: colors.text, fontSize: 13, fontWeight: '600' },
    pollInput: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 8, borderWidth: 1, color: colors.text, fontSize: 16, marginBottom: 8, padding: 10 },
    pollRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
    pollGrow: { flex: 1 },
    pollSwitch: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 },
    gifCell: { flex: 1, padding: 3 },
    gifImage: { backgroundColor: colors.inputBg, borderRadius: 8, height: 110, width: '100%' },
    gifMessage: { borderRadius: 8, height: 180, marginTop: 4, width: 240 },
    sheetActions: { flexDirection: 'row', gap: 8, justifyContent: 'flex-end', marginTop: 12 },
    sheetButton: { paddingHorizontal: 14, paddingVertical: 8 },
    sheetButtonText: { color: colors.text, fontSize: 16, fontWeight: '600' },
    sheetHint: { color: colors.textSecondary, fontSize: 13, marginBottom: 8 },
    recordingTitle: { alignItems: 'center', flexDirection: 'row', gap: 8, justifyContent: 'center', marginBottom: 14 },
    recordingHint: { marginBottom: 0, marginTop: 12, textAlign: 'center' },
    dayStrip: { flexGrow: 0, marginBottom: 8 },
    dayChip: { backgroundColor: colors.inputBg, borderRadius: 16, marginRight: 8, paddingHorizontal: 14, paddingVertical: 8 },
    dayChipOn: { backgroundColor: colors.action },
    dayChipText: { color: colors.text, fontSize: 14, fontWeight: '600' },
    dayChipTextOn: { color: '#ffffff' },
    slotList: { flexGrow: 0 },
    previewBox: { backgroundColor: colors.inputBg, borderRadius: 10, flexDirection: 'row', gap: 10, marginVertical: 8, padding: 10 },
    previewBody: { flex: 1, minWidth: 0 },
    previewFile: { color: colors.textSecondary, fontSize: 13, marginTop: 2 },
    messagePinned: { backgroundColor: colors.soft },
    messageHighlight: { backgroundColor: colors.hoverBg },
    dayButton: { alignItems: 'center', flexDirection: 'row', gap: 4 },
    alsoHeader: { color: colors.muted, fontSize: 12, marginBottom: 2 },
    eventRow: { paddingHorizontal: 16, paddingVertical: 6 },
    buzzRow: { paddingHorizontal: 16, paddingVertical: 4 },
    earlierBox: { alignItems: 'center', gap: 8, paddingVertical: 14 },
    earlierNote: { color: colors.muted, fontSize: 14 },
    earlierBtn: { borderColor: colors.line, borderRadius: 18, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 8 },
    earlierText: { color: colors.action, fontSize: 14, fontWeight: '700' },
    cardRow: { gap: 6, paddingHorizontal: 16, paddingVertical: 8 },
    cardMeta: { color: colors.muted, fontSize: 12 },
    cardFrom: { color: colors.textSecondary, fontWeight: '800' },
    appNote: { alignItems: 'center', borderTopColor: colors.line, borderTopWidth: 1, paddingHorizontal: 16, paddingTop: 14 },
    appNoteText: { color: colors.muted, fontSize: 14, textAlign: 'center' },
    typingNote: { color: colors.muted, fontSize: 12, paddingHorizontal: 16, paddingTop: 4 },
    eventText: { color: colors.muted, fontSize: 13, textAlign: 'center' },
    huddleCard: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 8, borderWidth: 1, marginTop: 2, padding: 10 },
    huddleTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
    huddleText: { color: colors.text, fontSize: 14, marginTop: 2 },
    huddleJoin: { alignSelf: 'flex-start', backgroundColor: colors.online, borderRadius: 8, marginTop: 8, paddingHorizontal: 16, paddingVertical: 6 },
    huddleJoinText: { color: '#ffffff', fontWeight: '700' },
    poll: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 8, borderWidth: 1, gap: 6, marginTop: 4, padding: 10 },
    pollQuestion: { color: colors.text, fontSize: 15, fontWeight: '700' },
    pollOption: {
      alignItems: 'center',
      borderColor: colors.line,
      borderRadius: 8,
      borderWidth: 1,
      flexDirection: 'row',
      justifyContent: 'space-between',
      padding: 10,
    },
    pollMine: { borderColor: colors.accent, borderWidth: 2 },
    pollOptionText: { color: colors.text, flex: 1, fontSize: 14 },
    pollCount: { color: colors.muted, fontSize: 12, marginLeft: 8 },
    pollMeta: { color: colors.muted, fontSize: 12 },
    fileHint: { color: colors.muted, fontSize: 12 },
    alsoRow: { alignItems: 'center', flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 6 },
    alsoText: { color: colors.textSecondary, fontSize: 13 },
    pinnedRow: { alignItems: 'center', flexDirection: 'row', gap: 4, marginBottom: 2 },
    pinned: { color: colors.muted, fontSize: 12, fontWeight: '600' },

    card: { borderLeftWidth: 4, borderRadius: 4, backgroundColor: colors.cardBg, marginTop: 4, padding: 8, paddingLeft: 10 },
    cardTitle: { color: colors.text, fontWeight: '700' },
    field: { color: colors.text, fontSize: 15, lineHeight: 22 },
    imageContainer: { marginTop: 6 },
    attachmentCount: { color: colors.muted, fontSize: 12, marginTop: 6 },
    imageRow: { marginTop: 6 },
    imageRowContent: { gap: 6, paddingRight: 6 },
    imageTile: { backgroundColor: colors.soft, borderRadius: 8, height: 150, width: 150 },
    placeholderFill: { alignItems: 'center', flex: 1, justifyContent: 'center' },
    image: { borderRadius: 8, height: 180, width: 240, backgroundColor: colors.soft },
    imagePlaceholder: {
      width: 240,
      height: 180,
      borderRadius: 8,
      backgroundColor: colors.soft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    file: { alignItems: 'center', flexDirection: 'row', gap: 6, marginTop: 6 },
    link: { color: colors.accent, fontWeight: '600' },

    reactions: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
    reaction: {
      alignItems: 'center',
      backgroundColor: colors.soft,
      borderColor: colors.line,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: 'row',
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    reactionMine: { backgroundColor: colors.hoverBg, borderColor: colors.accent },
    reactionText: { color: colors.text, fontSize: 13 },
    reactionAdd: {
      alignItems: 'center',
      backgroundColor: colors.soft,
      borderColor: colors.line,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: 'row',
      paddingHorizontal: 7,
      paddingVertical: 3,
    },

    replyRow: { alignItems: 'center', flexDirection: 'row', gap: 3, marginTop: 4, paddingVertical: 2 },
    replyText: { color: colors.accent, fontSize: 13, fontWeight: '700' },

    error: { color: colors.danger, paddingHorizontal: 16, paddingVertical: 6 },
    editing: { backgroundColor: colors.soft, color: colors.warning, padding: 10 },
    pending: { backgroundColor: colors.soft, color: colors.text, padding: 8 },
    pendingRow: {
      alignItems: 'center',
      backgroundColor: colors.soft,
      borderTopColor: colors.line,
      borderTopWidth: 1,
      flexDirection: 'row',
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    pendingText: { color: colors.text, flex: 1, fontSize: 14 },

    filesPreview: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      paddingHorizontal: 16,
      paddingVertical: 10,
      backgroundColor: colors.dark,
      borderTopWidth: 1,
      borderTopColor: colors.line,
    },
    filePreviewItem: {
      position: 'relative',
      alignItems: 'center',
    },
    imagePreview: {
      width: 70,
      height: 70,
      borderRadius: 8,
      backgroundColor: colors.soft,
    },
    fileIconContainer: {
      width: 70,
      height: 70,
      borderRadius: 8,
      backgroundColor: colors.soft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    removeFileButton: {
      position: 'absolute',
      top: -6,
      right: -6,
      backgroundColor: colors.dark,
      borderRadius: 10,
    },
    filePreviewName: {
      color: colors.textSecondary,
      fontSize: 10,
      marginTop: 4,
      maxWidth: 70,
      textAlign: 'center',
    },

    suggestion: { backgroundColor: colors.dark, borderTopColor: colors.line, borderTopWidth: 1, paddingHorizontal: 16, paddingVertical: 10 },
    hint: { color: colors.muted, fontSize: 13 },

    formatRow: {
      alignItems: 'center',
      backgroundColor: colors.dark,
      borderTopColor: colors.line,
      borderTopWidth: 1,
      flexDirection: 'row',
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    formatText: { color: colors.textSecondary, fontSize: 16, fontWeight: '700' },
    formatBold: { fontWeight: '900' },
    formatItalic: { fontStyle: 'italic', fontWeight: '600' },
    formatUnderline: { textDecorationLine: 'underline' },
    formatStrike: { textDecorationLine: 'line-through' },
    formatQuote: { color: colors.textSecondary, fontSize: 22, fontWeight: '900', lineHeight: 24 },
    formatDivider: { backgroundColor: colors.line, height: 20, marginHorizontal: 8, width: 1 },

    composer: { backgroundColor: colors.dark, paddingHorizontal: 10 },
    composerCollapsed: { paddingBottom: 10, paddingTop: 6 },
    composerExpanded: { paddingBottom: 8, paddingTop: 6 },

    // The little grab handle Chat puts on top of the open composer.
    grabber: {
      alignSelf: 'center',
      backgroundColor: colors.line,
      borderRadius: 2,
      height: 4,
      marginBottom: 8,
      width: 36,
    },

    inputRowCollapsed: {
      alignItems: 'center',
      backgroundColor: colors.soft,
      borderRadius: 24,
      flexDirection: 'row',
      paddingHorizontal: 6,
      paddingVertical: 4,
    },
    inputRowExpanded: { backgroundColor: 'transparent' },

    input: { color: colors.text, flex: 1, fontSize: 16, maxHeight: 120, paddingHorizontal: 10, paddingVertical: 8 },
    inputExpanded: { flex: 0, paddingHorizontal: 4, paddingVertical: 4 },

    plusFilled: {
      alignItems: 'center',
      backgroundColor: colors.hoverBg,
      borderRadius: 17,
      height: 34,
      justifyContent: 'center',
      width: 34,
    },
    plusOutline: {
      alignItems: 'center',
      borderColor: colors.line,
      borderRadius: 15,
      borderWidth: 1,
      height: 30,
      justifyContent: 'center',
      marginRight: 4,
      width: 30,
    },

    toolRow: { alignItems: 'center', flexDirection: 'row', gap: 4, paddingTop: 6 },
    toolSpacer: { flex: 1 },
    tool: { paddingHorizontal: 6, paddingVertical: 4 },
    toolActive: { color: colors.accent },
    slashButton: {
      alignItems: 'center',
      borderColor: colors.line,
      borderRadius: 6,
      borderWidth: 1,
      height: 26,
      justifyContent: 'center',
      marginLeft: 2,
      width: 26,
    },
    slashText: { color: colors.textSecondary, fontSize: 15, fontWeight: '700' },

    backdrop: { backgroundColor: 'rgba(0,0,0,0.45)', flex: 1, justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.dark, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16, paddingBottom: 28 + bottomInset },
    sheetTitle: { color: colors.text, fontSize: 16, fontWeight: '800', marginBottom: 6 },
    emojiRow: {
      alignItems: 'center',
      borderBottomColor: colors.line,
      borderBottomWidth: 1,
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 12,
      marginBottom: 6,
      paddingBottom: 12,
    },
    emoji: { fontSize: 26 },
    action: { alignItems: 'center', flexDirection: 'row', gap: 14, paddingVertical: 13 },
    actionText: { color: colors.text, fontSize: 16 },
    danger: { color: colors.danger },
  });
