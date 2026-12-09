import { useFocusEffect } from '@react-navigation/native';
import { ReactNode, useCallback } from 'react';
import { StatusBar, StyleProp, ViewStyle } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import { setHeaderOffset } from './headerOffset';
import UpdateBanner from './UpdateBanner';
import { useTheme } from './ui';

/**
 * The workspace bar at the top of every tab. Chat paints it with a diagonal
 * gradient rather than a flat colour, so the tabs share this one component.
 *
 * It reaches up behind the status bar, so while a tab is on screen the status
 * bar icons are forced light; pushed screens keep their own lighter header and
 * get the themed style back on blur.
 */
export default function WorkspaceHeader({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, isDark } = useTheme();

  useFocusEffect(
    useCallback(() => {
      StatusBar.setBarStyle('light-content');

      return () => StatusBar.setBarStyle(isDark ? 'light-content' : 'dark-content');
    }, [isDark]),
  );

  return (
    <LinearGradient
      colors={[colors.headerFrom, colors.headerTo]}
      end={{ x: 1, y: 1 }}
      start={{ x: 0, y: 0 }}
      style={style}
      onLayout={(event) => setHeaderOffset(event.nativeEvent.layout.height)}
    >
      {children}
      <UpdateBanner />
    </LinearGradient>
  );
}
