import { NativeModules, StyleProp, ViewStyle } from 'react-native';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Peer = any;
export type Stream = any;
export type Track = any;

// Expo Go has no WebRTC module, and loading the library there would crash the whole app.
const webrtc = NativeModules.WebRTCModule ? require('react-native-webrtc') : null;

export const huddleSupported = Boolean(webrtc);

export const getMedia = (constraints: object): Promise<Stream> => webrtc.mediaDevices.getUserMedia(constraints);

/** `iceServers` comes from the server (STUN and TURN, with credentials), exactly as the web app uses it. */
/** Android shows the system "start recording or casting" prompt; iOS needs a broadcast extension and reports an error. */
export const getScreen = (): Promise<Stream> => webrtc.mediaDevices.getDisplayMedia({ video: true });
export const createPeer = (iceServers: object[]): Peer => new webrtc.RTCPeerConnection({ iceServers });

export const streamOf = (track: Track): Stream => new webrtc.MediaStream([track]);

export function VideoView({ stream, mirror, contain, style }: { stream: Stream; mirror?: boolean; contain?: boolean; style?: StyleProp<ViewStyle> }) {
  const { RTCView } = webrtc;

  return <RTCView mirror={mirror} objectFit={contain ? 'contain' : 'cover'} streamURL={stream.toURL()} style={style} />;
}

/** The phone plays incoming audio by itself. */
export function RemoteAudio(_: { stream: Stream }) {
  return null;
}
