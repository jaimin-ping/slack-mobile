import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError } from '../api';
import { confirmAlert } from '../confirm';
import { ThemeColors } from '../theme';
import { Avatar, useTheme } from '../ui';
import { NoticeItem } from './cardTypes';
import { usePeople } from './people';
import { NOTICE_CONFIG, NoticeKind } from './noticeConfig';
import NoticeReportSheet from './NoticeReportSheet';
import { Actual, Pill, toneStyle } from './PingTeamCards';
import { parseDay } from './DatePickerSheet';
import { isoDay } from './time';

interface NoticeList {
  can_see_team: boolean;
  mine: NoticeItem[];
  team: NoticeItem[];
}

/**
 * "Late coming" / "Early going": tell HR and your team you will arrive late (or leave early) on a day. It is a heads-up, not a
 * request: nothing to approve. The top has the report button and three counts, and under it are your own records (a heads-up for
 * today or a coming day can be removed; the people told then see it was removed).
 */
export default function TimeNotice({ kind, slug, meId, refreshKey }: { kind: NoticeKind; slug: string; meId: number; refreshKey: number }) {
  const config = NOTICE_CONFIG[kind];
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [data, setData] = useState<NoticeList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const people = usePeople(slug);
  const accent = toneStyle(config.tone, colors, isDark);

  const load = useCallback(() => {
    // Opening the other tab quickly: an older answer must not land over the newer one.
    let current = true;

    api<NoticeList>(`/w/${slug}/time-notices?type=${kind}&month=${isoDay(new Date()).slice(0, 7)}`)
      .then((next) => {
        if (!current) return;

        setData(next);
        setError(null);
      })
      .catch((e) => {
        if (!current) return;

        setError((e as ApiError).message || 'Could not load this. Try again.');
        setData((shown) => shown ?? { can_see_team: false, mine: [], team: [] });
      });

    return () => {
      current = false;
    };
  }, [slug, kind]);

  useEffect(() => load(), [load, refreshKey]);

  const today = isoDay(new Date());
  const mine = data?.mine ?? [];
  const monthCount = mine.filter((item) => item.date?.startsWith(today.slice(0, 7))).length;
  const upcoming = mine.filter((item) => (item.date ?? '') >= today).length;
  // Late coming: arriving after the time said is the case to count; early going: leaving before it.
  const offBy = mine.filter((item) => (kind === 'late' ? (item.actual_diff_minutes ?? 0) > 5 : item.actual_diff_minutes != null && item.actual_diff_minutes < -5)).length;
  const stats: { icon: string; label: string; value: number; tone: 'emerald' | 'rose' }[] = [
    { icon: '📅', label: 'This month', value: monthCount, tone: 'emerald' },
    { icon: '⏳', label: 'Coming up', value: upcoming, tone: 'emerald' },
    { icon: config.statIcon, label: config.statLabel, value: offBy, tone: 'rose' },
  ];

  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <View style={styles.headRow}>
          <View style={[styles.badge, { backgroundColor: accent.bg }]}>
            <Text style={styles.badgeIcon}>{config.icon}</Text>
          </View>
          <View style={styles.headText}>
            <Text style={styles.title}>{config.title}</Text>
            <Text style={styles.tagline}>{config.tagline}</Text>
          </View>
        </View>
        <Pressable accessibilityRole="button" onPress={() => setReporting(true)} style={[styles.report, { backgroundColor: colors.primary }]}>
          <Text style={styles.reportText}>+ Report {config.lower}</Text>
        </Pressable>
      </View>

      <View style={styles.stats}>
        {stats.map((stat) => {
          const tint = toneStyle(stat.tone, colors, isDark);

          return (
            <View key={stat.label} style={styles.stat}>
              <View style={[styles.statIcon, { backgroundColor: tint.bg }]}>
                <Text style={styles.statIconText}>{stat.icon}</Text>
              </View>
              <Text style={styles.statValue}>{stat.value}</Text>
              <Text style={styles.statLabel}>{stat.label}</Text>
            </View>
          );
        })}
      </View>

      <View style={styles.card}>
        <Text style={styles.listTitle}>My {config.lower} records</Text>
        {data === null ? (
          <ActivityIndicator color={colors.accent} style={styles.loading} />
        ) : mine.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyIcon}>{config.empty[0]}</Text>
            <Text style={styles.emptyTitle}>{config.empty[1]}</Text>
            <Text style={styles.emptyText}>{config.empty[2]}</Text>
          </View>
        ) : (
          mine.map((item, index) => <Row key={item.id} first={index === 0} item={item} kind={kind} meId={meId} onChanged={load} slug={slug} />)
        )}
        {error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
      </View>

      {reporting && <NoticeReportSheet kind={kind} meId={meId} onClose={() => setReporting(false)} onSaved={load} people={people} slug={slug} />}
    </View>
  );
}

