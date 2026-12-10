import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { ThemeColors } from './theme';
import { useTheme } from './ui';

export interface ConfirmButton {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
}

interface ConfirmState {
  title: string;
  message?: string;
  buttons: ConfirmButton[];
}

let showHandler: ((state: ConfirmState) => void) | null = null;

/**
 * A drop-in replacement for `Alert.alert(title, message, buttons)`: same signature, but renders as a
 * centered card in the app's own theme instead of the OS's system dialog. Mount `<ConfirmHost />` once,
 * near the app root, for this to have somewhere to show.
 */
export function confirmAlert(title: string, message?: string, buttons?: ConfirmButton[]): void {
  showHandler?.({ title, message, buttons: buttons && buttons.length > 0 ? buttons : [{ text: 'OK' }] });
}

/** Mounted once near the app root; renders whichever confirmAlert() call is currently open, if any. */
export function ConfirmHost() {
  const { colors } = useTheme();
  const styles = createStyles(colors);
  const [state, setState] = useState<ConfirmState | null>(null);

  useEffect(() => {
    showHandler = setState;

    return () => {
      showHandler = null;
    };
  }, []);

  const press = (button: ConfirmButton) => {
    setState(null);
    button.onPress?.();
  };

  // Matches Alert.alert: tapping outside, or the back button, acts like the first ("cancel"-ish) button.
  const dismiss = () => {
    if (state) press(state.buttons[0]);
  };

  return (
    <Modal animationType="fade" onRequestClose={dismiss} transparent visible={!!state}>
      <Pressable onPress={dismiss} style={styles.backdrop}>
        <Pressable style={styles.card}>
          {!!state?.title && <Text style={styles.title}>{state.title}</Text>}
          {!!state?.message && <Text style={styles.message}>{state.message}</Text>}
          <View style={styles.actions}>
            {state?.buttons.map((button, index) => (
              <Pressable key={index} accessibilityRole="button" onPress={() => press(button)} style={styles.button}>
                <Text
                  style={[
                    styles.buttonText,
                    button.style === 'cancel' && styles.cancelText,
                    button.style === 'destructive' && styles.destructiveText,
                  ]}
                >
                  {button.text}
                </Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.5)', flex: 1, justifyContent: 'center', padding: 24 },
    card: { backgroundColor: colors.dark, borderRadius: 14, gap: 8, maxWidth: 340, padding: 20, width: '100%' },
    title: { color: colors.text, fontSize: 18, fontWeight: '800' },
    message: { color: colors.textSecondary, fontSize: 15, lineHeight: 21, marginTop: 2 },
    actions: { flexDirection: 'row', gap: 4, justifyContent: 'flex-end', marginTop: 16 },
    button: { paddingHorizontal: 12, paddingVertical: 10 },
    buttonText: { color: colors.accent, fontSize: 15, fontWeight: '700' },
    cancelText: { color: colors.textSecondary, fontWeight: '600' },
    destructiveText: { color: colors.danger },
  });
