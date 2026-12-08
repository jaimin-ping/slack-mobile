import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError } from '../api';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import { Day } from './attendance';
import { DayBar, DayTimeline, TimelineEdit } from './DayView';
import { clock, hm, isoDay, mins, prettyDay } from './time';

type Range = 'week' | 'month';

/**
 * "Time log": your last 7 or 30 days (when you worked and your breaks), with three totals and each day opening into its
 * timeline. The same numbers as the web app: the average is over the days that have activity, and "net working" leaves
 * the breaks out.
 */
export default function TimeLog({
  slug,
  refreshKey,
  edit,
}: {
  slug: string;
  /** Changes when the screen is pulled to refresh or something was fixed, so the list loads again. */
  refreshKey: number;
  /** Fixing times (the pencil and Take back are not shown while this is not given). */
  edit?: TimelineEdit;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [range, setRange] = useState<Range>('week');
  const [days, setDays] = useState<Day[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    // Dates are the phone's local dates; the server reads them in the person's own zone.
    const to = new Date();
    const from = new Date(Date.now() - (range === 'week' ? 6 : 30) * 86_400_000);
    // Switching 7 / 30 days quickly: an older answer must not land over the newer one.
    let current = true;

    setLoading(true);
    setError(null);
    api<Day[]>(`/w/${slug}/attendance/history?from=${isoDay(from)}&to=${isoDay(to)}`)
      .then((data) => current && setDays(data))
      .catch((e) => {
        if (!current) return;

        setError((e as ApiError).message || 'Could not load the time log.');
        setDays((shown) => shown ?? []);
      })
      .finally(() => current && setLoading(false));

    return () => {
      current = false;
    };
  }, [slug, range, refreshKey]);

  const worked = (days ?? []).reduce((sum, day) => sum + day.worked_minutes, 0);
  const away = (days ?? []).reduce((sum, day) => sum + day.break_minutes, 0);
  const count = days?.length ?? 0;
  const stats: { icon: string; label: string; value: string; hint: string; tint: string }[] = [
    { icon: '🕘', label: 'Avg working hours', value: hm(count ? Math.round(worked / count) : 0), hint: `per day, over ${count} ${count === 1 ? 'day' : 'days'}`, tint: 'rgba(249,115,22,0.16)' },
    { icon: '⏸️', label: 'Away duration', value: hm(away), hint: 'lunch, tea, away and out for work', tint: 'rgba(245,158,11,0.16)' },
    { icon: '💼', label: 'Net working', value: hm(worked), hint: 'time worked, breaks left out', tint: 'rgba(16,185,129,0.16)' },
  ];

  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <View style={styles.head}>
          <Text style={styles.title}>Time log</Text>
          <View accessibilityRole="radiogroup" style={styles.toggle}>
            {(['week', 'month'] as const).map((value) => (
              <Pressable key={value} accessibilityRole="radio" accessibilityState={{ selected: range === value }} onPress={() => setRange(value)} style={[styles.toggleItem, range === value && styles.toggleOn]}>
                <Text style={[styles.toggleText, range === value && styles.toggleTextOn]}>{value === 'week' ? 'Last 7 days' : 'Last 30 days'}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        {error && <Text style={styles.error}>{error}</Text>}
      </View>

      {days === null && (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.accent} />
        </View>
      )}

      {days !== null && days.length === 0 && !error && (
        <View style={styles.card}>
          <Text style={styles.empty}>No activity in this period.</Text>
        </View>
      )}

      {days !== null && days.length > 0 && (
        <View style={[styles.wrap, loading && styles.dim]}>
          {/* The three totals side by side, so they do not push the days off the screen. */}
          <View style={styles.stats}>
            {stats.map((stat) => (
              <View key={stat.label} style={styles.stat}>
                <View style={[styles.statIcon, { backgroundColor: stat.tint }]}>
                  <Text style={styles.statIconText}>{stat.icon}</Text>
                </View>
                <Text numberOfLines={2} style={styles.statLabel}>
                  {stat.label}
                </Text>
                <Text adjustsFontSizeToFit numberOfLines={1} style={styles.statValue}>
                  {stat.value}
                </Text>
                <Text numberOfLines={3} style={styles.statHint}>
                  {stat.hint}
                </Text>
              </View>
            ))}
          </View>

          {days.map((day) => {
            const shown = open === day.date;

            return (
              <View key={day.date} style={styles.day}>
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: shown }} onPress={() => setOpen(shown ? null : day.date)} style={styles.dayRow}>
                  <Text style={styles.chevron}>{shown ? '▾' : '▸'}</Text>
                  <View style={styles.dayMain}>
                    <Text style={styles.dayName}>{prettyDay(day.date)}</Text>
                    <Text style={styles.dayTimes}>
                      In {clock(day.first_in)} · Out {day.last_out ? clock(day.last_out) : '—'}
                      {day.auto ? ' (auto)' : ''}
                    </Text>
                  </View>
                  <View style={styles.dayNumbers}>
                    <Text style={styles.dayWorked}>{hm(day.worked_minutes)}</Text>
                    <Text style={[styles.dayBreaks, day.overs > 0 && { color: colors.danger }]}>
                      {mins(day.break_minutes)} breaks{day.overs > 0 ? ` · ${day.overs} over` : ''}
                    </Text>
                  </View>
                </Pressable>

                {shown && (
                  <View style={styles.dayOpen}>
                    <DayBar day={day} />
                    <View style={styles.gap} />
                    <DayTimeline day={day} edit={edit} />
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    wrap: { gap: 12 },
    dim: { opacity: 0.55 },
    card: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, padding: 16 },
    head: { gap: 12 },
    title: { color: colors.text, fontSize: 18, fontWeight: '800' },
    toggle: { alignSelf: 'flex-start', borderColor: colors.line, borderRadius: 12, borderWidth: 1, flexDirection: 'row', padding: 3 },
    toggleItem: { borderRadius: 9, paddingHorizontal: 14, paddingVertical: 7 },
    toggleOn: { backgroundColor: colors.action },
    toggleText: { color: colors.textSecondary, fontSize: 14, fontWeight: '700' },
    toggleTextOn: { color: '#ffffff' },
    error: { color: colors.danger, fontSize: 14, marginTop: 10 },
    loading: { paddingVertical: 32 },
    empty: { color: colors.muted, fontSize: 14 },
    stats: { flexDirection: 'row', gap: 8 },
    stat: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 14, borderWidth: 1, flex: 1, minWidth: 0, padding: 10 },
    statIcon: { alignItems: 'center', borderRadius: 10, height: 34, justifyContent: 'center', width: 34 },
    statIconText: { fontSize: 17 },
    statLabel: { color: colors.muted, fontSize: 11, fontWeight: '700', marginTop: 8, minHeight: 28 },
    statValue: { color: colors.text, fontSize: 19, fontWeight: '800', marginTop: 2 },
    statHint: { color: colors.muted, fontSize: 10, lineHeight: 13, marginTop: 3 },
    day: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
    dayRow: { alignItems: 'center', flexDirection: 'row', gap: 10, padding: 14 },
    chevron: { color: colors.muted, fontSize: 15, textAlign: 'center', width: 16 },
    dayMain: { flex: 1, minWidth: 0 },
    dayName: { color: colors.text, fontSize: 16, fontWeight: '800' },
    dayTimes: { color: colors.textSecondary, fontSize: 13, marginTop: 2 },
    dayNumbers: { alignItems: 'flex-end' },
    dayWorked: { color: colors.text, fontSize: 16, fontWeight: '800' },
    dayBreaks: { color: colors.muted, fontSize: 12, marginTop: 2 },
    dayOpen: { borderTopColor: colors.line, borderTopWidth: 1, padding: 14 },
    gap: { height: 14 },
  });
