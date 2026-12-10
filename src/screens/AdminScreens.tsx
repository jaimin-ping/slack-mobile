import Clipboard from '@react-native-clipboard/clipboard';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  ImageStyle,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { launchImageLibrary } from 'react-native-image-picker';
import Share from 'react-native-share';
import { api, ApiError, fileSource, getSession, User } from '../api';
import { confirmAlert } from '../confirm';
import { RootStack } from '../navigation';
import { Avatar, useTheme } from '../ui';
import { ThemeColors } from '../theme';
import PeoplePickerSheet from '../activity/PeoplePickerSheet';
import { Extras, getExtras, getMembers, setWorkspaceData } from '../workspaceData';

const errorText = (e: unknown) => (e as Error).message || 'Something went wrong. Try again.';

/** What a failed request means for an admin screen: 403 is "not an admin", the rest keep the server's words. */
const adminError = (e: unknown) =>
  (e as ApiError).status === 403 ? 'Only workspace admins can do this.' : errorText(e);

/**
 * The workspace's icon, drawn from the authenticated icon path (`icon_url`). It draws nothing when the
 * workspace has no icon, so callers keep their own letter tile as the fallback.
 */
export function WorkspaceIconImage({ iconUrl, style }: { iconUrl?: string | null; style: StyleProp<ImageStyle> }) {
  if (!iconUrl) return null;

  return <Image accessibilityIgnoresInvertColors source={fileSource(iconUrl)} style={style} />;
}

function Button({
  label,
  onPress,
  danger,
  quiet,
  disabled,
  styles,
}: {
  label: string;
  onPress: () => void;
  danger?: boolean;
  quiet?: boolean;
  disabled?: boolean;
  styles: Styles;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, danger && styles.dangerButton, quiet && styles.quietButton, disabled && styles.disabled]}
    >
      <Text style={[styles.buttonText, quiet && styles.quietText]}>{label}</Text>
    </Pressable>
  );
}

const ago = (iso: string | null | undefined) => {
  if (!iso) return '';

  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));

  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;

  return `${Math.floor(minutes / 1440)}d ago`;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAILS = 20;

interface PendingInvite {
  id: number;
  email: string;
  sent_at: string | null;
}

interface InviteLink {
  id: number;
  expires_at: string;
  uses: number;
  max_uses: number | null;
  created_by: string | null;
  created_at: string | null;
}

const LINK_DAYS: [number, string][] = [
  [1, '1 day'],
  [7, '7 days'],
  [30, '30 days'],
];

