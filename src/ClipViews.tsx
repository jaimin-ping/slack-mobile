import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Attachment, fileSource } from './api';
import { clock } from './audioClips';
import { cycleSpeed, toggleClip, useClipPlayback } from './audioPlayback';
import Ionicons from './Ionicons';
import { useTheme } from './ui';

/** The blue of Slack's play and stop buttons on clips. */
export const CLIP_BLUE = '#1d9bd1';

/** A steady, made-up waveform (the same for the same seed) for clips whose real loudness we do not have. */
export const decorativeBars = (seed: number, count = 30): number[] =>
  Array.from({ length: count }, (_, index) => 0.25 + 0.75 * Math.abs(Math.sin(seed * 1.7 + index * 0.9) * Math.cos(index * 0.37 + seed)));

/** Vertical bars; the part up to `progress` (0 to 1) is drawn in the active colour. */
export function Waveform({
  bars,
  progress = 0,
  color,
  active = CLIP_BLUE,
  height = 28,
}: {
  bars: number[];
  progress?: number;
  color: string;
  active?: string;
  height?: number;
}) {
  return (
    <View style={[styles.wave, { height }]}>
      {bars.map((bar, index) => (
        <View
          key={index}
          style={[styles.bar, { backgroundColor: index / bars.length < progress ? active : color, height: Math.max(3, bar * height) }]}
        />
      ))}
    </View>
  );
}

export function PlayButton({ playing, onPress, size = 40 }: { playing: boolean; onPress: () => void; size?: number }) {
  return (
    <Pressable
      accessibilityLabel={playing ? 'Pause' : 'Play'}
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.play, { borderRadius: size / 2, height: size, width: size }]}
    >
      <Ionicons name={playing ? 'pause' : 'play'} size={size * 0.5} color="#ffffff" style={playing ? undefined : styles.playNudge} />
    </Pressable>
  );
}

/** The recording bar: X to throw it away, the waveform as it happens, the timer, and a blue tick to keep it. */
export function RecordingPill({
  seconds,
  levels,
  onCancel,
  onStop,
}: {
  seconds: number;
  levels: number[];
  onCancel: () => void;
  onStop: () => void;
}) {
  const { colors } = useTheme();
  const bars = levels.length >= 36 ? levels.slice(-36) : [...Array.from({ length: 36 - levels.length }, () => 0.08), ...levels];

  return (
    <View style={[styles.pill, { backgroundColor: colors.inputBg, borderColor: colors.line }]}>
      <Pressable accessibilityLabel="Cancel recording" accessibilityRole="button" onPress={onCancel} style={[styles.round, { backgroundColor: colors.line }]}>
        <Ionicons name="close" size={22} color={colors.text} />
      </Pressable>
      <View style={styles.grow}>
        <Waveform bars={bars} color={colors.textSecondary} height={30} />
      </View>
      <Text style={[styles.time, { color: colors.text }]}>{clock(seconds)}</Text>
      <Pressable accessibilityLabel="Stop and attach" accessibilityRole="button" onPress={onStop} style={[styles.round, { backgroundColor: CLIP_BLUE }]}>
        <Ionicons name="checkmark" size={24} color="#ffffff" />
      </Pressable>
    </View>
  );
}

/** A recorded clip waiting in the composer: play it, see its length, and X to remove it. */
export function AudioClipChip({
  uri,
  seconds,
  levels,
  onRemove,
}: {
  uri: string;
  seconds: number;
  levels: number[];
  onRemove: () => void;
}) {
  const { colors } = useTheme();
  const key = `local:${uri}`;
  const playback = useClipPlayback(key);
  const progress = playback.duration ? playback.position / playback.duration : 0;

  return (
    <View style={styles.chipWrap}>
      <View style={[styles.chip, { borderColor: colors.line }]}>
        <PlayButton onPress={() => toggleClip(key, uri).catch(() => {})} playing={playback.playing} />
        <Waveform bars={levels.length ? levels : decorativeBars(seconds)} color={colors.textSecondary} height={24} progress={progress} />
        <Text style={[styles.time, { color: colors.text }]}>{clock(seconds)}</Text>
      </View>
      <Pressable accessibilityLabel="Remove audio clip" accessibilityRole="button" onPress={onRemove} style={[styles.badge, { backgroundColor: colors.dark }]}>
        <Ionicons name="close-circle" size={24} color={colors.text} />
      </Pressable>
    </View>
  );
}

