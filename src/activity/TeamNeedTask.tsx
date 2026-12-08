import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError, User } from '../api';
import { RootStack } from '../navigation';
import { ThemeColors } from '../theme';
import { Avatar, useTheme } from '../ui';
import AssignTaskSheet from './AssignTaskSheet';
import { TaskRequestItem } from './cardTypes';
import { Pill, Tone } from './PingTeamCards';
import { clock, mins } from './time';

interface TaskData {
  open: TaskRequestItem[];
  idle: { id: number; name: string; avatar_url?: string | null; asked: boolean }[];
  given: TaskRequestItem[];
  days?: { date: string; people: { id: number; name: string; avatar_url?: string | null; idle_minutes: number; asked: boolean; waited_minutes: number | null }[] }[];
}

type View4 = 'asked' | 'idle' | 'given' | 'days';

/** "30 Nov, 3:05 PM". */
const when = (iso: string | null) => (iso ? `${new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${clock(iso)}` : '—');

/** The task's own progress: given, then started, then done. */
const TASK_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: '✓ Assigned · not started', tone: 'slate' },
  in_progress: { label: '▶ In progress', tone: 'emerald' },
  paused: { label: '⏸ Paused', tone: 'amber' },
  blocked: { label: '⛔ Blocked', tone: 'rose' },
  completed: { label: '✅ Done', tone: 'emerald' },
  cancelled: { label: 'Cancelled', tone: 'slate' },
};

const dayLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);

  return new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
};

/**
 * Team activity → Need a task (HR, admins, owner): who asked for work and is waiting, who is checked in with nothing assigned, who was
 * given a task in the chosen dates (and by whom), and day by day who had no task and for how long. Assign a task, message the person,
 * or mark a request handled. It looks again every minute while it is open (who is waiting changes all day).
 */
