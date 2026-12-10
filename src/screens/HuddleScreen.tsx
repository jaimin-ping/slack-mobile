import { NativeStackScreenProps } from '@react-navigation/native-stack';
import Ionicons from '../Ionicons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, Vibration, View } from 'react-native';
import InCallManager from 'react-native-incall-manager';
import { startRing, stopRing } from '../ringtone';
import { api, ApiError, getSession } from '../api';
import { setActiveHuddle } from '../huddleRing';
import { RootStack } from '../navigation';
import { joinPresence, leavePresence } from '../realtime';
import { useTheme } from '../ui';
import { ThemeColors } from '../theme';
import { getMembers, streamFor } from '../workspaceData';
import { createPeer, getMedia, getScreen, huddleSupported, Peer, RemoteAudio, Stream, streamOf, Track, VideoView } from '../webrtc';

interface Person {
  id: number;
  name: string;
}

interface Signal {
  from: number;
  to: number;
  description?: object & { type?: string };
  candidate?: object;
}

type VideoKind = 'camera' | 'screen' | null;

interface MediaState {
  kind: VideoKind;
  muted: boolean;
  hand: boolean;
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
const REACTIONS =['👍', '😂', '🎉', '❤️', '👏', '🙌', '😮', '🔥'];

const videoTransceiver = (peer: Peer) =>
  peer.getTransceivers().find((transceiver: Peer) => transceiver.receiver.track.kind === 'video');

const plain = (value: Peer) => (value?.toJSON ? value.toJSON() : value);

const isConnected = (peer: Peer | undefined) =>
  !!peer && (peer.iceConnectionState === 'connected' || peer.iceConnectionState === 'completed');

/**
 * The same signalling as the web huddle, so phones and browsers share one call. The server keeps a record
 * of the huddle (join, heartbeat, leave); leaving this screen leaves the huddle.
 */
export default function HuddleScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'Huddle'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug, channelId, title } = route.params;
  const me = getSession()?.user;

  const [joined, setJoined] = useState(false);
  const [people, setPeople] = useState<Person[]>([]);
  const [muted, setMuted] = useState(false);
  const [hand, setHand] = useState(false);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [sharingScreen, setSharingScreen] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);
  const videoKind = useRef<'camera' | 'screen' | null>(null);
  const [localStream, setLocalStream] = useState<Stream | null>(null);
  const [remoteVideo, setRemoteVideo] = useState<Record<number, Stream>>({});
  const [remoteAudio, setRemoteAudio] = useState<Record<number, Stream>>({});
  const [media, setMedia] = useState<Record<number, MediaState>>({});
  const [reactions, setReactions] = useState<{ key: number; emoji: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [aloneLeft, setAloneLeft] = useState<number | null>(null);
  const [ringing, setRinging] = useState(false);
  const [adding, setAdding] = useState(false);
  const [candidates, setCandidates] = useState<Person[]>([]);
  const [picked, setPicked] = useState<number[]>([]);
  const [reacting, setReacting] = useState(false);
  const [speaking, setSpeaking] = useState<Record<number, boolean>>({});
  const [link, setLink] = useState<Record<number, string>>({});
  // The huddle's own thread: notes, links and files shared during the call.
  const [notesId, setNotesId] = useState<number | null>(null);

  const audio = useRef<Stream | null>(null);
  const videoTrack = useRef<Track | null>(null);
  const peers = useRef(new Map<number, Peer>());
  const queues = useRef(new Map<number, Promise<unknown>>());
  const pendingIce = useRef(new Map<number, object[]>());
  const remoteReady = useRef(new Set<number>());
  const restarts = useRef(new Map<number, number>());
  const grace = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const parts = useRef(new Map<string, { total: number; chunks: string[]; got: number }>());
  const huddleId = useRef<number | null>(null);
  const announce = useRef<() => void>(() => {});
  const mutedRef = useRef(false);
  const handRef = useRef(false);
  const everJoined = useRef(false);
  const stayed = useRef(false);
  const left = useRef(false);
  const leaveNow = useRef<() => void>(() => {});
  const room = `presence-huddle.${streamFor(channelId).replace(/^channel\./, '')}`;
  const base = `/w/${slug}/c/${channelId}`;

  const others = people.filter((person) => person.id !== me?.id);

  const dropMedia = (id: number) => {
    const without = <T,>({ [id]: _, ...rest }: Record<number, T>) => rest;
    setRemoteVideo(without);
    setRemoteAudio(without);
    setMedia(without);
    setLink(without);
    setSpeaking(without);
  };

  const closePeer = (id: number) => {
    peers.current.get(id)?.close();
    peers.current.delete(id);
    queues.current.delete(id);
    pendingIce.current.delete(id);
    remoteReady.current.delete(id);
    restarts.current.delete(id);
    const timer = grace.current.get(id);
    if (timer) clearTimeout(timer);
    grace.current.delete(id);
    dropMedia(id);
  };

  const dropPerson = (id: number) => {
    closePeer(id);
    setPeople((current) => current.filter((person) => person.id !== id));
  };

  const setTrack = (track: Track | null, kind: 'camera' | 'screen' = 'camera') => {
    const old = videoTrack.current;

    // Replacing the track ourselves must not look like the person stopping the share.
    if (old) old.onended = null;
    old?.stop();
    videoTrack.current = track;
    videoKind.current = track ? kind : null;
    setSharingScreen(!!track && kind === 'screen');
    setLocalStream(track ? streamOf(track) : null);
    peers.current.forEach((peer) => videoTransceiver(peer)?.sender.replaceTrack(track));
    announce.current();
  };

  useEffect(() => {
    setActiveHuddle(channelId);

    return () => setActiveHuddle(null);
  }, [channelId]);

  useEffect(() => {
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let iceServers: object[] = FALLBACK_ICE_SERVERS;

    // Going to another conversation's huddle from this screen runs this again: start from a clean slate.
    left.current = false;
    everJoined.current = false;
    stayed.current = false;
    huddleId.current = null;
    setJoined(false);
    setPeople([]);
    setRinging(false);
    setError(null);
    setLink({});
    setSpeaking({});
    setNotesId(null);

    const start = async () => {
      if (!huddleSupported || !me) return;

      try {
        audio.current = await getMedia({ audio: true });
      } catch {
        setError('Microphone access is needed for a huddle.');
        return;
      }

      if (left.current) {
        audio.current.getAudioTracks().forEach((track: Track) => track.stop());
        return;
      }

      // Routes audio to the loudspeaker by default (a huddle is a group conversation, not a private
      // phone call against the ear); the control bar's speaker button can switch it back.
      InCallManager.start({ media: route.params.camera ? 'video' : 'audio' });
      InCallManager.setForceSpeakerphoneOn(true);

      // Choices made on the incoming-huddle sheet: join muted, or with the camera on.
      if (route.params.mic === false) {
        audio.current.getAudioTracks().forEach((track: Track) => {
          track.enabled = false;
        });
        mutedRef.current = true;
        setMuted(true);
      }

      if (route.params.camera) {
        // The preview on the sheet may still be letting go of the camera, so a second try follows a moment later.
        startCamera('user').catch(() => {});
        setTimeout(() => {
          if (!videoTrack.current && !left.current) startCamera('user').catch(() => {});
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
        setError('Could not join the huddle.');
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

      announce.current = () =>
        whisper('client-media', {
          from: me.id,
          kind: videoTrack.current ? videoKind.current ?? 'camera' : null,
          muted: mutedRef.current,
          hand: handRef.current,
        });

      const connectTo = (id: number, caller: boolean): Peer => {
        const peer = createPeer(iceServers);
        peers.current.set(id, peer);

        audio.current?.getTracks().forEach((track: Track) => peer.addTrack(track, audio.current));

        // A video slot exists from the start, so the camera can switch without reconnecting.
        if (caller) peer.addTransceiver('video', { direction: 'sendrecv' }).sender.replaceTrack(videoTrack.current);

        peer.addEventListener('icecandidate', ({ candidate }: Peer) => {
          if (candidate) signal({ to: id, candidate: plain(candidate) });
        });

        peer.addEventListener('track', ({ track }: Peer) => {
          const set = track.kind === 'video' ? setRemoteVideo : setRemoteAudio;
          set((current) => ({ ...current, [id]: streamOf(track) }));
        });

        setLink((current) => ({ ...current, [id]: 'connecting' }));

        peer.addEventListener('iceconnectionstatechange', async () => {
          const state = peer.iceConnectionState;

          if (peers.current.get(id) === peer) setLink((current) => ({ ...current, [id]: state }));

          if (state === 'connected' || state === 'completed') {
            const timer = grace.current.get(id);
            if (timer) clearTimeout(timer);
            grace.current.delete(id);
            restarts.current.set(id, 0);
            return;
          }

          if (state === 'failed') {
            // Only the caller restarts ICE, at most twice; after that the person is let go.
            const tries = restarts.current.get(id) ?? 0;

            if (caller && tries < MAX_ICE_RESTARTS && peers.current.get(id) === peer) {
              restarts.current.set(id, tries + 1);
              try {
                await peer.setLocalDescription(await peer.createOffer({ iceRestart: true }));
                signal({ to: id, description: plain(peer.localDescription) });
                return;
              } catch {
                // Fall through to the grace timer below.
              }
            }
          }

          if (state === 'failed' || state === 'closed') {
            if (!grace.current.has(id)) {
              grace.current.set(
                id,
                setTimeout(() => {
                  if (peers.current.get(id) === peer && !isConnected(peer)) dropPerson(id);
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
          const peer = peers.current.get(from) ?? connectTo(from, false);

          if (data.description) {
            await peer.setRemoteDescription(data.description);
            remoteReady.current.add(from);

            for (const pending of pendingIce.current.get(from) ?? []) {
              await peer.addIceCandidate(pending).catch(() => {});
            }
            pendingIce.current.delete(from);

            if (data.description.type === 'offer') {
              const video = videoTransceiver(peer);
              if (video) {
                video.direction = 'sendrecv';
                await video.sender.replaceTrack(videoTrack.current);
              }
              await peer.setLocalDescription(await peer.createAnswer());
              signal({ to: from, description: plain(peer.localDescription) });
            }

            // Tells someone who just connected what this person is already showing.
            announce.current();
          } else if (data.candidate) {
            if (remoteReady.current.has(from)) {
              await peer.addIceCandidate(data.candidate).catch(() => {});
            } else {
              pendingIce.current.set(from, [...(pendingIce.current.get(from) ?? []), data.candidate]);
            }
          }
        };

        const previous = queues.current.get(from) ?? Promise.resolve();
        queues.current.set(from, previous.then(run).catch(() => {}));
      };

      const record = async () => {
        try {
          const joinedRecord = await api<{ huddle_id: number; message_id?: number }>(`${base}/huddles`, 'POST');
          huddleId.current = joinedRecord.huddle_id;
          setNotesId(joinedRecord.message_id ?? null);
        } catch (e) {
          setError((e as Error).message || 'Could not join the huddle.');
        }
      };

      channel.bind('pusher:subscription_succeeded', async (members: Peer) => {
        const everyone: Person[] = [];
        members.each((member: Peer) => everyone.push({ id: Number(member.id), name: member.info.name }));
        setPeople(everyone);
        setJoined(true);

        // The server starts the huddle and its message, and rings the others, on the first join.
        await record();

        const present = everyone.filter((person) => person.id !== me.id);
        everJoined.current = everJoined.current || present.length > 0;
        setRinging(present.length === 0);

        // After a reconnect "here" fires again: only call people we are not still connected to.
        for (const person of present) {
          if (isConnected(peers.current.get(person.id))) continue;

          closePeer(person.id);
          const peer = connectTo(person.id, true);
          await peer.setLocalDescription(await peer.createOffer());
          signal({ to: person.id, description: plain(peer.localDescription) });
        }

        announce.current();
      });

      channel.bind('pusher:subscription_error', (status: unknown) => {
        console.warn('Huddle channel refused the subscription', JSON.stringify(status));
        setError('Could not join the huddle.');
      });

      channel.bind('pusher:member_added', (member: Peer) => {
        everJoined.current = true;
        setRinging(false);
        setAloneLeft(null);
        setPeople((current) =>
          current.some((person) => person.id === Number(member.id))
            ? current
            : [...current, { id: Number(member.id), name: member.info.name }],
        );
      });

      // A dropped socket (backgrounded app, network blip) also looks like "leaving", so a person stays
      // while their call is still connected and goes only when it fails, after a short grace.
      channel.bind('pusher:member_removed', (member: Peer) => {
        const id = Number(member.id);
        const peer = peers.current.get(id);

        if (isConnected(peer)) return;

        grace.current.set(
          id,
          setTimeout(() => {
            if (!isConnected(peers.current.get(id))) dropPerson(id);
          }, GRACE_MS),
        );
      });

      channel.bind('client-bye', ({ from }: { from: number }) => dropPerson(from));

      channel.bind('client-media', ({ from, kind, muted: isMuted, hand: handUp }: { from: number; kind: VideoKind; muted?: boolean; hand?: boolean }) =>
        setMedia((current) => ({ ...current, [from]: { kind, muted: !!isMuted, hand: !!handUp } })),
      );

      channel.bind('client-hand', ({ from, up }: { from: number; up: boolean }) =>
        setMedia((current) => ({ ...current, [from]: { kind: current[from]?.kind ?? null, muted: current[from]?.muted ?? false, hand: !!up } })),
      );

      channel.bind('client-react', ({ from, emoji }: { from: number; emoji: string }) => {
        const key = Date.now() + Math.random();
        const name = from === me.id ? 'You' : (getMembers().find((member) => member.id === from)?.name ?? 'Someone');
        setReactions((current) => [...current, { key, emoji, name }].slice(-5));
        setTimeout(() => setReactions((current) => current.filter((item) => item.key !== key)), 3500);
      });

      channel.bind('client-signal', (data: Signal) => handle(data));

      channel.bind('client-signal-part', (part: { from: number; to: number; id: string; index: number; total: number; data: string }) => {
        if (part.to !== me.id) return;

        const key = `${part.from}:${part.id}`;
        const entry = parts.current.get(key) ?? { total: part.total, chunks: [], got: 0 };

        if (entry.chunks[part.index] === undefined) {
          entry.chunks[part.index] = part.data;
          entry.got += 1;
        }
        parts.current.set(key, entry);

        if (entry.got === entry.total) {
          parts.current.delete(key);

          try {
            const signalObject = JSON.parse(entry.chunks.join('')) as Signal;
            handle({ ...signalObject, from: signalObject.from ?? part.from, to: signalObject.to ?? part.to });
          } catch {
            // A damaged signal is skipped; the caller retries through ICE restart.
          }
        }
      });

      // The server counts people silent for 90 seconds as gone, so say we are still here.
      heartbeat = setInterval(() => {
        if (huddleId.current === null) return;

        api(`${base}/huddles/${huddleId.current}/heartbeat`, 'POST').catch((e) => {
          if ((e as ApiError).status === 410) {
            setError('This huddle has ended.');
            leaveNow.current();
          }
        });
      }, HEARTBEAT_MS);
    };

    start();

    const cleanup = () => {
      if (left.current) return;
      left.current = true;

      InCallManager.stop();

      if (heartbeat) clearInterval(heartbeat);

      // Tell the others at once, then let the server close its record.
      try {
        joinPresence(room)?.trigger('client-bye', { from: me?.id });
      } catch {
        // Already disconnected.
      }
      if (huddleId.current !== null) api(`${base}/huddles/${huddleId.current}/leave`, 'POST').catch(() => {});

      [...peers.current.keys()].forEach(closePeer);
      grace.current.forEach((timer) => clearTimeout(timer));
      grace.current.clear();
      videoTrack.current?.stop();
      audio.current?.getTracks().forEach((track: Track) => track.stop());
      announce.current = () => {};
      Vibration.cancel();
      leavePresence(room);
    };

    leaveNow.current = () => {
      cleanup();
      navigation.goBack();
    };

    return cleanup;
    // The call is set up once per conversation; everything it needs lives in refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room]);

  // Ringback: while nobody else has joined yet, feel a short pulse every few seconds for up to 45 seconds.
  useEffect(() => {
    if (!ringing) return;

    const pulse = setInterval(() => Vibration.vibrate(120), 3000);
    const stop = setTimeout(() => {
      clearInterval(pulse);
      stopRing();
      setRinging(false);
    }, RINGBACK_MS);

    startRing(0.6, 'ringback');

    return () => {
      clearInterval(pulse);
      clearTimeout(stop);
      stopRing();
    };
  }, [ringing]);

  // Speaking ring: every half second read each call's audio level, and this phone's own microphone level.
  useEffect(() => {
    if (!joined) return;

    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;

      try {
        const next: Record<number, boolean> = {};
        let mine = 0;

        for (const [id, peer] of peers.current) {
          const report = await peer.getStats();

          report.forEach((stat: Peer) => {
            const level = Number(stat.audioLevel ?? 0);

            if (stat.type === 'inbound-rtp' && (stat.kind ?? stat.mediaType) === 'audio' && level > SPEAKING_LEVEL) next[id] = true;
            if (stat.type === 'media-source' && (stat.kind ?? stat.mediaType) === 'audio') mine = Math.max(mine, level);
          });
        }

        if (me && !mutedRef.current && mine > SPEAKING_LEVEL) next[me.id] = true;

        setSpeaking((current) => {
          const same = Object.keys(next).length === Object.keys(current).length && Object.keys(next).every((id) => current[Number(id)]);

          return same ? current : next;
        });
      } catch {
        // A call that is closing has no stats; try again next time.
      } finally {
        busy = false;
      }
    }, SPEAKING_POLL_MS);

    return () => clearInterval(timer);
    // `me` never changes while this screen is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined]);

  // Alone in the huddle: end it after 30 seconds if everyone else left (unless the person taps Stay),
  // or after 5 minutes if nobody ever joined.
  useEffect(() => {
    if (!joined || others.length > 0 || left.current) {
      setAloneLeft(null);
      return;
    }

    if (stayed.current) return;

    const total = everJoined.current ? ALONE_AFTER_OTHERS_MS : ALONE_FROM_START_MS;
    const endsAt = Date.now() + total;

    setAloneLeft(Math.round(total / 1000));
    const tick = setInterval(() => {
      const seconds = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
      setAloneLeft(seconds);

      if (seconds === 0) {
        clearInterval(tick);
        leaveNow.current();
      }
    }, 1000);

    return () => clearInterval(tick);
  }, [joined, others.length]);

  const toggleMute = () => {
    const next = !muted;
    audio.current?.getAudioTracks().forEach((track: Track) => {
      track.enabled = !next;
    });
    mutedRef.current = next;
    setMuted(next);
    announce.current();
  };

  const toggleHand = () => {
    const next = !hand;
    handRef.current = next;
    setHand(next);
    announce.current();
  };

  const toggleSpeaker = () => {
    const next = !speakerOn;
    InCallManager.setForceSpeakerphoneOn(next);
    setSpeakerOn(next);
  };

  const react = (emoji: string) => {
    setReacting(false);
    try {
      joinPresence(room)?.trigger('client-react', { from: me?.id, emoji });
    } catch {
      // Not connected right now.
    }
    const key = Date.now() + Math.random();
    setReactions((current) => [...current, { key, emoji, name: 'You' }].slice(-5));
    setTimeout(() => setReactions((current) => current.filter((item) => item.key !== key)), 3500);
  };

  const startCamera = async (side: 'user' | 'environment') => {
    setError(null);
    try {
      const stream = await getMedia({ video: { facingMode: side } });
      setTrack(stream.getVideoTracks()[0]);
      setFacing(side);
    } catch {
      setError('Camera access is needed for video.');
    }
  };

  // Sends this phone's screen instead of the camera. Stopping it (here or from the system bar) goes back to no video.
  const startScreen = async () => {
    setError(null);
    try {
      const stream = await getScreen();
      const track = stream.getVideoTracks()[0];

      track.onended = () => setTrack(null);
      setTrack(track, 'screen');
    } catch {
      setError(Platform.OS === 'android' ? 'Screen sharing was cancelled or is not allowed.' : 'Screen sharing is not available on iOS yet.');
    }
  };

  const openAdd = async () => {
    setPicked([]);
    setAdding(true);

    try {
      const { member_ids } = await api<{ member_ids: number[] }>(`${base}/huddle/people`);
      const inCall = new Set(people.map((person) => person.id));
      setCandidates(
        getMembers()
          .filter((member) => member.id !== me?.id && member_ids.includes(member.id) && !inCall.has(member.id))
          .map((member) => ({ id: member.id, name: member.name })),
      );
    } catch (e) {
      setError((e as Error).message);
      setAdding(false);
    }
  };

  const invite = async () => {
    if (picked.length === 0) return;

    try {
      await api(`${base}/huddle/invite`, 'POST', { user_ids: picked });
      setAdding(false);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (!huddleSupported) {
    return (
      <View style={styles.screen}>
        <Text style={styles.notice}>Huddles are not available in this build of the app.</Text>
      </View>
    );
  }

  // The state of each person's audio link, to help find "no sound" problems.
  const linkText = (id: number) => {
    const state = link[id];

    if (!state || state === 'connected' || state === 'completed') return '';
    if (state === 'failed') return 'no sound';
    if (state === 'disconnected') return 'reconnecting…';
    if (state === 'closed') return '';

    return 'connecting…';
  };
  const nameOf = (id: number) => (id === me?.id ? 'You' : (people.find((person) => person.id === id)?.name ?? 'Someone'));
  const sharing = Object.entries(media).find(([id, state]) => state.kind === 'screen' && remoteVideo[Number(id)]);
  const tiles = Object.entries(remoteVideo)
    .filter(([id]) => media[Number(id)]?.kind)
    .sort(([a], [b]) => Number(media[Number(b)]?.kind === 'screen') - Number(media[Number(a)]?.kind === 'screen'));

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>{title}</Text>
      <Text accessibilityLiveRegion="polite" style={styles.count}>
        {joined ? `${people.length} in huddle` : 'Joining…'}
      </Text>
      {error && <Text style={styles.error}>{error}</Text>}
      {ringing && <Text style={styles.count}>Ringing the others…</Text>}
      {sharing && <Text style={styles.banner}>{nameOf(Number(sharing[0]))} is sharing their screen</Text>}

      {sharingScreen && (
        <View style={styles.aloneBar}>
          <View style={styles.presentText}>
            <Text style={styles.presentTitle}>You're presenting</Text>
            <Text style={styles.aloneText}>Everyone can see your screen</Text>
          </View>
          <Pressable accessibilityLabel="Stop sharing screen" accessibilityRole="button" onPress={() => setTrack(null)}>
            <Text style={styles.stop}>Stop sharing</Text>
          </Pressable>
        </View>
      )}

      {aloneLeft !== null && (
        <View style={styles.aloneBar}>
          <Text style={styles.aloneText}>
            {everJoined.current
              ? `Everyone else left. This huddle ends in ${aloneLeft}s.`
              : `Waiting for others. This huddle ends in ${Math.floor(aloneLeft / 60)}:${String(aloneLeft % 60).padStart(2, '0')}.`}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              stayed.current = true;
              setAloneLeft(null);
            }}
          >
            <Text style={styles.stay}>Stay</Text>
          </Pressable>
        </View>
      )}

      <View style={styles.peopleRow}>
        {people.map((person) => (
          <View key={person.id} style={[styles.chip, speaking[person.id] && styles.chipSpeaking]}>
            <Text style={styles.chipText}>
              {person.id === me?.id ? 'You' : person.name}
              {(person.id === me?.id ? muted : media[person.id]?.muted) ? ' 🔇' : ''}
              {(person.id === me?.id ? hand : media[person.id]?.hand) ? ' ✋' : ''}
              {person.id !== me?.id && linkText(person.id) ? ` · ${linkText(person.id)}` : ''}
            </Text>
          </View>
        ))}
      </View>

      <ScrollView contentContainerStyle={styles.tiles} style={styles.stage}>
        {tiles.map(([id, stream]) => (
          <View key={id} style={styles.tile}>
            <VideoView contain={media[Number(id)]?.kind === 'screen'} stream={stream} style={styles.video} />
            <Text style={styles.tileName}>{nameOf(Number(id))}</Text>
          </View>
        ))}
        {localStream && (
          <View style={styles.tile}>
            <VideoView contain={sharingScreen} mirror={facing === 'user' && !sharingScreen} stream={localStream} style={styles.video} />
            <Text style={styles.tileName}>{sharingScreen ? 'You (sharing your screen)' : 'You'}</Text>
          </View>
        )}
      </ScrollView>

      {reactions.length > 0 && (
        <View pointerEvents="none" style={styles.reactions}>
          {reactions.map((item) => (
            <Text key={item.key} style={styles.reaction}>
              {item.emoji} {item.name}
            </Text>
          ))}
        </View>
      )}

      {Object.entries(remoteAudio).map(([id, stream]) => (
        <RemoteAudio key={id} stream={stream} />
      ))}

      {reacting && (
        <View style={styles.picker}>
          {REACTIONS.map((emoji) => (
            <Pressable key={emoji} accessibilityLabel={`React with ${emoji}`} onPress={() => react(emoji)}>
              <Text style={styles.pickerEmoji}>{emoji}</Text>
            </Pressable>
          ))}
        </View>
      )}

      <View style={styles.controls}>
        <Pressable
          accessibilityLabel={muted ? 'Unmute' : 'Mute'}
          accessibilityRole="button"
          onPress={toggleMute}
          style={[styles.control, muted && styles.controlOff]}
        >
          <Ionicons name={muted ? 'mic-off' : 'mic'} size={22} color="#ffffff" />
        </Pressable>
        <Pressable
          accessibilityLabel={speakerOn ? 'Turn off speaker' : 'Turn on speaker'}
          accessibilityRole="button"
          onPress={toggleSpeaker}
          style={[styles.control, !speakerOn && styles.controlOff]}
        >
          <Ionicons name={speakerOn ? 'volume-high' : 'volume-mute'} size={22} color="#ffffff" />
        </Pressable>
        <Pressable
          accessibilityLabel={localStream ? 'Stop video' : 'Start video'}
          accessibilityRole="button"
          onPress={() => (localStream ? setTrack(null) : startCamera(facing))}
          style={[styles.control, !localStream && styles.controlOff]}
        >
          <Ionicons name={localStream ? 'videocam' : 'videocam-off'} size={22} color="#ffffff" />
        </Pressable>
        <Pressable
          accessibilityLabel={sharingScreen ? 'Stop sharing screen' : 'Share screen'}
          accessibilityRole="button"
          onPress={() => (sharingScreen ? setTrack(null) : startScreen())}
          style={[styles.control, !sharingScreen && styles.controlOff]}
        >
          <Ionicons name={sharingScreen ? 'stop-circle' : 'phone-portrait-outline'} size={22} color="#ffffff" />
        </Pressable>
        {localStream && !sharingScreen && (
          <Pressable
            accessibilityLabel="Flip camera"
            accessibilityRole="button"
            onPress={() => startCamera(facing === 'user' ? 'environment' : 'user')}
            style={styles.control}
          >
            <Ionicons name="camera-reverse" size={22} color="#ffffff" />
          </Pressable>
        )}
        <Pressable
          accessibilityLabel={hand ? 'Lower hand' : 'Raise hand'}
          accessibilityRole="button"
          onPress={toggleHand}
          style={[styles.control, !hand && styles.controlOff]}
        >
          <Text style={styles.controlEmoji}>✋</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="Send a reaction"
          accessibilityRole="button"
          onPress={() => setReacting(!reacting)}
          style={[styles.control, !reacting && styles.controlOff]}
        >
          <Ionicons name="happy" size={22} color="#ffffff" />
        </Pressable>
        {notesId !== null && (
          <Pressable
            accessibilityLabel="Huddle thread"
            accessibilityRole="button"
            onPress={() => navigation.push('Chat', { slug, channelId, title, parentId: notesId })}
            style={[styles.control, styles.controlOff]}
          >
            <Ionicons name="chatbubble-ellipses" size={22} color="#ffffff" />
          </Pressable>
        )}
        <Pressable accessibilityLabel="Add people" accessibilityRole="button" onPress={openAdd} style={[styles.control, styles.controlOff]}>
          <Ionicons name="person-add" size={22} color="#ffffff" />
        </Pressable>
        <Pressable
          accessibilityLabel="Leave huddle"
          accessibilityRole="button"
          onPress={() => leaveNow.current()}
          style={[styles.control, styles.leave]}
        >
          <Ionicons name="call" size={22} color="#ffffff" />
        </Pressable>
      </View>

      <Modal animationType="fade" onRequestClose={() => setAdding(false)} transparent visible={adding}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Add people to this huddle</Text>
            <ScrollView style={styles.sheetList}>
              {candidates.length === 0 && <Text style={styles.sheetEmpty}>Everyone in this conversation is already here.</Text>}
              {candidates.map((person) => {
                const on = picked.includes(person.id);

                return (
                  <Pressable
                    key={person.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    onPress={() => setPicked((current) => (on ? current.filter((id) => id !== person.id) : [...current, person.id]))}
                    style={styles.sheetRow}
                  >
                    <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.online : colors.textSecondary} />
                    <Text style={styles.sheetName}>{person.name}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <View style={styles.sheetActions}>
              <Pressable onPress={() => setAdding(false)} style={styles.sheetButton}>
                <Text style={styles.sheetButtonText}>Cancel</Text>
              </Pressable>
              <Pressable disabled={picked.length === 0} onPress={invite} style={styles.sheetButton}>
                <Text style={[styles.sheetButtonText, { color: picked.length ? colors.online : colors.muted }]}>Invite</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// A huddle keeps a dark stage whatever the theme, the way a call screen does,
// but its chrome still follows the chosen colours.
const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { backgroundColor: colors.sidebar, flex: 1, padding: 16 },
    title: { color: '#ffffff', fontSize: 20, fontWeight: '700' },
    count: { color: 'rgba(255,255,255,0.7)', marginTop: 4 },
    notice: { color: '#ffffff', fontSize: 16, lineHeight: 24, marginTop: 40, textAlign: 'center' },
    error: { color: colors.danger, marginTop: 8 },
    banner: { color: '#ffffff', fontWeight: '600', marginTop: 6 },
    aloneBar: {
      alignItems: 'center',
      backgroundColor: 'rgba(255,255,255,0.12)',
      borderRadius: 10,
      flexDirection: 'row',
      gap: 10,
      marginTop: 10,
      padding: 10,
    },
    aloneText: { color: '#ffffff', flex: 1, fontSize: 13 },
    stay: { color: colors.online, fontSize: 15, fontWeight: '700' },
    peopleRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
    chip: { backgroundColor: 'rgba(255,255,255,0.14)', borderColor: 'transparent', borderRadius: 14, borderWidth: 2, paddingHorizontal: 10, paddingVertical: 2 },
    chipSpeaking: { borderColor: colors.online },
    presentText: { flex: 1 },
    presentTitle: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
    stop: { color: colors.danger, fontSize: 15, fontWeight: '700' },
    chipText: { color: '#ffffff', fontSize: 13 },
    stage: { flex: 1, marginVertical: 12 },
    tiles: { gap: 8 },
    tile: { backgroundColor: '#000000', borderRadius: 10, height: 220, overflow: 'hidden' },
    video: { height: '100%', width: '100%' },
    tileName: {
      backgroundColor: 'rgba(0,0,0,0.6)',
      bottom: 6,
      color: '#ffffff',
      fontSize: 12,
      left: 6,
      paddingHorizontal: 6,
      position: 'absolute',
    },
    reactions: { bottom: 90, left: 16, position: 'absolute' },
    reaction: { color: '#ffffff', fontSize: 18, marginTop: 2 },
    picker: {
      backgroundColor: 'rgba(255,255,255,0.14)',
      borderRadius: 20,
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 12,
      justifyContent: 'center',
      marginBottom: 10,
      padding: 10,
    },
    pickerEmoji: { fontSize: 26 },
    controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, justifyContent: 'center', paddingBottom: 8 },
    control: {
      alignItems: 'center',
      backgroundColor: 'rgba(255,255,255,0.16)',
      borderRadius: 26,
      height: 52,
      justifyContent: 'center',
      width: 52,
    },
    controlEmoji: { fontSize: 22 },
    controlOff: { backgroundColor: 'rgba(255,255,255,0.08)' },
    leave: { backgroundColor: colors.danger },
    backdrop: { backgroundColor: 'rgba(0,0,0,0.6)', flex: 1, justifyContent: 'center', padding: 24 },
    sheet: { backgroundColor: colors.cardBg, borderRadius: 14, maxHeight: '70%', padding: 18 },
    sheetTitle: { color: colors.text, fontSize: 17, fontWeight: '700', marginBottom: 10 },
    sheetList: { flexGrow: 0 },
    sheetEmpty: { color: colors.muted, paddingVertical: 12 },
    sheetRow: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingVertical: 10 },
    sheetName: { color: colors.text, fontSize: 16 },
    sheetActions: { flexDirection: 'row', gap: 8, justifyContent: 'flex-end', marginTop: 12 },
    sheetButton: { paddingHorizontal: 14, paddingVertical: 8 },
    sheetButtonText: { color: colors.text, fontSize: 16, fontWeight: '600' },
  });
