import { afterModalClose } from '../afterModalClose';
import Ionicons from '../Ionicons';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { errorCodes, isErrorWithCode, pick as pickDocument } from '@react-native-documents/picker';
import { launchImageLibrary } from 'react-native-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, Channel, personName, User, getSession } from '../api';
import { confirmAlert } from '../confirm';
import EmojiPicker from '../EmojiPicker';
import { RootStack } from '../navigation';
import { Avatar, useTheme } from '../ui';
import { ThemeColors } from '../theme';

interface Member {
  user: User;
  selected: boolean;
}

interface Upload {
  uri: string;
  name: string;
  type: string;
}

type Entry = { kind: 'person'; member: Member } | { kind: 'channel'; channel: Channel };

export default function NewMessageScreen({
  navigation,
  route,
}: NativeStackScreenProps<RootStack, 'NewMessage'>) {
  const { slug } = route.params;
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const me = getSession()?.user;
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [members, setMembers] = useState<Member[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [channelId, setChannelId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [message, setMessage] = useState('');
  const [files, setFiles] = useState<Upload[]>([]);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Guests can message one person at a time; the server refuses group DMs for them.
  const [isGuest, setIsGuest] = useState(false);

  const loadMembers = useCallback(async () => {
    try {
      const data = await api<{ members: User[]; channels: Channel[] }>(`/w/${slug}`);
      setIsGuest(data.members.find((m) => m.id === me?.id)?.role === 'guest');
      setMembers(
        data.members
          .filter((m) => m.id !== me?.id)
          .map((user) => ({ user, selected: false }))
      );
      setChannels((data.channels ?? []).filter((c) => c.type !== 'dm'));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [slug, me?.id]);

  useEffect(() => {
    loadMembers();
  }, [loadMembers]);

  // A message goes either to people (one person is a DM, several make a group DM) or to one channel.
  const toggleMember = (userId: number) => {
    setChannelId(null);
    setMembers((prev) =>
      prev.map((m) =>
        m.user.id === userId
          ? { ...m, selected: !m.selected }
          : isGuest
            ? { ...m, selected: false }
            : m
      )
    );
  };

  const pickChannel = (id: number) => {
    setMembers((prev) => prev.map((m) => (m.selected ? { ...m, selected: false } : m)));
    setChannelId((current) => (current === id ? null : id));
  };

  const needle = searchQuery.toLowerCase().replace(/^[#@]/, '');
  const showPeople = !searchQuery.startsWith('#');
  const showChannels = !searchQuery.startsWith('@');

  const entries: Entry[] = [
    ...(showPeople
      ? members
          .filter((m) => m.user.name.toLowerCase().includes(needle) || m.user.email?.toLowerCase().includes(needle))
          .map((member): Entry => ({ kind: 'person', member }))
      : []),
    ...(showChannels
      ? channels
          .filter((c) => (c.name ?? '').toLowerCase().includes(needle))
          .map((channel): Entry => ({ kind: 'channel', channel }))
      : []),
  ];

  const selectedMembers = members.filter((m) => m.selected);
  const hasTarget = selectedMembers.length > 0 || channelId !== null;
  const canSend = hasTarget && (!!message.trim() || files.length > 0) && !sending;

  const attach = () =>
    confirmAlert('Attach', undefined, [
      {
        text: 'Photo',
        onPress: () => afterModalClose(async () => {
          const result = await launchImageLibrary({ mediaType: 'photo', quality: 0.8, selectionLimit: 1 });
          const asset = result.assets?.[0];
          if (!result.didCancel && asset?.uri) {
            setFiles((current) =>
              [...current, { uri: asset.uri as string, name: asset.fileName ?? 'photo.jpg', type: asset.type ?? 'image/jpeg' }].slice(0, 3),
            );
          }
        }),
      },
      {
        text: 'File',
        onPress: () => afterModalClose(async () => {
          try {
            const [asset] = await pickDocument({ mode: 'import', allowMultiSelection: false });
            if (asset) {
              setFiles((current) =>
                [...current, { uri: asset.uri, name: asset.name ?? 'file', type: asset.type ?? 'application/octet-stream' }].slice(0, 3),
              );
            }
          } catch (e) {
            if (isErrorWithCode(e) && e.code === errorCodes.OPERATION_CANCELED) return;
            setError((e as Error).message);
          }
        }),
      },
      { text: 'Cancel', style: 'cancel' },
    ]);

  const sendMessage = async () => {
    if (!canSend) return;

    setSending(true);
    setError(null);

    try {
      let target: number;
      let title: string;
      let channelType: 'public' | 'private' | 'dm' = 'dm';
      let dmUser: { id: number; name: string; avatar_url?: string | null; status_emoji?: string | null } | undefined;

      if (channelId !== null) {
        const channel = channels.find((c) => c.id === channelId);
        target = channelId;
        title = `#${channel?.name ?? ''}`;
        channelType = channel?.type === 'private' ? 'private' : 'public';
      } else if (selectedMembers.length === 1) {
        const person = selectedMembers[0].user;
        const result = await api<{ channel_id: number }>(`/w/${slug}/dm/${person.id}`, 'POST');
        target = result.channel_id;
        title = person.name;
        dmUser = { id: person.id, name: person.name, avatar_url: person.avatar_url, status_emoji: person.status_emoji };
      } else {
        const result = await api<{ channel_id: number }>(`/w/${slug}/dm-group`, 'POST', {
          user_ids: selectedMembers.map((m) => m.user.id),
        });
        target = result.channel_id;
        title = selectedMembers.map((m) => m.user.name).join(', ');
      }

      const form = new FormData();
      form.append('body', message.trim());
      files.forEach((file) => {
        form.append('files[]', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
      });
      await api(`/w/${slug}/c/${target}/messages`, 'POST', form);

      navigation.replace('Chat', { slug, channelId: target, title, channelType, dmUser });
    } catch (e) {
      setError((e as Error).message || 'Could not send the message');
      setSending(false);
    }
  };

  const renderEntry = ({ item }: { item: Entry }) => {
    if (item.kind === 'channel') {
      const { channel } = item;

      return (
        <Pressable style={styles.memberRow} onPress={() => pickChannel(channel.id)}>
          <View style={styles.channelBadge}>
            <Text style={styles.channelBadgeText}>{channel.type === 'private' ? '🔒' : '#'}</Text>
          </View>
          <View style={styles.memberInfo}>
            <Text style={styles.memberName}>{channel.name}</Text>
          </View>
          <View style={[styles.checkbox, channelId === channel.id && styles.checkboxSelected]}>
            {channelId === channel.id && <Ionicons name="checkmark" size={16} color="#fff" />}
          </View>
        </Pressable>
      );
    }

    const { member } = item;

    return (
      <Pressable style={styles.memberRow} onPress={() => toggleMember(member.user.id)}>
        <Avatar user={member.user} size={40} />
        <View style={styles.memberInfo}>
          <Text style={styles.memberName}>{personName(member.user)}</Text>
          {!!member.user.email && <Text style={styles.memberUsername}>{member.user.email}</Text>}
        </View>
        <View style={[styles.checkbox, member.selected && styles.checkboxSelected]}>
          {member.selected && <Ionicons name="checkmark" size={16} color="#fff" />}
        </View>
      </Pressable>
    );
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <Pressable style={styles.backButton} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </Pressable>
        <Text style={styles.headerTitle}>New Message</Text>
        <View style={styles.headerRight} />
      </View>

      {/* To Field */}
      <View style={styles.toField}>
        <Text style={styles.toLabel}>To:</Text>
        <TextInput
          style={styles.toInput}
          placeholder="Add a channel or person"
          placeholderTextColor={colors.muted}
          value={searchQuery}
          onChangeText={setSearchQuery}
        />
      </View>

      {/* People (one is a DM, several a group DM) or one channel */}
      <FlatList
        data={entries}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item) => (item.kind === 'person' ? `p${item.member.user.id}` : `c${item.channel.id}`)}
        renderItem={renderEntry}
        style={styles.membersList}
        contentContainerStyle={styles.membersContent}
      />

      {error && <Text style={styles.errorText}>{error}</Text>}

      {files.length > 0 && (
        <View style={styles.filesRow}>
          {files.map((file, index) => (
            <Pressable
              key={`${file.name}-${index}`}
              accessibilityLabel={`Remove ${file.name}`}
              onPress={() => setFiles(files.filter((_, i) => i !== index))}
              style={styles.fileChip}
            >
              <Ionicons name={file.type.startsWith('image/') ? 'image-outline' : 'document-outline'} size={15} color={colors.textSecondary} />
              <Text numberOfLines={1} style={styles.fileChipText}>{file.name}</Text>
              <Ionicons name="close-circle" size={16} color={colors.muted} />
            </Pressable>
          ))}
        </View>
      )}

      {/* Composer */}
      <View style={[styles.composer, { paddingBottom: insets.bottom + 10 }]}>
        <TextInput
          style={styles.messageInput}
          placeholder="Start a new message"
          placeholderTextColor={colors.muted}
          value={message}
          onChangeText={setMessage}
          multiline
        />
        <View style={styles.composerRow}>
          <Pressable accessibilityLabel="Attach" onPress={attach} style={styles.plusButton}>
            <Ionicons name="add" size={22} color={colors.textSecondary} />
          </Pressable>
          <Pressable accessibilityLabel="Emoji" onPress={() => setEmojiOpen(true)} style={styles.toolButton}>
            <Ionicons name="happy-outline" size={22} color={colors.textSecondary} />
          </Pressable>
          <Pressable accessibilityLabel="Mention" onPress={() => setMessage((text) => `${text}@`)} style={styles.toolButton}>
            <Ionicons name="at-outline" size={22} color={colors.textSecondary} />
          </Pressable>
          <Pressable accessibilityLabel="Slash command" onPress={() => setMessage((text) => `${text}/`)} style={styles.slashButton}>
            <Text style={styles.slashText}>/</Text>
          </Pressable>
          <View style={styles.spacer} />
          <Pressable
            accessibilityLabel="Send"
            style={styles.sendButton}
            onPress={sendMessage}
            disabled={!canSend}
          >
            <Ionicons
              name="send"
              size={22}
              color={canSend ? colors.primary : colors.muted}
            />
          </Pressable>
        </View>
      </View>

      {emojiOpen && (
        <EmojiPicker
          allowCustom
          onClose={() => setEmojiOpen(false)}
          onPick={(emoji) => {
            setEmojiOpen(false);
            setMessage((text) => `${text}${emoji}`);
          }}
        />
      )}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.dark,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    backButton: {
      padding: 4,
    },
    headerTitle: {
      flex: 1,
      fontSize: 18,
      fontWeight: '700',
      color: colors.text,
      marginLeft: 16,
    },
    headerRight: {
      width: 32,
    },
    toField: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    toLabel: {
      fontSize: 16,
      color: colors.muted,
      marginRight: 8,
    },
    toInput: {
      flex: 1,
      fontSize: 16,
      color: colors.text,
    },
    externalOption: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    externalText: {
      fontSize: 16,
      color: colors.text,
      fontWeight: '500',
    },
    membersList: {
      flex: 1,
    },
    membersContent: {
      paddingVertical: 8,
    },
    memberRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 10,
      gap: 12,
    },
    memberInfo: {
      flex: 1,
    },
    memberName: {
      fontSize: 16,
      fontWeight: '600',
      color: colors.text,
    },
    memberUsername: {
      fontSize: 14,
      color: colors.muted,
      marginTop: 2,
    },
    checkbox: {
      width: 24,
      height: 24,
      borderRadius: 4,
      borderWidth: 2,
      borderColor: colors.line,
      alignItems: 'center',
      justifyContent: 'center',
    },
    checkboxSelected: {
      backgroundColor: colors.action,
      borderColor: colors.action,
    },
    composer: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
      paddingHorizontal: 16,
      paddingTop: 12,
      backgroundColor: colors.dark,
    },
    messageInput: {
      fontSize: 16,
      color: colors.text,
      minHeight: 40,
      maxHeight: 120,
      paddingVertical: 8,
      marginBottom: 8,
    },
    composerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    plusButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.soft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    toolButton: {
      paddingHorizontal: 8,
      paddingVertical: 6,
    },
    toolText: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.textSecondary,
    },
    slashButton: {
      width: 28,
      height: 28,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: colors.line,
      alignItems: 'center',
      justifyContent: 'center',
    },
    slashText: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.textSecondary,
    },
    spacer: {
      flex: 1,
    },
    channelBadge: {
      width: 40,
      height: 40,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.inputBg,
    },
    channelBadgeText: {
      color: colors.textSecondary,
      fontSize: 18,
      fontWeight: '700',
    },
    errorText: {
      color: colors.danger,
      fontSize: 14,
      marginHorizontal: 16,
      marginTop: 6,
    },
    filesRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginHorizontal: 16,
      marginTop: 8,
    },
    fileChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      maxWidth: 200,
      backgroundColor: colors.inputBg,
      borderRadius: 16,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    fileChipText: {
      color: colors.text,
      fontSize: 13,
      flexShrink: 1,
    },
    sendButton: {
      padding: 8,
    },
  });