/** One heads-up. In Team activity (showPerson) it says whose it is; only your own, for today or a coming day, can be removed. */
export function Row({ item, kind, meId, slug, first, showPerson = false, onChanged }: { item: NoticeItem; kind: NoticeKind; meId: number; slug: string; first: boolean; showPerson?: boolean; onChanged: () => void }) {
  const config = NOTICE_CONFIG[kind];
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = toneStyle(config.tone, colors, isDark);
  const day = parseDay(item.date ?? isoDay(new Date()));
  // Only your own heads-up for today or a coming day can be removed.
  const canRemove = item.user?.id === meId && (item.date ?? '') >= isoDay(new Date());

  const remove = () =>
    confirmAlert(`Remove this ${config.lower} heads-up?`, 'HR and the people you told will see it was removed.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          setError(null);

          try {
            await api(`/w/${slug}/time-notices/${item.id}`, 'DELETE');
            onChanged();
          } catch (e) {
            // e.g. the day has passed meanwhile: say so instead of doing nothing.
            const failure = e as ApiError;

            setError(Object.values(failure.errors ?? {})[0]?.[0] ?? failure.message ?? 'Could not remove. Try again.');
            setBusy(false);
          }
        },
      },
    ]);

  return (
    <View style={[styles.row, !first && styles.rowLine]}>
      <View style={[styles.dateBox, { backgroundColor: box.bg }]}>
        <Text style={[styles.dateMonth, { color: box.fg }]}>{day.toLocaleDateString([], { month: 'short' }).toUpperCase()}</Text>
        <Text style={[styles.dateDay, { color: box.fg }]}>{day.getDate()}</Text>
        <Text style={[styles.dateWeek, { color: box.fg }]}>{day.toLocaleDateString([], { weekday: 'short' })}</Text>
      </View>
      <View style={styles.rowBody}>
        {showPerson && item.user && (
          <View style={styles.who}>
            <Avatar size={22} user={item.user} />
            <Text numberOfLines={1} style={styles.whoName}>
              {item.user.id === meId ? 'You' : item.user.name}
            </Text>
          </View>
        )}
        <View style={styles.pills}>
          <Pill colors={colors} isDark={isDark} text={`🕙 ${config.timeChip} ${item.time_label}`} tone={config.tone} />
          <Actual colors={colors} isDark={isDark} notice={item} />
        </View>
        {!!item.reason && <Text style={styles.reason}>{item.reason}</Text>}
        {!!item.informs?.length && <Text style={styles.told}>👥 Told: {item.informs.map((person) => person.name).join(', ')}</Text>}
        {error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
      </View>
      {canRemove && (
        <Pressable accessibilityRole="button" disabled={busy} onPress={remove} style={[styles.remove, busy && styles.off]}>
          <Text style={styles.removeText}>{busy ? 'Removing…' : 'Remove'}</Text>
        </Pressable>
      )}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    wrap: { gap: 12 },
    card: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, padding: 16 },
    headRow: { alignItems: 'center', flexDirection: 'row', gap: 12 },
    badge: { alignItems: 'center', borderRadius: 16, height: 52, justifyContent: 'center', width: 52 },
    badgeIcon: { fontSize: 26 },
    headText: { flex: 1 },
    title: { color: colors.text, fontSize: 18, fontWeight: '800' },
    tagline: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, marginTop: 2 },
    report: { alignItems: 'center', borderRadius: 12, marginTop: 14, paddingVertical: 13 },
    reportText: { color: '#ffffff', fontSize: 16, fontWeight: '800' },
    stats: { flexDirection: 'row', gap: 10 },
    stat: { alignItems: 'center', backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 14, borderWidth: 1, flex: 1, gap: 2, padding: 12 },
    statIcon: { alignItems: 'center', borderRadius: 12, height: 40, justifyContent: 'center', width: 40 },
    statIconText: { fontSize: 20 },
    statValue: { color: colors.text, fontSize: 22, fontWeight: '800', marginTop: 4 },
    statLabel: { color: colors.muted, fontSize: 11, fontWeight: '700', textAlign: 'center' },
    listTitle: { color: colors.text, fontSize: 16, fontWeight: '800', marginBottom: 10 },
    loading: { paddingVertical: 24 },
    emptyBox: { alignItems: 'center', paddingVertical: 20 },
    emptyIcon: { fontSize: 36 },
    emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '800', marginTop: 6 },
    emptyText: { color: colors.textSecondary, fontSize: 13, marginTop: 2, textAlign: 'center' },
    row: { flexDirection: 'row', gap: 12, paddingVertical: 12 },
    rowLine: { borderTopColor: colors.line, borderTopWidth: 1 },
    dateBox: { alignItems: 'center', borderRadius: 12, justifyContent: 'center', paddingVertical: 6, width: 54 },
    dateMonth: { fontSize: 10, fontWeight: '800' },
    dateDay: { fontSize: 20, fontWeight: '800', lineHeight: 24 },
    dateWeek: { fontSize: 10, fontWeight: '700' },
    rowBody: { flex: 1, gap: 6, minWidth: 0 },
    who: { alignItems: 'center', flexDirection: 'row', gap: 8 },
    whoName: { color: colors.text, flex: 1, fontSize: 14, fontWeight: '800' },
    pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    reason: { color: colors.text, fontSize: 14, lineHeight: 20 },
    told: { color: colors.textSecondary, fontSize: 12 },
    remove: { alignSelf: 'flex-start', borderColor: colors.line, borderRadius: 10, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 },
    removeText: { color: colors.textSecondary, fontSize: 12, fontWeight: '700' },
    error: { color: colors.danger, fontSize: 12, fontWeight: '600' },
    off: { opacity: 0.5 },
  });
