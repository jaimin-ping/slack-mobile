import { useEffect, useState } from 'react';
import { Dimensions, Keyboard, Platform } from 'react-native';

/**
 * How far to lift a bottom sheet so the keyboard does not cover it (0 when the keyboard is closed, and always 0 on iOS, where a
 * KeyboardAvoidingView does it). A dialog is its own window that runs down to the bottom edge of the screen, so the distance from
 * the keyboard's top edge to the bottom of the screen is exactly what to lift by; that is read from the keyboard itself, so it holds
 * on phones with a gesture bar, with three buttons, or with a cut-out, without guessing the height of any bar.
 */
export function useKeyboardLift(): number {
  const [lift, setLift] = useState(0);

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const show = Keyboard.addListener('keyboardDidShow', (event) => {
      const { screenY, height } = event.endCoordinates;
      const fromTop = screenY > 0 ? Dimensions.get('screen').height - screenY : 0;

      // Never less than the keyboard's own height.
      setLift(Math.max(height, fromTop));
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setLift(0));

    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return lift;
}
