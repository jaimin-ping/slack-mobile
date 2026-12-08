import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '../Ionicons';
import { api, Attachment } from '../api';
import { openAttachment } from '../files';
import { RootStack } from '../navigation';
import { AuthImage, time, useTheme } from '../ui';
import { ThemeColors } from '../theme';

interface Where {
  message_id: number;
  parent_id: number | null;
  sender: string;
  created_at: string;
}

type FileEntry = Attachment & Where;

interface LinkEntry extends Where {
  url: string;
  title: string;
  host: string;
}

type Tab = 'files' | 'links' | 'media';

/** Everything shared in one conversation: its files and its links, newest first. */
export default function ChannelFilesScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'ChannelFiles'>) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const { slug, channelId, title } = route.params;

  const [tab, setTab] = useState<Tab>('files');
  const [files, setFiles] = useState<FileEntry[] | null>(null);
  const [links, setLinks] = useState<LinkEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Images and videos from the same files list, newest first (already the server's order).
  const media = useMemo(() => (files ?? []).filter((file) => file.is_image || file.kind === 'video'), [files]);

  useEffect(() => {
    api<{ files: FileEntry[]; links: LinkEntry[] }>(`/w/${slug}/c/${channelId}/files-links`)
      .then((data) => {
        setFiles(data.files ?? []);
        setLinks(data.links ?? []);
      })
      .catch((e) => {
        setError((e as Error).message);
        setFiles([]);
        setLinks([]);
      });
  }, [slug, channelId]);

  // "View message" jumps to the message's thread when it is a reply, otherwise to the conversation.
  const view = (entry: Where) =>
    navigation.navigate('Chat', { slug, channelId, title, parentId: entry.parent_id ?? undefined });

  const meta = (entry: Where) => `${entry.sender} · ${new Date(entry.created_at).toLocaleDateString()}`;

  const openImage = (file: FileEntry) =>
    navigation.navigate('ImageViewer', {
      slug,
      fileId: file.id,
      fileUrl: file.url,
      fileName: file.name,
      userName: file.sender,
      timestamp: time(file.created_at),
      sharedIn: `#${title.replace('#', '')}`,
    });

  const tabLabel: Record<Tab, string> = { files: 'Files', links: 'Links', media: 'Media' };

  const header = (
    <>
      <View style={styles.tabs}>
        {(['files', 'links', 'media'] as Tab[]).map((value) => (
          <Pressable key={value} accessibilityRole="tab" onPress={() => setTab(value)} style={[styles.tab, tab === value && styles.tabOn]}>
            <Text style={[styles.tabText, tab === value && styles.tabTextOn]}>{tabLabel[value]}</Text>
          </Pressable>
        ))}
      </View>
      {error && <Text style={styles.error}>{error}</Text>}
    </>
  );

  if (tab === 'files') {
    return (
      <FlatList
        data={files ?? []}
        key="files"
        keyExtractor={(item) => String(item.id)}
        ListEmptyComponent={files ? <Text style={styles.empty}>Files shared here show up here.</Text> : undefined}
        ListHeaderComponent={header}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <Pressable
              onPress={() => openAttachment(item).catch((e) => Alert.alert('Error', (e as Error).message))}
              style={styles.main}
            >
              <Ionicons name={item.is_image ? 'image-outline' : 'document-outline'} size={20} color={colors.textSecondary} />
              <View style={styles.grow}>
                <Text numberOfLines={1} style={styles.title}>{item.name}</Text>
                <Text style={styles.label}>{meta(item)}</Text>
              </View>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => view(item)}>
              <Text style={styles.link}>View message</Text>
            </Pressable>
          </View>
        )}
        style={styles.screen}
      />
    );
  }

  if (tab === 'media') {
    return (
      <FlatList
        data={media}
        key="media"
        keyExtractor={(item) => String(item.id)}
        ListEmptyComponent={files ? <Text style={styles.empty}>Images and videos shared here show up here.</Text> : undefined}
        ListHeaderComponent={header}
        numColumns={3}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => (item.is_image ? openImage(item) : openAttachment(item).catch((e) => Alert.alert('Error', (e as Error).message)))}
            style={styles.mediaCell}
          >
            {item.is_image ? (
              <AuthImage
                path={item.url}
                placeholder={
                  <View style={styles.mediaPlaceholder}>
                    <Ionicons name="image-outline" size={24} color={colors.muted} />
                  </View>
                }
                style={styles.mediaThumb}
              />
            ) : (
              <View style={styles.mediaPlaceholder}>
                <Ionicons name="videocam-outline" size={24} color={colors.muted} />
              </View>
            )}
          </Pressable>
        )}
        style={styles.screen}
      />
    );
  }

  return (
    <FlatList
      data={links ?? []}
      key="links"
      keyExtractor={(item) => `${item.message_id}-${item.url}`}
      ListEmptyComponent={links ? <Text style={styles.empty}>Links shared here show up here.</Text> : undefined}
      ListHeaderComponent={header}
      renderItem={({ item }) => (
        <View style={styles.row}>
          <Pressable onPress={() => Linking.openURL(item.url).catch(() => {})} style={styles.main}>
            <Ionicons name="link-outline" size={20} color={colors.textSecondary} />
            <View style={styles.grow}>
              <Text numberOfLines={1} style={styles.title}>{item.title || item.host}</Text>
              <Text numberOfLines={1} style={styles.label}>{item.host} · {meta(item)}</Text>
            </View>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => view(item)}>
            <Text style={styles.link}>View message</Text>
          </Pressable>
        </View>
      )}
      style={styles.screen}
    />
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { backgroundColor: colors.dark, flex: 1 },
    tabs: { borderBottomColor: colors.line, borderBottomWidth: 1, flexDirection: 'row', paddingHorizontal: 8 },
    tab: { paddingHorizontal: 14, paddingVertical: 12 },
    tabOn: { borderBottomColor: colors.accent, borderBottomWidth: 2 },
    tabText: { color: colors.textSecondary, fontSize: 15, fontWeight: '600' },
    tabTextOn: { color: colors.text },
    row: { alignItems: 'center', borderBottomColor: colors.line, borderBottomWidth: 1, flexDirection: 'row', gap: 10, padding: 14 },
    main: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 10, minWidth: 0 },
    grow: { flex: 1, minWidth: 0 },
    title: { color: colors.text, fontSize: 15, fontWeight: '700' },
    label: { color: colors.textSecondary, fontSize: 13 },
    link: { color: colors.accent, fontSize: 13, fontWeight: '600' },
    empty: { color: colors.muted, padding: 24, textAlign: 'center' },
    error: { color: colors.danger, padding: 12 },
    mediaCell: { aspectRatio: 1, flex: 1 / 3, padding: 2 },
    mediaThumb: { flex: 1 },
    mediaPlaceholder: { alignItems: 'center', backgroundColor: colors.soft, flex: 1, justifyContent: 'center' },
  });
