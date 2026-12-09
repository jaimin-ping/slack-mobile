import { StyleSheet, View } from 'react-native';
import Ionicons, { IoniconsIconName } from '../Ionicons';

export type FileKind = 'image' | 'pdf' | 'video' | 'audio' | 'file';

const ICONS: Record<FileKind, IoniconsIconName> = {
  image: 'image-outline',
  video: 'videocam-outline',
  audio: 'musical-notes-outline',
  pdf: 'document-text-outline',
  file: 'document-outline',
};

// Fixed brand-style colors per type, independent of light/dark theme -- same idea as desktop Chat's
// file-type badges, so a PDF reads as a PDF at a glance regardless of color mode.
const COLORS: Record<FileKind, string> = {
  file: '#2684ff',
  pdf: '#e8453c',
  image: '#9c27b0',
  video: '#fd7e14',
  audio: '#00bfa5',
};

/** The colored square icon next to a file's name, matching desktop Chat's Files list. */
export default function FileKindBadge({ kind, size = 32 }: { kind?: FileKind; size?: number }) {
  const resolved = kind ?? 'file';

  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: COLORS[resolved], borderRadius: size * 0.28, height: size, width: size },
      ]}
    >
      <Ionicons name={ICONS[resolved]} size={size * 0.56} color="#ffffff" />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { alignItems: 'center', justifyContent: 'center' },
});
