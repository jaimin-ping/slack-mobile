import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { launchImageLibrary } from 'react-native-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, Channel, getSession, groupDmName, personName, User } from '../api';
import { confirmAlert } from '../confirm';
import { openAttachment } from '../files';
import Ionicons, { IoniconsIconName } from '../Ionicons';
import { RootStack } from '../navigation';
import { ThemeColors } from '../theme';
import { deviceTimezone, localTimeFor } from '../timezone';
import { Avatar, useKeyboardHeight, useTheme } from '../ui';
import { cancelClip, clock, startClip, stopClip } from '../audioClips';
import { currentSlug, getMembers } from '../workspaceData';
import { getCached, setCached } from '../dataCache';
import StartHuddleConfirm from '../StartHuddleConfirm';

const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];

/** "Sep 1, 2025 (1 year 2 months ago)" for the start date on a profile. */
function startDateText(iso: string): string {
  const start = new Date(`${iso}T00:00:00`);

  if (Number.isNaN(start.getTime())) return iso;

  const now = new Date();
  let months = (now.getFullYear() - start.getFullYear()) * 12 + now.getMonth() - start.getMonth();
  if (now.getDate() < start.getDate()) months -= 1;
  months = Math.max(months, 0);

  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [
    years > 0 ? `${years} ${years === 1 ? 'year' : 'years'}` : '',
    rest > 0 ? `${rest} ${rest === 1 ? 'month' : 'months'}` : '',
  ].filter(Boolean);

  const date = start.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });

  return `${date} (${parts.length ? `${parts.join(' ')} ago` : 'this month'})`;
}

// What UserProfileScreen's own load() fills, cached together under one key (it is loaded together, so it is cached together).
interface ProfilePeopleCache {
  people: User[];
  channels: Channel[];
}

// ---------------------------------------------------------------------------
// Full profile of one person
// ---------------------------------------------------------------------------

