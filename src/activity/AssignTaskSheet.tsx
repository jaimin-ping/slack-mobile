import { ComponentRef, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError } from '../api';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import DatePickerSheet, { parseDay } from './DatePickerSheet';
import { useKeyboardLift } from './keyboardLift';
import { isoDay } from './time';

const PRIORITIES: { key: string; label: string }[] = [
  { key: 'low', label: 'Low' },
  { key: 'normal', label: 'Normal' },
  { key: 'high', label: 'High' },
  { key: 'urgent', label: 'Urgent' },
];

/**
 * Give someone a task from Team activity → Need a task: a title, an optional note, how urgent, and an optional due day. The task is
 * made for them, and then their request is closed and listed under "Given a task" (and they are told in Ping Team), the same as the
 * web app does.
 */
export default function AssignTaskSheet({ slug, person, onClose, onDone }: { slug: string; person: { id: number; name: string }; onClose: () => void; onDone: (warning: string | null) => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const lift = useKeyboardLift();
  const window = useWindowDimensions();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState('normal');
  const [due, setDue] = useState('');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = isoDay(new Date());

  const submit = async () => {
    if (busy) return;

    if (title.trim() === '') return setError('Give the task a title.');

    setBusy(true);
    setError(null);

    try {
      const task = await api<{ id: number; title: string }>(`/w/${slug}/tasks`, 'POST', {
        title: title.trim(),
        description: description.trim() || null,
        priority,
        // The end of the chosen day (a due day, not a moment).
        due_at: due ? `${due}T18:00:00` : null,
        assignee_ids: [person.id],
      });
      let warning: string | null = null;

      try {
        // Closes their request (or records it), keeps it in "Given a task" and tells them in Ping Team.
        await api(`/w/${slug}/task-requests/given`, 'POST', { user_id: person.id, task_id: task.id });
      } catch {
        warning = `The task “${task.title}” was created, but it isn't listed under Given a task. Check that it is assigned to ${person.name}.`;
      }

      onDone(warning);
      onClose();
    } catch (e) {
      const failure = e as ApiError;

      setError(Object.values(failure.errors ?? {})[0]?.[0] ?? failure.message ?? 'Could not create the task. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      animationType="slide"
      onRequestClose={() => {
        if (!busy) onClose();
      }}
      transparent
      visible
    >
      <Pressable
        onPress={() => {
          if (!busy) onClose();
        }}
        style={styles.backdrop}
      />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ paddingBottom: lift }}>
        <View style={[styles.sheet, { maxHeight: Math.min(680, window.height - lift - insets.top - 24), paddingBottom: lift ? 12 : insets.bottom + 12 }]}>
          <ScrollView ref={scroller} bounces={false} contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled" style={styles.scroll}>
            <Text accessibilityRole="header" style={styles.title}>
              Assign a task
            </Text>
            <Text style={styles.hint}>For {person.name}. Their request is closed and they are told in Ping Team.</Text>

            <Text style={styles.label}>Title *</Text>
            <TextInput accessibilityLabel="Task title" maxLength={200} onChangeText={(value) => { setTitle(value); setError(null); }} placeholder="What should they work on?" placeholderTextColor={colors.muted} style={styles.input} value={title} />

            <Text style={styles.label}>
              Details <Text style={styles.optional}>(optional)</Text>
            </Text>
            <TextInput
              accessibilityLabel="Task details"
              maxLength={10000}
              multiline
              onChangeText={setDescription}
              onFocus={() => setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 250)}
              placeholder="Anything they need to know"
              placeholderTextColor={colors.muted}
              style={[styles.input, styles.multi]}
              value={description}
            />

            <Text style={styles.label}>Priority</Text>
            <View style={styles.chips}>
              {PRIORITIES.map((item) => (
                <Pressable key={item.key} accessibilityRole="radio" accessibilityState={{ selected: priority === item.key }} onPress={() => setPriority(item.key)} style={[styles.chip, priority === item.key && styles.chipOn]}>
                  <Text style={[styles.chipText, priority === item.key && styles.chipTextOn]}>{item.label}</Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.label}>
              Due <Text style={styles.optional}>(optional)</Text>
            </Text>
            <View style={styles.dueRow}>
              <Pressable accessibilityRole="button" onPress={() => setPicking(true)} style={[styles.field, styles.flex]}>
                <Text style={[styles.fieldText, !due && { color: colors.muted }]}>{due ? `📅 ${parseDay(due).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}` : '📅 No due day'}</Text>
              </Pressable>
              {!!due && (
                <Pressable accessibilityLabel="Remove the due day" accessibilityRole="button" onPress={() => setDue('')} style={styles.clear}>
                  <Text style={styles.clearText}>✕</Text>
                </Pressable>
              )}
            </View>

            {error && (
              <Text accessibilityRole="alert" style={styles.formError}>
                {error}
              </Text>
            )}
          </ScrollView>

          <View style={styles.actions}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={onClose} style={styles.cancel}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={submit} style={[styles.submit, busy && styles.off]}>
              <Text style={styles.submitText}>{busy ? 'Assigning…' : 'Assign task'}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>

      <DatePickerSheet inline min={today} onCancel={() => setPicking(false)} onDone={(value) => { setDue(value); setPicking(false); }} title="Due" value={due || today} visible={picking} />
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { backgroundColor: 'rgba(0,0,0,0.55)', flex: 1 },
    sheet: { backgroundColor: colors.cardBg, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 20, paddingTop: 20 },
    scroll: { flexGrow: 0, flexShrink: 1 },
    scrollBody: { paddingBottom: 8 },
    title: { color: colors.text, fontSize: 20, fontWeight: '800' },
    hint: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, marginTop: 2 },
    label: { color: colors.text, fontSize: 14, fontWeight: '800', marginBottom: 6, marginTop: 16 },
    optional: { color: colors.muted, fontWeight: '400' },
    input: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, color: colors.text, fontSize: 16, padding: 12 },
    multi: { minHeight: 76, textAlignVertical: 'top' },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 8 },
    chipOn: { backgroundColor: colors.action, borderColor: colors.action },
    chipText: { color: colors.text, fontSize: 14, fontWeight: '700' },
    chipTextOn: { color: '#ffffff' },
    dueRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
    flex: { flex: 1 },
    field: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, padding: 12 },
    fieldText: { color: colors.text, fontSize: 15, fontWeight: '600' },
    clear: { alignItems: 'center', borderColor: colors.line, borderRadius: 20, borderWidth: 1, height: 40, justifyContent: 'center', width: 40 },
    clearText: { color: colors.textSecondary, fontSize: 16 },
    formError: { backgroundColor: 'rgba(220,38,38,0.14)', borderRadius: 10, color: colors.danger, fontSize: 14, fontWeight: '600', marginTop: 12, padding: 10 },
    actions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginTop: 10 },
    cancel: { borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingHorizontal: 20, paddingVertical: 13 },
    cancelText: { color: colors.text, fontSize: 16, fontWeight: '700' },
    submit: { backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 13 },
    submitText: { color: '#ffffff', fontSize: 16, fontWeight: '800' },
    off: { opacity: 0.45 },
  });