/** Admins: invite by email, resend or cancel pending invitations, and make shareable invite links. */
export function InvitesScreen({ route }: NativeStackScreenProps<RootStack, 'Invites'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug } = route.params;
  const base = `/w/${slug}`;

  const [invites, setInvites] = useState<PendingInvite[] | null>(null);
  const [links, setLinks] = useState<InviteLink[] | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [emails, setEmails] = useState('');
  const [sending, setSending] = useState(false);

  const [days, setDays] = useState(7);
  const [maxUses, setMaxUses] = useState('');
  const [creating, setCreating] = useState(false);
  // The server shows a link's address once; keep it on screen until the admin leaves or dismisses it.
  const [fresh, setFresh] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [pending, active] = await Promise.all([
        api<PendingInvite[]>(`${base}/invites`),
        api<InviteLink[]>(`${base}/invite-links`),
      ]);
      setInvites(pending);
      setLinks(active);
      setForbidden(false);
    } catch (e) {
      if ((e as ApiError).status === 403) setForbidden(true);
      else setError(errorText(e));
      setInvites((current) => current ?? []);
      setLinks((current) => current ?? []);
    }
  }, [base]);

  useEffect(() => {
    load();
  }, [load]);

  const clearMessages = () => {
    setNote(null);
    setError(null);
  };

  const sendInvites = async () => {
    clearMessages();

    const typed = emails
      .split(/[\s,;]+/)
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean);
    const unique = [...new Set(typed)];
    const bad = unique.filter((email) => !EMAIL.test(email));

    if (unique.length === 0) {
      setError('Type at least one email address.');
      return;
    }
    if (bad.length > 0) {
      setError(`These do not look like email addresses: ${bad.join(', ')}`);
      return;
    }
    if (unique.length > MAX_EMAILS) {
      setError(`You can invite up to ${MAX_EMAILS} people at a time.`);
      return;
    }

    setSending(true);
    try {
      const { sent } = await api<{ sent: number }>(`${base}/invites`, 'POST', { emails: unique });
      const skipped = unique.length - sent;

      setEmails('');
      setNote(
        `${sent} ${sent === 1 ? 'invitation' : 'invitations'} sent.` +
          (skipped > 0 ? ` ${skipped} skipped (already in the workspace, or the email could not be sent).` : ''),
      );
      await load();
    } catch (e) {
      setError(adminError(e));
    } finally {
      setSending(false);
    }
  };

  const resend = async (invite: PendingInvite) => {
    clearMessages();
    try {
      await api(`${base}/invites/${invite.id}/resend`, 'POST');
      setNote(`Invitation sent again to ${invite.email}.`);
      await load();
    } catch (e) {
      // 422 "Already sent. Try again in a minute." and 429 both arrive here with the server's own words.
      setError(adminError(e));
    }
  };

  const cancel = (invite: PendingInvite) =>
    confirmAlert('Cancel invitation', `${invite.email} will no longer be able to join with this invitation.`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Cancel invitation',
        style: 'destructive',
        onPress: async () => {
          clearMessages();
          try {
            await api(`${base}/invites/${invite.id}`, 'DELETE');
            setInvites((current) => (current ?? []).filter((item) => item.id !== invite.id));
          } catch (e) {
            setError(adminError(e));
          }
        },
      },
    ]);

  const createLink = async () => {
    clearMessages();

    const limit = maxUses.trim();
    if (limit && !/^\d+$/.test(limit)) {
      setError('Maximum uses must be a whole number.');
      return;
    }
    if (limit && (Number(limit) < 1 || Number(limit) > 1000)) {
      setError('Maximum uses must be between 1 and 1000.');
      return;
    }

    setCreating(true);
    try {
      const link = await api<InviteLink & { url: string }>(`${base}/invite-links`, 'POST', {
        days,
        max_uses: limit ? Number(limit) : undefined,
      });
      setFresh(link.url);
      setMaxUses('');
      await load();
    } catch (e) {
      setError(adminError(e));
    } finally {
      setCreating(false);
    }
  };

  const copy = (url: string) => {
    Clipboard.setString(url);
    setNote('Invite link copied.');
  };

  const share = async (url: string) => {
    try {
      await Share.open({ message: `Join us on Ping Chat: ${url}`, failOnCancel: false });
    } catch (e) {
      confirmAlert('Could not share', errorText(e));
    }
  };

  const turnOff = (link: InviteLink) =>
    confirmAlert('Turn off invite link', 'Nobody will be able to join with this link any more.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Turn off',
        style: 'destructive',
        onPress: async () => {
          clearMessages();
          try {
            await api(`${base}/invite-links/${link.id}`, 'DELETE');
            setLinks((current) => (current ?? []).filter((item) => item.id !== link.id));
          } catch (e) {
            setError(adminError(e));
          }
        },
      },
    ]);

  if (forbidden) {
    return (
      <View style={styles.screen}>
        <Text style={styles.empty}>Only workspace admins can invite people.</Text>
      </View>
    );
  }

  if (invites === null || links === null) {
    return (
      <View style={[styles.screen, styles.center]}>
        <ActivityIndicator color={colors.text} />
      </View>
    );
  }

  return (
    <ScrollView
      contentContainerStyle={styles.padded}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
          refreshing={refreshing}
          tintColor={colors.text}
        />
      }
      style={styles.screen}
    >
      {!!note && <Text style={styles.note}>{note}</Text>}
      {!!error && <Text style={styles.error}>{error}</Text>}

      <Text style={styles.section}>Invite by email</Text>
      <Text style={styles.label}>Separate addresses with commas, spaces or new lines (up to {MAX_EMAILS}).</Text>
      <TextInput
        accessibilityLabel="Email addresses"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        multiline
        onChangeText={setEmails}
        placeholder="name@company.com, other@company.com"
        placeholderTextColor={colors.muted}
        style={[styles.input, styles.multiline]}
        value={emails}
      />
      <Button disabled={sending || !emails.trim()} label={sending ? 'Sending…' : 'Send invitations'} onPress={sendInvites} styles={styles} />

      <Text style={styles.section}>Pending invitations</Text>
      {invites.length === 0 && <Text style={styles.label}>No pending invitations.</Text>}
      {invites.map((invite) => (
        <View key={invite.id} style={styles.rowLine}>
          <View style={styles.grow}>
            <Text numberOfLines={1} style={styles.title}>{invite.email}</Text>
            <Text style={styles.label}>Sent {ago(invite.sent_at)}</Text>
          </View>
          <Pressable accessibilityRole="button" onPress={() => resend(invite)}>
            <Text style={styles.link}>Resend</Text>
          </Pressable>
          <Pressable accessibilityLabel={`Cancel invitation for ${invite.email}`} accessibilityRole="button" onPress={() => cancel(invite)}>
            <Text style={styles.remove}>Cancel</Text>
          </Pressable>
        </View>
      ))}

      <Text style={styles.section}>Invite links</Text>
      <Text style={styles.label}>Anyone with the link can join this workspace until it expires or you turn it off.</Text>

      {!!fresh && (
        <View style={styles.fresh}>
          <Text style={styles.title}>New invite link</Text>
          <Text selectable style={styles.url}>{fresh}</Text>
          <Text style={styles.label}>Copy it now: for security this address is shown only once.</Text>
          <View style={styles.wrapRow}>
            <Button label="Copy link" onPress={() => copy(fresh)} styles={styles} />
            <Button label="Share…" onPress={() => share(fresh)} quiet styles={styles} />
            <Button label="Done" onPress={() => setFresh(null)} quiet styles={styles} />
          </View>
        </View>
      )}

      <Text style={styles.label}>Expires after</Text>
      <View style={styles.wrapRow}>
        {LINK_DAYS.map(([value, label]) => (
          <Pressable
            key={value}
            accessibilityRole="radio"
            accessibilityState={{ selected: days === value }}
            onPress={() => setDays(value)}
            style={[styles.chip, days === value && styles.chipOn]}
          >
            <Text style={[styles.chipText, days === value && styles.chipTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        accessibilityLabel="Maximum uses"
        keyboardType="number-pad"
        maxLength={4}
        onChangeText={setMaxUses}
        placeholder="Maximum uses (optional, 1 to 1000)"
        placeholderTextColor={colors.muted}
        style={styles.input}
        value={maxUses}
      />
      <Button disabled={creating} label={creating ? 'Creating…' : 'Create invite link'} onPress={createLink} styles={styles} />

      {links.length === 0 && <Text style={styles.label}>No active invite links.</Text>}
      {links.map((link) => (
        <View key={link.id} style={styles.rowLine}>
          <View style={styles.grow}>
            <Text style={styles.title}>
              Used {link.uses}
              {link.max_uses ? ` of ${link.max_uses}` : ''}
              {link.uses === 1 && !link.max_uses ? ' time' : link.max_uses ? '' : ' times'}
            </Text>
            <Text style={styles.label}>
              Expires {new Date(link.expires_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
              {link.created_by ? ` · by ${link.created_by}` : ''}
            </Text>
          </View>
          <Pressable accessibilityLabel="Turn off this invite link" accessibilityRole="button" onPress={() => turnOff(link)}>
            <Text style={styles.remove}>Turn off</Text>
          </Pressable>
        </View>
      ))}
    </ScrollView>
  );
}

type Role = 'owner' | 'admin' | 'member' | 'guest';

interface ManagedMember {
  id: number;
  name: string;
  email: string;
  role: Role;
}

interface WorkspaceInfo {
  id: number;
  name: string;
  icon_url?: string | null;
}

const ICON_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
const ICON_MAX_BYTES = 2 * 1024 * 1024;
const ICON_MIN_SIDE = 32;

const ROLES: [Exclude<Role, 'owner'>, string][] = [
  ['member', 'Member'],
  ['admin', 'Admin'],
  ['guest', 'Guest'],
];

/** Admins: the workspace icon, and who is in the workspace (the owner also sets roles). */
export function WorkspaceSettingsScreen({ route }: NativeStackScreenProps<RootStack, 'WorkspaceSettings'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug } = route.params;
  const base = `/w/${slug}`;
  const meId = getSession()?.user.id;

  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const [members, setMembers] = useState<ManagedMember[] | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [info, list] = await Promise.all([
        api<{ workspace: WorkspaceInfo }>(base),
        api<ManagedMember[]>(`${base}/members`),
      ]);
      setWorkspace(info.workspace);
      setMembers(list);
      setForbidden(false);
    } catch (e) {
      if ((e as ApiError).status === 403) setForbidden(true);
      else setError(errorText(e));
      setMembers((current) => current ?? []);
    }
  }, [base]);

  useEffect(() => {
    load();
  }, [load]);

  const me = members?.find((member) => member.id === meId);
  const amOwner = me?.role === 'owner';

  const clearMessages = () => {
    setNote(null);
    setError(null);
  };

  const pickIcon = async () => {
    clearMessages();

    const result = await launchImageLibrary({ mediaType: 'photo', quality: 1, selectionLimit: 1 });
    const asset = result.assets?.[0];

    if (result.didCancel || !asset?.uri) return;

    // The same limits the server enforces, checked first so the person gets a clear message.
    if (asset.type && !ICON_TYPES.includes(asset.type.toLowerCase())) {
      setError('Use a PNG, JPG or WebP image.');
      return;
    }
    if (asset.fileSize && asset.fileSize > ICON_MAX_BYTES) {
      setError('The icon must be 2 MB or smaller.');
      return;
    }
    if ((asset.width && asset.width < ICON_MIN_SIDE) || (asset.height && asset.height < ICON_MIN_SIDE)) {
      setError(`The icon must be at least ${ICON_MIN_SIDE} × ${ICON_MIN_SIDE} pixels.`);
      return;
    }

    const type = asset.type ?? 'image/jpeg';
    const form = new FormData();
    form.append('icon', {
      uri: asset.uri,
      name: asset.fileName ?? (type === 'image/png' ? 'icon.png' : type === 'image/webp' ? 'icon.webp' : 'icon.jpg'),
      type,
    } as unknown as Blob);

    setBusy(true);
    try {
      await api(`${base}/icon`, 'POST', form);
      await load();
      setNote('Workspace icon updated.');
    } catch (e) {
      setError(adminError(e));
    } finally {
      setBusy(false);
    }
  };

  const removeIcon = () =>
    confirmAlert('Remove icon', 'The workspace goes back to its letter icon.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          clearMessages();
          setBusy(true);
          try {
            await api(`${base}/icon`, 'DELETE');
            await load();
            setNote('Workspace icon removed.');
          } catch (e) {
            setError(adminError(e));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);

  const changeRole = async (member: ManagedMember, role: Exclude<Role, 'owner'>) => {
    if (member.role === role) return;

    clearMessages();
    const previous = members;
    setMembers((current) => (current ?? []).map((item) => (item.id === member.id ? { ...item, role } : item)));

    try {
      await api(`${base}/members/${member.id}`, 'PATCH', { role });
      setNote(`${member.name} is now ${role === 'admin' ? 'an admin' : `a ${role}`}.`);
    } catch (e) {
      setMembers(previous);
      setError(adminError(e));
    }
  };

  const removeMember = (member: ManagedMember) =>
    confirmAlert(
      'Remove from workspace',
      `${member.name} will lose access to every channel here.${
        member.role === 'admin' ? ' They are an admin.' : ''
      }`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            clearMessages();
            try {
              await api(`${base}/members/${member.id}`, 'DELETE');
              setMembers((current) => (current ?? []).filter((item) => item.id !== member.id));
              setNote(`${member.name} was removed.`);
            } catch (e) {
              setError(adminError(e));
            }
          },
        },
      ],
    );

  if (forbidden) {
    return (
      <View style={styles.screen}>
        <Text style={styles.empty}>Only workspace admins can open these settings.</Text>
      </View>
    );
  }

  if (members === null) {
    return (
      <View style={[styles.screen, styles.center]}>
        <ActivityIndicator color={colors.text} />
      </View>
    );
  }

  const needle = search.trim().toLowerCase();
  const visible = members.filter(
    (member) => !needle || member.name.toLowerCase().includes(needle) || member.email.toLowerCase().includes(needle),
  );

  return (
    <ScrollView
      contentContainerStyle={styles.padded}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
          refreshing={refreshing}
          tintColor={colors.text}
        />
      }
      style={styles.screen}
    >
      {!!note && <Text style={styles.note}>{note}</Text>}
      {!!error && <Text style={styles.error}>{error}</Text>}

      <Text style={styles.section}>Workspace icon</Text>
      <View style={styles.iconRow}>
        <View style={styles.iconTile}>
          {workspace?.icon_url ? (
            <WorkspaceIconImage iconUrl={workspace.icon_url} style={styles.iconImage} />
          ) : (
            <Text style={styles.iconLetter}>{workspace?.name?.charAt(0).toUpperCase() || 'P'}</Text>
          )}
        </View>
        <View style={styles.grow}>
          <Text style={styles.title}>{workspace?.name}</Text>
          <Text style={styles.label}>PNG, JPG or WebP, at least 32 × 32 pixels, up to 2 MB.</Text>
        </View>
      </View>
      <View style={styles.wrapRow}>
        <Button disabled={busy} label={workspace?.icon_url ? 'Replace icon' : 'Upload icon'} onPress={pickIcon} styles={styles} />
        {!!workspace?.icon_url && <Button danger disabled={busy} label="Remove icon" onPress={removeIcon} styles={styles} />}
        {busy && <ActivityIndicator color={colors.text} />}
      </View>

      <Text style={styles.section}>People · {members.length}</Text>
      {!amOwner && <Text style={styles.label}>Only the workspace owner can change roles.</Text>}
      <TextInput
        accessibilityLabel="Search people"
        autoCapitalize="none"
        onChangeText={setSearch}
        placeholder="Search people"
        placeholderTextColor={colors.muted}
        style={styles.input}
        value={search}
      />

      {visible.map((member) => {
        const isMe = member.id === meId;
        const isOwner = member.role === 'owner';
        // The server lets an admin remove members, but only the owner can remove another admin; nobody removes the owner or themselves.
        const canRemove = !isMe && !isOwner && (member.role !== 'admin' || amOwner);
        const canChangeRole = amOwner && !isMe && !isOwner;

        return (
          <View key={member.id} style={styles.memberBlock}>
            <View style={styles.memberTop}>
              <Avatar user={{ id: member.id, name: member.name, email: member.email }} size={36} />
              <View style={styles.grow}>
                <Text numberOfLines={1} style={styles.title}>
                  {member.name}
                  {isMe ? ' (you)' : ''}
                </Text>
                <Text numberOfLines={1} style={styles.label}>{member.email}</Text>
              </View>
              <Text style={styles.badge}>{member.role}</Text>
            </View>

            {(canChangeRole || canRemove) && (
              <View style={styles.memberActions}>
                {canChangeRole && (
                  <View style={styles.wrapRow}>
                    {ROLES.map(([role, label]) => (
                      <Pressable
                        key={role}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: member.role === role }}
                        onPress={() => changeRole(member, role)}
                        style={[styles.chip, member.role === role && styles.chipOn]}
                      >
                        <Text style={[styles.chipText, member.role === role && styles.chipTextOn]}>{label}</Text>
                      </Pressable>
                    ))}
                  </View>
                )}
                {canRemove && (
                  <Pressable accessibilityLabel={`Remove ${member.name}`} accessibilityRole="button" onPress={() => removeMember(member)}>
                    <Text style={styles.remove}>Remove</Text>
                  </Pressable>
                )}
              </View>
            )}
          </View>
        );
      })}
      {visible.length === 0 && <Text style={styles.label}>No one matches.</Text>}
    </ScrollView>
  );
}