/** Everything the workspace knows about a person: how to reach them, their local time, recent DMs. */
export function UserProfileScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'UserProfile'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug, userId } = route.params;
  const me = getSession()?.user;

  const [people, setPeople] = useState<User[]>(() => getCached<ProfilePeopleCache>(`profile:${slug}`)?.people ?? getMembers());
  const [channels, setChannels] = useState<Channel[]>(() => getCached<ProfilePeopleCache>(`profile:${slug}`)?.channels ?? []);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingHuddle, setConfirmingHuddle] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api<{ members: User[]; channels: Channel[] }>(`/w/${slug}`);
      setPeople(data.members);
      setChannels(data.channels);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoaded(true);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  // Shows whatever was cached for this workspace at once, if this screen is reused for a different
  // person's profile in the same workspace without unmounting (load() above still runs and brings it
  // current either way). The fetch is for the whole workspace's members and channels, not just this
  // person, so the cache key is the workspace, not the userId being viewed.
  useEffect(() => {
    const cached = getCached<ProfilePeopleCache>(`profile:${slug}`);
    setPeople(cached?.people ?? getMembers());
    setChannels(cached?.channels ?? []);
  }, [slug]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (people.length) setCached(`profile:${slug}`, { people, channels });
  }, [slug, people, channels]);

  const person = people.find((candidate) => candidate.id === userId);
  const isMe = userId === me?.id;

  const openDm = async (person_: User): Promise<number> => {
    const { channel_id } = await api<{ channel_id: number }>(`/w/${slug}/dm/${person_.id}`, 'POST');

    return channel_id;
  };

  const message = async () => {
    if (!person || busy) return;

    setBusy(true);
    try {
      const channelId = await openDm(person);
      navigation.navigate('Chat', {
        slug,
        channelId,
        title: personName(person),
        channelType: 'dm',
        dmUser: { id: person.id, name: person.name, avatar_url: person.avatar_url, status_emoji: person.status_emoji },
      });
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Could not open the conversation');
    } finally {
      setBusy(false);
    }
  };

  const huddle = () => {
    if (!person || busy) return;
    setConfirmingHuddle(true);
  };

  const startHuddle = async (choice: { mic: boolean; camera: boolean }) => {
    if (!person || busy) return;

    setConfirmingHuddle(false);
    setBusy(true);
    try {
      const channelId = await openDm(person);
      console.log('[HuddleDebug] PeopleScreens startHuddle -> navigate Huddle', channelId);
      navigation.navigate('Huddle', { slug, channelId, title: personName(person), ...choice, invitee: person });
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Could not start the huddle');
    } finally {
      setBusy(false);
    }
  };

  const recentDms = useMemo(
    () =>
      channels.filter(
        (channel) =>
          channel.type === 'dm' &&
          (channel.dm_user_id === userId || (channel.dm_user_id === null && !!channel.dm_user_ids?.includes(userId))),
      ),
    [channels, userId],
  );

  if (!person) {
    return (
      <View style={styles.screen}>
        <Text style={styles.empty}>{error ?? (loaded ? 'This person is not in the workspace.' : 'Loading…')}</Text>
      </View>
    );
  }

  const time = localTimeFor(person.timezone);
  const away = !!person.is_away;
  const stateText = person.in_dnd ? 'Notifications paused' : away ? 'Away' : 'Active';

  return (
    <>
    <ScrollView contentContainerStyle={styles.padded} style={styles.screen}>
      <View style={styles.head}>
        <View>
          <Avatar user={person} size={112} />
          <View style={[styles.presenceDot, { backgroundColor: away ? colors.dark : colors.online, borderColor: colors.dark }]}>
            {away && <View style={[styles.awayCore, { borderColor: colors.textSecondary }]} />}
          </View>
        </View>
        <Text style={styles.name}>
          {personName(person)}
          {isMe ? ' (you)' : ''}
        </Text>
        {personName(person) !== person.name && <Text style={styles.label}>{person.name}</Text>}
        {!!person.name_pronunciation && <Text style={styles.label}>Pronounced “{person.name_pronunciation}”</Text>}
        {!!person.title && <Text style={styles.title}>{person.title}</Text>}

        <View style={styles.badges}>
          {!!person.role && person.role !== 'member' && (
            <Text style={styles.badge}>{person.role.charAt(0).toUpperCase() + person.role.slice(1)}</Text>
          )}
          <View style={styles.stateRow}>
            <View style={[styles.dot, { backgroundColor: away ? colors.warning : colors.online }]} />
            <Text style={styles.label}>{stateText}</Text>
          </View>
        </View>

        {!!(person.status_emoji || person.status_text) && (
          <View style={styles.statusChip}>
            <Text style={styles.status} numberOfLines={1}>
              {person.status_emoji ? `${person.status_emoji}  ` : ''}
              {person.status_text}
            </Text>
          </View>
        )}
        {!!time && (
          <Text style={styles.label}>
            <Ionicons name="time-outline" size={13} color={colors.textSecondary} /> {time} local time
          </Text>
        )}
      </View>

      <View style={styles.actions}>
        {isMe ? (
          <Pressable accessibilityRole="button" onPress={() => navigation.navigate('EditProfile')} style={styles.bigButton}>
            <Ionicons name="create-outline" size={19} color="#ffffff" />
            <Text style={styles.buttonText}>Edit profile</Text>
          </Pressable>
        ) : (
          <>
            <Pressable accessibilityRole="button" disabled={busy} onPress={message} style={[styles.bigButton, busy && styles.off]}>
              <Ionicons name="chatbubble-outline" size={19} color="#ffffff" />
              <Text style={styles.buttonText}>Message</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={huddle} style={[styles.bigButton, styles.bigButtonLight, busy && styles.off]}>
              <Ionicons name="headset-outline" size={19} color={colors.text} />
              <Text style={[styles.buttonText, styles.secondaryText]}>Huddle</Text>
            </Pressable>
          </>
        )}
      </View>

      {!!person.name_recording_url && (
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            openAttachment({ url: person.name_recording_url as string, name: `${person.name}.webm`, kind: 'audio', mime: 'audio/*' }).catch(
              (e) => confirmAlert('Error', (e as Error).message || 'Could not play the recording'),
            )
          }
          style={styles.hearCard}
        >
          <View style={styles.hearIcon}>
            <Ionicons name="volume-high" size={20} color={colors.accent} />
          </View>
          <Text style={styles.link}>Hear how to say {personName(person).split(' ')[0]}’s name</Text>
        </Pressable>
      )}

      <Text style={styles.section}>Contact information</Text>
      <View style={styles.card}>
        {!!person.email && <Line icon="mail-outline" label="Email" value={person.email} onPress={() => Linking.openURL(`mailto:${person.email}`)} styles={styles} colors={colors} />}
        {!!person.phone && <Line icon="call-outline" label="Phone" value={person.phone} onPress={() => Linking.openURL(`tel:${person.phone}`)} styles={styles} colors={colors} />}
        {!!person.skype && <Line icon="logo-skype" label="Skype" value={person.skype} styles={styles} colors={colors} />}
        {!person.email && !person.phone && !person.skype && <Text style={styles.label}>No contact information.</Text>}
      </View>

      {!!person.start_date && (
        <>
          <Text style={styles.section}>About</Text>
          <View style={styles.card}>
            <Line icon="calendar-outline" label="Start date" value={startDateText(person.start_date)} styles={styles} colors={colors} />
          </View>
        </>
      )}

      {recentDms.length > 0 && (
        <>
          <Text style={styles.section}>Recent DMs</Text>
          <View style={styles.card}>
            {recentDms.map((channel) => {
              const group = channel.dm_user_id === null;
              const title = group ? groupDmName(channel, people) : personName(person);

              return (
                <Pressable
                  key={channel.id}
                  accessibilityRole="button"
                  onPress={() =>
                    navigation.navigate('Chat', {
                      slug,
                      channelId: channel.id,
                      title,
                      channelType: 'dm',
                      dmUser: group
                        ? undefined
                        : { id: person.id, name: person.name, avatar_url: person.avatar_url, status_emoji: person.status_emoji },
                    })
                  }
                  style={styles.line}
                >
                  <Ionicons name={group ? 'people-outline' : 'chatbubble-outline'} size={18} color={colors.textSecondary} />
                  <Text numberOfLines={1} style={styles.value}>{title}</Text>
                  {!!channel.unread && <Text style={styles.count}>{channel.unread}</Text>}
                </Pressable>
              );
            })}
          </View>
        </>
      )}
    </ScrollView>
    <StartHuddleConfirm
      onCancel={() => setConfirmingHuddle(false)}
      onStart={startHuddle}
      target={confirmingHuddle ? { name: personName(person), isDm: true, dmUser: person } : null}
    />
    </>
  );
}

