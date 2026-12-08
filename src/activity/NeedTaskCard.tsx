import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { api, ApiError, personName } from '../api';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import { TaskRequestItem } from './cardTypes';
import { usePeople } from './people';
import PeoplePickerSheet from './PeoplePickerSheet';
import { toneStyle } from './PingTeamCards';
import { clock } from './time';

interface TaskRequests {
  has_open_task: boolean;
  mine: TaskRequestItem | null;
}

/** "at 10:30 AM" today, or "on 26 Nov at 10:30 AM" for a request from an earlier day. */
const askedAt = (iso: string | null) => {
  if (!iso) return '';

  const date = new Date(iso);

  return date.toDateString() === new Date().toDateString() ? `at ${clock(iso)}` : `on ${date.toLocaleDateString([], { day: 'numeric', month: 'short' })} at ${clock(iso)}`;
};

/**
 * "Need a task", on Today while you are checked in and working: ask HR and the admins for work (an optional note), then wait; the
 * request closes by itself when someone gives you a task. "I found work" closes it yourself, saying who gave you the work (or
 * nobody) and what it is. The same as the web app's card.
 */
export type { TaskRequests };

export default function NeedTaskCard({ slug, meId, working, refreshKey, onChanged, preset }: { slug: string; meId: number; working: boolean; refreshKey: number; onChanged: () => void; /** Development preview only: show this instead of asking the server. */ preset?: TaskRequests }) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const people = usePeople(slug);
  const [data, setData] = useState<TaskRequests | null>(preset ?? null);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const [finding, setFinding] = useState(false);
  // "I found work": who gave it ('self' = nobody, the person found it), the person picked, and what it is.
  const [source, setSource] = useState<'self' | 'person' | null>(null);
  const [fromId, setFromId] = useState<number | null>(null);
  const [what, setWhat] = useState('');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (preset) return;

    api<TaskRequests>(`/w/${slug}/task-requests`)
      .then((next) => {
        setData(next);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [slug, preset]);

  useEffect(() => load(), [load, refreshKey]);

  // While waiting, look again every minute: a task given meanwhile closes the request.
  const waiting = Boolean(data?.mine);

  useEffect(() => {
    if (!waiting) return;

    const timer = setInterval(load, 60_000);

    return () => clearInterval(timer);
  }, [waiting, load]);

  // Offered while working (even with tasks still open, e.g. about to finish them); if the list could not load, the button still
  // shows and sending reports any problem.
  if (!working || (!data && !failed)) return null;

  const mine = data?.mine ?? null;
  const hasTasks = data?.has_open_task ?? false;
  const sky = toneStyle('emerald', colors, isDark);
  const amber = toneStyle('amber', colors, isDark);
  const others = people.filter((person) => person.id > 0 && person.id !== meId).sort((a, b) => a.name.localeCompare(b.name));
  const picked = others.find((person) => person.id === fromId);
  const canFinish = !busy && what.trim() !== '' && (source === 'self' || (source === 'person' && fromId !== null));

  const send = async () => {
    if (busy) return;

    if (preset) {
      setError('Preview only: nothing is sent.');

      return;
    }

    setBusy(true);
    setError(null);

    try {
      await api(`/w/${slug}/task-requests`, 'POST', { note: note.trim() || null });
      setAsking(false);
      setNote('');
      load();
      onChanged();
    } catch (e) {
      setError((e as ApiError).errors?.note?.[0] ?? (e as ApiError).message ?? 'Could not send. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    if (!mine || !canFinish) return;

    if (preset) {
      setError('Preview only: nothing is sent.');

      return;
    }

    setBusy(true);
    setError(null);

    try {
      await api(`/w/${slug}/task-requests/${mine.id}/close`, 'POST', { from_id: source === 'self' ? null : fromId, what: what.trim() });
      setFinding(false);
      setSource(null);
      setFromId(null);
      setWhat('');
      load();
      onChanged();
    } catch (e) {
      const failure = e as ApiError;

      setError(failure.errors?.what?.[0] ?? failure.message ?? 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (mine) {
    return (
      <View style={[styles.card, { backgroundColor: amber.bg, borderColor: `${amber.fg}66` }]}>
        <View style={styles.row}>
          <View style={[styles.badge, { backgroundColor: amber.bg }]}>
            <Text style={styles.badgeIcon}>⏳</Text>
          </View>
          <View style={styles.flex}>
            <Text style={styles.title}>Waiting for a task</Text>
            <Text style={styles.text}>You asked {askedAt(mine.created_at)}. HR and admins were told in Ping Team; this closes by itself when you get a task.</Text>
            {!!mine.note && <Text style={styles.quote}>“{mine.note}”</Text>}
          </View>
        </View>

        {!finding ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setFinding(true);
              setError(null);
            }}
            style={styles.outline}
          >
            <Text style={styles.outlineText}>I found work</Text>
          </Pressable>
        ) : (
          <View style={styles.form}>
            <Text style={styles.formTitle}>🔎 Who gave you the work?</Text>
            <View style={styles.choices}>
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected: source === 'self' }}
                onPress={() => {
                  setSource('self');
                  setFromId(null);
                }}
                style={[styles.choice, source === 'self' && styles.choiceOn]}
              >
                <Text style={[styles.choiceText, source === 'self' && styles.choiceTextOn]}>🙋 Nobody, I found it myself</Text>
              </Pressable>
              <Pressable accessibilityRole="radio" accessibilityState={{ selected: source === 'person' }} onPress={() => setPicking(true)} style={[styles.choice, source === 'person' && styles.choiceOn]}>
                <Text numberOfLines={1} style={[styles.choiceText, source === 'person' && styles.choiceTextOn]}>
                  {picked ? `👤 ${personName(picked)}` : '👤 Choose a person…'}
                </Text>
              </Pressable>
            </View>
            <TextInput accessibilityLabel="What will you work on" maxLength={200} onChangeText={setWhat} placeholder="What will you work on?" placeholderTextColor={colors.muted} style={styles.input} value={what} />
            <Text style={styles.hint}>HR and admins see this in Team activity → Need a task.</Text>
            {error && (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            )}
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => {
                  setFinding(false);
                  setError(null);
                }}
                style={styles.cancel}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityState={{ disabled: !canFinish }} disabled={!canFinish} onPress={finish} style={[styles.primary, !canFinish && styles.off]}>
                <Text style={styles.primaryText}>{busy ? 'Saving…' : 'Done'}</Text>
              </Pressable>
            </View>
          </View>
        )}

        <PeoplePickerSheet
          onCancel={() => setPicking(false)}
          onDone={(ids) => {
            setFromId(ids[0] ?? null);
            setSource(ids.length ? 'person' : null);
            setPicking(false);
          }}
          people={others}
          single
          title="Who gave you the work?"
          value={fromId === null ? [] : [fromId]}
          visible={picking}
        />
      </View>
    );
  }

  return (
    <View style={[styles.card, { backgroundColor: sky.bg, borderColor: `${sky.fg}66` }]}>
      <View style={styles.row}>
        <View style={[styles.badge, { backgroundColor: sky.bg }]}>
          <Text style={styles.badgeIcon}>{hasTasks ? '🙋' : '📭'}</Text>
        </View>
        <View style={styles.flex}>
          <Text style={styles.title}>{hasTasks ? 'Running out of work?' : 'You have no task right now'}</Text>
          <Text style={styles.text}>
            {hasTasks ? 'Finishing your tasks soon? ' : ''}Ask for one: HR and admins are told, and it stays open until someone gives you a task.
          </Text>
        </View>
      </View>

      {!asking ? (
        <Pressable accessibilityRole="button" onPress={() => setAsking(true)} style={[styles.ask, { backgroundColor: colors.action }]}>
          <Text style={styles.primaryText}>🙋 Need a task</Text>
        </Pressable>
      ) : (
        <View style={styles.form}>
          <TextInput
            accessibilityLabel="Note for HR (optional)"
            autoFocus
            maxLength={300}
            onChangeText={setNote}
            placeholder="Anything to add? e.g. Finished the POS report (optional)"
            placeholderTextColor={colors.muted}
            style={styles.input}
            value={note}
          />
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => {
                setAsking(false);
                setError(null);
              }}
              style={styles.cancel}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={busy} onPress={send} style={[styles.primary, busy && styles.off]}>
              <Text style={styles.primaryText}>{busy ? 'Sending…' : 'Send'}</Text>
            </Pressable>
          </View>
        </View>
      )}
      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: { borderRadius: 16, borderWidth: 1, gap: 12, padding: 16 },
    row: { alignItems: 'flex-start', flexDirection: 'row', gap: 12 },
    flex: { flex: 1, minWidth: 0 },
    badge: { alignItems: 'center', borderRadius: 22, height: 44, justifyContent: 'center', width: 44 },
    badgeIcon: { fontSize: 22 },
    title: { color: colors.text, fontSize: 16, fontWeight: '800' },
    text: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, marginTop: 2 },
    quote: { color: colors.textSecondary, fontSize: 13, fontStyle: 'italic', lineHeight: 19, marginTop: 4 },
    ask: { alignItems: 'center', borderRadius: 12, paddingVertical: 13 },
    outline: { alignItems: 'center', backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingVertical: 12 },
    outlineText: { color: colors.text, fontSize: 15, fontWeight: '700' },
    form: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 14, borderWidth: 1, gap: 10, padding: 12 },
    formTitle: { color: colors.text, fontSize: 14, fontWeight: '800' },
    choices: { gap: 8 },
    choice: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, padding: 12 },
    choiceOn: { backgroundColor: colors.action, borderColor: colors.action },
    choiceText: { color: colors.text, fontSize: 15, fontWeight: '600' },
    choiceTextOn: { color: '#ffffff', fontWeight: '800' },
    input: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, color: colors.text, fontSize: 16, padding: 12 },
    hint: { color: colors.muted, fontSize: 12 },
    actions: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end' },
    cancel: { borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingHorizontal: 18, paddingVertical: 12 },
    cancelText: { color: colors.text, fontSize: 15, fontWeight: '700' },
    primary: { backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 22, paddingVertical: 12 },
    primaryText: { color: '#ffffff', fontSize: 15, fontWeight: '800' },
    error: { color: colors.danger, fontSize: 13, fontWeight: '600' },
    off: { opacity: 0.45 },
  });
