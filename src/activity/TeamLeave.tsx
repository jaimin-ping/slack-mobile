import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError } from '../api';
import { ThemeColors } from '../theme';
import { Avatar, useTheme } from '../ui';
import { LeaveItem } from './cardTypes';
import { parseDay } from './DatePickerSheet';
import LeaveApplySheet from './LeaveApplySheet';
import { LEAVE_TYPES, typeOf } from './leaveConfig';
import LeaveRow from './LeaveRow';
import { usePeople } from './people';
import { isoDay } from './time';

interface LeaveList {
  can_approve: boolean;
  team: LeaveItem[];
}

const PAGE = 10;
/** Every type in the summary, "No check-in" (the app's own) included. */
const SUMMARY_TYPES = [...LEAVE_TYPES, typeOf('absent')];

const num = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

/**
 * Team activity → Leave (HR, admins, the owner): the team's requests to act on (Approve / Reject with a note, Edit, and the edits and
 * "I worked" waiting for a decision), and a summary of leave taken in the chosen dates, per person and per type (Sundays are off, a
 * half day is 0.5). Pending requests always show, whatever the dates: a waiting approval must not hide.
 */
export default function TeamLeave({ slug, meId, from, to, personId, refreshKey, onChanged }: { slug: string; meId: number; from: string; to: string; personId: number | null; refreshKey: number; onChanged: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const people = usePeople(slug);
  const [data, setData] = useState<LeaveList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<'requests' | 'summary'>('requests');
  const [filter, setFilter] = useState<'pending' | 'approved' | 'all'>('pending');
  const [typeFilter, setTypeFilter] = useState('');
  const [editing, setEditing] = useState<LeaveItem | null>(null);
  const [shown, setShown] = useState(PAGE);

  const load = useCallback(() => {
    // Changing the dates quickly: an older answer must not land over the newer one.
    let current = true;

    setLoading(true);
    api<LeaveList>(`/w/${slug}/leaves?from=${from}&to=${to}${personId ? `&user_id=${personId}` : ''}`)
      .then((next) => {
        if (!current) return;

        setData(next);
        setError(null);
      })
      .catch((e) => {
        if (!current) return;

        setError((e as ApiError).message || 'Could not load leave. Try again.');
        setData((kept) => kept ?? { can_approve: false, team: [] });
      })
      .finally(() => current && setLoading(false));

    return () => {
      current = false;
    };
  }, [slug, from, to, personId]);

  useEffect(() => load(), [load, refreshKey]);
  useEffect(() => setShown(PAGE), [from, to, personId, view]);

  const changed = () => {
    load();
    onChanged();
  };
  const team = useMemo(() => data?.team ?? [], [data]);
  const changeWaiting = (leave: LeaveItem) => (leave.changes ?? []).some((change) => change.status === 'pending');
  const waiting = team.filter((leave) => (leave.status === 'pending' || changeWaiting(leave)) && leave.user?.id !== meId).length;
  const list = team.filter(
    (leave) => (!typeFilter || leave.type === typeFilter) && (filter === 'all' ? true : filter === 'pending' ? leave.status === 'pending' || changeWaiting(leave) : leave.status === filter),
  );

  // Leave days of one leave inside the chosen dates (Sundays off, a half day is 0.5).
  const daysInRange = useCallback(
    (leave: LeaveItem) => {
      const low = leave.start_date > from ? leave.start_date : from;
      const high = leave.end_date < to ? leave.end_date : to;

      if (low > high) return 0;
      if (leave.half) return 0.5;

      let count = 0;

      for (const day = parseDay(low); isoDay(day) <= high; day.setDate(day.getDate() + 1)) {
        if (day.getDay() !== 0) count++;
      }

      return count;
    },
    [from, to],
  );

  const { byType, byPerson, total } = useMemo(() => {
    const types = new Map<string, number>();
    const persons = new Map<number, { user: NonNullable<LeaveItem['user']>; types: Record<string, number>; total: number }>();

    team
      .filter((leave) => leave.status === 'approved')
      .forEach((leave) => {
        const days = daysInRange(leave);

        if (days <= 0 || !leave.user) return;

        types.set(leave.type, (types.get(leave.type) ?? 0) + days);

        const row = persons.get(leave.user.id) ?? { user: leave.user, types: {}, total: 0 };

        row.types[leave.type] = (row.types[leave.type] ?? 0) + days;
        row.total += days;
        persons.set(leave.user.id, row);
      });

    return { byType: types, byPerson: [...persons.values()].sort((a, b) => b.total - a.total), total: [...types.values()].reduce((sum, days) => sum + days, 0) };
  }, [team, daysInRange]);

  if (data && !data.can_approve && !error) {
    return <Text style={styles.empty}>🌴 Only HR, admins and the workspace owner can see and approve the team’s leave.</Text>;
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.tabs}>
        {(
          [
            ['requests', '📋', 'Requests'],
            ['summary', '📊', 'Summary'],
          ] as const
        ).map(([key, icon, label]) => (
          <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: view === key }} onPress={() => setView(key)} style={[styles.tab, view === key && styles.tabOn]}>
            <Text style={[styles.tabText, view === key && styles.tabTextOn]}>
              {icon} {label}
            </Text>
            {key === 'requests' && waiting > 0 && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{waiting}</Text>
              </View>
            )}
          </Pressable>
        ))}
        {loading && <ActivityIndicator color={colors.accent} />}
      </View>

      {data === null ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : view === 'summary' ? (
        <>
          <Text style={styles.hint}>Approved leave in the chosen dates, in days (Sundays not counted). Most leave first.</Text>
          <View style={styles.types}>
            <Pressable accessibilityRole="button" accessibilityState={{ selected: typeFilter === '' }} onPress={() => setTypeFilter('')} style={[styles.typeCard, typeFilter === '' && styles.typeOn]}>
              <Text style={styles.typeIcon}>📊</Text>
              <Text style={styles.typeDays}>{num(total)}</Text>
              <Text style={styles.typeLabel}>All types</Text>
            </Pressable>
            {SUMMARY_TYPES.map((type) => (
              <View key={type.key} style={styles.typeCard}>
                <Text style={styles.typeIcon}>{type.icon}</Text>
                <Text style={[styles.typeDays, !byType.get(type.key) && { color: colors.muted }]}>{num(byType.get(type.key) ?? 0)}</Text>
                <Text style={styles.typeLabel}>{type.label.replace(' leave', '')}</Text>
              </View>
            ))}
          </View>

          {byPerson.length === 0 ? (
            <Text style={styles.empty}>No approved leave in these dates.</Text>
          ) : (
            <>
              {byPerson.slice(0, shown).map((row) => (
                <View key={row.user.id} style={styles.person}>
                  <View style={styles.personHead}>
                    <Avatar size={32} user={row.user} />
                    <Text numberOfLines={1} style={styles.personName}>
                      {row.user.id === meId ? `${row.user.name} (you)` : row.user.name}
                    </Text>
                    <Text style={styles.personTotal}>{num(row.total)}</Text>
                  </View>
                  <View style={styles.chips}>
                    {SUMMARY_TYPES.filter((type) => row.types[type.key]).map((type) => (
                      <View key={type.key} style={styles.chip}>
                        <Text style={styles.chipText}>
                          {type.icon} {type.label.replace(' leave', '')} · {num(row.types[type.key])}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ))}
              <Text style={styles.total}>
                Total · {byPerson.length} {byPerson.length === 1 ? 'person' : 'people'} · {num(total)} {total === 1 ? 'day' : 'days'}
              </Text>
              {byPerson.length > shown && (
                <Pressable accessibilityRole="button" onPress={() => setShown(shown + PAGE)} style={styles.more}>
                  <Text style={styles.moreText}>Show more ({byPerson.length - shown} more)</Text>
                </Pressable>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <View style={styles.filters}>
            {(['pending', 'approved', 'all'] as const).map((value) => (
              <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: filter === value }} onPress={() => setFilter(value)} style={[styles.filter, filter === value && styles.filterOn]}>
                <Text style={[styles.filterText, filter === value && styles.filterTextOn]}>{value.charAt(0).toUpperCase() + value.slice(1)}</Text>
              </Pressable>
            ))}
            <Text style={styles.count}>
              {list.length} {list.length === 1 ? 'request' : 'requests'}
            </Text>
          </View>
          <View style={styles.filters}>
            {[{ key: '', icon: '', label: 'All types' }, ...SUMMARY_TYPES].map((type) => (
              <Pressable key={type.key} accessibilityRole="button" accessibilityState={{ selected: typeFilter === type.key }} onPress={() => setTypeFilter(type.key)} style={[styles.filter, typeFilter === type.key && styles.filterOn]}>
                <Text style={[styles.filterText, typeFilter === type.key && styles.filterTextOn]}>
                  {type.icon ? `${type.icon} ` : ''}
                  {type.label.replace(' leave', '')}
                </Text>
              </Pressable>
            ))}
          </View>

          {list.length === 0 ? (
            <Text style={styles.empty}>{filter === 'pending' && !typeFilter ? '🎉 Nothing waiting for approval.' : 'No requests match.'}</Text>
          ) : (
            <>
              <View style={styles.card}>{list.slice(0, shown).map((leave, index) => <LeaveRow key={leave.id} first={index === 0} leave={leave} meId={meId} onChanged={changed} onEdit={setEditing} showPerson slug={slug} />)}</View>
              {list.length > shown && (
                <Pressable accessibilityRole="button" onPress={() => setShown(shown + PAGE)} style={styles.more}>
                  <Text style={styles.moreText}>Show more ({list.length - shown} more)</Text>
                </Pressable>
              )}
            </>
          )}
        </>
      )}
      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}

      {/* HR, an admin or the owner editing someone else's leave: saved straight away. */}
      {editing && <LeaveApplySheet asHr={editing.user?.id !== meId} editing={editing} meId={meId} onClose={() => setEditing(null)} onSaved={changed} people={people} slug={slug} />}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    wrap: { gap: 10 },
    tabs: { alignItems: 'center', flexDirection: 'row', gap: 8 },
    tab: { alignItems: 'center', borderColor: colors.line, borderRadius: 16, borderWidth: 1, flexDirection: 'row', gap: 6, paddingHorizontal: 14, paddingVertical: 8 },
    tabOn: { backgroundColor: colors.action, borderColor: colors.action },
    tabText: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
    tabTextOn: { color: '#ffffff' },
    badge: { backgroundColor: 'rgba(245,158,11,0.25)', borderRadius: 10, paddingHorizontal: 6, paddingVertical: 1 },
    badgeText: { color: '#fbbf24', fontSize: 11, fontWeight: '800' },
    loading: { paddingVertical: 28 },
    hint: { color: colors.muted, fontSize: 12, lineHeight: 17 },
    empty: { color: colors.muted, fontSize: 14, lineHeight: 20, paddingVertical: 24, textAlign: 'center' },
    filters: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    filter: { borderColor: colors.line, borderRadius: 14, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 6 },
    filterOn: { backgroundColor: colors.inputBg, borderColor: colors.action },
    filterText: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
    filterTextOn: { color: colors.text },
    count: { color: colors.muted, fontSize: 12, marginLeft: 'auto' },
    card: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, paddingHorizontal: 12 },
    types: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    typeCard: { alignItems: 'center', backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 14, borderWidth: 1, gap: 2, minWidth: '30%', flexGrow: 1, paddingVertical: 10 },
    typeOn: { borderColor: colors.action },
    typeIcon: { fontSize: 20 },
    typeDays: { color: colors.text, fontSize: 18, fontWeight: '800' },
    typeLabel: { color: colors.muted, fontSize: 11, fontWeight: '700' },
    person: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 14, borderWidth: 1, gap: 8, padding: 12 },
    personHead: { alignItems: 'center', flexDirection: 'row', gap: 10 },
    personName: { color: colors.text, flex: 1, fontSize: 15, fontWeight: '800' },
    personTotal: { color: colors.text, fontSize: 18, fontWeight: '800' },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    chip: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4 },
    chipText: { color: colors.textSecondary, fontSize: 12, fontWeight: '700' },
    total: { color: colors.text, fontSize: 13, fontWeight: '800', textAlign: 'center' },
    more: { alignItems: 'center', borderColor: colors.line, borderRadius: 12, borderWidth: 1, paddingVertical: 11 },
    moreText: { color: colors.accent, fontSize: 14, fontWeight: '700' },
    error: { color: colors.danger, fontSize: 13, fontWeight: '600' },
  });
