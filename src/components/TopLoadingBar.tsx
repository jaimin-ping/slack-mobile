import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet } from 'react-native';
import { useGlobalLoading } from '../globalLoader';
import { useHeaderOffset } from '../headerOffset';
import { useTheme } from '../theme';

const HEIGHT = 3;
const SEGMENT_WIDTH = 25;

/**
 * Sits right below the workspace header on every tab. While any request is in flight, a blue segment
 * sweeps left-to-right on loop -- it keeps moving no matter how long loading takes, since we don't
 * know real progress. The moment the last request finishes, it snaps to the left edge, fills to full
 * width in green, holds briefly, then fades out -- matching desktop Chat's own top loader.
 */
export default function TopLoadingBar() {
  const active = useGlobalLoading();
  const headerOffset = useHeaderOffset();
  const { colors } = useTheme();
  const leftAnim = useRef(new Animated.Value(-SEGMENT_WIDTH)).current;
  const widthAnim = useRef(new Animated.Value(SEGMENT_WIDTH)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const colorAnim = useRef(new Animated.Value(0)).current;
  const loopRef = useRef<Animated.CompositeAnimation | null>(null);
  const wasActive = useRef(false);

  useEffect(() => {
    if (active && !wasActive.current) {
      wasActive.current = true;
      opacityAnim.setValue(1);
      colorAnim.setValue(0);
      widthAnim.setValue(SEGMENT_WIDTH);
      leftAnim.setValue(-SEGMENT_WIDTH);

      loopRef.current = Animated.loop(
        Animated.timing(leftAnim, { toValue: 100, duration: 1100, easing: Easing.linear, useNativeDriver: false }),
      );
      loopRef.current.start();
    } else if (!active && wasActive.current) {
      wasActive.current = false;
      loopRef.current?.stop();
      leftAnim.setValue(0);
      widthAnim.setValue(0);

      Animated.sequence([
        Animated.parallel([
          Animated.timing(widthAnim, { toValue: 100, duration: 200, easing: Easing.out(Easing.quad), useNativeDriver: false }),
          Animated.timing(colorAnim, { toValue: 1, duration: 200, useNativeDriver: false }),
        ]),
        Animated.delay(350),
        Animated.timing(opacityAnim, { toValue: 0, duration: 300, useNativeDriver: false }),
      ]).start(() => {
        widthAnim.setValue(SEGMENT_WIDTH);
        leftAnim.setValue(-SEGMENT_WIDTH);
      });
    }
  }, [active, leftAnim, widthAnim, opacityAnim, colorAnim]);

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.bar,
        {
          backgroundColor: colorAnim.interpolate({ inputRange: [0, 1], outputRange: [colors.accent, colors.success] }),
          left: leftAnim.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'] }),
          opacity: opacityAnim,
          top: headerOffset,
          width: widthAnim.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'] }),
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  bar: {
    height: HEIGHT,
    position: 'absolute',
    zIndex: 9999,
  },
});
