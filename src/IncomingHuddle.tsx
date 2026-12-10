import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, Vibration, View } from 'react-native';
import { startRing, stopRing } from './ringtone';
import { api } from './api';
import Ionicons from './Ionicons';
import { getMedia, huddleSupported, Stream, Track, VideoView } from './webrtc';
import { getActiveHuddle, HuddleRing, onHuddleNote, onHuddleRing, ringHuddle } from './huddleRing';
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
    timer.current = setTimeout(stop, RING_MS);
  };

  useEffect(() => {
    const offRing = onHuddleRing(start);

    // "Add people" asks someone by name; that rings even in a muted conversation.
    const offInvite = listenUser<{ channel_id: number; by: { id: number; name: string } }>('huddle.started', (event) => {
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
      if (ringRef.current?.channelId === event.channel_id) stop();
    });

    return () => {
      offRing();
      offInvite();
      offNote();
      offEnded();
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
    <View pointerEvents="none" style={styles.noteWrap}>
      <Text accessibilityLiveRegion="polite" style={styles.note}>
        {note}
      </Text>
    </View>
  ) : null;

  if (!ring) return noteBar;

  return (
    <>
      <Modal animationType="fade" onRequestClose={stop} transparent visible>
        <View style={styles.backdrop}>
          <View style={styles.card}>
            <Text style={styles.icon}>🎧</Text>
            <Text style={styles.title}>{ring.by} {ring.invited ? 'invited you to a huddle' : 'started a huddle'}</Text>
            <Text style={styles.subtitle}>{ring.title}</Text>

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
                  <Ionicons name={mic ? 'mic' : 'mic-off'} size={22} color={colors.text} />
                </Pressable>
                <Pressable
                  accessibilityLabel={camera ? 'Join with camera on' : 'Join with camera off'}
                  accessibilityRole="button"
                  onPress={() => setCamera(!camera)}
                  style={[styles.toggle, !camera && styles.toggleOff]}
                >
                  <Ionicons name={camera ? 'videocam' : 'videocam-off'} size={22} color={colors.text} />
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
              style={[styles.button, styles.join, styles.full]}
            >
              <Text style={styles.joinText}>Join</Text>
            </Pressable>

            <View style={styles.actions}>
              <Pressable accessibilityRole="button" onPress={() => reply('declined')} style={[styles.button, styles.dismiss]}>
                <Text style={styles.dismissText}>Decline</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => reply('soon')} style={[styles.button, styles.dismiss]}>
                <Text style={styles.dismissText}>Be there soon</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      {noteBar}
    </>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.6)', flex: 1, justifyContent: 'center', padding: 24 },
    card: { alignItems: 'center', backgroundColor: colors.cardBg, borderRadius: 16, padding: 24, width: '100%' },
    icon: { fontSize: 40 },
    title: { color: colors.text, fontSize: 18, fontWeight: '700', marginTop: 8, textAlign: 'center' },
    subtitle: { color: colors.textSecondary, fontSize: 15, marginTop: 4, textAlign: 'center' },
    actions: { flexDirection: 'row', gap: 12, marginTop: 12, width: '100%' },
    // The shared `button` style has `flex: 1` (for the side-by-side row); in this column it would squash the label.
    full: { flex: 0, marginTop: 16, width: '100%' },
    preview: { backgroundColor: '#000000', borderRadius: 12, height: 180, marginTop: 14, overflow: 'hidden', width: '100%' },
    previewVideo: { height: '100%', width: '100%' },
    toggles: { flexDirection: 'row', gap: 16, marginTop: 14 },
    toggle: { alignItems: 'center', backgroundColor: colors.inputBg, borderRadius: 26, height: 52, justifyContent: 'center', width: 52 },
    toggleOff: { opacity: 0.55 },
    noteWrap: { alignItems: 'center', left: 16, position: 'absolute', right: 16, top: 60 },
    note: { backgroundColor: 'rgba(0,0,0,0.85)', borderRadius: 18, color: '#ffffff', fontSize: 14, overflow: 'hidden', paddingHorizontal: 16, paddingVertical: 10 },
    button: { alignItems: 'center', borderRadius: 10, flex: 1, paddingVertical: 12 },
    dismiss: { backgroundColor: colors.inputBg },
    dismissText: { color: colors.text, fontSize: 16, fontWeight: '600' },
    join: { backgroundColor: colors.online },
    joinText: { color: '#ffffff', fontSize: 16, fontWeight: '700' },
  });
