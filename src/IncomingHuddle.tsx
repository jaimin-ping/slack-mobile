import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { startRing, stopRing } from './ringtone';
import { api } from './api';
import Ionicons from './Ionicons';
import { getMedia, huddleSupported, Stream, Track, VideoView } from './webrtc';
import { markHuddleEnded, markHuddleStarted } from './activeHuddles';
import { getActiveHuddle, HuddleRing, onHuddleAction, onHuddleNote, onHuddleRing, ringHuddle } from './huddleRing';
import { hideCallNotification, showCallNotification } from './notifications';
import { listenUser } from './realtime';
import { ThemeColors } from './theme';
import { useTheme } from './ui';
import { getChannelMeta } from './workspaceData';

/** It rings for 45 seconds, the same as the web app, then gives up quietly. */
const RING_MS = 45000;
const VIBRATION = [0, 700, 1300];

/**
 * The incoming-call sheet. Huddles are joined, not answered: someone starts one, the rest of the
 * conversation hears it ring, and anyone can tap Join. Mounted once, above the navigator.
 */
export default function IncomingHuddle({
  onJoin,
}: {
  onJoin: (ring: HuddleRing, choice: { mic: boolean; camera: boolean; speaker?: boolean }) => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [ring, setRing] = useState<HuddleRing | null>(null);
  // Mirrors `ring` for the live "huddle.ended" listener below, which needs the current value without
  // being stale (its effect only runs once, on mount).
  const ringRef = useRef<HuddleRing | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [mic, setMic] = useState(true);
  const [camera, setCamera] = useState(false);
  const [preview, setPreview] = useState<Stream | null>(null);

  // The camera preview runs only while the sheet is open and the camera is switched on.
  useEffect(() => {
    if (!ring || !camera || !huddleSupported) return;

    let stream: Stream | null = null;
    let cancelled = false;

    getMedia({ video: { facingMode: 'user' } })
      .then((opened: Stream) => {
        if (cancelled) {
          opened.getTracks().forEach((track: Track) => track.stop());
          return;
        }
        stream = opened;
        setPreview(opened);
      })
      .catch(() => setCamera(false));

    return () => {
      cancelled = true;
      stream?.getTracks().forEach((track: Track) => track.stop());
      setPreview(null);
    };
  }, [ring, camera]);

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    Vibration.cancel();
    stopRing();
    hideCallNotification().catch(() => {});
    ringRef.current = null;
    setRing(null);
  };

  const start = (next: HuddleRing) => {
    // Never ring for the huddle this person is already in.
    if (getActiveHuddle() === next.channelId) return;

    // Already accepted on the native lock-screen call screen: join at once, instead of asking again.
    if (next.autoJoin) {
      onJoin(next, { mic: true, camera: false, speaker: next.speaker });
      return;
    }

    if (timer.current) clearTimeout(timer.current);
    setMic(true);
    setCamera(false);
    ringRef.current = next;
    setRing(next);
    Vibration.vibrate(VIBRATION, true);
    startRing(0.8);
    showCallNotification({ by: next.by, title: next.title, invited: next.invited }).catch(() => {});
    timer.current = setTimeout(stop, RING_MS);
  };

  useEffect(() => {
    const offRing = onHuddleRing(start);

    // "Add people" asks someone by name; that rings even in a muted conversation.
    const offInvite = listenUser<{ channel_id: number; by: { id: number; name: string } }>('huddle.started', (event) => {
      markHuddleStarted(event.channel_id);

      const meta = getChannelMeta(event.channel_id);

      if (meta) {
        ringHuddle({ slug: meta.slug, channelId: event.channel_id, title: meta.title, by: event.by.name, byId: event.by.id, invited: true });
      }
    });

    // Answers to a huddle this person started show for a few seconds.
    const offNote = onHuddleNote((text) => {
      if (noteTimer.current) clearTimeout(noteTimer.current);
      setNote(text);
      noteTimer.current = setTimeout(() => setNote(null), 4000);
    });

    // The caller hung up (or the huddle otherwise ended) before this sheet was answered: stop ringing
    // at once instead of waiting out the full 45 seconds (Huddle::announceEnded on the server).
    const offEnded = listenUser<{ channel_id: number }>('huddle.ended', (event) => {
      markHuddleEnded(event.channel_id);

      if (ringRef.current?.channelId === event.channel_id) stop();
    });

    // The call-style notification's own Accept/Decline buttons (ringRef, not the `ring` state, for the
    // same reason offEnded above uses it: this effect only runs once, so `ring` here would always be stale).
    const offAction = onHuddleAction((action) => {
      const current = ringRef.current;

      if (!current) return;

      if (action === 'accept') {
        stop();
        onJoin(current, { mic: true, camera: false });

        return;
      }

      api(`/w/${current.slug}/c/${current.channelId}/huddle/reply`, 'POST', { to: current.byId, status: action === 'soon' ? 'soon' : 'declined' }).catch(() => {});
      stop();
    });

    return () => {
      offRing();
      offInvite();
      offNote();
      offEnded();
      offAction();
      if (noteTimer.current) clearTimeout(noteTimer.current);
      stop();
    };
    // start/stop only touch refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tells the person who started the huddle, then stops ringing.
  const reply = (status: 'declined' | 'soon') => {
    if (!ring) return;

    api(`/w/${ring.slug}/c/${ring.channelId}/huddle/reply`, 'POST', { to: ring.byId, status }).catch(() => {});
    stop();
  };

  const noteBar = note ? (
    <View pointerEvents="none" style={[styles.noteWrap, { bottom: insets.bottom + 24 }]}>
      <Text accessibilityLiveRegion="polite" style={styles.note}>
        {note}
      </Text>
    </View>
  ) : null;

  if (!ring) return noteBar;

  return (
    <>
      <Modal animationType="slide" onRequestClose={() => reply('declined')} transparent visible>
        <View style={styles.backdrop}>
          <View style={[styles.sheet, { paddingBottom: insets.bottom + 20 }]}>
            <View style={styles.handle} />

            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{ring.by.charAt(0).toUpperCase()}</Text>
            </View>
            <Text style={styles.name}>{ring.by}</Text>
            <Text style={styles.subtitle}>
              {ring.invited ? 'is inviting you to a huddle...' : 'started a huddle...'}
            </Text>
            <Text style={styles.channelTitle}>{ring.title}</Text>

            {camera && (
              <View style={styles.preview}>{preview && <VideoView mirror stream={preview} style={styles.previewVideo} />}</View>
            )}

            {huddleSupported && (
              <View style={styles.toggles}>
                <Pressable
                  accessibilityLabel={mic ? 'Join with microphone on' : 'Join with microphone off'}
                  accessibilityRole="button"
                  onPress={() => setMic(!mic)}
                  style={[styles.toggle, !mic && styles.toggleOff]}
                >
                  <Ionicons name={mic ? 'mic' : 'mic-off'} size={20} color={colors.text} />
                </Pressable>
                <Pressable
                  accessibilityLabel={camera ? 'Join with camera on' : 'Join with camera off'}
                  accessibilityRole="button"
                  onPress={() => setCamera(!camera)}
                  style={[styles.toggle, !camera && styles.toggleOff]}
                >
                  <Ionicons name={camera ? 'videocam' : 'videocam-off'} size={20} color={colors.text} />
                </Pressable>
              </View>
            )}

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const joining = ring;
                const choice = { mic, camera };
                stop();
                onJoin(joining, choice);
              }}
              style={[styles.sheetButton, styles.join]}
            >
              <Ionicons color="#ffffff" name="headset" size={20} />
              <Text style={styles.joinText}>Join huddle</Text>
            </Pressable>

            <Pressable accessibilityRole="button" onPress={() => reply('soon')} style={[styles.sheetButton, styles.outline]}>
              <Ionicons color={colors.text} name="time-outline" size={20} />
              <Text style={styles.outlineText}>Be there soon</Text>
            </Pressable>

            <Pressable accessibilityRole="button" onPress={() => reply('declined')} style={[styles.sheetButton, styles.outline]}>
              <Ionicons color={colors.text} name="close" size={20} />
              <Text style={styles.outlineText}>Decline</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      {noteBar}
    </>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { backgroundColor: 'rgba(0,0,0,0.6)', flex: 1, justifyContent: 'flex-end' },
    sheet: {
      alignItems: 'center',
      backgroundColor: colors.cardBg,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingHorizontal: 20,
      paddingTop: 10,
      width: '100%',
    },
    handle: { backgroundColor: colors.line, borderRadius: 3, height: 5, marginBottom: 16, width: 40 },
    avatar: {
      alignItems: 'center',
      backgroundColor: colors.accent,
      borderRadius: 40,
      height: 80,
      justifyContent: 'center',
      width: 80,
    },
    avatarText: { color: '#ffffff', fontSize: 32, fontWeight: '700' },
    name: { color: colors.text, fontSize: 20, fontWeight: '700', marginTop: 12, textAlign: 'center' },
    subtitle: { color: colors.textSecondary, fontSize: 15, marginTop: 2, textAlign: 'center' },
    channelTitle: { color: colors.textSecondary, fontSize: 13, marginTop: 2, textAlign: 'center' },
    preview: { backgroundColor: '#000000', borderRadius: 12, height: 180, marginTop: 14, overflow: 'hidden', width: '100%' },
    previewVideo: { height: '100%', width: '100%' },
    toggles: { flexDirection: 'row', gap: 16, marginTop: 14 },
    toggle: { alignItems: 'center', backgroundColor: colors.inputBg, borderRadius: 26, height: 52, justifyContent: 'center', width: 52 },
    toggleOff: { opacity: 0.55 },
    noteWrap: { alignItems: 'center', left: 16, position: 'absolute', right: 16 },
    note: { backgroundColor: 'rgba(0,0,0,0.85)', borderRadius: 18, color: '#ffffff', fontSize: 14, overflow: 'hidden', paddingHorizontal: 16, paddingVertical: 10 },
    sheetButton: { alignItems: 'center', borderRadius: 10, flexDirection: 'row', gap: 10, justifyContent: 'center', marginTop: 12, paddingVertical: 14, width: '100%' },
    join: { backgroundColor: colors.online },
    joinText: { color: '#ffffff', fontSize: 16, fontWeight: '700' },
    outline: { backgroundColor: colors.inputBg },
    outlineText: { color: colors.text, fontSize: 16, fontWeight: '600' },
  });
