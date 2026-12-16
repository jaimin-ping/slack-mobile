import Ionicons from '../Ionicons';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CameraRoll } from '@react-native-camera-roll/camera-roll';
import Clipboard from '@react-native-clipboard/clipboard';
import { useMemo, useRef, useState } from 'react';
import ReactNativeBlobUtil from 'react-native-blob-util';
import Share from 'react-native-share';
import {
  Animated,
  PermissionsAndroid,
  Platform,
  Dimensions,
  Image,
  ImageStyle,
  Linking,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, fileSource } from '../api';
import { confirmAlert } from '../confirm';
import { RootStack } from '../navigation';
import { AuthImage, useTheme } from '../ui';
import { ThemeColors } from '../theme';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const DOUBLE_TAP_MS = 300;
const ZOOM_SCALE = 2.5;

/** Double tap zooms in, centered on the tap point; a second double tap zooms back out. While zoomed, dragging pans around. */
function ZoomableImage({ path, style }: { path: string; style: ImageStyle }) {
  const scale = useRef(new Animated.Value(1)).current;
  const translateX = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(0)).current;
  const zoomed = useRef(false);
  const lastTap = useRef(0);
  const offset = useRef({ x: 0, y: 0 });

  const animateTo = (toScale: number, toX: number, toY: number) => {
    offset.current = { x: toX, y: toY };
    Animated.parallel([
      Animated.spring(scale, { toValue: toScale, useNativeDriver: true }),
      Animated.spring(translateX, { toValue: toX, useNativeDriver: true }),
      Animated.spring(translateY, { toValue: toY, useNativeDriver: true }),
    ]).start();
  };

  const toggleZoom = (focalX: number, focalY: number) => {
    if (zoomed.current) {
      zoomed.current = false;
      animateTo(1, 0, 0);

      return;
    }

    zoomed.current = true;
    // Moves the tapped point toward the center as the image grows around it.
    const toX = ((SCREEN_WIDTH / 2 - focalX) * (ZOOM_SCALE - 1)) / ZOOM_SCALE;
    const toY = ((SCREEN_HEIGHT / 2 - focalY) * (ZOOM_SCALE - 1)) / ZOOM_SCALE;
    animateTo(ZOOM_SCALE, toX, toY);
  };

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderMove: (_event, gesture) => {
        if (!zoomed.current) return;
        translateX.setValue(offset.current.x + gesture.dx);
        translateY.setValue(offset.current.y + gesture.dy);
      },
      onPanResponderRelease: (event, gesture) => {
        if (Math.abs(gesture.dx) < 8 && Math.abs(gesture.dy) < 8) {
          const now = Date.now();

          if (now - lastTap.current < DOUBLE_TAP_MS) {
            lastTap.current = 0;
            toggleZoom(event.nativeEvent.locationX, event.nativeEvent.locationY);
          } else {
            lastTap.current = now;
          }
        } else if (zoomed.current) {
          offset.current = { x: offset.current.x + gesture.dx, y: offset.current.y + gesture.dy };
        }
      },
    }),
  ).current;

  return (
    <View style={style} {...responder.panHandlers}>
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateX }, { translateY }, { scale }] }]}>
        <AuthImage path={path} resizeMode="contain" style={StyleSheet.absoluteFill as ImageStyle} />
      </Animated.View>
    </View>
  );
}

