import ReactNativeBlobUtil from 'react-native-blob-util';
import { fileSource } from './api';

const MIME_BY_KIND: Record<string, string> = {
  pdf: 'application/pdf',
  video: 'video/*',
  audio: 'audio/*',
  image: 'image/*',
};

/** Characters a file name may not have in a cache folder. */
const safeName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '_') || 'file';

/**
 * Attachments need the sign-in token, which a browser or another app cannot send. So the file is
 * downloaded with the token first, then handed to whatever app on the phone can show it (PDF viewer,
 * video player, music player). The player gets a normal file, so seeking works.
 */
export async function openAttachment(file: { url: string; name: string; mime?: string; kind?: string }): Promise<void> {
  const source = fileSource(file.url);
  const path = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/${Date.now()}-${safeName(file.name)}`;
  const mime = file.mime || MIME_BY_KIND[file.kind ?? ''] || 'application/octet-stream';

  const response = await ReactNativeBlobUtil.config({ path }).fetch('GET', source.uri, source.headers);

  const saved = response.path();

  if (response.respInfo.status >= 400 || !saved) {
    throw new Error('Could not download the file.');
  }

  // The default app for the file type on Android; a full-screen preview on iOS.
  await ReactNativeBlobUtil.open.file(saved, { mime });
}
