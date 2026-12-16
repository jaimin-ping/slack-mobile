import { Platform } from 'react-native';

/**
 * Run something that opens a picker, camera or another modal right after closing a modal.
 * iOS silently drops a screen presented while the old one is still fading out (and the
 * document picker then stays "in progress" for good), so wait for it there.
 */
export function afterModalClose(open: () => void): void {
  if (Platform.OS === 'ios') setTimeout(open, 500);
  else open();
}