/** A recorded video waiting in the composer: a dark tile with a small play mark, and an X to remove it. */
export function VideoClipTile({ seconds, onRemove }: { seconds?: number; onRemove: () => void }) {
  const { colors } = useTheme();

  return (
    <View style={styles.chipWrap}>
      <View style={[styles.tile, { borderColor: colors.line }]}>
        <View style={styles.tilePlay}>
          <Ionicons name="play" size={14} color="#ffffff" />
          {!!seconds && <Text style={styles.tileText}>{clock(Math.round(seconds))}</Text>}
        </View>
      </View>
      <Pressable accessibilityLabel="Remove video clip" accessibilityRole="button" onPress={onRemove} style={[styles.badge, { backgroundColor: colors.dark }]}>
        <Ionicons name="close-circle" size={24} color={colors.text} />
      </Pressable>
    </View>
  );
}

/** An audio attachment inside a message: play, waveform, length and speed, played right here. */
export function AudioMessageCard({ file, onFallback }: { file: Attachment; onFallback: () => void }) {
  const { colors } = useTheme();
  const key = `attachment:${file.id}`;
  const playback = useClipPlayback(key);
  const progress = playback.duration ? playback.position / playback.duration : 0;
  const source = fileSource(file.url);

  return (
    <View style={[styles.card, { backgroundColor: colors.inputBg, borderColor: colors.line }]}>
      {/* If the phone cannot play it in the app, the file is opened in whatever app plays it. */}
      <PlayButton
        onPress={() =>
          toggleClip(key, source.uri, source.headers).catch((error) => {
            console.warn('Could not play the clip inside the app', error);
            onFallback();
          })
        }
        playing={playback.playing}
        size={46}
      />
      <View style={styles.grow}>
        <Waveform bars={decorativeBars(file.id)} color={colors.textSecondary} height={30} progress={progress} />
      </View>
      {playback.duration > 0 && <Text style={[styles.time, { color: colors.text }]}>{clock(Math.round(playback.duration / 1000))}</Text>}
      <Pressable accessibilityLabel="Playback speed" accessibilityRole="button" onPress={() => cycleSpeed()} style={[styles.speed, { backgroundColor: colors.dark }]}>
        <Text style={[styles.speedText, { color: colors.text }]}>{playback.speed}x</Text>
      </Pressable>
    </View>
  );
}

const sizeText = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** A video attachment inside a message: a large dark card with a play mark; tapping plays it. */
export function VideoMessageCard({ file, onPress }: { file: Attachment; onPress: () => void }) {
  return (
    <Pressable accessibilityHint="Plays the video" accessibilityLabel={`Play ${file.name}`} accessibilityRole="button" onPress={onPress} style={styles.video}>
      <View style={styles.videoPlay}>
        <Ionicons name="play" size={18} color="#ffffff" />
        <Text style={styles.tileText}>{sizeText(file.size)}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wave: { alignItems: 'center', flexDirection: 'row', gap: 2 },
  bar: { borderRadius: 2, width: 3 },
  play: { alignItems: 'center', backgroundColor: CLIP_BLUE, justifyContent: 'center' },
  playNudge: { marginLeft: 2 },
  grow: { flex: 1, minWidth: 0 },
  time: { fontSize: 15, fontVariant: ['tabular-nums'], fontWeight: '600' },
  pill: { alignItems: 'center', borderRadius: 32, borderWidth: 1, flexDirection: 'row', gap: 12, padding: 8 },
  round: { alignItems: 'center', borderRadius: 22, height: 44, justifyContent: 'center', width: 44 },
  chipWrap: { alignSelf: 'flex-start' },
  chip: { alignItems: 'center', borderRadius: 16, borderWidth: 1, flexDirection: 'row', gap: 10, padding: 10, paddingRight: 16 },
  badge: { borderRadius: 12, position: 'absolute', right: -8, top: -8 },
  tile: { backgroundColor: '#0b0b0f', borderRadius: 14, borderWidth: 1, height: 84, width: 84 },
  tilePlay: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 12, bottom: 8, flexDirection: 'row', gap: 4, left: 8, paddingHorizontal: 8, paddingVertical: 4, position: 'absolute' },
  tileText: { color: '#ffffff', fontSize: 12, fontWeight: '600' },
  card: { alignItems: 'center', alignSelf: 'stretch', borderRadius: 14, borderWidth: 1, flexDirection: 'row', gap: 12, marginTop: 6, maxWidth: 360, padding: 10 },
  speed: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  speedText: { fontSize: 14, fontWeight: '700' },
  video: { backgroundColor: '#0b0b0f', borderRadius: 14, height: 190, marginTop: 6, maxWidth: 340, overflow: 'hidden', width: '100%' },
  videoPlay: { alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: 14, bottom: 10, flexDirection: 'row', gap: 6, left: 10, paddingHorizontal: 12, paddingVertical: 7, position: 'absolute' },
});
