import { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

const TICKS = 48;

/**
 * A ring made of small ticks that fill clockwise from the top (0 to 1), with something in the middle. There is no SVG
 * library in the app, so the ticks are small round views; it looks the same in every theme because the colours come in.
 */
export default function ProgressRing({
  fraction,
  color,
  track,
  size = 112,
  children,
}: {
  fraction: number;
  color: string;
  track: string;
  size?: number;
  children?: ReactNode;
}) {
  const filled = Math.round(Math.max(0, Math.min(1, fraction)) * TICKS);
  const radius = size / 2 - 5;

  return (
    <View style={{ alignItems: 'center', height: size, justifyContent: 'center', width: size }}>
      {Array.from({ length: TICKS }, (_, index) => {
        const angle = (index / TICKS) * Math.PI * 2 - Math.PI / 2;

        return (
          <View
            key={index}
            style={[
              styles.tick,
              {
                backgroundColor: index < filled ? color : track,
                left: size / 2 + radius * Math.cos(angle) - 3,
                top: size / 2 + radius * Math.sin(angle) - 3,
              },
            ]}
          />
        );
      })}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  tick: { borderRadius: 3, height: 6, position: 'absolute', width: 6 },
});
