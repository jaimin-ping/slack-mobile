import { PermissionsAndroid, Platform } from 'react-native';
import AudioRecorderPlayer, {
  AudioEncoderAndroidType,
  AudioSourceAndroidType,
  OutputFormatAndroidType,
} from 'react-native-audio-recorder-player';

export interface Clip {
  uri: string;
  name: string;
  type: string;
  seconds: number;
  /** How loud it was along the way, 0 to 1, in {@link BARS} steps: the waveform shown on the clip. */
  levels: number[];
}

/** How many bars a finished clip's waveform has. */
export const BARS = 36;

let startedAt = 0;
let recording = false;
let samples: number[] = [];

/** The recorder reports decibels (about -60 for quiet up to 0 for loud); the waveform wants 0 to 1. */
function meterLevel(db?: number): number {
  if (db === undefined || Number.isNaN(db)) return 0.2;
  if (db > 0) return Math.min(1, db / 32767);

  return Math.min(1, Math.max(0.06, (db + 60) / 60));
}

/** Squeezes whatever was sampled into exactly `count` bars (average per bucket; a short clip is stretched). */
function toBars(values: number[], count: number): number[] {
  if (values.length === 0) return Array.from({ length: count }, () => 0.2);

  return Array.from({ length: count }, (_, index) => {
    const from = Math.floor((index * values.length) / count);
    const to = Math.max(from + 1, Math.floor(((index + 1) * values.length) / count));
    const bucket = values.slice(from, to);

    return bucket.reduce((sum, value) => sum + value, 0) / bucket.length;
  });
}

/** Android asks at the moment of recording; iOS asks by itself the first time the recorder starts. */
export async function askForMicrophone(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;

  const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);

  return result === PermissionsAndroid.RESULTS.GRANTED;
}

export const isRecording = () => recording;

/**
 * Starts a voice recording (AAC in an .m4a file, mono and small: a 10 second name fits well under the
 * 1 MB limit). `onTick` hears the elapsed seconds; `limitSeconds` stops it by itself.
 */
export async function startClip(
  onTick: (seconds: number, level: number) => void,
  limitSeconds: number,
  onLimit: () => void,
): Promise<void> {
  if (recording) return;

  if (!(await askForMicrophone())) throw new Error('Allow the microphone to record.');

  samples = [];
  AudioRecorderPlayer.setSubscriptionDuration(0.1);
  AudioRecorderPlayer.addRecordBackListener((meta) => {
    const seconds = Math.floor((meta.currentPosition ?? 0) / 1000);
    const level = meterLevel(meta.currentMetering);

    samples.push(level);
    onTick(seconds, level);

    if (seconds >= limitSeconds) onLimit();
  });

  await AudioRecorderPlayer.startRecorder(
    undefined,
    {
      AudioSourceAndroid: AudioSourceAndroidType.MIC,
      OutputFormatAndroid: OutputFormatAndroidType.MPEG_4,
      AudioEncoderAndroid: AudioEncoderAndroidType.AAC,
      AudioChannels: 1,
      AudioSamplingRate: 44100,
      AudioEncodingBitRate: 64000,
      AVFormatIDKeyIOS: 'aac',
      AVNumberOfChannelsKeyIOS: 1,
    },
    true, // metering on, for the moving waveform
  );

  startedAt = Date.now();
  recording = true;
}

const asFileUri = (path: string) => (path.startsWith('/') ? `file://${path}` : path);

/** Stops and returns the file, named like the web app names its clips. */
export async function stopClip(): Promise<Clip> {
  const path = await AudioRecorderPlayer.stopRecorder();

  AudioRecorderPlayer.removeRecordBackListener();
  recording = false;

  return {
    uri: asFileUri(path),
    name: `audio-clip-${Date.now()}.m4a`,
    type: 'audio/mp4',
    seconds: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
    levels: toBars(samples, BARS),
  };
}

/** Stops and throws the recording away. */
export async function cancelClip(): Promise<void> {
  if (!recording) return;

  try {
    await AudioRecorderPlayer.stopRecorder();
  } catch {
    // Nothing was recorded yet.
  }

  AudioRecorderPlayer.removeRecordBackListener();
  recording = false;
}

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
