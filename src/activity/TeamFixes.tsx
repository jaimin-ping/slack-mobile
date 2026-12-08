import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError } from '../api';
import { ThemeColors } from '../theme';
import { Avatar, useTheme } from '../ui';
import { LogChangeItem } from './cardTypes';
import { DecideButtons, Pill } from './PingTeamCards';
import { clock } from './time';

interface Fixes {
  waiting: LogChangeItem[];
  done: LogChangeItem[];
}

const ICON: Record<string, string> = { day: '💻', lunch: '🍴', tea: '☕', away: '🙋', out_for_work: '💼' };

/** "Nov 26, 3:05 PM". */
const when = (iso: string | null) => (iso ? `${new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${clock(iso)}` : '');

/**
 * Team activity → Time fixes (HR, admins, the owner): the fixes waiting for a decision (approved or rejected right here, with an
 * optional note) and the ones already decided in the chosen dates, including what HR changed directly. Your own fix is decided by
 * someone else.
 */
export default function TeamFixes({ slug, meId, from, to, personId, refreshKey, onChanged }: { slug: string; meId: number; from: string; to: string; personId: number | null; refreshKey: number; onChanged: () => void }) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [data, setData] = useState<Fixes | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<'waiting' | 'done'>('waiting');

  const load = useCallback(() => {
    // Only the newest request may fill the list (the dates changed quickly: an older answer can land last).
    let current = true;

    setLoading(true);
    api<Fixes>(`/w/${slug}/attendance/changes?from=${from}&to=${to}${personId ? `&user_id=${personId}` : ''}`)
      .then((next) => {
        if (!current) return;

        setData(next);
        setError(null);
      })
      .catch((e) => {
        if (!current) return;

        setError((e as ApiError).message || 'Could not load the time fixes. Try again.');
        setData((shown) => shown ?? { waiting: [], done: [] });
      })
      .finally(() => current && setLoading(false));

    return () => {
      current = false;
    };
  }, [slug, from, to, personId]);

  useEffect(() => load(), [load, refreshKey]);

  const list = data ? (view === 'waiting' ? data.waiting : data.done) : [];
  const tabs = [
    { key: 'waiting' as const, icon: '⏳', label: 'Waiting for approval', count: data?.waiting.length ?? 0 },
    { key: 'done' as const, icon: '📋', label: 'Decided', count: data?.done.length ?? 0 },
  ];

  return (
    <View style={styles.wrap}>
      <View style={styles.tabs}>
        {tabs.map((tab) => (
          <Pressable key={tab.key} accessibilityRole="tab" accessibilityState={{ selected: view === tab.key }} onPress={() => setView(tab.key)} style={[styles.tab, view === tab.key && styles.tabOn]}>
            <Text style={[styles.tabText, view === tab.key && styles.tabTextOn]}>
              {tab.icon} {tab.label}
            </Text>
            <View style={[styles.count, tab.key === 'waiting' && tab.count > 0 && styles.countWaiting]}>
              <Text style={[styles.countText, tab.key === 'waiting' && tab.count > 0 && { color: '#fbbf24' }]}>{tab.count}</Text>
            </View>
          </Pressable>
        ))}
        {loading && <ActivityIndicator color={colors.accent} />}
      </View>
      <Text style={styles.hint}>
        {view === 'waiting' ? 'Members asking to fix a check-in, break or check-out time, or WFO / WFH. Their time changes only when approved.' : 'Approved and rejected fixes in the chosen dates, and changes HR made directly.'}
      </Text>

      {data === null ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : list.length === 0 ? (
        <Text style={styles.empty}>{view === 'waiting' ? '🎉 Nothing waiting for approval.' : 'No time fixes in these dates.'}</Text>
      ) : (
        list.map((fix) => {
          const direct = fix.status === 'approved' && fix.by && fix.decided_by && fix.by.id === fix.decided_by.id;

          return (
            <View key={fix.id} style={styles.item}>
              <View style={styles.head}>
                {fix.user && <Avatar size={36} user={fix.user} />}
                <View style={styles.headText}>
                  <Text numberOfLines={1} style={styles.name}>
                    {fix.user?.name}
                  </Text>
                  <Text numberOfLines={1} style={styles.what}>
                    {ICON[fix.type ?? 'day'] ?? '🕘'} {fix.what}
                  </Text>
                </View>
                {fix.status !== 'pending' && <Pill colors={colors} isDark={isDark} text={direct ? `✏️ Changed by ${fix.by?.id === meId ? 'you' : fix.by?.name}` : fix.status === 'approved' ? '✅ Approved' : '❌ Rejected'} tone={fix.status === 'approved' ? 'emerald' : 'rose'} />}
              </View>
              <View style={styles.lines}>
                {fix.lines.map((line) => (
                  <Text key={line} style={styles.line}>
                    ➡️ {line}
                  </Text>
                ))}
              </View>
              {!!fix.note && <Text style={styles.note}>“{fix.note}”</Text>}
              <Text style={styles.meta}>
                {fix.status === 'pending' ? 'Asked' : direct ? 'Changed' : 'Asked'} {when(fix.created_at)}
                {fix.status !== 'pending' && !direct && fix.decided_by ? ` · ${fix.status === 'approved' ? 'approved' : 'rejected'} by ${fix.decided_by.id === meId ? 'you' : fix.decided_by.name}` : ''}
                {fix.decision_note ? ` · “${fix.decision_note}”` : ''}
              </Text>
              {fix.status === 'pending' &&
                (fix.user?.id === meId ? (
                  <Text style={styles.meta}>Your own fix: another HR or admin decides it.</Text>
                ) : (
                  <DecideButtons
                    onDecided={() => {
                      load();
                      onChanged();
                    }}
                    path={`/w/${slug}/attendance/changes/${fix.id}/decide`}
                  />
                ))}
            </View>
          );
        })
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
    wrap: { gap: 10 },
    tabs: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    tab: { alignItems: 'center', borderColor: colors.line, borderRadius: 16, borderWidth: 1, flexDirection: 'row', gap: 6, paddingHorizontal: 12, paddingVertical: 8 },
    tabOn: { backgroundColor: colors.action, borderColor: colors.action },
    tabText: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
    tabTextOn: { color: '#ffffff' },
    count: { backgroundColor: colors.inputBg, borderRadius: 10, minWidth: 22, paddingHorizontal: 6, paddingVertical: 1 },
    countWaiting: { backgroundColor: 'rgba(245,158,11,0.25)' },
    countText: { color: colors.textSecondary, fontSize: 11, fontWeight: '800', textAlign: 'center' },
    hint: { color: colors.muted, fontSize: 12, lineHeight: 17 },
    loading: { paddingVertical: 28 },
    empty: { color: colors.muted, fontSize: 14, paddingVertical: 24, textAlign: 'center' },
    item: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, gap: 8, padding: 12 },
    head: { alignItems: 'center', flexDirection: 'row', gap: 10 },
    headText: { flex: 1, minWidth: 0 },
    name: { color: colors.text, fontSize: 15, fontWeight: '800' },
    what: { color: colors.textSecondary, fontSize: 12 },
    lines: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 10, borderWidth: 1, gap: 4, padding: 10 },
    line: { color: colors.text, fontSize: 13, fontWeight: '700' },
    note: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
    meta: { color: colors.muted, fontSize: 12, lineHeight: 17 },
    error: { color: colors.danger, fontSize: 13, fontWeight: '600' },
  });
