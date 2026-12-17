import { DeviceEventEmitter, Platform, Vibration } from 'react-native';
import InCallManager from 'react-native-incall-manager';
import { startRing, stopRing, holdAudioSession } from './ringtone';
import { api, ApiError, getSession } from './api';
import { markHuddleStarted } from './activeHuddles';
import { setActiveHuddle } from './huddleRing';
import { joinPresence, leavePresence, listenStream } from './realtime';
import { getMembers, streamFor } from './workspaceData';
import { createPeer, getMedia, getScreen, huddleSupported, Peer, Stream, streamOf, Track } from './webrtc';

export interface HuddlePerson {
  id: number;
  name: string;
}

interface Signal {
  from: number;
  to: number;
  description?: object & { type?: string };
  candidate?: object;
}

export type VideoKind = 'camera' | 'screen' | null;

export interface MediaState {
  kind: VideoKind;
  muted: boolean;
  hand: boolean;
}

export interface HuddleInvitee {
  id: number;
  name: string;
  avatar_url?: string | null;
  status_emoji?: string | null;
}

export interface OpenHuddleParams {
  slug: string;
  channelId: number;
  title: string;
  mic?: boolean;
  camera?: boolean;
  /** Pre-selected on the incoming-call screen before accepting; false joins on the earpiece instead. */
  speaker?: boolean;
  invitee?: HuddleInvitee;
}

export interface EngineState {
  /** A call is set up and connected (or connecting) right now, minimized or not. */
  open: boolean;
  /** The full-screen Huddle view is the one currently on screen (as opposed to just the mini bar). */
  fullscreen: boolean;
  slug: string;
  channelId: number;
  title: string;
  invitee?: HuddleInvitee;
  joined: boolean;
  people: HuddlePerson[];
  muted: boolean;
  hand: boolean;
  facing: 'user' | 'environment';
  sharingScreen: boolean;
  audioRoute: string;
  audioRoutes: string[];
  hideSelfView: boolean;
  localStream: Stream | null;
  remoteVideo: Record<number, Stream>;
  remoteAudio: Record<number, Stream>;
  media: Record<number, MediaState>;
  reactions: { key: number; emoji: string; name: string }[];
  error: string | null;
  notice: string | null;
  aloneLeft: number | null;
  ringing: boolean;
  /** Whether anyone besides this phone has ever joined -- changes how long the "alone" timeout is, and its message. */
  everJoined: boolean;
  /** When this phone's own join finished -- the call-duration timer counts up from here, for caller and receiver alike. */
  connectedAt: number | null;
  speaking: Record<number, boolean>;
  link: Record<number, string>;
  notesId: number | null;
}

// Used until the server's own list (with TURN) arrives, or if it cannot be reached.
const FALLBACK_ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }];

// Sizes and times from the huddle guide: keep every whisper well under the server's frame limit.
const PART_SIZE = 4000;
const HEARTBEAT_MS = 30000;
const GRACE_MS = 10000;
const ALONE_AFTER_OTHERS_MS = 30000;
const ALONE_FROM_START_MS = 5 * 60000;
const RINGBACK_MS = 45000;
const MAX_ICE_RESTARTS = 2;
// How loud a voice must be (0 to 1) before its owner gets the green "speaking" ring.
const SPEAKING_LEVEL = 0.02;
const SPEAKING_POLL_MS = 500;

const videoTransceiver = (peer: Peer) => peer.getTransceivers().find((transceiver: Peer) => transceiver.receiver.track.kind === 'video');
const plain = (value: Peer) => (value?.toJSON ? value.toJSON() : value);
const isConnected = (peer: Peer | undefined) => !!peer && (peer.iceConnectionState === 'connected' || peer.iceConnectionState === 'completed');

const initialState: EngineState = {
  open: false,
  fullscreen: false,
  slug: '',
  channelId: 0,
  title: '',
  invitee: undefined,
  joined: false,
  people: [],
  muted: false,
  hand: false,
  facing: 'user',
  sharingScreen: false,
  audioRoute: 'SPEAKER_PHONE',
  audioRoutes: ['SPEAKER_PHONE', 'EARPIECE'],
  hideSelfView: false,
  localStream: null,
  remoteVideo: {},
  remoteAudio: {},
  media: {},
  reactions: [],
  error: null,
  notice: null,
  aloneLeft: null,
  ringing: false,
  everJoined: false,
  connectedAt: null,
  speaking: {},
  link: {},
  notesId: null,
};