function Line({
  icon,
  label,
  value,
  onPress,
  styles,
  colors,
}: {
  icon: IoniconsIconName;
  label: string;
  value: string;
  onPress?: () => void;
  styles: ReturnType<typeof createStyles>;
  colors: ThemeColors;
}) {
  const body = (
    <View style={styles.line}>
      <Ionicons name={icon} size={18} color={colors.textSecondary} />
      <View style={styles.lineText}>
        <Text style={styles.label}>{label}</Text>
        <Text style={[styles.value, onPress && styles.link]}>{value}</Text>
      </View>
    </View>
  );

  return onPress ? (
    <Pressable accessibilityRole="link" onPress={onPress}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

// ---------------------------------------------------------------------------
// Edit my own profile
// ---------------------------------------------------------------------------

interface Me extends User {
  display_name?: string | null;
  title?: string | null;
  phone?: string | null;
  timezone?: string | null;
  name_pronunciation?: string | null;
  skype?: string | null;
  start_date?: string | null;
}

type Form = {
  name: string;
  display_name: string;
  title: string;
  name_pronunciation: string;
  timezone: string;
  phone: string;
  skype: string;
  start_date: string;
};

const FIELDS: (keyof Form)[] = ['name', 'display_name', 'title', 'name_pronunciation', 'timezone', 'phone', 'skype', 'start_date'];

const COMMON_ZONES = [
  'UTC', 'Africa/Cairo', 'Africa/Johannesburg', 'Africa/Lagos', 'Africa/Nairobi', 'America/Anchorage', 'America/Argentina/Buenos_Aires',
  'America/Bogota', 'America/Chicago', 'America/Denver', 'America/Halifax', 'America/Los_Angeles', 'America/Mexico_City', 'America/New_York',
  'America/Phoenix', 'America/Sao_Paulo', 'America/Toronto', 'America/Vancouver', 'Asia/Bangkok', 'Asia/Dhaka', 'Asia/Dubai', 'Asia/Hong_Kong',
  'Asia/Jakarta', 'Asia/Karachi', 'Asia/Kathmandu', 'Asia/Kolkata', 'Asia/Manila', 'Asia/Seoul', 'Asia/Shanghai', 'Asia/Singapore', 'Asia/Tehran',
  'Asia/Tokyo', 'Atlantic/Reykjavik', 'Australia/Adelaide', 'Australia/Brisbane', 'Australia/Perth', 'Australia/Sydney', 'Europe/Amsterdam',
  'Europe/Athens', 'Europe/Berlin', 'Europe/Dublin', 'Europe/Istanbul', 'Europe/Lisbon', 'Europe/London', 'Europe/Madrid', 'Europe/Moscow',
  'Europe/Paris', 'Europe/Rome', 'Europe/Stockholm', 'Europe/Zurich', 'Pacific/Auckland', 'Pacific/Honolulu',
];

function allZones(): string[] {
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone');

    if (supported && supported.length > 0) return supported;
  } catch {
    // Older runtimes have no list; the common zones below cover most people.
  }

  return COMMON_ZONES;
}

const validDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const date = new Date(`${value}T00:00:00`);

  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && date <= new Date() && value > '1950-01-01';
};

