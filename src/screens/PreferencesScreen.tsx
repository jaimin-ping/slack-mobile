import Ionicons from '../Ionicons';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { setDensity, setSkinTone, useDisplay, withTone } from '../displaySettings';
import { RootStack } from '../navigation';
import { useTheme } from '../ui';
import { ThemeColors } from '../theme';

export default function PreferencesScreen({ navigation }: NativeStackScreenProps<RootStack, 'Preferences'>) {
  const { colors, colorMode, fontScalePercent } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const colorModeLabel = {
    system: 'System',
    light: 'Light',
    dark: 'Dark',
    trueDark: 'True dark',
  }[colorMode];

  const display = useDisplay();
  const [picker, setPicker] = useState<null | 'density' | 'tone'>(null);

  return (
    <ScrollView style={styles.screen}>
      {/* Notifications Section */}
      <Text style={styles.sectionTitle}>Notifications</Text>
      <View style={styles.section}>
        <Pressable
          style={styles.row}
          onPress={() => navigation.navigate('Notifications')}
        >
          <View style={styles.rowIcon}>
            <Ionicons name="notifications-outline" size={20} color={colors.textSecondary} />
          </View>
          <View style={styles.rowContent}>
            <Text style={styles.rowTitle}>Notifications</Text>
            <Text style={styles.rowSubtitle}>Pause notifications and manage push on this phone</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>
      </View>

      {/* Appearance Section */}
      <Text style={styles.sectionTitle}>Appearance</Text>
      <View style={styles.section}>
        <Pressable
          style={styles.row}
          onPress={() => navigation.navigate('ColorMode')}
        >
          <View style={styles.rowIcon}>
            <Ionicons name="color-palette-outline" size={20} color={colors.textSecondary} />
          </View>
          <View style={styles.rowContent}>
            <Text style={styles.rowTitle}>Color mode</Text>
            <Text style={styles.rowSubtitle}>{colorModeLabel}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>

        <View style={styles.divider} />

        <Pressable
          style={styles.row}
          onPress={() => navigation.navigate('TextSize')}
        >
          <View style={styles.rowIcon}>
            <Ionicons name="text-outline" size={20} color={colors.textSecondary} />
          </View>
          <View style={styles.rowContent}>
            <Text style={styles.rowTitle}>Text size</Text>
            <Text style={styles.rowSubtitle}>{fontScalePercent}%</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>

        <View style={styles.divider} />

        <Pressable style={styles.row} onPress={() => setPicker('density')}>
          <View style={styles.rowIcon}>
            <Ionicons name="chatbubble-outline" size={20} color={colors.textSecondary} />
          </View>
          <View style={styles.rowContent}>
            <Text style={styles.rowTitle}>Message display</Text>
            <Text style={styles.rowSubtitle}>{display.density === 'compact' ? 'Compact' : 'Clean'}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>

        <View style={styles.divider} />

        <Pressable style={styles.row} onPress={() => setPicker('tone')}>
          <View style={styles.rowIcon}>
            <Ionicons name="hand-left-outline" size={20} color={colors.textSecondary} />
          </View>
          <View style={styles.rowContent}>
            <Text style={styles.rowTitle}>Default emoji skin tone</Text>
            <Text style={styles.rowSubtitle}>{withTone('👍', display.tone)}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>

        {/* Debug builds only: every Ping Team card with sample data, to check the look in each theme. */}
        {__DEV__ && (
          <>
            <View style={styles.divider} />

            <Pressable style={styles.row} onPress={() => navigation.navigate('CardsPreview')}>
              <View style={styles.rowIcon}>
                <Ionicons name="albums-outline" size={20} color={colors.textSecondary} />
              </View>
              <View style={styles.rowContent}>
                <Text style={styles.rowTitle}>Preview Ping Team cards</Text>
                <Text style={styles.rowSubtitle}>Debug builds only</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          </>
        )}
      </View>

      <Modal animationType="fade" onRequestClose={() => setPicker(null)} transparent visible={picker !== null}>
        <Pressable onPress={() => setPicker(null)} style={styles.backdrop}>
          <View style={styles.sheet}>
            {picker === 'density' && (
              <>
                <Text style={styles.sheetTitle}>Message display</Text>
                {([['clean', 'Clean', 'Big avatars and room to breathe'], ['compact', 'Compact', 'Small avatars and tighter lines']] as const).map(([value, label, hint]) => (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: display.density === value }}
                    onPress={() => {
                      setDensity(value);
                      setPicker(null);
                    }}
                    style={styles.choice}
                  >
                    <View style={styles.rowContent}>
                      <Text style={styles.rowTitle}>{label}</Text>
                      <Text style={styles.rowSubtitle}>{hint}</Text>
                    </View>
                    {display.density === value && <Ionicons name="checkmark" size={20} color={colors.accent} />}
                  </Pressable>
                ))}
              </>
            )}
            {picker === 'tone' && (
              <>
                <Text style={styles.sheetTitle}>Default emoji skin tone</Text>
                <View style={styles.toneRow}>
                  {[0, 1, 2, 3, 4, 5].map((tone) => (
                    <Pressable
                      key={tone}
                      accessibilityLabel={tone === 0 ? 'Default' : `Skin tone ${tone}`}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: display.tone === tone }}
                      onPress={() => {
                        setSkinTone(tone);
                        setPicker(null);
                      }}
                      style={[styles.tone, display.tone === tone && styles.toneOn]}
                    >
                      <Text style={styles.toneEmoji}>{withTone('👍', tone)}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}
          </View>
        </Pressable>
      </Modal>
      <View style={{ height: 40 }} />
    </ScrollView>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: {
      backgroundColor: colors.dark,
      flex: 1,
    },
    sectionTitle: {
      color: colors.muted,
      fontSize: 13,
      fontWeight: '600',
      marginTop: 24,
      marginBottom: 8,
      marginHorizontal: 16,
      textTransform: 'uppercase',
    },
    section: {
      backgroundColor: colors.cardBg,
      borderRadius: 10,
      marginHorizontal: 16,
      overflow: 'hidden',
    },
    row: {
      alignItems: 'center',
      flexDirection: 'row',
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    rowIcon: {
      width: 32,
      height: 32,
      borderRadius: 6,
      backgroundColor: colors.soft,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 12,
    },
    rowContent: {
      flex: 1,
    },
    rowTitle: {
      color: colors.text,
      fontSize: 16,
    },
    rowSubtitle: {
      color: colors.muted,
      fontSize: 13,
      marginTop: 2,
    },
    chevron: {
      color: colors.muted,
      fontSize: 20,
    },
    backdrop: { backgroundColor: 'rgba(0,0,0,0.6)', flex: 1, justifyContent: 'center', padding: 24 },
    sheet: { backgroundColor: colors.cardBg, borderRadius: 14, padding: 18 },
    sheetTitle: { color: colors.text, fontSize: 17, fontWeight: '700', marginBottom: 10 },
    choice: { alignItems: 'center', flexDirection: 'row', paddingVertical: 12 },
    toneRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'center' },
    tone: { alignItems: 'center', borderColor: 'transparent', borderRadius: 12, borderWidth: 2, height: 52, justifyContent: 'center', width: 52 },
    toneOn: { borderColor: colors.accent },
    toneEmoji: { fontSize: 28 },
    divider: {
      backgroundColor: colors.line,
      height: StyleSheet.hairlineWidth,
      marginLeft: 60,
    },
  });