let state: EngineState = initialState;
const listeners = new Set<() => void>();

const set = (patch: Partial<EngineState> | ((current: EngineState) => Partial<EngineState>)) => {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  listeners.forEach((listener) => listener());
};

export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const getSnapshot = () => state;

export const setFullscreen = (fullscreen: boolean) => set({ fullscreen });

// --- Call session: everything below lives for as long as the call does, independent of which
// screen (if any) is currently showing it -- this is what lets a huddle keep running while the
// person browses the rest of the app, the same way the web app's huddle bar keeps a call alive.

let peers = new Map<number, Peer>();
let queues = new Map<number, Promise<unknown>>();
let pendingIce = new Map<number, object[]>();
let remoteReady = new Set<number>();
let restarts = new Map<number, number>();
let grace = new Map<number, ReturnType<typeof setTimeout>>();
let parts = new Map<string, { total: number; chunks: string[]; got: number }>();
let huddleId: number | null = null;
let announce: () => void = () => {};
let mutedRef = false;
let handRef = false;
let stayed = false;
let left = true;
let audio: Stream | null = null;
let videoTrack: Track | null = null;
let videoKind: VideoKind = null;
let room = '';
let base = '';
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let aloneTimer: ReturnType<typeof setInterval> | null = null;
let ringbackPulse: ReturnType<typeof setInterval> | null = null;
let ringbackStop: ReturnType<typeof setTimeout> | null = null;
let speakingTimer: ReturnType<typeof setInterval> | null = null;
let audioDeviceSub: { remove: () => void } | null = null;
let repliedUnsub: (() => void) | null = null;

const dropMedia = (id: number) => {
  const without = <T,>({ [id]: _, ...rest }: Record<number, T>) => rest;

  set((current) => ({
    remoteVideo: without(current.remoteVideo),
    remoteAudio: without(current.remoteAudio),
    media: without(current.media),
    link: without(current.link),
    speaking: without(current.speaking),
  }));
};

const closePeer = (id: number) => {
  peers.get(id)?.close();
  peers.delete(id);
  queues.delete(id);
  pendingIce.delete(id);
  remoteReady.delete(id);
  restarts.delete(id);
  const timer = grace.get(id);
  if (timer) clearTimeout(timer);
  grace.delete(id);
  dropMedia(id);
};

const dropPerson = (id: number) => {
  closePeer(id);
  set((current) => ({ people: current.people.filter((person) => person.id !== id) }));
};

const setTrack = (track: Track | null, kind: 'camera' | 'screen' = 'camera') => {
  const old = videoTrack;

  // Replacing the track ourselves must not look like the person stopping the share.
  if (old) old.onended = null;
  old?.stop();
  videoTrack = track;
  videoKind = track ? kind : null;
  set({ sharingScreen: !!track && kind === 'screen', localStream: track ? streamOf(track) : null });
  peers.forEach((peer) => videoTransceiver(peer)?.sender.replaceTrack(track));
  announce();
};

const clearAloneTimer = () => {
  if (aloneTimer) clearInterval(aloneTimer);
  aloneTimer = null;
  set({ aloneLeft: null });
};

const startAloneTimerIfNeeded = () => {
  clearAloneTimer();
  if (!state.joined || left || state.people.filter((person) => person.id !== getSession()?.user?.id).length > 0 || stayed) return;

  const total = state.everJoined ? ALONE_AFTER_OTHERS_MS : ALONE_FROM_START_MS;
  const endsAt = Date.now() + total;

  set({ aloneLeft: Math.round(total / 1000) });
  aloneTimer = setInterval(() => {
    const seconds = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
    set({ aloneLeft: seconds });

    if (seconds === 0) {
      if (aloneTimer) clearInterval(aloneTimer);
      aloneTimer = null;
      close();
    }
  }, 1000);
};