const toForm = (me: Me): Form => ({
  name: me.name ?? '',
  display_name: me.display_name ?? '',
  title: me.title ?? '',
  name_pronunciation: me.name_pronunciation ?? '',
  timezone: me.timezone ?? '',
  phone: me.phone ?? '',
  skype: me.skype ?? '',
  start_date: me.start_date ?? '',
});

/** Name, titles, contact details, photo and time zone: the same fields as the web "Edit your profile". */
export function EditProfileScreen({ navigation }: NativeStackScreenProps<RootStack, 'EditProfile'>) {
  const { colors } = useTheme();
  const keyboardHeight = useKeyboardHeight();
  const navBarHeight = useSafeAreaInsets().bottom;
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [me, setMe] = useState<Me | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [recording, setRecording] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [zoneSearch, setZoneSearch] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  // Seconds recorded so far while the name recording is running, else null.
  const [nameSecs, setNameSecs] = useState<number | null>(null);
  const [nameBusy, setNameBusy] = useState(false);

  // Leaving the screen mid-recording must not leave the microphone open.
  useEffect(() => () => {
    cancelClip();
  }, []);

  const device = deviceTimezone();

  const load = useCallback(async () => {
    try {
      const current = await api<Me>('/me');
      setMe(current);
      setForm((existing) => existing ?? toForm(current));
      // The workspace list knows whether a name recording exists. Ask for it fresh: the copy Home loaded
      // earlier does not know about a recording made (or removed) since.
      const slug = currentSlug();
      const fresh = slug ? await api<{ members: User[] }>(`/w/${slug}`).catch(() => null) : null;
      const mine = (fresh?.members ?? getMembers()).find((member) => member.id === current.id);

      setRecording(mine?.name_recording_url ?? null);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const original = useMemo(() => (me ? toForm(me) : null), [me]);
  const changed = useMemo(
    () => (form && original ? FIELDS.filter((field) => form[field].trim() !== original[field].trim()) : []),
    [form, original],
  );

  const zones = useMemo(() => {
    const needle = zoneSearch.trim().toLowerCase().replace(/\s+/g, '_');

    return allZones().filter((zone) => zone.toLowerCase().includes(needle)).slice(0, 80);
  }, [zoneSearch]);

  if (!form || !original) {
    return (
      <View style={styles.screen}>
        <Text style={styles.empty}>{error ?? 'Loading…'}</Text>
      </View>
    );
  }

  const set = (field: keyof Form) => (value: string) => setForm((current) => (current ? { ...current, [field]: value } : current));

  const dateProblem = form.start_date.trim() !== '' && !validDate(form.start_date.trim());
  const nameProblem = form.name.trim() === '';

  const save = async () => {
    if (changed.length === 0 || saving || dateProblem || nameProblem) return;

    // Only what changed goes to the server; an empty value clears the field.
    const payload: Record<string, string> = {};
    changed.forEach((field) => {
      payload[field] = form[field].trim();
    });

    setSaving(true);
    setError(null);
    try {
      await api('/me/profile', 'PATCH', payload);
      navigation.goBack();
    } catch (e) {
      setError((e as Error).message || 'Could not save your profile.');
      setSaving(false);
    }
  };

  const changePhoto = async () => {
    const result = await launchImageLibrary({ mediaType: 'photo', quality: 0.8, maxWidth: 1024, maxHeight: 1024, selectionLimit: 1 });
    const asset = result.assets?.[0];

    if (result.didCancel || !asset?.uri) return;

    if (asset.type && !PHOTO_TYPES.includes(asset.type)) {
      setError('Use a PNG, JPG or WebP photo.');
      return;
    }
    if (asset.fileSize && asset.fileSize > MAX_PHOTO_BYTES) {
      setError('Photos can be 2 MB at most.');
      return;
    }

    const body = new FormData();
    body.append('photo', { uri: asset.uri, name: asset.fileName ?? 'photo.jpg', type: asset.type ?? 'image/jpeg' } as unknown as Blob);

    setPhotoBusy(true);
    setError(null);
    try {
      await api('/me/avatar', 'POST', body);
      await load();
    } catch (e) {
      setError((e as Error).message || 'Could not upload the photo.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const removePhoto = () =>
    confirmAlert('Remove photo', 'Your photo will be replaced by your initial.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setPhotoBusy(true);
          try {
            await api('/me/avatar', 'DELETE');
            await load();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setPhotoBusy(false);
          }
        },
      },
    ]);

  // About 10 seconds saying your name; the server keeps up to 1 MB (an AAC clip this short is far smaller).
  const NAME_SECONDS = 10;

  const startNameRecording = async () => {
    setError(null);
    try {
      setNameSecs(0);
      await startClip(setNameSecs, NAME_SECONDS, () => finishNameRecording());
    } catch (e) {
      setNameSecs(null);
      setError((e as Error).message || 'Could not start recording.');
    }
  };

  const finishNameRecording = async () => {
    setNameBusy(true);
    try {
      const clip = await stopClip();

      setNameSecs(null);

      const body = new FormData();
      body.append('recording', { uri: clip.uri, name: 'name-recording.m4a', type: clip.type } as unknown as Blob);
      await api('/me/name-recording', 'POST', body);
      setRecording('recorded');
    } catch (e) {
      setNameSecs(null);
      setError((e as Error).message || 'Could not save the name recording.');
    } finally {
      setNameBusy(false);
    }
  };

  const cancelNameRecording = async () => {
    await cancelClip();
    setNameSecs(null);
  };

  const removeRecording = () =>
    confirmAlert('Remove name recording', 'People will no longer hear how to say your name.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await api('/me/name-recording', 'DELETE');
            setRecording(null);
          } catch (e) {
            setError((e as Error).message);
          }
        },
      },
    ]);

  const cannotSave = changed.length === 0 || saving || dateProblem || nameProblem;

  // The screen already stops above the system buttons; the keyboard covers the rest, so lift the form (and its
  // Save bar) by the keyboard's own height.
  const keyboardOnly = Math.max(0, keyboardHeight - navBarHeight);

  return (
    <View style={[styles.screen, { paddingBottom: keyboardOnly }]}>
    <ScrollView contentContainerStyle={styles.padded} keyboardShouldPersistTaps="handled" style={styles.scroll}>
      {me && (
        <View style={styles.head}>
          <Avatar user={me} size={112} />
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={photoBusy} onPress={changePhoto} style={styles.pill}>
              <Ionicons name="camera-outline" size={17} color={colors.text} />
              <Text style={styles.pillText}>{photoBusy ? 'Working…' : me.avatar_url ? 'Change photo' : 'Upload photo'}</Text>
            </Pressable>
            {!!me.avatar_url && (
              <Pressable accessibilityRole="button" disabled={photoBusy} onPress={removePhoto} style={styles.pill}>
                <Ionicons name="trash-outline" size={17} color={colors.danger} />
                <Text style={[styles.pillText, { color: colors.danger }]}>Remove</Text>
              </Pressable>
            )}
          </View>
        </View>
      )}

      {error && <Text style={styles.error}>{error}</Text>}

      <Text style={styles.sectionTitle}>About you</Text>
      <Field label="Full name" value={form.name} onChangeText={set('name')} maxLength={255} styles={styles} colors={colors} problem={nameProblem ? 'Your name cannot be empty.' : undefined} />
      <Field label="Display name" value={form.display_name} onChangeText={set('display_name')} maxLength={80} hint="Shown instead of your full name." styles={styles} colors={colors} />
      <Field label="Title" value={form.title} onChangeText={set('title')} maxLength={80} styles={styles} colors={colors} />
      <Field label="Name pronunciation" value={form.name_pronunciation} onChangeText={set('name_pronunciation')} maxLength={100} hint="For example “Zoh-ee”." styles={styles} colors={colors} />

      <View style={styles.field}>
        <Text style={styles.label}>Time zone</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setZoneSearch('');
            setPicking(true);
          }}
          style={styles.input}
        >
          <Text style={form.timezone ? styles.value : styles.label}>{form.timezone || 'Not set'}</Text>
        </Pressable>
        {!!device && form.timezone !== device && (
          <Pressable accessibilityRole="button" onPress={() => set('timezone')(device)}>
            <Text style={styles.link}>Use this phone’s time zone ({device})</Text>
          </Pressable>
        )}
      </View>

      <Text style={styles.sectionTitle}>Contact</Text>
      <Field label="Phone" value={form.phone} onChangeText={set('phone')} maxLength={30} keyboardType="phone-pad" styles={styles} colors={colors} />
      <Field label="Skype" value={form.skype} onChangeText={set('skype')} maxLength={100} autoCapitalize="none" styles={styles} colors={colors} />
      <Field
        label="Start date"
        value={form.start_date}
        onChangeText={set('start_date')}
        maxLength={10}
        placeholder="YYYY-MM-DD"
        keyboardType="numbers-and-punctuation"
        hint="Format YYYY-MM-DD, not in the future."
        problem={dateProblem ? 'Enter a real date like 2025-09-01.' : undefined}
        styles={styles}
        colors={colors}
      />

      <View style={styles.field}>
        <Text style={styles.label}>Email</Text>
        <View style={[styles.input, styles.locked]}>
          <Text style={styles.label}>{me?.email}</Text>
        </View>
        <Text style={styles.hint}>Your email address cannot be changed here.</Text>
      </View>

      <Text style={styles.sectionTitle}>Name recording</Text>
      <View style={styles.recCard}>
        <View style={styles.recIcon}>
          <Ionicons name={nameSecs !== null ? 'mic' : 'mic-outline'} size={22} color={nameSecs !== null ? colors.danger : colors.textSecondary} />
        </View>
        <View style={styles.grow}>
          {nameSecs !== null ? (
            <>
              <Text style={styles.value}>Recording… {clock(nameSecs)} / {clock(NAME_SECONDS)}</Text>
              <View style={styles.recActions}>
                <Pressable accessibilityRole="button" onPress={finishNameRecording} style={styles.pill}>
                  <Text style={styles.pillText}>Stop & save</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={cancelNameRecording} style={styles.pill}>
                  <Text style={[styles.pillText, { color: colors.danger }]}>Cancel</Text>
                </Pressable>
              </View>
            </>
          ) : (
            <>
              <Text style={styles.value}>{recording ? 'You have recorded your name' : 'How do you say your name?'}</Text>
              <Text style={styles.hint}>Up to {NAME_SECONDS} seconds. People can tap 🔊 on your profile to hear it.</Text>
              <View style={styles.recActions}>
                <Pressable accessibilityRole="button" disabled={nameBusy} onPress={startNameRecording} style={styles.pill}>
                  <Text style={styles.pillText}>{nameBusy ? 'Saving…' : recording ? 'Record again' : 'Record'}</Text>
                </Pressable>
                {!!recording && (
                  <Pressable accessibilityRole="button" onPress={removeRecording} style={styles.pill}>
                    <Text style={[styles.pillText, { color: colors.danger }]}>Remove</Text>
                  </Pressable>
                )}
              </View>
            </>
          )}
        </View>
      </View>

      {!!me && (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            const slug = currentSlug();

            if (slug) navigation.navigate('UserProfile', { slug, userId: me.id });
          }}
          style={styles.viewAs}
        >
          <Ionicons name="eye-outline" size={18} color={colors.accent} />
          <Text style={styles.link}>View as others see me</Text>
        </Pressable>
      )}

      <Modal animationType="slide" onRequestClose={() => setPicking(false)} transparent visible={picking}>
        <View style={[styles.backdrop, { paddingBottom: keyboardHeight }]}>
          <View style={[styles.sheet, { paddingBottom: 16 + (keyboardHeight ? 0 : navBarHeight) }]}>
            <Text style={styles.sheetTitle}>Time zone</Text>
            <TextInput
              accessibilityLabel="Search time zones"
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={setZoneSearch}
              placeholder="Search, for example Kolkata"
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={zoneSearch}
            />
            <FlatList
              data={[
                ...(device && !zoneSearch.trim() ? [{ key: `device:${device}`, zone: device, label: `This phone (${device})` }] : []),
                ...(!zoneSearch.trim() ? [{ key: 'none', zone: '', label: 'Not set' }] : []),
                ...zones.map((zone) => ({ key: zone, zone, label: zone })),
              ]}
              keyboardShouldPersistTaps="handled"
              keyExtractor={(item) => item.key}
              renderItem={({ item }) => (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    set('timezone')(item.zone);
                    setPicking(false);
                  }}
                  style={styles.zoneRow}
                >
                  <Text style={styles.value}>{item.label}</Text>
                  {form.timezone === item.zone && <Ionicons name="checkmark" size={18} color={colors.accent} />}
                </Pressable>
              )}
              style={styles.zoneList}
            />
            <Pressable accessibilityRole="button" onPress={() => setPicking(false)} style={styles.plain}>
              <Text style={styles.link}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScrollView>

    {/* Save stays in reach while the form scrolls */}
    <View style={styles.footer}>
      <Pressable accessibilityRole="button" disabled={cannotSave} onPress={save} style={[styles.saveButton, cannotSave && styles.off]}>
        <Text style={styles.buttonText}>{saving ? 'Saving…' : changed.length ? `Save ${changed.length} ${changed.length === 1 ? 'change' : 'changes'}` : 'Save'}</Text>
      </Pressable>
    </View>
    </View>
  );
}