interface CustomEmojiItem {
  id: number;
  name: string;
  url: string;
}

const EMOJI_NAME = /^[a-z0-9_-]{2,32}$/;
const EMOJI_TYPES = ['image/png', 'image/gif', 'image/webp', 'image/jpeg', 'image/jpg'];
const EMOJI_MAX_BYTES = 256 * 1024;

/** Anyone can add a custom emoji; removing one needs to be its uploader or an admin (the server decides, this just tries and explains a 403). */
export function CustomEmojiScreen({ route }: NativeStackScreenProps<RootStack, 'CustomEmoji'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug } = route.params;
  const base = `/w/${slug}`;

  const [emojis, setEmojis] = useState<CustomEmojiItem[]>(getExtras().emojis);
  const [refreshing, setRefreshing] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const next = await api<{ members: User[]; extras: Extras }>(base);
      setWorkspaceData(next.members, next.extras);
      setEmojis(next.extras.emojis);
    } catch {
      // Keep showing what we already have.
    }
  }, [base]);

  const clearMessages = () => {
    setNote(null);
    setError(null);
  };

  const add = async () => {
    clearMessages();

    const typedName = name.trim().toLowerCase();
    if (!EMOJI_NAME.test(typedName)) {
      setError('Names use lowercase letters, numbers, - or _, 2 to 32 characters.');
      return;
    }

    const result = await launchImageLibrary({ mediaType: 'photo', quality: 1, selectionLimit: 1 });
    const asset = result.assets?.[0];

    if (result.didCancel || !asset?.uri) return;

    // The same limits the server enforces, checked first so the person gets a clear message.
    if (asset.type && !EMOJI_TYPES.includes(asset.type.toLowerCase())) {
      setError('Use a PNG, GIF, JPG or WebP image.');
      return;
    }
    if (asset.fileSize && asset.fileSize > EMOJI_MAX_BYTES) {
      setError('The image must be 256 KB or smaller.');
      return;
    }

    const type = asset.type ?? 'image/png';
    const form = new FormData();
    form.append('name', typedName);
    form.append('image', { uri: asset.uri, name: asset.fileName ?? 'emoji.png', type } as unknown as Blob);

    setBusy(true);
    try {
      await api(`${base}/emoji`, 'POST', form);
      setName('');
      await reload();
      setNote(`:${typedName}: added.`);
    } catch (e) {
      setError(adminError(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = (emoji: CustomEmojiItem) =>
    confirmAlert('Remove emoji', `:${emoji.name}: will no longer be available.`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          clearMessages();
          try {
            await api(`${base}/emoji/${emoji.id}`, 'DELETE');
            await reload();
          } catch (e) {
            setError((e as ApiError).status === 403 ? 'You can only remove emoji you added, or ask an admin.' : errorText(e));
          }
        },
      },
    ]);

  return (
    <ScrollView
      contentContainerStyle={styles.padded}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          onRefresh={async () => {
            setRefreshing(true);
            await reload();
            setRefreshing(false);
          }}
          refreshing={refreshing}
          tintColor={colors.text}
        />
      }
      style={styles.screen}
    >
      {!!note && <Text style={styles.note}>{note}</Text>}
      {!!error && <Text style={styles.error}>{error}</Text>}

      <Text style={styles.section}>Add custom emoji</Text>
      <Text style={styles.label}>PNG, GIF, JPG or WebP, up to 256 KB. Use it anywhere as :name:.</Text>
      <TextInput
        accessibilityLabel="Emoji name"
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={setName}
        placeholder="party-parrot"
        placeholderTextColor={colors.muted}
        style={styles.input}
        value={name}
      />
      <Button disabled={busy || !name.trim()} label={busy ? 'Adding…' : 'Choose image & add'} onPress={add} styles={styles} />

      <Text style={styles.section}>Workspace emoji · {emojis.length}</Text>
      <View style={styles.emojiGrid}>
        {emojis.map((emoji) => (
          <View key={emoji.id} style={styles.emojiTile}>
            <Image source={fileSource(emoji.url)} style={styles.emojiImage} />
            <Text numberOfLines={1} style={styles.emojiName}>
              :{emoji.name}:
            </Text>
            <Pressable accessibilityLabel={`Remove :${emoji.name}:`} accessibilityRole="button" onPress={() => remove(emoji)}>
              <Text style={styles.remove}>Remove</Text>
            </Pressable>
          </View>
        ))}
      </View>
      {emojis.length === 0 && <Text style={styles.label}>No custom emoji yet.</Text>}
    </ScrollView>
  );
}