export default function ImageViewerScreen({
  navigation,
  route,
}: NativeStackScreenProps<RootStack, 'ImageViewer'>) {
  const { slug, fileId, fileUrl, fileName, userName, userAvatar, timestamp, sharedIn } = route.params;
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [showMenu, setShowMenu] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [name, setName] = useState(fileName);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(fileName);

  const imageUri = fileSource(fileUrl).uri;

  /** Downloads the (authenticated) image into the cache folder and returns its file:// uri. */
  const downloadToCache = async () => {
    const path = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/${fileName}`;
    const headers = fileSource(fileUrl).headers;
    const response = await ReactNativeBlobUtil.config({ path }).fetch('GET', imageUri, headers);

    return `file://${response.path()}`;
  };

  const handleShare = async () => {
    try {
      // Download file first then share
      const fileUri = await downloadToCache();
      await Share.open({ url: fileUri });
    } catch (e) {
      // Closing the share sheet rejects with a "User did not share" message.
      if (!/did not share|cancel/i.test((e as Error)?.message ?? '')) {
        confirmAlert('Error', 'Could not share the file');
      }
    }
  };

  const handleShareInChat = () => {
    setShowMenu(false);
    navigation.navigate('ShareFile', { slug, fileId, fileName });
  };

  const handleCopyLink = async () => {
    setShowMenu(false);
    Clipboard.setString(imageUri);
    confirmAlert('Copied', 'Link copied to clipboard');
  };

  const handleViewInBrowser = () => {
    setShowMenu(false);
    Linking.openURL(imageUri);
  };

  const handleDownload = async () => {
    setShowMenu(false);
    setDownloading(true);

    try {
      // Android 13+ needs no storage permission to add a photo; older versions do.
      if (Platform.OS === 'android' && Number(Platform.Version) < 33) {
        const status = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE);

        if (status !== PermissionsAndroid.RESULTS.GRANTED) {
          confirmAlert('Permission needed', 'Please grant permission to save photos');
          return;
        }
      }

      const uri = await downloadToCache();
      try {
        await CameraRoll.saveAsset(uri, { type: 'photo' });
      } catch (e) {
        // iOS: the library saves the photo, then reads it back, which "add only" access does not allow.
        // That one failure carries no native reason; a real save error does, and is still reported.
        const { code, message } = e as Error & { code?: string };
        const savedButUnreadable =
          Platform.OS === 'ios' && code === 'E_UNABLE_TO_SAVE' && message === 'Unknown error from a native module';

        if (!savedButUnreadable) throw e;
      }

      confirmAlert('Downloaded', 'Image saved to gallery');
    } catch {
      confirmAlert('Error', 'Could not download the file');
    } finally {
      setDownloading(false);
    }
  };

  const handleAddToTodos = async () => {
    setShowMenu(false);
    try {
      await api('/todos', 'POST', { title: `Follow up: ${name}`, linked_type: 'attachment', linked_id: fileId });
      confirmAlert('Added', 'Added to your to-dos');
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Could not add the to-do');
    }
  };

  const handleSaveForLater = async () => {
    setShowMenu(false);
    try {
      await api('/saved-items', 'POST', { saveable_type: 'attachment', saveable_id: fileId });
      confirmAlert('Saved', 'File saved for later');
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Could not save the file');
    }
  };

  const handleEditDetails = () => {
    setShowMenu(false);
    setDraftName(name);
    setRenaming(true);
  };

  const saveName = async () => {
    const next = draftName.trim();

    if (!next || next === name) {
      setRenaming(false);
      return;
    }

    try {
      // Only the person who posted the file may rename it; the server says no to anyone else.
      await api(`/attachments/${fileId}`, 'PATCH', { name: next });
      setName(next);
      setRenaming(false);
    } catch (e) {
      confirmAlert('Error', (e as Error).message || 'Could not rename the file');
    }
  };

  const handleDeleteFile = () => {
    setShowMenu(false);
    confirmAlert(
      'Delete file',
      'Are you sure you want to delete this file?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await api(`/attachments/${fileId}`, 'DELETE');
              navigation.goBack();
            } catch (e) {
              confirmAlert('Error', (e as Error).message || 'Could not delete the file');
            }
          },
        },
      ]
    );
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <Pressable style={styles.closeButton} onPress={() => navigation.goBack()}>
          <Ionicons name="close" size={28} color="#fff" />
        </Pressable>

        <View style={styles.headerInfo}>
          <View style={styles.userRow}>
            {userAvatar ? (
              <Image source={{ uri: userAvatar }} style={styles.avatar} />
            ) : (
              <View style={[styles.avatar, styles.avatarPlaceholder]}>
                <Text style={styles.avatarText}>{userName.charAt(0)}</Text>
              </View>
            )}
            <Text style={styles.userName}>{userName}</Text>
            <Text style={styles.timestamp}>{timestamp}</Text>
          </View>
          <Text style={styles.fileName} numberOfLines={1}>{name}</Text>
        </View>

        <View style={styles.headerRight} />
      </View>

      {/* Image */}
      <View style={styles.imageContainer}>
        <ZoomableImage path={fileUrl} style={styles.image} />
      </View>

      {/* Shared Info */}
      {sharedIn && (
        <View style={styles.sharedInfo}>
          <Text style={styles.sharedText}>Shared in {sharedIn}</Text>
        </View>
      )}

      {/* Footer */}
      <View style={[styles.footer, { paddingBottom: insets.bottom + 10 }]}>
        <Pressable style={styles.footerButton} onPress={() => navigation.goBack()}>
          <Ionicons name="chatbubble-outline" size={24} color="#fff" />
        </Pressable>

        <Pressable style={styles.footerButton} onPress={handleShareInChat}>
          <Ionicons name="arrow-redo-outline" size={24} color="#fff" />
        </Pressable>

        <Pressable style={styles.footerButton} onPress={handleShare}>
          <Ionicons name="share-social-outline" size={24} color="#fff" />
        </Pressable>

        <Pressable style={styles.footerButton} onPress={() => setShowMenu(true)}>
          <Ionicons name="ellipsis-vertical" size={24} color="#fff" />
        </Pressable>
      </View>

      {/* Menu Modal */}
      <Modal
        visible={showMenu}
        transparent
        animationType="slide"
        onRequestClose={() => setShowMenu(false)}
      >
        <Pressable style={styles.menuBackdrop} onPress={() => setShowMenu(false)}>
          <View style={[styles.menuSheet, { paddingBottom: insets.bottom + 20 }]}>
            <View style={styles.menuHandle} />

            <Text style={styles.menuFileName} numberOfLines={1}>{name}</Text>

            <ScrollView style={styles.menuScroll}>
              <Pressable style={styles.menuItem} onPress={handleShareInChat}>
                <Ionicons name="arrow-redo-outline" size={22} color={colors.text} />
                <Text style={styles.menuText}>Share in Chat</Text>
              </Pressable>

              <Pressable style={styles.menuItem} onPress={handleShare}>
                <Ionicons name="share-social-outline" size={22} color={colors.text} />
                <Text style={styles.menuText}>Share to another app</Text>
              </Pressable>

              <Pressable style={styles.menuItem} onPress={handleCopyLink}>
                <Ionicons name="link-outline" size={22} color={colors.text} />
                <Text style={styles.menuText}>Copy link</Text>
              </Pressable>

              <Pressable style={styles.menuItem} onPress={handleViewInBrowser}>
                <Ionicons name="open-outline" size={22} color={colors.text} />
                <Text style={styles.menuText}>View in browser</Text>
              </Pressable>

              <Pressable style={styles.menuItem} onPress={handleDownload}>
                <Ionicons name="download-outline" size={22} color={colors.text} />
                <Text style={styles.menuText}>{downloading ? 'Downloading...' : 'Download'}</Text>
              </Pressable>

              <View style={styles.menuDivider} />

              <Pressable style={styles.menuItem} onPress={handleAddToTodos}>
                <Ionicons name="checkmark-circle-outline" size={22} color={colors.text} />
                <Text style={styles.menuText}>Add to to-dos</Text>
              </Pressable>

              <Pressable style={styles.menuItem} onPress={handleSaveForLater}>
                <Ionicons name="bookmark-outline" size={22} color={colors.text} />
                <Text style={styles.menuText}>Save for later</Text>
              </Pressable>

              <View style={styles.menuDivider} />

              <Pressable style={styles.menuItem} onPress={handleEditDetails}>
                <Ionicons name="create-outline" size={22} color={colors.text} />
                <Text style={styles.menuText}>Edit details</Text>
              </Pressable>

              <Pressable style={styles.menuItem} onPress={handleDeleteFile}>
                <Ionicons name="trash-outline" size={22} color={colors.danger} />
                <Text style={[styles.menuText, { color: colors.danger }]}>Delete file</Text>
              </Pressable>
            </ScrollView>
          </View>
        </Pressable>
      </Modal>

      {/* Edit details: rename the file */}
      <Modal visible={renaming} transparent animationType="fade" onRequestClose={() => setRenaming(false)}>
        <View style={styles.renameBackdrop}>
          <View style={styles.renameBox}>
            <Text style={styles.renameTitle}>Edit file name</Text>
            <TextInput
              accessibilityLabel="File name"
              autoFocus
              maxLength={255}
              onChangeText={setDraftName}
              onSubmitEditing={saveName}
              placeholderTextColor={colors.muted}
              returnKeyType="done"
              selectTextOnFocus
              style={styles.renameInput}
              value={draftName}
            />
            <View style={styles.renameActions}>
              <Pressable onPress={() => setRenaming(false)} style={styles.renameButton}>
                <Text style={styles.renameButtonText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={saveName} style={styles.renameButton}>
                <Text style={[styles.renameButtonText, { color: colors.primary }]}>Save</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: '#000',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      paddingHorizontal: 16,
      paddingBottom: 12,
    },
    closeButton: {
      padding: 4,
    },
    headerInfo: {
      flex: 1,
      marginLeft: 12,
    },
    userRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    avatar: {
      width: 28,
      height: 28,
      borderRadius: 6,
    },
    avatarPlaceholder: {
      backgroundColor: colors.brand,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarText: {
      color: '#fff',
      fontSize: 14,
      fontWeight: '700',
    },
    userName: {
      color: '#fff',
      fontSize: 15,
      fontWeight: '600',
    },
    timestamp: {
      color: 'rgba(255,255,255,0.6)',
      fontSize: 13,
    },
    fileName: {
      color: 'rgba(255,255,255,0.8)',
      fontSize: 13,
      marginTop: 4,
    },
    headerRight: {
      width: 36,
    },
    imageContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
    image: {
      width: SCREEN_WIDTH,
      height: SCREEN_HEIGHT * 0.6,
    },
    sharedInfo: {
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    sharedText: {
      color: 'rgba(255,255,255,0.7)',
      fontSize: 13,
    },
    footer: {
      flexDirection: 'row',
      justifyContent: 'space-around',
      alignItems: 'center',
      paddingHorizontal: 40,
      paddingTop: 16,
    },
    footerButton: {
      padding: 12,
    },
    menuBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.5)',
      justifyContent: 'flex-end',
    },
    menuSheet: {
      backgroundColor: colors.dark,
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
      paddingTop: 12,
      maxHeight: '70%',
    },
    menuHandle: {
      width: 40,
      height: 4,
      backgroundColor: colors.line,
      borderRadius: 2,
      alignSelf: 'center',
      marginBottom: 16,
    },
    menuFileName: {
      color: colors.text,
      fontSize: 14,
      fontWeight: '600',
      paddingHorizontal: 20,
      marginBottom: 12,
    },
    menuScroll: {
      paddingHorizontal: 20,
    },
    menuItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 16,
      paddingVertical: 14,
    },
    menuText: {
      color: colors.text,
      fontSize: 16,
    },
    menuDivider: {
      height: 1,
      backgroundColor: colors.line,
      marginVertical: 8,
    },
    renameBackdrop: {
      flex: 1,
      justifyContent: 'center',
      padding: 24,
      backgroundColor: 'rgba(0,0,0,0.6)',
    },
    renameBox: {
      backgroundColor: colors.cardBg,
      borderRadius: 14,
      padding: 18,
    },
    renameTitle: {
      color: colors.text,
      fontSize: 17,
      fontWeight: '700',
      marginBottom: 12,
    },
    renameInput: {
      color: colors.text,
      fontSize: 16,
      backgroundColor: colors.inputBg,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    renameActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 8,
      marginTop: 14,
    },
    renameButton: {
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    renameButtonText: {
      color: colors.text,
      fontSize: 16,
      fontWeight: '600',
    },
  });