function Field({
  label,
  value,
  onChangeText,
  maxLength,
  hint,
  problem,
  placeholder,
  keyboardType,
  autoCapitalize,
  styles,
  colors,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  maxLength: number;
  hint?: string;
  problem?: string;
  placeholder?: string;
  keyboardType?: React.ComponentProps<typeof TextInput>['keyboardType'];
  autoCapitalize?: React.ComponentProps<typeof TextInput>['autoCapitalize'];
  styles: ReturnType<typeof createStyles>;
  colors: ThemeColors;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize={autoCapitalize}
        keyboardType={keyboardType}
        maxLength={maxLength}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        style={[styles.input, !!problem && styles.inputBad]}
        value={value}
      />
      {problem ? <Text style={styles.error}>{problem}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { backgroundColor: colors.dark, flex: 1 },
    scroll: { flex: 1 },
    padded: { gap: 14, padding: 16 },
    presenceDot: { borderRadius: 13, borderWidth: 3, bottom: 2, height: 26, position: 'absolute', right: 2, width: 26 },
    awayCore: { borderRadius: 7, borderWidth: 2, height: 14, left: 3, position: 'absolute', top: 3, width: 14 },
    statusChip: { backgroundColor: colors.inputBg, borderRadius: 18, marginVertical: 4, maxWidth: '92%', paddingHorizontal: 14, paddingVertical: 7 },
    bigButton: { alignItems: 'center', backgroundColor: colors.action, borderRadius: 24, flexDirection: 'row', gap: 8, paddingHorizontal: 22, paddingVertical: 12 },
    bigButtonLight: { backgroundColor: colors.cardBg, borderColor: colors.line, borderWidth: 1 },
    hearCard: { alignItems: 'center', alignSelf: 'center', backgroundColor: colors.cardBg, borderRadius: 24, flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingVertical: 10 },
    hearIcon: { alignItems: 'center', backgroundColor: colors.inputBg, borderRadius: 14, height: 28, justifyContent: 'center', width: 28 },
    sectionTitle: { color: colors.textSecondary, fontSize: 12, fontWeight: '800', letterSpacing: 0.8, marginTop: 8, textTransform: 'uppercase' },
    pill: { alignItems: 'center', backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 18, borderWidth: 1, flexDirection: 'row', gap: 6, paddingHorizontal: 14, paddingVertical: 9 },
    pillText: { color: colors.text, fontSize: 14, fontWeight: '700' },
    recCard: { backgroundColor: colors.cardBg, borderRadius: 14, flexDirection: 'row', gap: 12, padding: 14 },
    recIcon: { alignItems: 'center', backgroundColor: colors.inputBg, borderRadius: 10, height: 40, justifyContent: 'center', width: 40 },
    recActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
    viewAs: { alignItems: 'center', alignSelf: 'center', flexDirection: 'row', gap: 6, padding: 8 },
    footer: { backgroundColor: colors.dark, borderTopColor: colors.line, borderTopWidth: 1, padding: 12 },
    saveButton: { alignItems: 'center', backgroundColor: colors.action, borderRadius: 12, paddingVertical: 14 },
    grow: { flex: 1, minWidth: 0 },
    empty: { color: colors.muted, padding: 24, textAlign: 'center' },
    head: { alignItems: 'center', gap: 6 },
    name: { color: colors.text, fontSize: 22, fontWeight: '700', marginTop: 8, textAlign: 'center' },
    title: { color: colors.textSecondary, fontSize: 16, textAlign: 'center' },
    status: { color: colors.text, fontSize: 15 },
    badges: { alignItems: 'center', flexDirection: 'row', gap: 10 },
    badge: { backgroundColor: colors.inputBg, borderRadius: 10, color: colors.textSecondary, fontSize: 12, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 2 },
    stateRow: { alignItems: 'center', flexDirection: 'row', gap: 6 },
    dot: { borderRadius: 5, height: 10, width: 10 },
    label: { color: colors.textSecondary, fontSize: 13 },
    value: { color: colors.text, flexShrink: 1, fontSize: 16 },
    link: { color: colors.accent, fontSize: 15, fontWeight: '600' },
    actions: { alignItems: 'center', flexDirection: 'row', gap: 10, justifyContent: 'center' },
    button: { alignItems: 'center', backgroundColor: colors.action, borderRadius: 8, paddingHorizontal: 18, paddingVertical: 11 },
    buttonText: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
    secondary: { backgroundColor: colors.inputBg },
    secondaryText: { color: colors.text },
    plain: { padding: 8 },
    off: { opacity: 0.4 },
    danger: { color: colors.danger, fontSize: 15, fontWeight: '600' },
    listen: { alignItems: 'center', flexDirection: 'row', gap: 8, justifyContent: 'center' },
    section: { color: colors.textSecondary, fontSize: 13, fontWeight: '700', marginTop: 6 },
    card: { backgroundColor: colors.cardBg, borderRadius: 10, gap: 4, padding: 12 },
    line: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingVertical: 8 },
    lineText: { flex: 1, minWidth: 0 },
    count: { backgroundColor: colors.danger, borderRadius: 9, color: '#ffffff', fontSize: 12, overflow: 'hidden', paddingHorizontal: 7, paddingVertical: 1 },
    field: { gap: 6 },
    input: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 8, borderWidth: 1, color: colors.text, fontSize: 16, padding: 10 },
    inputBad: { borderColor: colors.danger },
    locked: { opacity: 0.7 },
    hint: { color: colors.muted, fontSize: 12 },
    error: { color: colors.danger, fontSize: 13 },
    backdrop: { backgroundColor: 'rgba(0,0,0,0.6)', flex: 1, justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.cardBg, borderTopLeftRadius: 16, borderTopRightRadius: 16, gap: 10, height: '75%', padding: 16 },
    sheetTitle: { color: colors.text, fontSize: 17, fontWeight: '700' },
    zoneList: { flex: 1 },
    zoneRow: { alignItems: 'center', borderBottomColor: colors.line, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 12 },
  });