interface WorkspaceGroup {
  id: number;
  handle: string;
  member_ids: number[];
}

const GROUP_HANDLE = /^[a-z0-9-]{2,30}$/;
const RESERVED_HANDLES = ['channel', 'here', 'everyone'];

/** Admins: @handle groups that notify everyone inside them when mentioned. */
export function GroupsScreen({ route }: NativeStackScreenProps<RootStack, 'Groups'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug } = route.params;
  const base = `/w/${slug}`;

  const [groups, setGroups] = useState<WorkspaceGroup[]>(getExtras().groups);
  const [members, setMembers] = useState<User[]>(getMembers());
  const [forbidden, setForbidden] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [editingNew, setEditingNew] = useState(false);
  const [editingGroup, setEditingGroup] = useState<WorkspaceGroup | null>(null);
  const [handle, setHandle] = useState('');
  const [memberIds, setMemberIds] = useState<number[]>([]);
  const [showPicker, setShowPicker] = useState(false);
  const [saving, setSaving] = useState(false);

  const reload = useCallback(async () => {
    try {
      const next = await api<{ members: User[]; extras: Extras }>(base);
      setWorkspaceData(next.members, next.extras);
      setGroups(next.extras.groups);
      setMembers(next.members);
      setForbidden(false);
    } catch (e) {
      if ((e as ApiError).status === 403) setForbidden(true);
      else setError(errorText(e));
    }
  }, [base]);

  useEffect(() => {
    reload();
  }, [reload]);

  const clearMessages = () => {
    setNote(null);
    setError(null);
  };

  const startCreate = () => {
    clearMessages();
    setEditingNew(true);
    setEditingGroup(null);
    setHandle('');
    setMemberIds([]);
  };

  const startEdit = (group: WorkspaceGroup) => {
    clearMessages();
    setEditingNew(false);
    setEditingGroup(group);
    setHandle(group.handle);
    setMemberIds(group.member_ids);
  };

  const cancelEdit = () => {
    setEditingNew(false);
    setEditingGroup(null);
  };

  const save = async () => {
    const typedHandle = handle.trim().toLowerCase();

    if (!GROUP_HANDLE.test(typedHandle)) {
      setError('Handles use lowercase letters, numbers or -, 2 to 30 characters.');
      return;
    }
    if (RESERVED_HANDLES.includes(typedHandle)) {
      setError(`@${typedHandle} is reserved and can't be used.`);
      return;
    }
    if (memberIds.length === 0) {
      setError('Pick at least one person.');
      return;
    }

    setSaving(true);
    try {
      if (editingGroup) {
        await api(`${base}/groups/${editingGroup.id}`, 'PATCH', { handle: typedHandle, member_ids: memberIds });
        setNote(`@${typedHandle} updated.`);
      } else {
        await api(`${base}/groups`, 'POST', { handle: typedHandle, member_ids: memberIds });
        setNote(`@${typedHandle} created.`);
      }
      cancelEdit();
      await reload();
    } catch (e) {
      setError(adminError(e));
    } finally {
      setSaving(false);
    }
  };

  const remove = (group: WorkspaceGroup) =>
    confirmAlert('Delete group', `@${group.handle} will no longer work as a mention.`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          clearMessages();
          try {
            await api(`${base}/groups/${group.id}`, 'DELETE');
            await reload();
          } catch (e) {
            setError(adminError(e));
          }
        },
      },
    ]);

  if (forbidden) {
    return (
      <View style={styles.screen}>
        <Text style={styles.empty}>Only workspace admins can manage groups.</Text>
      </View>
    );
  }

  const isEditing = editingNew || !!editingGroup;

  return (
    <ScrollView
      contentContainerStyle={styles.padded}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          onRefresh={async () => {
            setRefreshing(true);
            await reload();
            setRefreshing(false);
          }}
          refreshing={refreshing}
          tintColor={colors.text}
        />
      }
      style={styles.screen}
    >
      {!!note && <Text style={styles.note}>{note}</Text>}
      {!!error && <Text style={styles.error}>{error}</Text>}

      <Text style={styles.section}>Groups · {groups.length}</Text>
      <Text style={styles.label}>Mention @handle to notify everyone in the group.</Text>

      {groups.map((group) => (
        <View key={group.id} style={styles.rowLine}>
          <View style={styles.grow}>
            <Text style={styles.title}>@{group.handle}</Text>
            <Text style={styles.label}>
              {group.member_ids.length} {group.member_ids.length === 1 ? 'person' : 'people'}
            </Text>
          </View>
          <Pressable accessibilityLabel={`Edit @${group.handle}`} accessibilityRole="button" onPress={() => startEdit(group)}>
            <Text style={styles.link}>Edit</Text>
          </Pressable>
          <Pressable accessibilityLabel={`Delete @${group.handle}`} accessibilityRole="button" onPress={() => remove(group)}>
            <Text style={styles.remove}>Delete</Text>
          </Pressable>
        </View>
      ))}
      {groups.length === 0 && <Text style={styles.label}>No groups yet.</Text>}

      {!isEditing && <Button label="New group" onPress={startCreate} styles={styles} />}

      {isEditing && (
        <View style={styles.fresh}>
          <Text style={styles.title}>{editingGroup ? `Edit @${editingGroup.handle}` : 'New group'}</Text>
          <TextInput
            accessibilityLabel="Group handle"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setHandle}
            placeholder="design-team"
            placeholderTextColor={colors.muted}
            style={styles.input}
            value={handle}
          />
          <Button
            label={`${memberIds.length} ${memberIds.length === 1 ? 'person' : 'people'} picked — change`}
            onPress={() => setShowPicker(true)}
            quiet
            styles={styles}
          />
          <View style={styles.wrapRow}>
            <Button disabled={saving} label={saving ? 'Saving…' : 'Save'} onPress={save} styles={styles} />
            <Button label="Cancel" onPress={cancelEdit} quiet styles={styles} />
          </View>
        </View>
      )}

      <PeoplePickerSheet
        onCancel={() => setShowPicker(false)}
        onDone={(ids) => {
          setMemberIds(ids);
          setShowPicker(false);
        }}
        people={members}
        title="Who's in this group?"
        value={memberIds}
        visible={showPicker}
      />
    </ScrollView>
  );
}

