import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from './Ionicons';
import { User } from './api';
import { ThemeColors } from './theme';
import { Avatar, useTheme } from './ui';
import { getMedia, huddleSupported, Stream, VideoView } from './webrtc';

export interface StartHuddleTarget {
  /** Person's name for a DM, or the channel's name (without "#") for a channel. */
  name: string;
  isDm: boolean;
  dmUser?: Pick<User, 'id' | 'name' | 'avatar_url' | 'status_emoji'> | null;
}

/**
 * Shown before a huddle actually starts: "Start a huddle with X / They'll receive a notification to
 * join", with a mic/camera choice tucked behind "More options" -- the same choice IncomingHuddle offers
 * the person being invited, just on the other side of the invite.
 */
export default function StartHuddleConfirm({
  target,
  onCancel,
  onStart,
}: {
  target: StartHuddleTarget | null;
  onCancel: () => void;
  onStart: (choice: { mic: boolean; camera: boolean }) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [mic, setMic] = useState(true);
  const [camera, setCamera] = useState(false);
  const [options, setOptions] = useState(false);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [preview, setPreview] = useState<Stream | null>(null);

  // A live preview of what the other person would see, the same way the web app's pre-join screen works --
  // only held while the camera toggle is actually on, and let go of the moment it isn't (the huddle screen
  // that opens next needs the camera free to start its own stream).
  useEffect(() => {
    if (!target || !camera || !huddleSupported) {
      setPreview((current: Stream | null) => {
        current?.getVideoTracks().forEach((track: { stop: () => void }) => track.stop());
        return null;
      });
      return;
    }

    let cancelled = false;
    getMedia({ video: { facingMode: facing } })
      .then((stream) => {
        if (cancelled) {
          stream.getVideoTracks().forEach((track: { stop: () => void }) => track.stop());
          return;
        }
        setPreview(stream);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [target, camera, facing]);

  useEffect(
    () => () => preview?.getVideoTracks().forEach((track: { stop: () => void }) => track.stop()),
    // Only on unmount: `preview` changing shouldn't re-run this, the effect above already stops the old one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  if (!target) return null;

  const stopPreview = () => {
    preview?.getVideoTracks().forEach((track: { stop: () => void }) => track.stop());
    setPreview(null);
  };

  const cancel = () => {
    stopPreview();
    onCancel();
  };

  return (
    <Modal animationType="fade" onRequestClose={cancel} transparent visible>
      <Pressable accessibilityRole="button" onPress={cancel} style={styles.backdrop}>
        <Pressable onPress={() => {}} style={styles.sheet}>
          <View style={styles.handle} />

          {target.isDm && target.dmUser ? (
            <Avatar user={target.dmUser} size={64} />
          ) : (
            <View style={styles.channelIcon}>
              <Ionicons name="headset-outline" size={28} color={colors.text} />
            </View>
          )}

          <Text style={styles.title}>{target.isDm ? `Start a huddle with ${target.name}` : `Start a huddle in ${target.name}`}</Text>
          <Text style={styles.subtitle}>They’ll receive a notification to join.</Text>

          {options && (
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

          {camera && (
            <View style={styles.previewBox}>
              {preview ? (
                <VideoView mirror={facing === 'user'} stream={preview} style={styles.previewVideo} />
              ) : (
                <Text style={styles.previewLoading}>Starting camera…</Text>
              )}
              {preview && (
                <Pressable
                  accessibilityLabel="Flip camera"
                  accessibilityRole="button"
                  onPress={() => setFacing(facing === 'user' ? 'environment' : 'user')}
                  style={styles.previewFlip}
                >
                  <Ionicons name="camera-reverse" size={20} color="#ffffff" />
                </Pressable>
              )}
            </View>
          )}

          <Pressable
            accessibilityRole="button"
            onPress={() => {
              stopPreview();
              onStart({ mic, camera });
            }}
            style={styles.button}
          >
            <Ionicons name="headset" size={18} color="#ffffff" />
            <Text style={styles.buttonText}>Huddle</Text>
          </Pressable>

          {!options && (
            <Pressable accessibilityRole="button" onPress={() => setOptions(true)}>
              <Text style={styles.more}>More options…</Text>
            </Pressable>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.6)', flex: 1, justifyContent: 'flex-end' },
    sheet: { alignItems: 'center', backgroundColor: colors.cardBg, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingBottom: 32, paddingHorizontal: 24, paddingTop: 10, width: '100%' },
    handle: { backgroundColor: colors.line, borderRadius: 3, height: 4, marginBottom: 16, width: 36 },
    channelIcon: { alignItems: 'center', backgroundColor: colors.inputBg, borderRadius: 32, height: 64, justifyContent: 'center', width: 64 },
    title: { color: colors.text, fontSize: 18, fontWeight: '700', marginTop: 14, textAlign: 'center' },
    subtitle: { color: colors.textSecondary, fontSize: 14, marginTop: 6, textAlign: 'center' },
    toggles: { flexDirection: 'row', gap: 16, marginTop: 16 },
    toggle: { alignItems: 'center', backgroundColor: colors.inputBg, borderRadius: 26, height: 52, justifyContent: 'center', width: 52 },
    toggleOff: { opacity: 0.55 },
    previewBox: {
      alignItems: 'center',
      backgroundColor: '#000000',
      borderRadius: 14,
      height: 180,
      justifyContent: 'center',
      marginTop: 16,
      overflow: 'hidden',
      width: '100%',
    },
    previewVideo: { height: '100%', width: '100%' },
    previewLoading: { color: 'rgba(255,255,255,0.7)', fontSize: 13 },
    previewFlip: {
      alignItems: 'center',
      backgroundColor: 'rgba(0,0,0,0.5)',
      borderRadius: 18,
      bottom: 10,
      height: 36,
      justifyContent: 'center',
      position: 'absolute',
      right: 10,
      width: 36,
    },
    button: { alignItems: 'center', backgroundColor: colors.online, borderRadius: 24, flexDirection: 'row', gap: 8, justifyContent: 'center', marginTop: 20, paddingVertical: 14, width: '100%' },
    buttonText: { color: '#ffffff', fontSize: 16, fontWeight: '700' },
    more: { color: colors.textSecondary, fontSize: 14, marginTop: 16 },
  });
