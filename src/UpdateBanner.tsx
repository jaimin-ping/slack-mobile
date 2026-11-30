import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from './Ionicons';
import { dismissUpdate, openUpdate, useUpdate } from './appUpdate';
import { ThemeColors } from './theme';
import { useTheme } from './ui';

const megabytes = (bytes: number) => `${(bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0)} MB`;

/**
 * "Update available", shown in the header of every tab when the server has a newer build than the one installed.
 * Tapping it shows what is new and downloads the build; the cross hides the banner for that version.
 */
export default function UpdateBanner() {
  const update = useUpdate();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [open, setOpen] = useState(false);

  if (!update) return null;

  return (
    <>
      <Pressable accessibilityLabel={`Update available, version ${update.version}`} accessibilityRole="button" onPress={() => setOpen(true)} style={styles.banner}>
        <Ionicons name="arrow-down-circle" size={22} color="#ffffff" />
        <View style={styles.text}>
          <Text style={styles.title}>Update available</Text>
          <Text numberOfLines={1} style={styles.subtitle}>
            Version {update.version} is ready
          </Text>
        </View>
        <Text style={styles.action}>Update</Text>
        <Pressable accessibilityLabel="Dismiss the update notice" accessibilityRole="button" hitSlop={12} onPress={() => dismissUpdate()}>
          <Ionicons name="close" size={20} color="#ffffff" />
        </Pressable>
      </Pressable>

      <Modal animationType="fade" onRequestClose={() => setOpen(false)} transparent visible={open}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Version {update.version} is ready</Text>
            {update.size > 0 && <Text style={styles.size}>{megabytes(update.size)}</Text>}
            <ScrollView style={styles.notes}>
              <Text style={styles.notesText}>{update.notes?.trim() || 'Improvements and fixes.'}</Text>
            </ScrollView>
            <Text style={styles.hint}>The file downloads in your browser. Open it when it finishes to install the update.</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setOpen(false);
                openUpdate(update);
              }}
              style={styles.download}
            >
              <Text style={styles.downloadText}>Download update</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => setOpen(false)} style={styles.later}>
              <Text style={styles.laterText}>Not now</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    // The header behind it is the purple gradient in every theme, so the banner is a see-through white card.
    banner: {
      alignItems: 'center',
      backgroundColor: 'rgba(255,255,255,0.18)',
      borderRadius: 12,
      flexDirection: 'row',
      gap: 10,
      marginHorizontal: 16,
      marginTop: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    text: { flex: 1, minWidth: 0 },
    title: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
    subtitle: { color: 'rgba(255,255,255,0.85)', fontSize: 13 },
    action: { color: '#ffffff', fontSize: 15, fontWeight: '700', textDecorationLine: 'underline' },
    backdrop: { backgroundColor: 'rgba(0,0,0,0.6)', flex: 1, justifyContent: 'center', padding: 24 },
    sheet: { backgroundColor: colors.cardBg, borderRadius: 16, maxHeight: '80%', padding: 20 },
    sheetTitle: { color: colors.text, fontSize: 18, fontWeight: '700' },
    size: { color: colors.muted, fontSize: 13, marginTop: 2 },
    notes: { flexGrow: 0, marginTop: 12, maxHeight: 220 },
    notesText: { color: colors.text, fontSize: 15, lineHeight: 22 },
    hint: { color: colors.muted, fontSize: 13, lineHeight: 18, marginTop: 14 },
    download: { alignItems: 'center', backgroundColor: colors.action, borderRadius: 10, marginTop: 14, paddingVertical: 13 },
    downloadText: { color: '#ffffff', fontSize: 16, fontWeight: '700' },
    later: { alignItems: 'center', paddingVertical: 12 },
    laterText: { color: colors.textSecondary, fontSize: 15, fontWeight: '600' },
  });