const startCamera = async (side: 'user' | 'environment') => {
  set({ error: null });
  try {
    const stream = await getMedia({ video: { facingMode: side } });
    setTrack(stream.getVideoTracks()[0]);
    set({ facing: side });
  } catch {
    set({ error: 'Camera access is needed for video.' });
  }
};

const startScreen = async () => {
  set({ error: null });
  try {
    const stream = await getScreen();
    const track = stream.getVideoTracks()[0];

    track.onended = () => setTrack(null);
    setTrack(track, 'screen');
  } catch {
    set({ error: Platform.OS === 'android' ? 'Screen sharing was cancelled or is not allowed.' : 'Screen sharing is not available on iOS yet.' });
  }
};

const toggleMute = () => {
  const next = !state.muted;
  audio?.getAudioTracks().forEach((track: Track) => {
    track.enabled = !next;
  });
  mutedRef = next;
  set({ muted: next });
  announce();
};

const toggleHand = () => {
  const next = !state.hand;
  handRef = next;
  set({ hand: next });
  announce();
};

const chooseAudioRoute = (deviceRoute: string) => {
  InCallManager.chooseAudioRoute(deviceRoute).catch(() => {});
};

/**
 * The control bar's speaker button. chooseAudioRoute's Android route names (SPEAKER_PHONE/EARPIECE/...)
 * are meant for devices with several possible routes (Bluetooth, wired headset) and are flaky for a plain
 * on/off toggle; setForceSpeakerphoneOn is the same reliable call `start()` already uses for the default.
 */
const setSpeakerphone = (on: boolean) => {
  InCallManager.setForceSpeakerphoneOn(on);
  set({ audioRoute: on ? 'SPEAKER_PHONE' : 'EARPIECE' });
};

const setHideSelfView = (hideSelfView: boolean) => set({ hideSelfView });

const react = (emoji: string) => {
  try {
    joinPresence(room)?.trigger('client-react', { from: getSession()?.user?.id, emoji });
  } catch {
    // Not connected right now.
  }
  const key = Date.now() + Math.random();
  set((current) => ({ reactions: [...current.reactions, { key, emoji, name: 'You' }].slice(-5) }));
  setTimeout(() => set((current) => ({ reactions: current.reactions.filter((item) => item.key !== key) })), 3500);
};

const stay = () => {
  stayed = true;
  clearAloneTimer();
};

const close = () => {
  if (left) return;
  left = true;

  InCallManager.stop();
  holdAudioSession(false);

  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = null;
  clearAloneTimer();
  if (ringbackPulse) clearInterval(ringbackPulse);
  if (ringbackStop) clearTimeout(ringbackStop);
  ringbackPulse = null;
  ringbackStop = null;
  stopRing();
  if (speakingTimer) clearInterval(speakingTimer);
  speakingTimer = null;
  audioDeviceSub?.remove();
  audioDeviceSub = null;
  repliedUnsub?.();
  repliedUnsub = null;

  const me = getSession()?.user;

  // Tell the others at once, then let the server close its record.
  try {
    joinPresence(room)?.trigger('client-bye', { from: me?.id });
  } catch {
    // Already disconnected.
  }
  if (huddleId !== null) api(`${base}/huddles/${huddleId}/leave`, 'POST').catch(() => {});

  [...peers.keys()].forEach(closePeer);
  grace.forEach((timer) => clearTimeout(timer));
  grace.clear();
  videoTrack?.stop();
  audio?.getTracks().forEach((track: Track) => track.stop());
  announce = () => {};
  Vibration.cancel();
  leavePresence(room);
  setActiveHuddle(null);

  // HuddleScreen's own "call ended, go back" effect matches this against its route's channelId, so it must
  // survive the reset -- open() always overwrites it with a fresh value for the next huddle regardless.
  set({ ...initialState, open: false, fullscreen: state.fullscreen, slug: state.slug, channelId: state.channelId });
};

/** The call's own `/w/{slug}/c/{channelId}` URL prefix, for REST calls a view makes on its behalf (invite, etc.). */
export const getBase = () => base;

/** Lets a view report an error (e.g. the invite-people picker) into the same banner the call itself uses. */
export const setError = (error: string | null) => set({ error });

