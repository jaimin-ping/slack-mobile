import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError } from '../api';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import { LeaveItem } from './cardTypes';
import { parseDay } from './DatePickerSheet';
import LeaveApplySheet from './LeaveApplySheet';
import { daysLabel } from './leaveConfig';
import LeaveRow from './LeaveRow';
import LeaveWorkedSheet from './LeaveWorkedSheet';
import { usePeople } from './people';
import { toneStyle } from './PingTeamCards';
import { isoDay } from './time';

interface LeaveList {
  can_approve: boolean;
  mine: LeaveItem[];
  team: LeaveItem[];
}

/** Leave days of a leave between two dates (Sundays are off, a half day is 0.5): one that is going on today counts in both parts. */
const daysBetween = (leave: LeaveItem, a: string, b: string) => {
  const low = leave.start_date > a ? leave.start_date : a;
  const high = leave.end_date < b ? leave.end_date : b;

  if (low > high) return 0;
  if (leave.half) return 0.5;

  let count = 0;

  for (const day = parseDay(low); isoDay(day) <= high; day.setDate(day.getDate() + 1)) {
    if (day.getDay() !== 0) count++;
  }

  return count;
};

/**
 * "Leave": ask for time off (HR or an admin approves it and the team is told in Ping Team), three counts, and your own requests with
 * Edit / Request change, "I worked on this leave" and Cancel. Decisions arrive in Ping Team, so the list loads again whenever the
 * screen is pulled to refresh.
 */
export default function LeaveTab({ slug, meId, refreshKey }: { slug: string; meId: number; refreshKey: number }) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const people = usePeople(slug);
  const [data, setData] = useState<LeaveList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [editing, setEditing] = useState<LeaveItem | null>(null);
  const [working, setWorking] = useState<LeaveItem | null>(null);
  const green = toneStyle('emerald', colors, isDark);

  const load = useCallback(() => {
    // An older answer must not land over a newer one.
    let current = true;

    api<LeaveList>(`/w/${slug}/leaves`)
      .then((next) => {
        if (!current) return;

        setData(next);
        setError(null);
      })
      .catch((e) => {
        if (!current) return;

        setError((e as ApiError).message || 'Could not load leave. Try again.');
        setData((shown) => shown ?? { can_approve: false, mine: [], team: [] });
      });

    return () => {
      current = false;
    };
  }, [slug]);

  useEffect(() => load(), [load, refreshKey]);

  const mine = data?.mine ?? [];
  const today = isoDay(new Date());
  const yesterday = isoDay(new Date(Date.now() - 86_400_000));
  const approved = mine.filter((leave) => leave.status === 'approved');
  const upcoming = approved.reduce((sum, leave) => sum + daysBetween(leave, today, '9999-12-31'), 0);
  const taken = approved.reduce((sum, leave) => sum + daysBetween(leave, `${today.slice(0, 4)}-01-01`, yesterday), 0);
  const stats: { icon: string; label: string; value: string; tone: 'amber' | 'emerald' }[] = [
    { icon: '⏳', label: 'Pending requests', value: String(mine.filter((leave) => leave.status === 'pending').length), tone: 'amber' },
    { icon: '📅', label: 'Upcoming approved', value: daysLabel(upcoming).replace('Half day', '0.5 day'), tone: 'emerald' },
    { icon: '🏖️', label: `Taken in ${today.slice(0, 4)}`, value: daysLabel(taken).replace('Half day', '0.5 day'), tone: 'emerald' },
  ];

  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <View style={styles.headRow}>
          <View style={[styles.badge, { backgroundColor: green.bg }]}>
            <Text style={styles.badgeIcon}>🌴</Text>
          </View>
          <View style={styles.headText}>
            <Text style={styles.title}>Leave</Text>
            <Text style={styles.tagline}>Ask for time off. HR or an admin approves it, and your team is told in Ping Team.</Text>
          </View>
        </View>
        <Pressable accessibilityRole="button" onPress={() => setApplying(true)} style={styles.apply}>
          <Text style={styles.applyText}>🌴 Apply for Leave</Text>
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
        <Text style={styles.listTitle}>My leave requests</Text>
        {data === null ? (
          <ActivityIndicator color={colors.accent} style={styles.loading} />
        ) : mine.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyIcon}>🌴</Text>
            <Text style={styles.emptyTitle}>No leave requests yet</Text>
            <Text style={styles.emptyText}>When you ask for leave, it shows here with how it stands.</Text>
          </View>
        ) : (
          mine.map((leave, index) => <LeaveRow key={leave.id} first={index === 0} leave={leave} meId={meId} onChanged={load} onEdit={setEditing} onWorked={setWorking} slug={slug} />)
        )}
        {error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
      </View>

      {applying && <LeaveApplySheet meId={meId} onClose={() => setApplying(false)} onSaved={load} people={people} slug={slug} />}
      {editing && <LeaveApplySheet editing={editing} meId={meId} onClose={() => setEditing(null)} onSaved={load} people={people} slug={slug} />}
      {working && <LeaveWorkedSheet leave={working} onClose={() => setWorking(null)} onSaved={load} slug={slug} />}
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
    apply: { alignItems: 'center', backgroundColor: colors.primary, borderRadius: 12, marginTop: 14, paddingVertical: 13 },
    applyText: { color: '#ffffff', fontSize: 16, fontWeight: '800' },
    stats: { flexDirection: 'row', gap: 10 },
    stat: { alignItems: 'center', backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 14, borderWidth: 1, flex: 1, gap: 2, padding: 12 },
    statIcon: { alignItems: 'center', borderRadius: 12, height: 40, justifyContent: 'center', width: 40 },
    statIconText: { fontSize: 20 },
    statValue: { color: colors.text, fontSize: 18, fontWeight: '800', marginTop: 4, textAlign: 'center' },
    statLabel: { color: colors.muted, fontSize: 11, fontWeight: '700', textAlign: 'center' },
    listTitle: { color: colors.text, fontSize: 16, fontWeight: '800', marginBottom: 4 },
    loading: { paddingVertical: 24 },
    emptyBox: { alignItems: 'center', paddingVertical: 20 },
    emptyIcon: { fontSize: 36 },
    emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '800', marginTop: 6 },
    emptyText: { color: colors.textSecondary, fontSize: 13, marginTop: 2, textAlign: 'center' },
    error: { color: colors.danger, fontSize: 13, fontWeight: '600', marginTop: 8 },
  });
