import notifee, { AuthorizationStatus } from '@notifee/react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { api, User } from '../api';
import { confirmAlert } from '../confirm';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStack } from '../navigation';
import { showTestBuzz } from '../buzz';
import { readBuzzLog } from '../buzzLog';
import { runBuzzSetup } from '../buzzSetup';
import { applySoundChoice, registerForNotifications, showTestNotification } from '../notifications';
import {
  channelIdFor,
  loadSoundChoices,
  optionFor,
  optionsFor,
  playPreview,
  ChannelKind,
  SOUND_TITLES,
  SoundKind,
  SoundOption,
  saveSoundChoice,
  stopPreview,
} from '../notificationSounds';
import { useTheme } from '../ui';
import { ThemeColors } from '../theme';
import { getCached, setCached } from '../dataCache';

const NOTIFICATIONS_CACHE_KEY = 'myNotifications';

const PAUSES: [number, string][] = [
  [30, '30 minutes'],
  [60, '1 hour'],
  [480, '8 hours'],
  [1440, '24 hours'],
  [0, 'Resume notifications'],
];

export default function NotificationsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [me, setMe] = useState<User | null>(() => getCached<User>(NOTIFICATIONS_CACHE_KEY) ?? null);
  const [keywords, setKeywords] = useState(() => getCached<User>(NOTIFICATIONS_CACHE_KEY)?.notification_keywords ?? '');
  const [from, setFrom] = useState(() => getCached<User>(NOTIFICATIONS_CACHE_KEY)?.dnd_from ?? '');
  const [to, setTo] = useState(() => getCached<User>(NOTIFICATIONS_CACHE_KEY)?.dnd_to ?? '');
  const [sounds, setSounds] = useState<Record<SoundKind, string>>({ message: 'pingchat', call: 'pingchat', ringback: 'pingchat' });
  const [picking, setPicking] = useState<SoundKind | null>(null);

  useEffect(() => {
    loadSoundChoices().then(setSounds);

    return () => stopPreview();
  }, []);

  const loadMe = useCallback(async () => {
    try {
      const current = await api<User>('/me');
      setMe(current);
      setKeywords(current.notification_keywords ?? '');
      setFrom(current.dnd_from ?? '');
      setTo(current.dnd_to ?? '');
    } catch (e) {
      setNote((e as Error).message);
    }
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  // Keeps the cache current for next time (this screen has no params that vary its data, so one key covers it).
  useEffect(() => {
    if (me) setCached(NOTIFICATIONS_CACHE_KEY, me);
  }, [me]);

  // The server needs the theme with every preference save, and fields that are left out stay as they are.
  const savePreferences = async (changes: Record<string, unknown>, done: string) => {
    try {
      await api('/me/preferences', 'PUT', { theme: me?.theme ?? 'system', ...changes });
      await loadMe();
      setNote(done);
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Could not save');
    }
  };

  // An older server does not send the theme, and saving without it would overwrite the web app's theme.
  const ready = !!me?.theme;
  const validTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  const pausedUntil = me?.dnd_until && new Date(me.dnd_until) > new Date() ? new Date(me.dnd_until) : null;

  const checkPermission = useCallback(async () => {
    try {
      const settings = await notifee.getNotificationSettings();
      setAllowed(settings.authorizationStatus === AuthorizationStatus.AUTHORIZED);
    } catch {
      setAllowed(null);
    }
  }, []);

  useEffect(() => {
    checkPermission();
    // Coming back from the system settings screen should refresh the status.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') checkPermission();
    });

    return () => subscription.remove();
  }, [checkPermission]);

  const pause = async (minutes: number, label: string) => {
    try {
      await api('/me/pause', 'POST', { minutes });
      await loadMe();
      setNote(minutes ? `Notifications paused for ${label}.` : 'Notifications resumed.');
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Could not change the pause');
    }
  };

  const enable = async () => {
    const result = await registerForNotifications();
    await checkPermission();
    setNote(result.message);
  };

  // Picking a sound plays it, saves it on this phone, makes its notification channel, and tells the server.
  const choose = async (kind: SoundKind, option: SoundOption) => {
    setSounds((current) => ({ ...current, [kind]: option.id }));
    playPreview(option);

    try {
      await saveSoundChoice(kind, option.id);
      // The ringback only plays on this phone; a message or call sound also needs its channel and the server told.
      if (kind !== 'ringback') await applySoundChoice(kind, option.id);
      setNote(`${SOUND_TITLES[kind]} set to ${option.label}.`);
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Could not change the sound');
    }
  };

  const closePicker = () => {
    stopPreview();
    setPicking(null);
  };

  const sendTest = async (kind: ChannelKind) => {
    try {
      await showTestNotification(kind);
      setNote(`A test ${kind === 'message' ? 'message' : 'call'} notification was sent to this phone.`);
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Could not show the notification');
    }
  };

  return (
    <ScrollView style={styles.screen}>
      {/* Push permission on this phone */}
      <Text style={styles.sectionTitle}>Push notifications on this phone</Text>
      <View style={styles.section}>
        <View style={styles.row}>
          <View style={styles.rowContent}>
            <Text style={styles.rowTitle}>
              {allowed === null ? 'Status unknown' : allowed ? 'Allowed' : 'Turned off'}
            </Text>
            <Text style={styles.rowSubtitle}>
              {allowed
                ? 'Messages, mentions and replies reach this phone.'
                : 'Allow notifications to hear about new messages when the app is closed.'}
            </Text>
          </View>
        </View>

        <View style={styles.divider} />

        <Pressable style={styles.row} onPress={enable}>
          <View style={styles.rowContent}>
            <Text style={styles.rowTitle}>Register this phone</Text>
            <Text style={styles.rowSubtitle}>Ask for permission and send this phone's token to the server</Text>
          </View>
          <Text style={styles.chevron}>›</Text>
        </Pressable>

        <View style={styles.divider} />

        <Pressable style={styles.row} onPress={() => notifee.openNotificationSettings().catch(() => {})}>
          <View style={styles.rowContent}>
            <Text style={styles.rowTitle}>System notification settings</Text>
            <Text style={styles.rowSubtitle}>Sound, vibration and banners for Ping Chat</Text>
          </View>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
      </View>

      {/* Sounds (Android: every sound is its own notification channel) */}
      {Platform.OS === 'android' && (
        <>
          <Text style={styles.sectionTitle}>Sounds</Text>
          <View style={styles.section}>
            <Pressable accessibilityLabel="Message sound" accessibilityRole="button" style={styles.row} onPress={() => setPicking('message')}>
              <View style={styles.rowContent}>
                <Text style={styles.rowTitle}>Message sound</Text>
                <Text style={styles.rowSubtitle}>{optionFor('message', sounds.message).label}</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>

            <View style={styles.divider} />

            <Pressable accessibilityLabel="Call sound" accessibilityRole="button" style={styles.row} onPress={() => setPicking('call')}>
              <View style={styles.rowContent}>
                <Text style={styles.rowTitle}>Call sound</Text>
                <Text style={styles.rowSubtitle}>{optionFor('call', sounds.call).label} - used when someone starts a huddle</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>

            <View style={styles.divider} />

            <Pressable accessibilityLabel="Outgoing ringback" accessibilityRole="button" style={styles.row} onPress={() => setPicking('ringback')}>
              <View style={styles.rowContent}>
                <Text style={styles.rowTitle}>Outgoing ringback</Text>
                <Text style={styles.rowSubtitle}>{optionFor('ringback', sounds.ringback).label} - what you hear while waiting for someone to join</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>

            <View style={styles.divider} />

            <Pressable accessibilityRole="button" style={styles.row} onPress={() => sendTest('message')}>
              <View style={styles.rowContent}>
                <Text style={styles.rowTitle}>Send a test message notification</Text>
                <Text style={styles.rowSubtitle}>Hear your message sound now</Text>
              </View>
            </Pressable>

            <View style={styles.divider} />

            <Pressable accessibilityRole="button" style={styles.row} onPress={() => sendTest('call')}>
              <View style={styles.rowContent}>
                <Text style={styles.rowTitle}>Send a test call notification</Text>
                <Text style={styles.rowSubtitle}>Hear your call sound now</Text>
              </View>
            </Pressable>

            {Platform.OS === 'android' && (
              <>
                <View style={styles.divider} />

                {__DEV__ && (
                  <>
                    <Pressable accessibilityRole="button" style={styles.row} onPress={() => navigation.navigate('CardsPreview')}>
                      <View style={styles.rowContent}>
                        <Text style={styles.rowTitle}>Preview Ping Team cards</Text>
                        <Text style={styles.rowSubtitle}>Debug builds only: every card with sample data</Text>
                      </View>
                    </Pressable>
                    <View style={styles.divider} />
                  </>
                )}

                <Pressable accessibilityRole="button" style={styles.row} onPress={() => runBuzzSetup().catch(() => {})}>
                  <View style={styles.rowContent}>
                    <Text style={styles.rowTitle}>Ring with the screen off</Text>
                    <Text style={styles.rowSubtitle}>Check the phone settings that let buzzes and calls ring in the background</Text>
                  </View>
                </Pressable>

                <View style={styles.divider} />

                <Pressable
                  accessibilityRole="button"
                  style={styles.row}
                  onPress={async () => {
                    const log = await readBuzzLog();

                    Share.share({ message: log || 'The buzz log is empty.', title: 'Buzz log' }).catch(() => {});
                  }}
                >
                  <View style={styles.rowContent}>
                    <Text style={styles.rowTitle}>Share the buzz log</Text>
                    <Text style={styles.rowSubtitle}>What happened to buzzes on this phone, to find out why one did not show</Text>
                  </View>
                </Pressable>

                <View style={styles.divider} />

                <Pressable
                  accessibilityRole="button"
                  style={styles.row}
                  onPress={async () => {
                    try {
                      // The full-screen alert, the way a buzz looks and sounds with the app open.
                      showTestBuzz();
                      setNote('The buzz alert is on screen. Answer it to close it.');
                    } catch (e) {
                      confirmAlert('Error', (e as Error).message || 'Could not schedule the test buzz');
                    }
                  }}
                >
                  <View style={styles.rowContent}>
                    <Text style={styles.rowTitle}>Test buzz alert</Text>
                    <Text style={styles.rowSubtitle}>See and hear the full-screen buzz alert on this phone</Text>
                  </View>
                </Pressable>
              </>
            )}
          </View>
        </>
      )}

      <Modal animationType="fade" onRequestClose={closePicker} transparent visible={picking !== null}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>{picking ? SOUND_TITLES[picking] : ''}</Text>
            <ScrollView style={styles.sheetList}>
              {picking &&
                optionsFor(picking).map((option) => {
                  const on = sounds[picking] === option.id;

                  return (
                    <Pressable
                      key={option.id}
                      accessibilityLabel={option.label}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      onPress={() => choose(picking, option)}
                      style={styles.sheetRow}
                    >
                      <View style={[styles.soundRadio, on && styles.soundRadioOn]}>{on && <View style={styles.soundRadioDot} />}</View>
                      <Text style={styles.rowTitle}>{option.label}</Text>
                    </Pressable>
                  );
                })}
            </ScrollView>
            {picking && picking !== 'ringback' && (
              <Pressable
                accessibilityRole="button"
                onPress={() => notifee.openNotificationSettings(channelIdFor(picking, sounds[picking])).catch(() => {})}
                style={styles.sheetLink}
              >
                <Text style={styles.sheetLinkText}>Choose any tone from your phone...</Text>
              </Pressable>
            )}
            <Pressable accessibilityRole="button" onPress={closePicker} style={styles.sheetDone}>
              <Text style={styles.sheetDoneText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {me && !ready && (
        <Text style={styles.note}>Your server needs the latest update before these settings can be changed here.</Text>
      )}

      {/* Email */}
      <Text style={styles.sectionTitle}>Email</Text>
      <View style={styles.section}>
        <View style={styles.row}>
          <View style={styles.rowContent}>
            <Text style={styles.rowTitle}>Email me about missed messages</Text>
            <Text style={styles.rowSubtitle}>Mentions, replies, keywords and DMs you have not read for 10 minutes</Text>
          </View>
          <Switch
            disabled={!ready}
            onValueChange={(value) => savePreferences({ email_notifications: value }, value ? 'Email notifications are on.' : 'Email notifications are off.')}
            trackColor={{ false: colors.line, true: colors.accent }}
            thumbColor="#ffffff"
            value={me?.email_notifications ?? true}
          />
        </View>
      </View>

      {/* Keywords */}
      <Text style={styles.sectionTitle}>My keywords</Text>
      <View style={styles.section}>
        <View style={styles.block}>
          <Text style={styles.rowSubtitle}>Get notified when a message contains one of these words. Separate them with commas.</Text>
          <TextInput
            accessibilityLabel="Notification keywords"
            autoCapitalize="none"
            maxLength={500}
            onChangeText={setKeywords}
            placeholder="deploy, invoice"
            placeholderTextColor={colors.muted}
            style={styles.input}
            value={keywords}
          />
          <Pressable
            accessibilityRole="button"
            disabled={!ready || keywords.trim() === (me.notification_keywords ?? '')}
            onPress={() => savePreferences({ notification_keywords: keywords.trim() || null }, 'Keywords saved.')}
            style={[styles.save, (!ready || keywords.trim() === (me.notification_keywords ?? '')) && styles.saveOff]}
          >
            <Text style={styles.saveText}>Save keywords</Text>
          </Pressable>
        </View>
      </View>

      {/* Daily schedule */}
      <Text style={styles.sectionTitle}>Notification schedule</Text>
      <View style={styles.section}>
        <View style={styles.block}>
          <Text style={styles.rowSubtitle}>
            No notifications between these times every day{me?.timezone ? ` (${me.timezone})` : ''}. Use 24-hour time, like 22:00.
          </Text>
          <View style={styles.timeRow}>
            <TextInput
              accessibilityLabel="From"
              keyboardType="numbers-and-punctuation"
              maxLength={5}
              onChangeText={setFrom}
              placeholder="22:00"
              placeholderTextColor={colors.muted}
              style={[styles.input, styles.time]}
              value={from}
            />
            <Text style={styles.rowTitle}>to</Text>
            <TextInput
              accessibilityLabel="To"
              keyboardType="numbers-and-punctuation"
              maxLength={5}
              onChangeText={setTo}
              placeholder="07:00"
              placeholderTextColor={colors.muted}
              style={[styles.input, styles.time]}
              value={to}
            />
          </View>
          <View style={styles.timeRow}>
            <Pressable
              accessibilityRole="button"
              disabled={!ready || !validTime(from) || !validTime(to)}
              onPress={() => savePreferences({ dnd_from: from, dnd_to: to }, 'Schedule saved.')}
              style={[styles.save, (!ready || !validTime(from) || !validTime(to)) && styles.saveOff]}
            >
              <Text style={styles.saveText}>Save schedule</Text>
            </Pressable>
            {!!(me?.dnd_from && me?.dnd_to) && (
              <Pressable
                accessibilityRole="button"
                onPress={() => savePreferences({ dnd_from: null, dnd_to: null }, 'Schedule removed.')}
                style={styles.clear}
              >
                <Text style={styles.clearText}>Remove schedule</Text>
              </Pressable>
            )}
          </View>
        </View>
      </View>

      {/* Pause */}
      <Text style={styles.sectionTitle}>Pause notifications</Text>
      {pausedUntil && (
        <Text style={styles.note}>Paused until {pausedUntil.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.</Text>
      )}
      <View style={styles.section}>
        {PAUSES.map(([minutes, label], index) => (
          <View key={minutes}>
            {index > 0 && <View style={styles.divider} />}
            <Pressable style={styles.row} onPress={() => pause(minutes, label)}>
              <View style={styles.rowContent}>
                <Text style={styles.rowTitle}>{minutes ? `Pause for ${label}` : label}</Text>
              </View>
            </Pressable>
          </View>
        ))}
      </View>

      {note && <Text style={styles.note}>{note}</Text>}

      <Text style={styles.hint}>
        To change how a single channel or conversation notifies you, open it, tap the info button and choose All, Mentions or Nothing.
      </Text>

      <View style={{ height: 40 }} />
    </ScrollView>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: {
      backgroundColor: colors.dark,
      flex: 1,
    },
    sectionTitle: {
      color: colors.muted,
      fontSize: 13,
      fontWeight: '600',
      marginTop: 24,
      marginBottom: 8,
      marginHorizontal: 16,
      textTransform: 'uppercase',
    },
    section: {
      backgroundColor: colors.cardBg,
      borderColor: colors.line,
      borderRadius: 12,
      borderWidth: 1,
      marginHorizontal: 16,
      overflow: 'hidden',
    },
    backdrop: { backgroundColor: 'rgba(0,0,0,0.6)', flex: 1, justifyContent: 'center', padding: 24 },
    sheet: { backgroundColor: colors.cardBg, borderRadius: 16, maxHeight: '80%', padding: 18 },
    sheetTitle: { color: colors.text, fontSize: 18, fontWeight: '700', marginBottom: 8 },
    sheetList: { flexGrow: 0 },
    sheetRow: { alignItems: 'center', flexDirection: 'row', gap: 14, paddingVertical: 13 },
    soundRadio: { alignItems: 'center', borderColor: colors.muted, borderRadius: 11, borderWidth: 2, height: 22, justifyContent: 'center', width: 22 },
    soundRadioOn: { borderColor: colors.accent },
    soundRadioDot: { backgroundColor: colors.accent, borderRadius: 6, height: 12, width: 12 },
    sheetLink: { paddingVertical: 12 },
    sheetLinkText: { color: colors.accent, fontSize: 15, fontWeight: '600' },
    sheetDone: { alignItems: 'center', backgroundColor: colors.action, borderRadius: 10, marginTop: 4, paddingVertical: 12 },
    sheetDoneText: { color: '#ffffff', fontSize: 16, fontWeight: '700' },
    row: {
      alignItems: 'center',
      flexDirection: 'row',
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    rowContent: {
      flex: 1,
    },
    rowTitle: {
      color: colors.text,
      fontSize: 16,
    },
    rowSubtitle: {
      color: colors.muted,
      fontSize: 13,
      marginTop: 2,
    },
    chevron: {
      color: colors.muted,
      fontSize: 20,
    },
    note: {
      color: colors.accent,
      fontSize: 14,
      marginHorizontal: 16,
      marginTop: 12,
    },
    block: { gap: 10, padding: 14 },
    input: {
      backgroundColor: colors.inputBg,
      borderColor: colors.line,
      borderRadius: 8,
      borderWidth: 1,
      color: colors.text,
      fontSize: 16,
      padding: 10,
    },
    time: { flex: 1, textAlign: 'center' },
    timeRow: { alignItems: 'center', flexDirection: 'row', gap: 10 },
    save: { alignItems: 'center', backgroundColor: colors.action, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 10 },
    saveOff: { opacity: 0.4 },
    saveText: { color: '#ffffff', fontWeight: '700' },
    clear: { paddingHorizontal: 8, paddingVertical: 10 },
    clearText: { color: colors.danger, fontWeight: '600' },
    hint: {
      color: colors.muted,
      fontSize: 13,
      lineHeight: 18,
      marginHorizontal: 16,
      marginTop: 20,
    },
    divider: {
      backgroundColor: colors.line,
      height: StyleSheet.hairlineWidth,
      marginLeft: 16,
    },
    radio: {
      width: 24,
      height: 24,
      borderRadius: 12,
      borderWidth: 2,
      borderColor: colors.line,
      alignItems: 'center',
      justifyContent: 'center',
    },
    radioSelected: {
      borderColor: colors.accent,
    },
    radioInner: {
      width: 12,
      height: 12,
      borderRadius: 6,
      backgroundColor: colors.accent,
    },
  });
