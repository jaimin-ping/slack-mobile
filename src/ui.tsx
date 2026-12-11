import { useEffect, useMemo, useState } from 'react';
import { Image, ImageStyle, Keyboard, Linking, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { fileSource, getSession, User } from './api';
import { ThemeColors, useTheme } from './theme';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { EMOJI_SHORTCODES } from './emojiShortcodes';
import { RootStack } from './navigation';
import { currentSlug, findChannelByName, getExtras, getMembers, mentionNames } from './workspaceData';

/**
 * How tall the on-screen keyboard is right now (0 when closed). A dialog is its own window, so Android does not
 * lift it above the keyboard by itself: give its backdrop this much bottom padding and the buttons stay reachable.
 */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  // A dialog's window runs down behind the system navigation bar, and the keyboard sits above that bar, so the
  // keyboard's own height is short by exactly the bar's height.
  const navBar = useSafeAreaInsets().bottom;

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (event) => setHeight(event.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setHeight(0));

    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return height > 0 ? height + navBar : 0;
}

// Re-export theme utilities
export { useTheme, ThemeProvider, defaultColors, lightTheme, darkTheme, trueDarkTheme } from './theme';
export type { ThemeColors, ColorMode } from './theme';

// Legacy static colors (for backward compatibility during migration)
export const colors = {
  brand: '#0f766e',
  dark: '#10302e',
  text: '#1e293b',
  muted: '#64748b',
  line: '#e2e8f0',
  soft: '#f1f5f9',
  danger: '#be123c',
  accent: '#fbbf24',
};

const AVATAR_COLORS = ['#0d9488', '#d97706', '#0284c7', '#e11d48', '#7c3aed', '#4d7c0f'];

export function Avatar({ user, size = 36 }: { user: User; size?: number }) {
  const box = { width: size, height: size, borderRadius: size / 4 };

  if (user.avatar_url) {
    return <Image source={fileSource(user.avatar_url)} style={box} />;
  }

  return (
    <View style={[box, styles.avatar, { backgroundColor: AVATAR_COLORS[user.id % AVATAR_COLORS.length] }]}>
      <Text style={[styles.avatarText, { fontSize: size * 0.45 }]}>{user.name.charAt(0).toUpperCase()}</Text>
    </View>
  );
}

/** Image component that handles authentication for protected images */
export function AuthImage({
  path,
  style,
  resizeMode,
  placeholder,
  onLoad,
  onError,
}: {
  path: string;
  style?: ImageStyle;
  resizeMode?: 'cover' | 'contain' | 'stretch' | 'center';
  placeholder?: React.ReactNode;
  onLoad?: () => void;
  onError?: (error: string) => void;
}) {
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const session = getSession();

    if (!session) {
      setFailed(true);
      onError?.('Not signed in.');

      return;
    }

    let mounted = true;

    // The server takes the token in the Authorization header only -- a token in
    // the query string lands on the sign-in redirect -- and React Native's image
    // loader does not carry that header through, so it silently shows nothing.
    // Fetching the bytes here and handing the decoder the data works on both.
    fetch(`${session.server}/api/v1${path}`, {
      headers: { Accept: 'image/*', Authorization: `Bearer ${session.token}` },
    })
      .then((response) => {
        if (!response.ok) throw new Error(`The server answered ${response.status}.`);

        return response.blob();
      })
      .then((blob) => {
        return new Promise<string>((resolve, reject) => {
          const reader = new FileReader();

          reader.onerror = () => reject(new Error('The image could not be read.'));
          reader.onload = () => resolve(reader.result as string);
          reader.readAsDataURL(blob);
        });
      })
      .then((uri) => {
        if (!mounted) return;

        setImageUri(uri);
        onLoad?.();
      })
      .catch((error: Error) => {
        if (!mounted) return;

        setFailed(true);
        onError?.(error.message);
      });

    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  if (failed || !imageUri) {
    return <View style={style as ViewStyle}>{placeholder}</View>;
  }

  return <Image source={{ uri: imageUri }} style={style} resizeMode={resizeMode} />;
}