const startRingback = () => {
  if (ringbackPulse) clearInterval(ringbackPulse);
  if (ringbackStop) clearTimeout(ringbackStop);

  ringbackPulse = setInterval(() => Vibration.vibrate(120), 3000);
  ringbackStop = setTimeout(() => {
    if (ringbackPulse) clearInterval(ringbackPulse);
    ringbackPulse = null;
    stopRing();
    set({ ringing: false });
  }, RINGBACK_MS);
  startRing(0.6, 'ringback');
};

const stopRingback = () => {
  if (ringbackPulse) clearInterval(ringbackPulse);
  if (ringbackStop) clearTimeout(ringbackStop);
  ringbackPulse = null;
  ringbackStop = null;
  stopRing();
};

const startSpeakingPoll = () => {
  let busy = false;

  speakingTimer = setInterval(async () => {
    if (busy) return;
    busy = true;

    try {
      const next: Record<number, boolean> = {};
      let mine = 0;

      for (const [id, peer] of peers) {
        const report = await peer.getStats();

        report.forEach((stat: Peer) => {
          const level = Number(stat.audioLevel ?? 0);

          if (stat.type === 'inbound-rtp' && (stat.kind ?? stat.mediaType) === 'audio' && level > SPEAKING_LEVEL) next[id] = true;
          if (stat.type === 'media-source' && (stat.kind ?? stat.mediaType) === 'audio') mine = Math.max(mine, level);
        });
      }

      const me = getSession()?.user;
      if (me && !mutedRef && mine > SPEAKING_LEVEL) next[me.id] = true;

      set((current) => {
        const same = Object.keys(next).length === Object.keys(current.speaking).length && Object.keys(next).every((id) => current.speaking[Number(id)]);

        return same ? {} : { speaking: next };
      });
    } catch {
      // A call that is closing has no stats; try again next time.
    } finally {
      busy = false;
    }
  }, SPEAKING_POLL_MS);
};

