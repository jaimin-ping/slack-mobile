import { ReactNode, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { personName, User } from '../api';
import { useKeyboardLift } from './keyboardLift';
import Ionicons from '../Ionicons';
import { ThemeColors } from '../theme';
import { Avatar, useTheme } from '../ui';

/**
 * Pick several people from the workspace (who to tell about a late coming, who to share with...): a search box over a list with
 * check boxes. `max` stops the picking at what the server accepts.
 */
export default function PeoplePickerSheet(props: {
  visible: boolean;
  title: string;
  people: User[];
  value: number[];
  max?: number;
  /** One person only: tapping a person picks them instead of the one picked before. */
  single?: boolean;
  inline?: boolean;
  onCancel: () => void;
  onDone: (ids: number[]) => void;
}) {
  // Built only while open, so every opening starts from the current choice.
  return props.visible ? <Sheet {...props} /> : null;
}

function Sheet({ title, people, value, max = 30, single = false, inline = false, onCancel, onDone }: { title: string; people: User[]; value: number[]; max?: number; single?: boolean; inline?: boolean; onCancel: () => void; onDone: (ids: number[]) => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const lift = useKeyboardLift();
  const [picked, setPicked] = useState<number[]>(value);
  const [query, setQuery] = useState('');
  const [full, setFull] = useState(false);

  const list = useMemo(() => {
    const needle = query.trim().toLowerCase();

    return needle ? people.filter((person) => `${person.name} ${person.display_name ?? ''} ${person.title ?? ''}`.toLowerCase().includes(needle)) : people;
  }, [people, query]);

  const toggle = (id: number) => {
    setFull(false);

    if (single) {
      setPicked(picked.includes(id) ? [] : [id]);
    } else if (picked.includes(id)) {
      setPicked(picked.filter((item) => item !== id));
    } else if (picked.length >= max) {
      setFull(true);
    } else {
      setPicked([...picked, id]);
    }
  };

  const body: ReactNode = (
    <>
      <Pressable onPress={onCancel} style={styles.backdrop} />
      <View style={[styles.sheet, { marginBottom: lift, paddingBottom: lift ? 12 : insets.bottom + 12 }]}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        <TextInput accessibilityLabel="Search people" autoCapitalize="none" onChangeText={setQuery} placeholder="Search people" placeholderTextColor={colors.muted} style={styles.search} value={query} />

        <FlatList
          data={list}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(person) => String(person.id)}
          ListEmptyComponent={<Text style={styles.empty}>{people.length === 0 ? 'No one to pick yet.' : 'No one matches.'}</Text>}
          renderItem={({ item }) => {
            const on = picked.includes(item.id);

            return (
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => toggle(item.id)} style={styles.row}>
                <Avatar size={34} user={item} />
                <View style={styles.rowText}>
                  <Text numberOfLines={1} style={styles.name}>
                    {personName(item)}
                  </Text>
                  {!!item.title && (
                    <Text numberOfLines={1} style={styles.sub}>
                      {item.title}
                    </Text>
                  )}
                </View>
                <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.accent : colors.muted} />
              </Pressable>
            );
          }}
          style={styles.list}
        />

        {full && <Text style={styles.warn}>You can pick up to {max} people.</Text>}

        <View style={styles.actions}>
          <Text style={styles.count}>{picked.length} selected</Text>
          <Pressable accessibilityRole="button" onPress={() => setPicked([])} style={styles.clear}>
            <Text style={styles.clearText}>Clear</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => onDone(picked)} style={styles.done}>
            <Text style={styles.doneText}>Done</Text>
          </Pressable>
        </View>
      </View>
    </>
  );

  return inline ? (
    <View style={styles.overlay}>{body}</View>
  ) : (
    <Modal animationType="slide" onRequestClose={onCancel} transparent visible>
      {body}
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    overlay: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 },
    backdrop: { backgroundColor: 'rgba(0,0,0,0.55)', flex: 1 },
    sheet: { backgroundColor: colors.cardBg, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '80%', paddingHorizontal: 20, paddingTop: 18 },
    title: { color: colors.text, fontSize: 18, fontWeight: '800' },
    search: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, color: colors.text, fontSize: 16, marginTop: 12, padding: 12 },
    list: { flexGrow: 0, marginTop: 6 },
    row: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingVertical: 8 },
    rowText: { flex: 1, minWidth: 0 },
    name: { color: colors.text, fontSize: 16, fontWeight: '700' },
    sub: { color: colors.muted, fontSize: 12 },
    empty: { color: colors.muted, fontSize: 14, paddingVertical: 20, textAlign: 'center' },
    warn: { color: colors.danger, fontSize: 13, fontWeight: '600', marginTop: 6 },
    actions: { alignItems: 'center', flexDirection: 'row', gap: 10, marginTop: 12 },
    count: { color: colors.textSecondary, flex: 1, fontSize: 14, fontWeight: '700' },
    clear: { borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingHorizontal: 18, paddingVertical: 12 },
    clearText: { color: colors.text, fontSize: 16, fontWeight: '700' },
    done: { backgroundColor: colors.action, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12 },
    doneText: { color: '#ffffff', fontSize: 16, fontWeight: '800' },
  });
