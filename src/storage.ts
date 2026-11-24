import EncryptedStorage from 'react-native-encrypted-storage';

/** Small encrypted key/value store (Keychain on iOS, encrypted prefs on Android). */
export const storage = {
  get: async (key: string): Promise<string | null> => {
    try {
      return await EncryptedStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: async (key: string, value: string): Promise<void> => {
    await EncryptedStorage.setItem(key, value);
  },
  remove: async (key: string): Promise<void> => {
    try {
      await EncryptedStorage.removeItem(key);
    } catch {
      // Nothing stored under this key.
    }
  },
};