export default function TeamNeedTask({ slug, meId, from, to, personId, refreshKey }: { slug: string; meId: number; from: string; to: string; personId: number | null; refreshKey: number }) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const navigation = useNavigation<NativeStackNavigationProp<RootStack>>();
  const [data, setData] = useState<TaskData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<View4>('asked');
  const [assign, setAssign] = useState<{ id: number; name: string } | null>(null);
  const [closing, setClosing] = useState<number | null>(null);
  const [action, setAction] = useState<string | null>(null);

  const load = useCallback(
    (quiet = false) => {
      // Changing the dates quickly: an older answer must not land over the newer one.
      let current = true;

      if (!quiet) setLoading(true);

      api<TaskData>(`/w/${slug}/task-requests?from=${from}&to=${to}`)
        .then((next) => {
          if (!current) return;

          setData(next);
          setError(null);
        })
        .catch((e) => {
          if (!current) return;

          setError((e as ApiError).message || 'Could not load Need a task. Try again.');
          setData((kept) => kept ?? { open: [], idle: [], given: [], days: [] });
        })
        .finally(() => current && setLoading(false));

      return () => {
        current = false;
      };
    },
    [slug, from, to],
  );

  useEffect(() => load(), [load, refreshKey]);
  useEffect(() => {
    const timer = setInterval(() => load(true), 60_000);

    return () => clearInterval(timer);
  }, [load]);

  const open = (data?.open ?? []).filter((ask) => personId === null || ask.user?.id === personId);
  const idle = (data?.idle ?? []).filter((person) => !person.asked && (personId === null || person.id === personId));
  const given = (data?.given ?? []).filter((ask) => personId === null || ask.user?.id === personId);
  const days = (data?.days ?? []).map((day) => ({ ...day, people: day.people.filter((person) => personId === null || person.id === personId) })).filter((day) => day.people.length > 0);
  const counts: Record<View4, number> = { asked: open.length, idle: idle.length, given: given.length, days: days.length };
  const tabs: { key: View4; icon: string; label: string }[] = [
    { key: 'asked', icon: '🙋', label: 'Asked' },
    { key: 'idle', icon: '📭', label: 'No open task' },
    { key: 'given', icon: '✅', label: 'Given' },
    { key: 'days', icon: '📅', label: 'Day by day' },
  ];

  const markHandled = async (id: number) => {
    if (closing !== null) return;

    setClosing(id);
    setAction(null);

    try {
      await api(`/w/${slug}/task-requests/${id}/close`, 'POST', {});
    } catch {
      setAction('Could not mark it handled. Try again.');
    }

    setClosing(null);
    load();
  };

  const message = async (person: { id: number; name: string; avatar_url?: string | null }) => {
    setAction(null);

    try {
      const { channel_id } = await api<{ channel_id: number }>(`/w/${slug}/dm/${person.id}`, 'POST');

      navigation.navigate('Chat', { slug, channelId: channel_id, title: person.name, channelType: 'dm', dmUser: { id: person.id, name: person.name, avatar_url: person.avatar_url } });
    } catch {
      setAction('Could not open the chat. Try again.');
    }
  };

  const row = (person: Pick<User, 'id' | 'name' | 'avatar_url'>, ask: TaskRequestItem | null) => (
    <View key={`${person.id}-${ask?.id ?? 'idle'}`} style={styles.item}>
      <View style={styles.head}>
        <Avatar size={40} user={person} />
        <View style={styles.headText}>
          <Text numberOfLines={1} style={styles.name}>
            {person.name}
          </Text>
          <Text style={styles.meta}>{ask ? `Asked ${when(ask.created_at)}` : 'Checked in · no open task'}</Text>
        </View>
      </View>
      {!!ask?.note && <Text style={styles.note}>“{ask.note}”</Text>}
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={() => setAssign({ id: person.id, name: person.name })} style={styles.primary}>
          <Text style={styles.primaryText}>+ Assign task</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => message(person)} style={styles.outline}>
          <Text style={styles.outlineText}>Message</Text>
        </Pressable>
        {ask && (
          <Pressable accessibilityRole="button" disabled={closing !== null} onPress={() => markHandled(ask.id)} style={[styles.outline, closing !== null && styles.off]}>
            <Text style={styles.outlineText}>{closing === ask.id ? 'Saving…' : 'Mark handled'}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );

  const empty = (text: string) => <Text style={styles.empty}>{text}</Text>;

  return (
    <View style={styles.wrap}>
      <View style={styles.tabs}>
        {tabs.map((tab) => (
          <Pressable key={tab.key} accessibilityRole="tab" accessibilityState={{ selected: view === tab.key }} onPress={() => setView(tab.key)} style={[styles.tab, view === tab.key && styles.tabOn]}>
            <Text style={[styles.tabText, view === tab.key && styles.tabTextOn]}>
              {tab.icon} {tab.label}
            </Text>
            <View style={[styles.count, tab.key === 'asked' && counts.asked > 0 && styles.countWaiting]}>
              <Text style={[styles.countText, tab.key === 'asked' && counts.asked > 0 && { color: '#fbbf24' }]}>{counts[tab.key]}</Text>
            </View>
          </Pressable>
        ))}
        {loading && <ActivityIndicator color={colors.accent} />}
      </View>
      <Text style={styles.hint}>
        {view === 'asked'
          ? 'Waiting until someone gives them work'
          : view === 'idle'
            ? 'Working now with nothing assigned (they haven’t asked)'
            : view === 'given'
              ? 'In the chosen dates · who got work, and who gave it'
              : 'In the chosen dates · who was working with no open task, and for how long'}
      </Text>
      {!!action && (
        <Pressable accessibilityRole="alert" onPress={() => setAction(null)}>
          <Text style={styles.actionError}>{action} ✕</Text>
        </Pressable>
      )}

      {data === null ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : view === 'asked' ? (
        open.length === 0 ? (
          empty('🎉 Nobody is waiting for a task.')
        ) : (
          open.map((ask) => ask.user && row(ask.user, ask))
        )
      ) : view === 'idle' ? (
        idle.length === 0 ? (
          empty('Everyone checked in has something to do.')
        ) : (
          idle.map((person) => row(person, null))
        )
      ) : view === 'given' ? (
        given.length === 0 ? (
          empty('Nobody was given a task on these dates.')
        ) : (
          given.map((ask) => {
            const found = ask.status === 'found';
            const state = ask.task?.status ? TASK_STATUS[ask.task.status] : null;

            return (
              <View key={ask.id} style={styles.item}>
                <View style={styles.head}>
                  {ask.user && <Avatar size={40} user={ask.user} />}
                  <View style={styles.headText}>
                    <Text numberOfLines={1} style={styles.name}>
                      {ask.user?.name}
                    </Text>
                    <View style={styles.pills}>
                      <Pill colors={colors} isDark={isDark} text={ask.asked === false ? 'Was idle' : 'Asked'} tone={ask.asked === false ? 'slate' : 'amber'} />
                      {found && <Pill colors={colors} isDark={isDark} text="🔎 Found work" tone="emerald" />}
                    </View>
                  </View>
                </View>
                <Text style={styles.what}>{found ? `📝 ${ask.found?.note || '—'}` : ask.task ? `📋 ${ask.task.title}` : 'Marked handled · no task attached'}</Text>
                <Text style={styles.meta}>
                  {found
                    ? ask.found?.from
                      ? `Work from ${ask.found.from.name}${ask.found.from.role ? ` (${ask.found.from.role})` : ''} · told by them`
                      : 'Found it themselves'
                    : `${ask.task ? 'Given by' : 'By'} ${ask.resolved_by?.name ?? '—'}${ask.resolved_by?.role ? ` (${ask.resolved_by.role})` : ''}`}{' '}
                  · {when(ask.resolved_at)}
                </Text>
                {!found && state && <Pill colors={colors} isDark={isDark} text={state.label} tone={state.tone} />}
              </View>
            );
          })
        )
      ) : days.length === 0 ? (
        empty('Nobody was without a task on these dates.')
      ) : (
        days.map((day) => (
          <View key={day.date} style={styles.item}>
            <Text style={styles.name}>{dayLabel(day.date)}</Text>
            <Text style={styles.meta}>
              {day.people.length} {day.people.length === 1 ? 'person' : 'people'} without a task
            </Text>
            <View style={styles.people}>
              {day.people.map((person) => (
                <View key={person.id} style={styles.person}>
                  <Avatar size={24} user={person} />
                  <Text numberOfLines={1} style={styles.personName}>
                    {person.id === meId ? 'You' : person.name}
                  </Text>
                  {person.idle_minutes > 0 && <Text style={styles.meta}>idle {mins(person.idle_minutes)}</Text>}
                  {person.asked && <Text style={styles.asked}>🙋 asked{person.waited_minutes !== null ? ` · waited ${mins(person.waited_minutes)}` : ''}</Text>}
                </View>
              ))}
            </View>
          </View>
        ))
      )}
      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}

      {assign && (
        <AssignTaskSheet
          onClose={() => setAssign(null)}
          onDone={(warning) => {
            setAction(warning);
            load();
          }}
          person={assign}
          slug={slug}
        />
      )}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    wrap: { gap: 10 },
    tabs: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    tab: { alignItems: 'center', borderColor: colors.line, borderRadius: 16, borderWidth: 1, flexDirection: 'row', gap: 6, paddingHorizontal: 12, paddingVertical: 7 },
    tabOn: { backgroundColor: colors.action, borderColor: colors.action },
    tabText: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
    tabTextOn: { color: '#ffffff' },
    count: { backgroundColor: colors.inputBg, borderRadius: 10, minWidth: 22, paddingHorizontal: 6, paddingVertical: 1 },
    countWaiting: { backgroundColor: 'rgba(245,158,11,0.25)' },
    countText: { color: colors.textSecondary, fontSize: 11, fontWeight: '800', textAlign: 'center' },
    hint: { color: colors.muted, fontSize: 12, lineHeight: 17 },
    actionError: { backgroundColor: 'rgba(220,38,38,0.14)', borderRadius: 10, color: colors.danger, fontSize: 13, fontWeight: '600', padding: 10 },
    loading: { paddingVertical: 28 },
    empty: { color: colors.muted, fontSize: 14, paddingVertical: 24, textAlign: 'center' },
    item: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, gap: 8, padding: 12 },
    head: { alignItems: 'center', flexDirection: 'row', gap: 10 },
    headText: { flex: 1, gap: 3, minWidth: 0 },
    name: { color: colors.text, fontSize: 15, fontWeight: '800' },
    meta: { color: colors.muted, fontSize: 12, lineHeight: 17 },
    note: { color: colors.textSecondary, fontSize: 13, fontStyle: 'italic', lineHeight: 19 },
    what: { color: colors.text, fontSize: 14, fontWeight: '600', lineHeight: 20 },
    pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    primary: { backgroundColor: colors.primary, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 9 },
    primaryText: { color: '#ffffff', fontSize: 13, fontWeight: '800' },
    outline: { borderColor: colors.line, borderRadius: 10, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 9 },
    outlineText: { color: colors.text, fontSize: 13, fontWeight: '700' },
    people: { gap: 6 },
    person: { alignItems: 'center', backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 14, borderWidth: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 8, paddingVertical: 5 },
    personName: { color: colors.text, fontSize: 13, fontWeight: '700', maxWidth: 160 },
    asked: { color: '#fbbf24', fontSize: 12, fontWeight: '700' },
    error: { color: colors.danger, fontSize: 13, fontWeight: '600' },
    off: { opacity: 0.5 },
  });
