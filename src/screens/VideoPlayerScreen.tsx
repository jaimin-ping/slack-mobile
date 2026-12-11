import Ionicons from '../Ionicons';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Video from 'react-native-video';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fileSource } from '../api';
import { RootStack } from '../navigation';

/** A full-screen video player for a chat video attachment, the same way ImageViewerScreen handles images. */
export default function VideoPlayerScreen({ navigation, route }: NativeStackScreenProps<RootStack, 'VideoPlayer'>) {
  const { fileUrl, fileName } = route.params;
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const { uri, headers } = fileSource(fileUrl);

  return (
    <View style={styles.container}>
      <Pressable style={[styles.closeButton, { top: insets.top + 10 }]} onPress={() => navigation.goBack()}>
        <Ionicons name="close" size={28} color="#fff" />
      </Pressable>

      {!failed && (
        <Video
          controls
          onError={() => {
            setLoading(false);
            setFailed(true);
          }}
          onLoad={() => setLoading(false)}
          resizeMode="contain"
          source={{ uri, headers }}
          style={styles.video}
        />
      )}

      {loading && !failed && <ActivityIndicator color="#ffffff" size="large" style={styles.spinner} />}

      {failed && (
        <View style={styles.spinner}>
          <Ionicons color="#ffffff" name="alert-circle-outline" size={40} />
          <Text style={styles.errorText}>Could not play {fileName}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  closeButton: { left: 16, padding: 6, position: 'absolute', zIndex: 1 },
  container: { backgroundColor: '#000000', flex: 1, justifyContent: 'center' },
  errorText: { color: '#ffffff', fontSize: 15, marginTop: 10 },
  spinner: { alignItems: 'center', left: 0, position: 'absolute', right: 0 },
  video: { flex: 1 },
});
