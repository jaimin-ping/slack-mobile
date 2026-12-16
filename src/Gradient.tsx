import { ComponentProps } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';

/**
 * A gradient with content on it. On iOS the native gradient does not show its
 * children and only paints inside its padding, so there it sits behind them as a
 * plain background instead. Android uses the native gradient directly.
 */
export default function Gradient(props: ComponentProps<typeof LinearGradient>) {
  if (Platform.OS !== 'ios') return <LinearGradient {...props} />;

  const { children, colors, end, start, style, ...rest } = props;
  const { borderRadius } = StyleSheet.flatten(style) ?? {};

  return (
    <View {...rest} style={style}>
      <LinearGradient colors={colors} end={end} start={start} style={[StyleSheet.absoluteFill, { borderRadius }]} />
      {children}
    </View>
  );
}