// Order matters: **bold**, __underline__, _italic_, ~strike~, `code`, <url|label>, then a bare url.
const INLINE =
  /(?<![\w*])\*([^*\n]+)\*(?![\w*])|(?<![\w_])__([^_\n]+)__(?![\w_])|(?<![\w_])_([^_\n]+)_(?![\w_])|(?<![\w~])~([^~\n]+)~(?![\w~])|`([^`\n]+)`|<(https?:\/\/[^|>\s]+)\|([^>\n]+)>|(https?:\/\/[^\s<>]+)/g;

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Highlights @mentions, turns #channel names into links, and swaps :name: for an emoji: the workspace's
 * own custom emoji first, then the standard shortcodes. Unknown names and shortcodes stay as typed.
 */
function decorate(
  text: string,
  key: string,
  styles: RichStyles,
  openChannel: (channel: { id: number; slug: string; title: string }) => void,
  onLongPress?: () => void,
): React.ReactNode[] {
  const names = mentionNames().sort((a, b) => b.length - a.length).map(escapeRegex);
  const emojis = new Map(getExtras().emojis.map((emoji) => [emoji.name, emoji.url]));
  const pattern = new RegExp(
    `((?<![\\w@])@(?:${names.join('|')})(?!\\w)|(?<![\\w#&])#[a-z0-9][a-z0-9_-]*|:[a-z0-9_+-]{1,32}:)`,
    'g',
  );

  return text.split(pattern).map((part, index) => {
    const id = `${key}-d${index}`;

    // Odd parts are the matches; even parts are the plain text between them.
    if (index % 2 === 0) return part;

    if (part.startsWith(':')) {
      const name = part.slice(1, -1);
      const url = emojis.get(name);

      if (url) return <Image key={id} source={fileSource(url)} style={styles.customEmoji} />;

      return EMOJI_SHORTCODES[name] ?? part;
    }

    if (part.startsWith('#')) {
      const found = findChannelByName(part.slice(1));

      return found ? (
        <Text
          key={id}
          onLongPress={onLongPress}
          onPress={() => openChannel({ id: found.id, slug: found.meta.slug, title: found.meta.title })}
          style={styles.channelLink}
        >
          {part}
        </Text>
      ) : (
        part
      );
    }

    return (
      <Text key={id} onLongPress={onLongPress} onPress={() => openPerson.current?.(part.slice(1))} style={styles.mention}>
        {part}
      </Text>
    );
  });
}

/** RichText points this at the screen's navigation, so tapping an @mention opens that person's profile. */
const openPerson: { current: ((name: string) => void) | null } = { current: null };

function inline(
  text: string,
  key: string,
  styles: RichStyles,
  openChannel: (channel: { id: number; slug: string; title: string }) => void,
  onLongPress?: () => void,
): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  let last = 0;

  for (const match of text.matchAll(INLINE)) {
    const [whole, bold, underline, italic, strike, code, labelUrl, label, url] = match;
    const at = match.index;
    const id = `${key}-${at}`;

    parts.push(...decorate(text.slice(last, at), `${key}-${at}`, styles, openChannel, onLongPress));
    last = at + whole.length;

    if (bold) parts.push(<Text key={id} style={styles.bold}>{inline(bold, id, styles, openChannel, onLongPress)}</Text>);
    else if (underline) parts.push(<Text key={id} style={styles.underline}>{inline(underline, id, styles, openChannel, onLongPress)}</Text>);
    else if (italic) parts.push(<Text key={id} style={styles.italic}>{inline(italic, id, styles, openChannel, onLongPress)}</Text>);
    else if (strike) parts.push(<Text key={id} style={styles.strike}>{inline(strike, id, styles, openChannel, onLongPress)}</Text>);
    else if (code) parts.push(<Text key={id} style={styles.code}>{code}</Text>);
    else if (labelUrl)
      parts.push(
        <Text key={id} onLongPress={onLongPress} onPress={() => Linking.openURL(labelUrl)} style={styles.link}>
          {label}
        </Text>,
      );
    else
      parts.push(
        <Text key={id} onLongPress={onLongPress} onPress={() => Linking.openURL(url)} style={styles.link}>
          {url}
        </Text>,
      );
  }

  parts.push(...decorate(text.slice(last), `${key}-end`, styles, openChannel, onLongPress));

  return parts;
}

// A line that starts with "# ", "## " or "### " is a big, medium or small heading. "#general" (no space) is a channel.
const HEADING = /^(#{1,3}) (.+)$/;

/** Shows the same text marks as the web app. Quote and list lines keep their plain markers. */
export function RichText({ text, onLongPress }: { text: string; onLongPress?: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createRichStyles(colors), [colors]);
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();

  const openChannel = (channel: { id: number; slug: string; title: string }) =>
    navigation.navigate('Chat', { slug: channel.slug, channelId: channel.id, title: channel.title });

  openPerson.current = (name) => {
    const person = getMembers().find((member) => member.name === name);
    const slug = currentSlug();

    if (person && slug) navigation.navigate('UserProfile', { slug, userId: person.id });
  };

  const lines = text.split('\n');

  return (
    <Text style={styles.body}>
      {lines.map((line, index) => {
        const heading = HEADING.exec(line);
        const key = `x${index}`;
        const content = heading ? (
          <Text key={key} style={heading[1].length === 1 ? styles.h1 : heading[1].length === 2 ? styles.h2 : styles.h3}>
            {inline(heading[2], key, styles, openChannel, onLongPress)}
          </Text>
        ) : (
          inline(line, key, styles, openChannel, onLongPress)
        );

        return (
          <Text key={key}>
            {content}
            {index < lines.length - 1 ? '\n' : ''}
          </Text>
        );
      })}
    </Text>
  );
}
export const time = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const styles = StyleSheet.create({
  avatar: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#ffffff', fontWeight: '700' },
});

type RichStyles = ReturnType<typeof createRichStyles>;

const createRichStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    body: { color: colors.text, fontSize: 15, lineHeight: 22 },
    bold: { fontWeight: '700' },
    italic: { fontStyle: 'italic' },
    underline: { textDecorationLine: 'underline' },
    strike: { textDecorationLine: 'line-through' },
    code: {
      backgroundColor: colors.soft,
      color: colors.danger,
      fontFamily: 'monospace',
      fontSize: 13,
    },
    link: { color: colors.accent },
    mention: { backgroundColor: colors.hoverBg, color: colors.accent, fontWeight: '600' },
    channelLink: { color: colors.accent, fontWeight: '600' },
    h1: { fontSize: 22, fontWeight: '700', lineHeight: 28 },
    h2: { fontSize: 19, fontWeight: '700', lineHeight: 25 },
    h3: { fontSize: 16, fontWeight: '700', lineHeight: 22 },
    customEmoji: { height: 20, width: 20 },
  });