export const open = (params: OpenHuddleParams) => {
  console.log('[HuddleDebug] engine.open called, params=', JSON.stringify(params), 'current open=', state.open, 'current channelId=', state.channelId);

  if (state.open && state.channelId === params.channelId) {
    // Reopening the same huddle after it was minimized: nothing to restart.
    console.log('[HuddleDebug] engine.open: reopening same huddle, setting fullscreen=true');
    set({ title: params.title, invitee: params.invitee ?? state.invitee, fullscreen: true });
    return;
  }

  if (state.open) close();

  const me = getSession()?.user;
  const { slug, channelId, title, invitee } = params;

  room = `presence-huddle.${streamFor(channelId).replace(/^channel\./, '')}`;
  base = `/w/${slug}/c/${channelId}`;

  peers = new Map();
  queues = new Map();
  pendingIce = new Map();
  remoteReady = new Set();
  restarts = new Map();
  grace = new Map();
  parts = new Map();
  huddleId = null;
  announce = () => {};
  mutedRef = false;
  handRef = false;
  stayed = false;
  left = false;
  audio = null;
  videoTrack = null;
  videoKind = null;

  setActiveHuddle(channelId);
  markHuddleStarted(channelId);
  holdAudioSession(true);
  console.log('[HuddleDebug] engine.open: setting fresh state open=true fullscreen=true channelId=', channelId);
  state = { ...initialState, open: true, fullscreen: true, slug, channelId, title, invitee };
  listeners.forEach((listener) => listener());

  repliedUnsub = listenStream<{ to: number; status: 'declined' | 'soon'; by: { name: string } }>(channelId, 'huddle.replied', (event) => {
    if (event.to !== me?.id) return;

    if (event.status === 'soon') {
      set({ notice: `${event.by.name} will be there soon` });
      setTimeout(() => set((current) => (current.notice === `${event.by.name} will be there soon` ? { notice: null } : {})), 4000);
      return;
    }

    stopRingback();
    set({ ringing: false, notice: `${event.by.name} declined the huddle` });
    setTimeout(() => set((current) => (current.notice === `${event.by.name} declined the huddle` ? { notice: null } : {})), 4000);
  });

  audioDeviceSub = DeviceEventEmitter.addListener(
    'onAudioDeviceChanged',
    (data: { availableAudioDeviceList: string; selectedAudioDevice: string }) => {
      try {
        set({ audioRoutes: JSON.parse(data.availableAudioDeviceList) });
      } catch {
        // Unexpected payload shape: keep whatever routes we already know about.
      }
      if (data.selectedAudioDevice) set({ audioRoute: data.selectedAudioDevice });
    },
  );

  const start = async () => {
    if (!huddleSupported || !me) return;

    let iceServers: object[] = FALLBACK_ICE_SERVERS;

    try {
      audio = await getMedia({ audio: true });
    } catch {
      set({ error: 'Microphone access is needed for a huddle.' });
      return;
    }

    if (left) {
      audio.getAudioTracks().forEach((track: Track) => track.stop());
      return;
    }

    // Routes audio to the loudspeaker by default (a huddle is a group conversation, not a private
    // phone call against the ear); the control bar's speaker button can switch it back. The native
    // incoming-call screen can pre-select the earpiece instead (params.speaker === false).
    const wantsSpeaker = params.speaker !== false;

    InCallManager.start({ media: params.camera ? 'video' : 'audio' });
    InCallManager.setForceSpeakerphoneOn(wantsSpeaker);
    set({ audioRoute: wantsSpeaker ? 'SPEAKER_PHONE' : 'EARPIECE' });

    // start() switches the native audio mode asynchronously; setForceSpeakerphoneOn right after it can
    // land before that switch finishes and have no effect, so it's reapplied once the mode has settled.
    setTimeout(() => {
      if (!left) InCallManager.setForceSpeakerphoneOn(wantsSpeaker);
    }, 1000);

    // Choices made on the incoming-huddle sheet: join muted, or with the camera on.
    if (params.mic === false) {
      audio.getAudioTracks().forEach((track: Track) => {
        track.enabled = false;
      });
      mutedRef = true;
      set({ muted: true });
    }

    if (params.camera) {
      // The preview on the sheet may still be letting go of the camera, so a second try follows a moment later.
      startCamera('user').catch(() => {});
      setTimeout(() => {
        if (!videoTrack && !left) startCamera('user').catch(() => {});
      }, 800);
    }

    // The server's list carries the TURN relay that makes calls work on mobile data and behind firewalls.
    try {
      const config = await api<{ ice_servers?: object[] }>('/config');
      if (config.ice_servers?.length) iceServers = config.ice_servers;
    } catch {
      // STUN alone still works on friendly networks.
    }

    const channel = joinPresence(room);

    if (!channel) {
      set({ error: 'Could not join the huddle.' });
      return;
    }

    const whisper = (event: string, data: object) => {
      try {
        channel.trigger(event, data);
      } catch {
        // The socket is reconnecting; the next whisper will get through.
      }
    };

    // A big signal (a web offer with video can pass 10 KB) goes out in pieces the receiver glues together.
    const signal = (data: Omit<Signal, 'from'>) => {
      const json = JSON.stringify({ ...data, from: me.id });

      if (json.length <= PART_SIZE) {
        whisper('client-signal', { ...data, from: me.id });
        return;
      }

      const id = `${me.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const total = Math.ceil(json.length / PART_SIZE);

      for (let index = 0; index < total; index += 1) {
        whisper('client-signal-part', {
          from: me.id,
          to: data.to,
          id,
          index,
          total,
          data: json.slice(index * PART_SIZE, (index + 1) * PART_SIZE),
        });
      }
    };

    announce = () =>
      whisper('client-media', {
        from: me.id,
        kind: videoTrack ? videoKind ?? 'camera' : null,
        muted: mutedRef,
        hand: handRef,
      });

    const connectTo = (id: number, caller: boolean): Peer => {
      const peer = createPeer(iceServers);
      peers.set(id, peer);

      audio?.getTracks().forEach((track: Track) => peer.addTrack(track, audio));

      // A video slot exists from the start, so the camera can switch without reconnecting.
      if (caller) peer.addTransceiver('video', { direction: 'sendrecv' }).sender.replaceTrack(videoTrack);

      peer.addEventListener('icecandidate', ({ candidate }: Peer) => {
        if (candidate) signal({ to: id, candidate: plain(candidate) });
      });

      peer.addEventListener('track', ({ track }: Peer) => {
        const key = track.kind === 'video' ? 'remoteVideo' : 'remoteAudio';
        set((current) => ({ [key]: { ...current[key], [id]: streamOf(track) } }));
      });

      set((current) => ({ link: { ...current.link, [id]: 'connecting' } }));

      peer.addEventListener('iceconnectionstatechange', async () => {
        const iceState = peer.iceConnectionState;

        if (peers.get(id) === peer) set((current) => ({ link: { ...current.link, [id]: iceState } }));

        if (iceState === 'connected' || iceState === 'completed') {
          const timer = grace.get(id);
          if (timer) clearTimeout(timer);
          grace.delete(id);
          restarts.set(id, 0);
          return;
        }

        if (iceState === 'failed') {
          // Only the caller restarts ICE, at most twice; after that the person is let go.
          const tries = restarts.get(id) ?? 0;

          if (caller && tries < MAX_ICE_RESTARTS && peers.get(id) === peer) {
            restarts.set(id, tries + 1);
            try {
              await peer.setLocalDescription(await peer.createOffer({ iceRestart: true }));
              signal({ to: id, description: plain(peer.localDescription) });
              return;
            } catch {
              // Fall through to the grace timer below.
            }
          }
        }

        if (iceState === 'failed' || iceState === 'closed') {
          if (!grace.has(id)) {
            grace.set(
              id,
              setTimeout(() => {
                if (peers.get(id) === peer && !isConnected(peer)) dropPerson(id);
                startAloneTimerIfNeeded();
              }, GRACE_MS),
            );
          }
        }
      });

      return peer;
    };

    // Each person's signals are handled one after the other, and ICE candidates that arrive before the
    // remote description wait for it instead of being dropped (dropping them is what caused "no audio").
    const handle = (data: Signal) => {
      if (data.to !== me.id) return;

      const from = data.from;
      const run = async () => {
        const peer = peers.get(from) ?? connectTo(from, false);

        if (data.description) {
          await peer.setRemoteDescription(data.description);
          remoteReady.add(from);

          for (const pending of pendingIce.get(from) ?? []) {
            await peer.addIceCandidate(pending).catch(() => {});
          }
          pendingIce.delete(from);

          if (data.description.type === 'offer') {
            const video = videoTransceiver(peer);
            if (video) {
              video.direction = 'sendrecv';
              await video.sender.replaceTrack(videoTrack);
            }
            await peer.setLocalDescription(await peer.createAnswer());
            signal({ to: from, description: plain(peer.localDescription) });
          }

          // Tells someone who just connected what this person is already showing.
          announce();
        } else if (data.candidate) {
          if (remoteReady.has(from)) {
            await peer.addIceCandidate(data.candidate).catch(() => {});
          } else {
            pendingIce.set(from, [...(pendingIce.get(from) ?? []), data.candidate]);
          }
        }
      };

      const previous = queues.get(from) ?? Promise.resolve();
      queues.set(from, previous.then(run).catch(() => {}));
    };

    const record = async () => {
      try {
        const joinedRecord = await api<{ huddle_id: number; message_id?: number }>(`${base}/huddles`, 'POST');
        huddleId = joinedRecord.huddle_id;
        set({ notesId: joinedRecord.message_id ?? null });
      } catch (e) {
        set({ error: (e as Error).message || 'Could not join the huddle.' });
      }
    };

    channel.bind('pusher:subscription_succeeded', async (members: Peer) => {
      const everyone: HuddlePerson[] = [];
      members.each((member: Peer) => everyone.push({ id: Number(member.id), name: member.info.name }));
      set({ people: everyone, joined: true, connectedAt: state.connectedAt ?? Date.now() });

      // The server starts the huddle and its message, and rings the others, on the first join.
      await record();

      const present = everyone.filter((person) => person.id !== me.id);
      set({ ringing: present.length === 0, everJoined: state.everJoined || present.length > 0 });
      if (present.length === 0) startRingback();
      startAloneTimerIfNeeded();

      // After a reconnect "here" fires again: only call people we are not still connected to.
      for (const person of present) {
        if (isConnected(peers.get(person.id))) continue;

        closePeer(person.id);
        const peer = connectTo(person.id, true);
        await peer.setLocalDescription(await peer.createOffer());
        signal({ to: person.id, description: plain(peer.localDescription) });
      }

      announce();
    });

    channel.bind('pusher:subscription_error', (status: unknown) => {
      console.warn('Huddle channel refused the subscription', JSON.stringify(status));
      set({ error: 'Could not join the huddle.' });
    });

    channel.bind('pusher:member_added', (member: Peer) => {
      stopRingback();
      set((current) => ({
        ringing: false,
        everJoined: true,
        people: current.people.some((person) => person.id === Number(member.id)) ? current.people : [...current.people, { id: Number(member.id), name: member.info.name }],
      }));
      clearAloneTimer();
    });

    // A dropped socket (backgrounded app, network blip) also looks like "leaving", so a person stays
    // while their call is still connected and goes only when it fails, after a short grace.
    channel.bind('pusher:member_removed', (member: Peer) => {
      const id = Number(member.id);
      const peer = peers.get(id);

      if (isConnected(peer)) return;

      grace.set(
        id,
        setTimeout(() => {
          if (!isConnected(peers.get(id))) dropPerson(id);
          startAloneTimerIfNeeded();
        }, GRACE_MS),
      );
    });

    channel.bind('client-bye', ({ from }: { from: number }) => {
      dropPerson(from);
      startAloneTimerIfNeeded();
    });

    channel.bind('client-media', ({ from, kind, muted: isMuted, hand: handUp }: { from: number; kind: VideoKind; muted?: boolean; hand?: boolean }) =>
      set((current) => ({ media: { ...current.media, [from]: { kind, muted: !!isMuted, hand: !!handUp } } })),
    );

    channel.bind('client-hand', ({ from, up }: { from: number; up: boolean }) =>
      set((current) => ({
        media: { ...current.media, [from]: { kind: current.media[from]?.kind ?? null, muted: current.media[from]?.muted ?? false, hand: !!up } },
      })),
    );

    channel.bind('client-react', ({ from, emoji }: { from: number; emoji: string }) => {
      const key = Date.now() + Math.random();
      const name = from === me.id ? 'You' : (getMembers().find((member) => member.id === from)?.name ?? 'Someone');
      set((current) => ({ reactions: [...current.reactions, { key, emoji, name }].slice(-5) }));
      setTimeout(() => set((current) => ({ reactions: current.reactions.filter((item) => item.key !== key) })), 3500);
    });

    channel.bind('client-signal', (data: Signal) => handle(data));

    channel.bind('client-signal-part', (part: { from: number; to: number; id: string; index: number; total: number; data: string }) => {
      if (part.to !== me.id) return;

      const key = `${part.from}:${part.id}`;
      const entry = parts.get(key) ?? { total: part.total, chunks: [], got: 0 };

      if (entry.chunks[part.index] === undefined) {
        entry.chunks[part.index] = part.data;
        entry.got += 1;
      }
      parts.set(key, entry);

      if (entry.got === entry.total) {
        parts.delete(key);

        try {
          const signalObject = JSON.parse(entry.chunks.join('')) as Signal;
          handle({ ...signalObject, from: signalObject.from ?? part.from, to: signalObject.to ?? part.to });
        } catch {
          // A damaged signal is skipped; the caller retries through ICE restart.
        }
      }
    });

    startSpeakingPoll();

    // The server counts people silent for 90 seconds as gone, so say we are still here.
    heartbeatTimer = setInterval(() => {
      if (huddleId === null) return;

      api(`${base}/huddles/${huddleId}/heartbeat`, 'POST').catch((e) => {
        if ((e as ApiError).status === 410) {
          set({ error: 'This huddle has ended.' });
          close();
        }
      });
    }, HEARTBEAT_MS);
  };

  start();
};

export { close, toggleMute, toggleHand, chooseAudioRoute, setSpeakerphone, setHideSelfView, react, startCamera, startScreen, dropPerson, setTrack, stay };
