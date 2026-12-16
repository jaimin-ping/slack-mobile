import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import Ionicons from '../Ionicons';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import { api, getSession } from '../api';
import * as engine from '../huddleEngine';
import { RootStack } from '../navigation';
import { Avatar, useTheme } from '../ui';
import { ThemeColors } from '../theme';
import { getMembers } from '../workspaceData';
import { huddleSupported, RemoteAudio, VideoView } from '../webrtc';

interface Candidate {
  id: number;
  name: string;
  /** Already a member of this conversation, so can be rung directly -- as opposed to someone the
   * conversation would need to grow to include first. */
  member: boolean;
}

const REACTIONS = ['👍', '😂', '🎉', '❤️', '👏', '🙌', '😮', '🔥'];

/**
 * The same signalling as the web huddle, so phones and browsers share one call. The actual call --
 * WebRTC peers, the presence channel, mic/camera -- lives in `huddleEngine`, independent of this screen's
 * own mount state, so navigating elsewhere (a mini bar takes over, see `HuddleMiniBar`) does not hang up,
 * the same way the web app's huddle bar keeps a call alive while you work in another channel.
 */
export default function HuddleScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'Huddle'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug, channelId, title } = route.params;
  const me = getSession()?.user;

  const call = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const isFocused = useIsFocused();

  // UI-only state: no reason for any of this to survive minimizing the call.
  const [moreOpen, setMoreOpen] = useState(false);
  const [audioPrefsOpen, setAudioPrefsOpen] = useState(false);
  const [reacting, setReacting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [isDm, setIsDm] = useState(false);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [picked, setPicked] = useState<number[]>([]);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    console.log('[HuddleDebug] mount effect channelId=', channelId, 'huddleSupported=', huddleSupported);
    if (huddleSupported) engine.open(route.params);
    // Re-runs only if this screen is reused for a different conversation's huddle (the ring queue can do
    // that); re-opening the *same* huddle (e.g. reached again from the mini bar) is a no-op in the engine.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId]);

  // The mini bar takes over the moment this screen isn't the one on screen -- navigating to another tab,
  // pushing the huddle's own thread, or going back all count as "minimizing", not "hanging up".
  useFocusEffect(
    useCallback(() => {
      console.log('[HuddleDebug] focused channelId=', channelId);
      engine.setFullscreen(true);
      return () => {
        console.log('[HuddleDebug] blurred channelId=', channelId);
        engine.setFullscreen(false);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  // The call ended -- pressing Leave here, the alone timeout running out, the heartbeat finding it
  // already gone, or ending it from the mini bar while this screen happens to be focused: leave the
  // screen the same way in every case. Gated on focus so ending a call from the mini bar never yanks
  // the person back out of whatever *other* screen they were actually looking at.
  useEffect(() => {
    if (!call.open && call.channelId === channelId && isFocused) navigation.goBack();
  }, [call.open, call.channelId, channelId, isFocused, navigation]);

  // The duration clock -- counts up from the moment this phone's own join finished, same for the
  // person who started the huddle and whoever joins it afterwards.
  useEffect(() => {
    if (call.connectedAt === null) return;

    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [call.connectedAt]);

  const duration = call.connectedAt === null ? null : Math.max(0, Math.floor((now - call.connectedAt) / 1000));
  const durationText =
    duration === null
      ? null
      : duration >= 3600
        ? `${Math.floor(duration / 3600)}:${String(Math.floor((duration % 3600) / 60)).padStart(2, '0')}:${String(duration % 60).padStart(2, '0')}`
        : `${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, '0')}`;

  const others = call.people.filter((person) => person.id !== me?.id);

  const leave = () => engine.close();

  const openAdd = async () => {
    setPicked([]);
    setAdding(true);

    try {
      const { member_ids, workspace_member_ids, is_dm } = await api<{
        member_ids: number[];
        workspace_member_ids: number[];
        is_dm: boolean;
      }>(`${engine.getBase()}/huddle/people`);
      const inCall = new Set(call.people.map((person) => person.id));
      const members = new Set(member_ids);

      setIsDm(is_dm);
      setCandidates(
        getMembers()
          .filter((member) => member.id !== me?.id && !inCall.has(member.id) && workspace_member_ids.includes(member.id))
          .map((member) => ({ id: member.id, name: member.name, member: members.has(member.id) }))
          .sort((a, b) => Number(b.member) - Number(a.member)),
      );
    } catch (e) {
      engine.setError((e as Error).message);
      setAdding(false);
    }
  };

  const invite = async () => {
    if (picked.length === 0) return;

    const pickedSet = new Set(picked);
    const already = candidates.filter((person) => pickedSet.has(person.id) && person.member).map((person) => person.id);
    const fresh = candidates.filter((person) => pickedSet.has(person.id) && !person.member);

    try {
      // Adding someone who isn't in a DM yet means growing the conversation itself: in a DM that
      // means moving to a new group DM with everyone (see `huddleEngine`'s `expand` call for why a
      // plain rename-in-place isn't possible); in any other channel it's a normal add-then-ring.
      if (fresh.length > 0 && isDm) {
        const { channel_id: newChannelId } = await api<{ channel_id: number }>(`${engine.getBase()}/huddle/expand`, 'POST', {
          user_ids: fresh.map((person) => person.id),
        });

        setAdding(false);
        engine.close();
        navigation.navigate('Huddle', {
          slug,
          channelId: newChannelId,
          title: [title, ...fresh.map((person) => person.name)].join(', '),
          mic: !call.muted,
          camera: !!call.localStream && !call.sharingScreen,
        });
        return;
      }

      if (fresh.length > 0) {
        await api(`${engine.getBase()}/members`, 'POST', { member_ids: fresh.map((person) => person.id) });
      }
      await api(`${engine.getBase()}/huddle/invite`, 'POST', { user_ids: [...already, ...fresh.map((person) => person.id)] });
      setAdding(false);
    } catch (e) {
      engine.setError((e as Error).message);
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
    const state = call.link[id];

    if (!state || state === 'connected' || state === 'completed') return '';
    if (state === 'failed') return 'no sound';
    if (state === 'disconnected') return 'reconnecting…';
    if (state === 'closed') return '';

    return 'connecting…';
  };
  const nameOf = (id: number) => (id === me?.id ? 'You' : (call.people.find((person) => person.id === id)?.name ?? 'Someone'));
  const audioRouteLabel = (deviceRoute: string) => {
    if (deviceRoute === 'SPEAKER_PHONE') return 'Speaker phone';
    if (deviceRoute === 'EARPIECE') return 'Earpiece';
    if (deviceRoute === 'BLUETOOTH') return 'Bluetooth';
    if (deviceRoute === 'WIRED_HEADSET') return 'Wired headset';

    return deviceRoute;
  };
  const sharing = Object.entries(call.media).find(([id, state]) => state.kind === 'screen' && call.remoteVideo[Number(id)]);

  const topSubtitle = !call.joined
    ? 'Joining…'
    : call.ringing
      ? 'Ringing the others…'
      : others.length === 0
        ? 'Just you'
        : `${call.people.length} in huddle`;

  return (
    <LinearGradient colors={['#1b2a2e', '#0c1416']} end={{ x: 1, y: 1 }} start={{ x: 0, y: 0 }} style={styles.screen}>
      <View style={styles.topBar}>
        <View style={styles.topTexts}>
          <Text numberOfLines={1} style={styles.title}>{call.title || title}</Text>
          <Text accessibilityLiveRegion="polite" numberOfLines={1} style={styles.subtitle}>
            {call.notice ?? topSubtitle}
            {durationText ? ` · ${durationText}` : ''}
          </Text>
        </View>
        <Pressable accessibilityLabel="Leave huddle" accessibilityRole="button" onPress={leave} style={styles.leavePill}>
          <Text style={styles.leavePillText}>Leave</Text>
        </Pressable>
      </View>

      {call.error && <Text style={styles.error}>{call.error}</Text>}
      {sharing && <Text style={styles.banner}>{nameOf(Number(sharing[0]))} is sharing their screen</Text>}

      {call.sharingScreen && (
        <View style={styles.aloneBar}>
          <View style={styles.presentText}>
            <Text style={styles.presentTitle}>You're presenting</Text>
            <Text style={styles.aloneText}>Everyone can see your screen</Text>
          </View>
          <Pressable accessibilityLabel="Stop sharing screen" accessibilityRole="button" onPress={() => engine.setTrack(null)}>
            <Text style={styles.stop}>Stop sharing</Text>
          </Pressable>
        </View>
      )}

      {call.aloneLeft !== null && (
        <View style={styles.aloneBar}>
          <Text style={styles.aloneText}>
            {call.everJoined
              ? `Everyone else left. This huddle ends in ${call.aloneLeft}s.`
              : `Waiting for others. This huddle ends in ${Math.floor(call.aloneLeft / 60)}:${String(call.aloneLeft % 60).padStart(2, '0')}.`}
          </Text>
          <Pressable accessibilityRole="button" onPress={engine.stay}>
            <Text style={styles.stay}>Stay</Text>
          </Pressable>
        </View>
      )}

      <ScrollView contentContainerStyle={styles.tiles} style={styles.stage}>
        {[...call.people]
          .sort((a, b) => {
            const aSharing = a.id === me?.id ? call.sharingScreen : call.media[a.id]?.kind === 'screen';
            const bSharing = b.id === me?.id ? call.sharingScreen : call.media[b.id]?.kind === 'screen';

            return Number(bSharing) - Number(aSharing);
          })
          .map((person) => {
          const isMe = person.id === me?.id;
          const video = isMe ? (call.hideSelfView ? null : call.localStream) : call.media[person.id]?.kind ? call.remoteVideo[person.id] : null;
          const member = getMembers().find((candidate) => candidate.id === person.id);
          const isMuted = isMe ? call.muted : !!call.media[person.id]?.muted;
          const handUp = isMe ? call.hand : !!call.media[person.id]?.hand;

          return (
            <View key={person.id} style={[styles.tile, call.speaking[person.id] && styles.tileSpeaking]}>
              {video ? (
                <VideoView contain={isMe ? call.sharingScreen : call.media[person.id]?.kind === 'screen'} mirror={isMe && call.facing === 'user' && !call.sharingScreen} stream={video} style={styles.video} />
              ) : member ? (
                <View style={styles.tileAvatar}>
                  <Avatar size={96} user={member} />
                </View>
              ) : (
                <View style={[styles.tileAvatar, styles.tileAvatarFallback]}>
                  <Ionicons color="#ffffff" name="person" size={40} />
                </View>
              )}
              <View style={styles.tileLabel}>
                <Text numberOfLines={1} style={styles.tileLabelText}>
                  {isMe ? (isMe && call.sharingScreen ? 'You (sharing your screen)' : 'You') : person.name}
                  {isMuted ? ' 🔇' : ''}
                  {handUp ? ' ✋' : ''}
                  {!isMe && linkText(person.id) ? ` · ${linkText(person.id)}` : ''}
                </Text>
              </View>
            </View>
          );
        })}

        {call.ringing && others.length === 0 && call.invitee && (
          <View style={[styles.tile, styles.inviteTile]}>
            <View style={styles.invitedBadge}>
              <Ionicons color="#ffffff" name="paper-plane" size={11} />
              <Text style={styles.invitedBadgeText}>Invited</Text>
            </View>
            <Avatar size={72} user={call.invitee} />
            <View style={styles.tileLabel}>
              <Text numberOfLines={1} style={styles.tileLabelText}>
                {call.invitee.name}
              </Text>
            </View>
          </View>
        )}

        {/* Hidden while still ringing the people already invited -- inviting someone else only makes
            sense once that first attempt is resolved (timed out, or they've left after joining). */}
        {!call.ringing && (
          <Pressable accessibilityLabel="Invite people" accessibilityRole="button" onPress={openAdd} style={[styles.tile, styles.inviteTile]}>
            <Ionicons color="#ffffff" name="person-add" size={30} />
            <Text style={styles.inviteTileText}>Invite People</Text>
          </Pressable>
        )}
      </ScrollView>

      {call.reactions.length > 0 && (
        <View pointerEvents="none" style={styles.reactions}>
          {call.reactions.map((item) => (
            <Text key={item.key} style={styles.reaction}>
              {item.emoji} {item.name}
            </Text>
          ))}
        </View>
      )}

      {Object.entries(call.remoteAudio).map(([id, stream]) => (
        <RemoteAudio key={id} stream={stream} />
      ))}

      {reacting && (
        <View style={styles.picker}>
          {REACTIONS.map((emoji) => (
            <Pressable key={emoji} accessibilityLabel={`React with ${emoji}`} onPress={() => { setReacting(false); engine.react(emoji); }}>
              <Text style={styles.pickerEmoji}>{emoji}</Text>
            </Pressable>
          ))}
        </View>
      )}

      <Modal
        animationType="slide"
        onRequestClose={() => {
          setAudioPrefsOpen(false);
          setMoreOpen(false);
        }}
        transparent
        visible={moreOpen}
      >
        <Pressable
          onPress={() => {
            setAudioPrefsOpen(false);
            setMoreOpen(false);
          }}
          style={styles.moreSheetBackdrop}
        >
          <Pressable onPress={() => {}} style={styles.moreSheet}>
            <View style={styles.moreSheetHandle} />
            <Text style={styles.moreSheetTitle}>More Options</Text>

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setMoreOpen(false);
                openAdd();
              }}
              style={styles.moreSheetRow}
            >
              <Ionicons name="person-add-outline" size={20} color="#ffffff" />
              <Text style={styles.moreSheetRowText}>Invite people</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setMoreOpen(false);
                navigation.navigate('EditChannelDetails', { slug, channelId, title });
              }}
              style={styles.moreSheetRow}
            >
              <Ionicons name="pencil-outline" size={20} color="#ffffff" />
              <Text style={styles.moreSheetRowText}>Edit topic</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setMoreOpen(false);
                if (call.sharingScreen) engine.setTrack(null);
                else engine.startScreen();
              }}
              style={styles.moreSheetRow}
            >
              <Ionicons name={call.sharingScreen ? 'stop-circle-outline' : 'desktop-outline'} size={20} color="#ffffff" />
              <Text style={styles.moreSheetRowText}>{call.sharingScreen ? 'Stop sharing' : 'Share screen'}</Text>
            </Pressable>

            {call.localStream && !call.sharingScreen && (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setMoreOpen(false);
                  engine.startCamera(call.facing === 'user' ? 'environment' : 'user');
                }}
                style={styles.moreSheetRow}
              >
                <Ionicons name="camera-reverse-outline" size={20} color="#ffffff" />
                <Text style={styles.moreSheetRowText}>Flip camera</Text>
              </Pressable>
            )}

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setMoreOpen(false);
                engine.toggleHand();
              }}
              style={styles.moreSheetRow}
            >
              <Text style={styles.moreSheetRowEmoji}>✋</Text>
              <Text style={styles.moreSheetRowText}>{call.hand ? 'Lower hand' : 'Raise hand'}</Text>
            </Pressable>

            <View style={styles.moreSheetDivider} />
            <Text style={styles.moreSheetSectionLabel}>Audio & video</Text>

            <Pressable
              accessibilityRole="button"
              onPress={() => setAudioPrefsOpen(!audioPrefsOpen)}
              style={styles.moreSheetRow}
            >
              <Ionicons name="options-outline" size={20} color="#ffffff" />
              <Text style={styles.moreSheetRowText}>Audio preferences</Text>
              <Text style={styles.moreSheetRowValue}>{audioRouteLabel(call.audioRoute)}</Text>
            </Pressable>

            {audioPrefsOpen &&
              call.audioRoutes.map((deviceRoute) => (
                <Pressable
                  accessibilityRole="button"
                  key={deviceRoute}
                  onPress={() => {
                    engine.chooseAudioRoute(deviceRoute);
                    setAudioPrefsOpen(false);
                  }}
                  style={styles.moreSheetSubRow}
                >
                  <Ionicons
                    color="#ffffff"
                    name={deviceRoute === call.audioRoute ? 'radio-button-on' : 'radio-button-off'}
                    size={18}
                  />
                  <Text style={styles.moreSheetRowText}>{audioRouteLabel(deviceRoute)}</Text>
                </Pressable>
              ))}

            <Pressable
              accessibilityRole="button"
              onPress={() => engine.setHideSelfView(!call.hideSelfView)}
              style={styles.moreSheetRow}
            >
              <Ionicons name={call.hideSelfView ? 'eye-off-outline' : 'eye-outline'} size={20} color="#ffffff" />
              <Text style={styles.moreSheetRowText}>Hide self view</Text>
              {call.hideSelfView && <Ionicons color="#ffffff" name="checkmark" size={18} />}
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      <View style={styles.controls}>
        <Pressable
          accessibilityLabel={call.muted ? 'Unmute' : 'Mute'}
          accessibilityRole="button"
          onPress={engine.toggleMute}
          style={[styles.control, call.muted && styles.controlOff]}
        >
          <Ionicons name={call.muted ? 'mic-off' : 'mic'} size={22} color="#ffffff" />
        </Pressable>
        <Pressable
          accessibilityLabel={call.localStream ? 'Stop video' : 'Start video'}
          accessibilityRole="button"
          onPress={() => (call.localStream ? engine.setTrack(null) : engine.startCamera(call.facing))}
          style={[styles.control, !call.localStream && styles.controlOff]}
        >
          <Ionicons name={call.localStream ? 'videocam' : 'videocam-off'} size={22} color="#ffffff" />
        </Pressable>
        <Pressable
          accessibilityLabel={call.audioRoute === 'SPEAKER_PHONE' ? 'Turn speaker off' : 'Turn speaker on'}
          accessibilityRole="button"
          onPress={() => engine.setSpeakerphone(call.audioRoute !== 'SPEAKER_PHONE')}
          style={[styles.control, call.audioRoute !== 'SPEAKER_PHONE' && styles.controlOff]}
        >
          <Ionicons name={call.audioRoute === 'SPEAKER_PHONE' ? 'volume-high' : 'volume-mute'} size={22} color="#ffffff" />
        </Pressable>
        <Pressable
          accessibilityLabel="Send a reaction"
          accessibilityRole="button"
          onPress={() => setReacting(!reacting)}
          style={[styles.control, !reacting && styles.controlOff]}
        >
          <Ionicons name="happy" size={22} color="#ffffff" />
        </Pressable>
        {call.notesId !== null && (
          <Pressable
            accessibilityLabel="Huddle thread"
            accessibilityRole="button"
            onPress={() => navigation.push('Chat', { slug, channelId, title, parentId: call.notesId ?? undefined })}
            style={[styles.control, styles.controlOff]}
          >
            <Ionicons name="chatbubble-ellipses" size={22} color="#ffffff" />
          </Pressable>
        )}
        <Pressable
          accessibilityLabel={moreOpen ? 'Fewer options' : 'More options'}
          accessibilityRole="button"
          onPress={() => setMoreOpen(!moreOpen)}
          style={[styles.control, !moreOpen && styles.controlOff]}
        >
          <Ionicons name="ellipsis-horizontal" size={22} color="#ffffff" />
        </Pressable>
      </View>

      <Modal animationType="fade" onRequestClose={() => setAdding(false)} transparent visible={adding}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Add people to this huddle</Text>
            <ScrollView style={styles.sheetList}>
              {candidates.length === 0 && <Text style={styles.sheetEmpty}>Everyone in the workspace is already here.</Text>}
              {candidates.some((person) => person.member) && <Text style={styles.sheetSectionLabel}>In this conversation</Text>}
              {candidates.map((person, index) => {
                const on = picked.includes(person.id);
                const startsNewGroup = !person.member && (index === 0 || candidates[index - 1].member);

                return (
                  <View key={person.id}>
                    {startsNewGroup && (
                      <Text style={styles.sheetSectionLabel}>
                        {isDm ? 'Not in this conversation (starts a new group)' : 'Not in this conversation'}
                      </Text>
                    )}
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      onPress={() => setPicked((current) => (on ? current.filter((id) => id !== person.id) : [...current, person.id]))}
                      style={styles.sheetRow}
                    >
                      <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.online : colors.textSecondary} />
                      <Text style={styles.sheetName}>{person.name}</Text>
                    </Pressable>
                  </View>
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
    </LinearGradient>
  );
}

// A huddle keeps a dark stage whatever the theme, the way a call screen does,
// but its chrome still follows the chosen colours.
const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { backgroundColor: colors.sidebar, flex: 1, padding: 16 },
    topBar: { alignItems: 'center', flexDirection: 'row', gap: 10 },
    topTexts: { flex: 1 },
    title: { color: '#ffffff', fontSize: 17, fontWeight: '700' },
    subtitle: { color: 'rgba(255,255,255,0.7)', fontSize: 13, marginTop: 2 },
    leavePill: { backgroundColor: colors.danger, borderRadius: 18, paddingHorizontal: 18, paddingVertical: 8 },
    leavePillText: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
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
    presentText: { flex: 1 },
    presentTitle: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
    stop: { color: colors.danger, fontSize: 15, fontWeight: '700' },
    stage: { flex: 1, marginVertical: 12 },
    tiles: { alignItems: 'center', flexDirection: 'row', flexGrow: 1, flexWrap: 'wrap', gap: 10, justifyContent: 'center' },
    tile: {
      backgroundColor: 'rgba(0,0,0,0.3)',
      borderRadius: 14,
      borderColor: 'transparent',
      borderWidth: 2,
      height: 160,
      overflow: 'hidden',
      width: '47%',
    },
    tileSpeaking: { borderColor: colors.online },
    video: { height: '100%', width: '100%' },
    tileAvatar: { alignItems: 'center', flex: 1, justifyContent: 'center' },
    tileAvatarFallback: { backgroundColor: 'rgba(255,255,255,0.1)' },
    tileLabel: {
      backgroundColor: 'rgba(0,0,0,0.55)',
      borderRadius: 12,
      bottom: 8,
      left: 8,
      maxWidth: '80%',
      paddingHorizontal: 8,
      paddingVertical: 3,
      position: 'absolute',
    },
    tileLabelText: { color: '#ffffff', fontSize: 12, fontWeight: '600' },
    inviteTile: { alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.08)', gap: 8, justifyContent: 'center' },
    inviteTileText: { color: '#ffffff', fontSize: 13, fontWeight: '600' },
    invitedBadge: {
      alignItems: 'center',
      backgroundColor: 'rgba(0,0,0,0.5)',
      borderRadius: 10,
      flexDirection: 'row',
      gap: 4,
      left: 8,
      paddingHorizontal: 8,
      paddingVertical: 4,
      position: 'absolute',
      top: 8,
    },
    invitedBadgeText: { color: '#ffffff', fontSize: 11, fontWeight: '600' },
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
    moreSheetBackdrop: { backgroundColor: 'rgba(0,0,0,0.5)', flex: 1, justifyContent: 'flex-end' },
    moreSheet: { backgroundColor: '#1c1c1e', borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingBottom: 24, paddingHorizontal: 20, paddingTop: 10 },
    moreSheetHandle: { alignSelf: 'center', backgroundColor: 'rgba(255,255,255,0.3)', borderRadius: 3, height: 4, marginBottom: 14, width: 36 },
    moreSheetTitle: { color: '#ffffff', fontSize: 17, fontWeight: '700', marginBottom: 8 },
    moreSheetRow: { alignItems: 'center', flexDirection: 'row', gap: 14, paddingVertical: 13 },
    moreSheetSubRow: { alignItems: 'center', flexDirection: 'row', gap: 14, paddingLeft: 10, paddingVertical: 10 },
    moreSheetRowText: { color: '#ffffff', flex: 1, fontSize: 15 },
    moreSheetRowEmoji: { fontSize: 18, width: 20 },
    moreSheetRowValue: { color: 'rgba(255,255,255,0.5)', fontSize: 14 },
    moreSheetDivider: { backgroundColor: 'rgba(255,255,255,0.12)', height: 1, marginVertical: 8 },
    moreSheetSectionLabel: { color: 'rgba(255,255,255,0.5)', fontSize: 12, fontWeight: '600', marginBottom: 2, textTransform: 'uppercase' },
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
    backdrop: { backgroundColor: 'rgba(0,0,0,0.6)', flex: 1, justifyContent: 'center', padding: 24 },
    sheet: { backgroundColor: colors.cardBg, borderRadius: 14, maxHeight: '70%', padding: 18 },
    sheetTitle: { color: colors.text, fontSize: 17, fontWeight: '700', marginBottom: 10 },
    sheetList: { flexGrow: 0 },
    sheetEmpty: { color: colors.muted, paddingVertical: 12 },
    sheetSectionLabel: { color: colors.muted, fontSize: 12, fontWeight: '600', marginTop: 10, textTransform: 'uppercase' },
    sheetRow: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingVertical: 10 },
    sheetName: { color: colors.text, fontSize: 16 },
    sheetActions: { flexDirection: 'row', gap: 8, justifyContent: 'flex-end', marginTop: 12 },
    sheetButton: { paddingHorizontal: 14, paddingVertical: 8 },
    sheetButtonText: { color: colors.text, fontSize: 16, fontWeight: '600' },
  });
