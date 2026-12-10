import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { launchImageLibrary } from 'react-native-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, deleteAccount, getSession, personName, User } from '../api';
import { confirmAlert } from '../confirm';
import Ionicons, { IoniconsIconName } from '../Ionicons';
import { RootStack } from '../navigation';
import { ThemeColors } from '../theme';
import { localTimeFor } from '../timezone';
import { Avatar, useKeyboardHeight, useTheme } from '../ui';
import { currentSlug } from '../workspaceData';
import { getCached, setCached } from '../dataCache';

const PRESETS: [string, string][] = [
  ['📅', 'In a meeting'],
  ['🚌', 'Commuting'],
  ['🤒', 'Out sick'],
  ['🌴', 'Vacationing'],
  ['🏡', 'Working remotely'],
];

const PAUSES: [number, string][] = [
  [30, '30 minutes'],
  [60, '1 hour'],
  [480, '8 hours'],
  [1440, '24 hours'],
];

const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

type Sheet = 'status' | 'pause' | null;

// What ProfileScreen's own load() fills, cached together under one key. "mine" (status, away, role) comes
// from the current workspace's bootstrap, so the key includes it; "me" (from /me) is the same everywhere.
interface MyProfileCache {
  me: User;
  mine: User | null;
}

/** Who I am, how I appear to others, and the quick switches (status, away, pause) in one place. */
export function ProfileScreen({ onSignOut }: { onSignOut: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();

  const profileCacheKey = `myProfile:${currentSlug() ?? 'none'}`;
  const [me, setMe] = useState<User | null>(() => getCached<MyProfileCache>(profileCacheKey)?.me ?? getSession()?.user ?? null);
  // What the workspace knows about me (status, away, role); /me has the rest.
  const [mine, setMine] = useState<User | null>(() => getCached<MyProfileCache>(profileCacheKey)?.mine ?? null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [emoji, setEmoji] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );

  const load = useCallback(async () => {
    try {
      const current = await api<User>('/me');
      setMe(current);

      const slug = currentSlug();
      const bootstrap = slug ? await api<{ members: User[] }>(`/w/${slug}`).catch(() => null) : null;

      setMine(bootstrap?.members.find((member) => member.id === current.id) ?? null);
    } catch {
      // The saved session still has enough to draw the screen.
    }
  }, []);

  // Refreshes when coming back from "Edit profile", so a change shows straight away.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  // Shows whatever was cached for this workspace at once, if this screen is reused for a different one
  // without unmounting (load() above still runs and brings it current either way).
  useEffect(() => {
    const cached = getCached<MyProfileCache>(profileCacheKey);
    setMe(cached?.me ?? getSession()?.user ?? null);
    setMine(cached?.mine ?? null);
  }, [profileCacheKey]);

  // Keeps the cache current for next time.
  useEffect(() => {
    if (me) setCached(profileCacheKey, { me, mine });
  }, [profileCacheKey, me, mine]);

  const away = !!mine?.is_away;
  const role = mine?.role;
  const clock = localTimeFor(me?.timezone);
  const pausedUntil = me?.dnd_until && new Date(me.dnd_until) > new Date() ? new Date(me.dnd_until) : null;
  const hasStatus = !!(mine?.status_emoji || mine?.status_text);

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      say(done);
      await load();
    } catch (e) {
      say((e as Error).message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const openStatus = () => {
    setEmoji(mine?.status_emoji ?? '');
    setText(mine?.status_text ?? '');
    setSheet('status');
  };

  const saveStatus = async (nextEmoji: string, nextText: string, done: string) => {
    setSheet(null);
    await run(() => api('/me/status', 'PATCH', { status_emoji: nextEmoji.trim() || null, status_text: nextText.trim() || null }), done);
  };

  const toggleAway = (value: boolean) => {
    // Optimistic: the switch moves at once and snaps back if the server refuses.
    setMine((current) => (current ? { ...current, is_away: value } : current));
    run(() => api('/me/away', 'POST'), value ? 'You are set as away.' : 'You are active.');
  };

  const pause = (minutes: number, label: string) => {
    setSheet(null);
    run(() => api('/me/pause', 'POST', { minutes }), minutes ? `Notifications paused for ${label}.` : 'Notifications resumed.');
  };

  const changePhoto = async () => {
    const result = await launchImageLibrary({ mediaType: 'photo', quality: 0.8, maxWidth: 1024, maxHeight: 1024, selectionLimit: 1 });
    const asset = result.assets?.[0];

    if (result.didCancel || !asset?.uri) return;

    if (asset.type && !PHOTO_TYPES.includes(asset.type)) {
      say('Use a PNG, JPG or WebP photo.');

      return;
    }

    if (asset.fileSize && asset.fileSize > MAX_PHOTO_BYTES) {
      say('Photos can be 2 MB at most.');

      return;
    }

    const form = new FormData();
    form.append('photo', { uri: asset.uri, name: asset.fileName ?? 'photo.jpg', type: asset.type ?? 'image/jpeg' } as unknown as Blob);

    setPhotoBusy(true);
    await run(() => api('/me/avatar', 'POST', form), 'Photo updated.');
    setPhotoBusy(false);
  };

  const confirmSignOut = () =>
    confirmAlert('Sign out', 'You will need to sign in again on this phone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: onSignOut },
    ]);

  const deleteMyAccount = async () => {
    setBusy(true);
    try {
      await deleteAccount();
      await onSignOut();
    } catch (e) {
      setBusy(false);
      confirmAlert('Could not delete your account', (e as Error).message || 'Something went wrong. Try again.');
    }
  };

  const confirmDeleteAccount = () =>
    confirmAlert(
      'Delete your account',
      'This permanently deletes your account and cannot be undone. Your messages stay in their conversations, shown as from a deleted user.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete account', style: 'destructive', onPress: deleteMyAccount },
      ],
    );

  if (!me) {
    return (
      <View style={styles.screen}>
        <Text style={styles.empty}>Loading…</Text>
      </View>
    );
  }

  const display = personName(me);
  const subtitle = [me.title, role && role !== 'member' ? role.charAt(0).toUpperCase() + role.slice(1) : null].filter(Boolean).join(' · ');

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={[styles.padded, { paddingBottom: 96 }]} keyboardShouldPersistTaps="handled">
        {/* Who I am */}
        <View style={styles.hero}>
          <Pressable accessibilityLabel="Change photo" accessibilityRole="button" disabled={photoBusy} onPress={changePhoto} style={styles.avatarWrap}>
            <Avatar user={me} size={112} />
            <View style={[styles.presence, { backgroundColor: away ? colors.dark : colors.online, borderColor: colors.dark }]}>
              {away && <View style={[styles.awayRing, { borderColor: colors.textSecondary }]} />}
            </View>
            <View style={[styles.cameraBadge, { backgroundColor: colors.accent }]}>
              <Ionicons name="camera" size={15} color="#ffffff" />
            </View>
          </Pressable>

          <Text style={styles.name}>{display}</Text>
          {display !== me.name && <Text style={styles.sub}>{me.name}</Text>}
          {!!subtitle && <Text style={styles.sub}>{subtitle}</Text>}

          <Pressable accessibilityRole="button" onPress={openStatus} style={[styles.statusPill, hasStatus && styles.statusPillOn]}>
            {hasStatus ? (
              <Text style={styles.statusText} numberOfLines={1}>
                {mine?.status_emoji ? `${mine.status_emoji}  ` : ''}
                {mine?.status_text ?? ''}
              </Text>
            ) : (
              <>
                <Ionicons name="happy-outline" size={16} color={colors.textSecondary} />
                <Text style={styles.statusEmpty}>Set a status</Text>
              </>
            )}
          </Pressable>

          <Text style={styles.meta}>{me.email}</Text>
          {!!(clock || me.timezone) && (
            <Text style={styles.meta}>
              {clock ? `${clock} local time` : ''}
              {clock && me.timezone ? ' · ' : ''}
              {me.timezone ?? ''}
            </Text>
          )}
        </View>

        {/* Quick switches */}
        <View style={styles.card}>
          <View style={styles.row}>
            <Icon name="moon-outline" colors={colors} />
            <View style={styles.grow}>
              <Text style={styles.rowTitle}>Away</Text>
              <Text style={styles.rowHint}>{away ? 'You are set as away.' : 'You are active.'}</Text>
            </View>
            <Switch accessibilityLabel="Set yourself as away" disabled={busy} onValueChange={toggleAway} value={away} />
          </View>
          <Divider colors={colors} />
          <Row
            colors={colors}
            hint={pausedUntil ? `Paused until ${pausedUntil.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'Notifications are on'}
            icon="notifications-off-outline"
            onPress={() => setSheet('pause')}
            title="Pause notifications"
          />
        </View>

        {/* Account */}
        <View style={styles.card}>
          <Row colors={colors} icon="person-outline" onPress={() => navigation.navigate('EditProfile')} title="Edit profile" />
          <Divider colors={colors} />
          <Row colors={colors} hint={photoBusy ? 'Uploading…' : undefined} icon="camera-outline" onPress={changePhoto} title="Change photo" />
          <Divider colors={colors} />
          <Row colors={colors} icon="notifications-outline" onPress={() => navigation.navigate('Notifications')} title="Notifications" />
          <Divider colors={colors} />
          <Row colors={colors} icon="settings-outline" onPress={() => navigation.navigate('Preferences')} title="Preferences" />
        </View>

        <Pressable accessibilityRole="button" disabled={busy} onPress={confirmSignOut} style={styles.signOut}>
          <Ionicons name="log-out-outline" size={20} color={colors.danger} />
          <Text style={styles.signOutText}>Sign out</Text>
        </Pressable>

        <Pressable accessibilityRole="button" disabled={busy} onPress={confirmDeleteAccount} style={styles.deleteAccount}>
          <Text style={styles.deleteAccountText}>Delete account</Text>
        </Pressable>
      </ScrollView>

      {!!toast && (
        <View pointerEvents="none" style={[styles.toast, { bottom: 24 + insets.bottom }]}>
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      )}

      {/* Status: type one, or pick a ready-made one */}
      <Modal animationType="fade" onRequestClose={() => setSheet(null)} transparent visible={sheet === 'status'}>
        <Pressable onPress={() => setSheet(null)} style={[styles.backdrop, { paddingBottom: keyboardHeight }]}>
          <Pressable style={[styles.sheet, { paddingBottom: 20 + (keyboardHeight ? 0 : insets.bottom) }]}>
            <Text style={styles.sheetTitle}>Update your status</Text>
            <View style={styles.statusInputs}>
              <TextInput
                accessibilityLabel="Status emoji"
                maxLength={4}
                onChangeText={setEmoji}
                placeholder="🙂"
                placeholderTextColor={colors.muted}
                style={[styles.input, styles.emojiInput]}
                value={emoji}
              />
              <TextInput
                accessibilityLabel="Status text"
                maxLength={100}
                onChangeText={setText}
                placeholder="What's your status?"
                placeholderTextColor={colors.muted}
                style={[styles.input, styles.grow]}
                value={text}
              />
            </View>
            <View style={styles.presets}>
              {PRESETS.map(([icon, label]) => (
                <Pressable
                  key={label}
                  accessibilityRole="button"
                  onPress={() => {
                    setEmoji(icon);
                    setText(label);
                  }}
                  style={styles.preset}
                >
                  <Text style={styles.presetText}>
                    {icon} {label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.sheetActions}>
              {hasStatus && (
                <Pressable accessibilityRole="button" onPress={() => saveStatus('', '', 'Status cleared.')} style={styles.sheetButton}>
                  <Text style={[styles.sheetButtonText, { color: colors.danger }]}>Clear status</Text>
                </Pressable>
              )}
              <View style={styles.grow} />
              <Pressable accessibilityRole="button" onPress={() => setSheet(null)} style={styles.sheetButton}>
                <Text style={styles.sheetButtonText}>Cancel</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => saveStatus(emoji, text, 'Status saved.')} style={styles.sheetButton}>
                <Text style={[styles.sheetButtonText, { color: colors.accent }]}>Save</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Pause */}
      <Modal animationType="fade" onRequestClose={() => setSheet(null)} transparent visible={sheet === 'pause'}>
        <Pressable onPress={() => setSheet(null)} style={styles.backdrop}>
          <Pressable style={[styles.sheet, { paddingBottom: 12 + insets.bottom }]}>
            <Text style={styles.sheetTitle}>Pause notifications</Text>
            {PAUSES.map(([minutes, label]) => (
              <Pressable key={minutes} accessibilityRole="button" onPress={() => pause(minutes, label)} style={styles.option}>
                <Ionicons name="time-outline" size={20} color={colors.textSecondary} />
                <Text style={styles.optionText}>For {label}</Text>
              </Pressable>
            ))}
            {!!pausedUntil && (
              <Pressable accessibilityRole="button" onPress={() => pause(0, '')} style={styles.option}>
                <Ionicons name="notifications-outline" size={20} color={colors.accent} />
                <Text style={[styles.optionText, { color: colors.accent }]}>Resume notifications</Text>
              </Pressable>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

function Icon({ name, colors }: { name: IoniconsIconName; colors: ThemeColors }) {
  return (
    <View style={[iconStyles.box, { backgroundColor: colors.inputBg }]}>
      <Ionicons name={name} size={20} color={colors.textSecondary} />
    </View>
  );
}

function Divider({ colors }: { colors: ThemeColors }) {
  return <View style={[iconStyles.divider, { backgroundColor: colors.line }]} />;
}

function Row({
  icon,
  title,
  hint,
  onPress,
  colors,
}: {
  icon: IoniconsIconName;
  title: string;
  hint?: string;
  onPress: () => void;
  colors: ThemeColors;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={iconStyles.row}>
      <Icon colors={colors} name={icon} />
      <View style={iconStyles.grow}>
        <Text style={[iconStyles.title, { color: colors.text }]}>{title}</Text>
        {!!hint && <Text style={[iconStyles.hint, { color: colors.textSecondary }]}>{hint}</Text>}
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

const iconStyles = StyleSheet.create({
  row: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  grow: { flex: 1, minWidth: 0 },
  title: { fontSize: 16, fontWeight: '600' },
  hint: { fontSize: 13, marginTop: 2 },
  box: { alignItems: 'center', borderRadius: 10, height: 36, justifyContent: 'center', width: 36 },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 62 },
});

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { backgroundColor: colors.dark, flex: 1 },
    padded: { gap: 16, padding: 16 },
    empty: { color: colors.textSecondary, padding: 24, textAlign: 'center' },
    grow: { flex: 1, minWidth: 0 },
    hero: { alignItems: 'center', gap: 4, paddingTop: 8 },
    avatarWrap: { marginBottom: 8 },
    presence: { borderRadius: 13, borderWidth: 3, bottom: 2, height: 26, position: 'absolute', right: 2, width: 26 },
    awayRing: { borderRadius: 7, borderWidth: 2, height: 14, left: 3, position: 'absolute', top: 3, width: 14 },
    cameraBadge: { alignItems: 'center', borderRadius: 14, bottom: 2, height: 28, justifyContent: 'center', left: 2, position: 'absolute', width: 28 },
    name: { color: colors.text, fontSize: 24, fontWeight: '800', textAlign: 'center' },
    sub: { color: colors.textSecondary, fontSize: 15, textAlign: 'center' },
    meta: { color: colors.muted, fontSize: 13, textAlign: 'center' },
    statusPill: {
      alignItems: 'center',
      alignSelf: 'center',
      borderColor: colors.line,
      borderRadius: 18,
      borderWidth: 1,
      flexDirection: 'row',
      gap: 6,
      marginVertical: 8,
      maxWidth: '92%',
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    statusPillOn: { backgroundColor: colors.inputBg, borderColor: colors.inputBg },
    statusText: { color: colors.text, fontSize: 15 },
    statusEmpty: { color: colors.textSecondary, fontSize: 15 },
    card: { backgroundColor: colors.cardBg, borderRadius: 14, overflow: 'hidden' },
    row: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
    rowTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
    rowHint: { color: colors.textSecondary, fontSize: 13, marginTop: 2 },
    signOut: {
      alignItems: 'center',
      alignSelf: 'stretch',
      borderColor: colors.danger,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'center',
      paddingVertical: 13,
    },
    signOutText: { color: colors.danger, fontSize: 16, fontWeight: '700' },
    deleteAccount: { alignItems: 'center', paddingVertical: 14 },
    deleteAccountText: { color: colors.muted, fontSize: 14, fontWeight: '600' },
    toast: { alignItems: 'center', left: 16, position: 'absolute', right: 16 },
    toastText: {
      backgroundColor: colors.text,
      borderRadius: 20,
      color: colors.dark,
      fontSize: 14,
      overflow: 'hidden',
      paddingHorizontal: 16,
      paddingVertical: 10,
      textAlign: 'center',
    },
    backdrop: { backgroundColor: 'rgba(0,0,0,0.5)', flex: 1, justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.dark, borderTopLeftRadius: 18, borderTopRightRadius: 18, gap: 12, padding: 18 },
    sheetTitle: { color: colors.text, fontSize: 18, fontWeight: '800' },
    statusInputs: { flexDirection: 'row', gap: 8 },
    input: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 10, borderWidth: 1, color: colors.text, fontSize: 16, padding: 10 },
    emojiInput: { fontSize: 20, textAlign: 'center', width: 58 },
    presets: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    preset: { backgroundColor: colors.inputBg, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8 },
    presetText: { color: colors.text, fontSize: 14 },
    sheetActions: { alignItems: 'center', flexDirection: 'row', gap: 4, marginTop: 4 },
    sheetButton: { paddingHorizontal: 12, paddingVertical: 8 },
    sheetButtonText: { color: colors.text, fontSize: 16, fontWeight: '700' },
    option: { alignItems: 'center', flexDirection: 'row', gap: 14, paddingVertical: 13 },
    optionText: { color: colors.text, fontSize: 16 },
  });
