import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '../Ionicons';
import { RootStack } from '../navigation';
import { useTheme } from '../ui';
import { FONT_SCALE_DEFAULT, FONT_SCALE_MAX, FONT_SCALE_MIN, ThemeColors } from '../theme';

const PRESETS = [50, 75, 100, 125, 150];
const STEP = 10;

export default function TextSizeScreen(_props: NativeStackScreenProps<RootStack, 'TextSize'>) {
  const { colors, fontScalePercent, setFontScalePercent } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  return (
    <ScrollView style={styles.screen}>
      <View style={styles.preview}>
        <View style={styles.previewRow}>
          <View style={styles.previewAvatar} />
          <View style={styles.previewLines}>
            <Text style={styles.previewName}>Priya Shah</Text>
            <Text style={styles.previewBody}>This is what your messages will look like.</Text>
          </View>
        </View>
      </View>

      <View style={styles.stepperRow}>
        <Pressable
          accessibilityLabel="Decrease text size"
          disabled={fontScalePercent <= FONT_SCALE_MIN}
          onPress={() => setFontScalePercent(fontScalePercent - STEP)}
          style={[styles.stepperButton, fontScalePercent <= FONT_SCALE_MIN && styles.stepperButtonDisabled]}
        >
          <Ionicons name="remove" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.percentLabel}>{fontScalePercent}%</Text>
        <Pressable
          accessibilityLabel="Increase text size"
          disabled={fontScalePercent >= FONT_SCALE_MAX}
          onPress={() => setFontScalePercent(fontScalePercent + STEP)}
          style={[styles.stepperButton, fontScalePercent >= FONT_SCALE_MAX && styles.stepperButtonDisabled]}
        >
          <Ionicons name="add" size={22} color={colors.text} />
        </Pressable>
      </View>

      <View style={styles.presetRow}>
        {PRESETS.map((percent) => (
          <Pressable
            key={percent}
            onPress={() => setFontScalePercent(percent)}
            style={[styles.chip, fontScalePercent === percent && styles.chipSelected]}
          >
            <Text style={[styles.chipText, fontScalePercent === percent && styles.chipTextSelected]}>{percent}%</Text>
          </Pressable>
        ))}
      </View>

      {fontScalePercent !== FONT_SCALE_DEFAULT && (
        <Pressable onPress={() => setFontScalePercent(FONT_SCALE_DEFAULT)} style={styles.resetRow}>
          <Text style={styles.resetText}>Reset to default (100%)</Text>
        </Pressable>
      )}

      <Text style={styles.hint}>
        Changes the size of text throughout the app, from {FONT_SCALE_MIN}% up to {FONT_SCALE_MAX}%.
      </Text>
    </ScrollView>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: {
      backgroundColor: colors.dark,
      flex: 1,
      padding: 16,
    },
    preview: {
      backgroundColor: colors.cardBg,
      borderRadius: 10,
      padding: 16,
    },
    previewRow: {
      flexDirection: 'row',
      gap: 12,
    },
    previewAvatar: {
      backgroundColor: colors.accent,
      borderRadius: 8,
      height: 36,
      width: 36,
    },
    previewLines: {
      flex: 1,
      gap: 2,
    },
    previewName: {
      color: colors.text,
      fontSize: 15,
      fontWeight: '700',
    },
    previewBody: {
      color: colors.textSecondary,
      fontSize: 15,
    },
    stepperRow: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 20,
      justifyContent: 'center',
      marginTop: 28,
    },
    stepperButton: {
      alignItems: 'center',
      backgroundColor: colors.cardBg,
      borderRadius: 22,
      height: 44,
      justifyContent: 'center',
      width: 44,
    },
    stepperButtonDisabled: {
      opacity: 0.4,
    },
    percentLabel: {
      color: colors.text,
      fontSize: 22,
      fontWeight: '700',
      minWidth: 72,
      textAlign: 'center',
    },
    presetRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      justifyContent: 'center',
      marginTop: 20,
    },
    chip: {
      backgroundColor: colors.cardBg,
      borderRadius: 16,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    chipSelected: {
      backgroundColor: colors.accent,
    },
    chipText: {
      color: colors.text,
      fontSize: 14,
    },
    chipTextSelected: {
      color: '#ffffff',
      fontWeight: '600',
    },
    resetRow: {
      alignItems: 'center',
      marginTop: 18,
    },
    resetText: {
      color: colors.accent,
      fontSize: 14,
    },
    hint: {
      color: colors.muted,
      fontSize: 13,
      lineHeight: 18,
      marginTop: 24,
      paddingHorizontal: 4,
      textAlign: 'center',
    },
  });