type Styles = ReturnType<typeof createStyles>;

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { backgroundColor: colors.dark, flex: 1 },
    center: { alignItems: 'center', justifyContent: 'center' },
    padded: { gap: 10, padding: 16, paddingBottom: 40 },
    section: { color: colors.textSecondary, fontSize: 13, fontWeight: '700', marginTop: 14, textTransform: 'uppercase' },
    label: { color: colors.textSecondary, fontSize: 13 },
    title: { color: colors.text, fontSize: 16, fontWeight: '700' },
    empty: { color: colors.muted, padding: 24, textAlign: 'center' },
    note: { color: colors.accent, fontSize: 14 },
    error: { color: colors.danger, fontSize: 14 },
    link: { color: colors.accent, fontWeight: '600' },
    remove: { color: colors.danger, fontWeight: '600' },
    grow: { flex: 1, minWidth: 0 },
    wrapRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    rowLine: {
      alignItems: 'center',
      borderBottomColor: colors.line,
      borderBottomWidth: 1,
      flexDirection: 'row',
      gap: 14,
      paddingVertical: 10,
    },
    input: {
      backgroundColor: colors.inputBg,
      borderColor: colors.line,
      borderRadius: 8,
      borderWidth: 1,
      color: colors.text,
      fontSize: 16,
      padding: 10,
    },
    multiline: { minHeight: 84, textAlignVertical: 'top' },
    button: { alignItems: 'center', backgroundColor: colors.action, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 10 },
    dangerButton: { backgroundColor: colors.danger },
    quietButton: { backgroundColor: colors.inputBg },
    quietText: { color: colors.text },
    disabled: { opacity: 0.45 },
    buttonText: { color: '#ffffff', fontWeight: '700' },
    // inputBg is white in the light theme (the same as the page), so a pill needs its own outline to be seen.
    chip: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8 },
    chipOn: { backgroundColor: colors.action, borderColor: colors.action },
    chipText: { color: colors.text, fontSize: 14, fontWeight: '600' },
    chipTextOn: { color: '#ffffff' },
    fresh: { backgroundColor: colors.cardBg, borderColor: colors.accent, borderRadius: 10, borderWidth: 1, gap: 8, padding: 12 },
    url: { color: colors.text, fontSize: 14 },
    iconRow: { alignItems: 'center', flexDirection: 'row', gap: 14 },
    iconTile: {
      alignItems: 'center',
      backgroundColor: colors.action,
      borderRadius: 14,
      height: 64,
      justifyContent: 'center',
      overflow: 'hidden',
      width: 64,
    },
    iconImage: { height: '100%', width: '100%' },
    iconLetter: { color: '#ffffff', fontSize: 28, fontWeight: '700' },
    memberBlock: { borderBottomColor: colors.line, borderBottomWidth: 1, gap: 8, paddingVertical: 10 },
    memberTop: { alignItems: 'center', flexDirection: 'row', gap: 10 },
    memberActions: { alignItems: 'flex-start', gap: 8, paddingLeft: 46 },
    badge: {
      backgroundColor: colors.inputBg,
      borderRadius: 10,
      color: colors.textSecondary,
      fontSize: 12,
      overflow: 'hidden',
      paddingHorizontal: 8,
      paddingVertical: 2,
      textTransform: 'capitalize',
    },
    emojiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    emojiTile: { alignItems: 'center', backgroundColor: colors.cardBg, borderRadius: 10, gap: 4, padding: 10, width: 84 },
    emojiImage: { height: 32, width: 32 },
    emojiName: { color: colors.text, fontSize: 11 },
  });
