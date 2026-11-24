import { Ionicons } from '@react-native-vector-icons/ionicons/static';
import { ComponentProps } from 'react';

/**
 * The static build embeds the font in the native app, which is what a plain
 * React Native project needs (dynamic loading relies on expo-font).
 */
export type IoniconsIconName = ComponentProps<typeof Ionicons>['name'];

export default Ionicons;
