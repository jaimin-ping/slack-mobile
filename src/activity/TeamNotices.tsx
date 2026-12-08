import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { api, ApiError } from '../api';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import { NoticeItem } from './cardTypes';
import { NOTICE_CONFIG, NoticeKind } from './noticeConfig';
import { toneStyle } from './PingTeamCards';
import { Row } from './TimeNotice';

/**
 * Team activity → Late coming / Early going: everyone's heads-ups in the chosen dates (and for the person picked), with what really
 * happened (checked in 25 min after, left as said...). The same list as the web app's, without the report button.
 */
export default function TeamNotices({ kind, slug, meId, from, to, personId, refreshKey }: { kind: NoticeKind; slug: string; meId: number; from: string; to: string; personId: number | null; refreshKey: number }) {
  const config = NOTICE_CONFIG[kind];
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [team, setTeam] = useState<NoticeItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const accent = toneStyle(config.tone, colors, isDark);

  const load = useCallback(() => {
    // Changing the dates quickly: an older answer must not land over the newer one.
    let current = true;

    setLoading(true);
    api<{ team: NoticeItem[] }>(`/w/${slug}/time-notices?type=${kind}&from=${from}&to=${to}${personId ? `&user_id=${personId}` : ''}`)
      .then((data) => {
        if (!current) return;

        setTeam(data.team);
        setError(null);
      })
      .catch((e) => {
        if (!current) return;

        setError((e as ApiError).message || 'Could not load this. Try again.');
        setTeam((shown) => shown ?? []);
      })
      .finally(() => current && setLoading(false));

    return () => {
      current = false;
    };
  }, [slug, kind, from, to, personId]);

  useEffect(() => load(), [load, refreshKey]);

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Text style={styles.title}>Team {config.lower}</Text>
        <View style={[styles.count, { backgroundColor: accent.bg }]}>
          <Text style={[styles.countText, { color: accent.fg }]}>{team?.length ?? 0}</Text>
        </View>
        {loading && <ActivityIndicator color={colors.accent} />}
      </View>
      {team === null ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : team.length === 0 ? (
        <Text style={styles.empty}>🎉 No {config.lower} for these dates.</Text>
      ) : (
        team.map((item, index) => <Row key={item.id} first={index === 0} item={item} kind={kind} meId={meId} onChanged={load} showPerson slug={slug} />)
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
    card: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, padding: 16 },
    head: { alignItems: 'center', flexDirection: 'row', gap: 8, marginBottom: 4 },
    title: { color: colors.text, fontSize: 16, fontWeight: '800' },
    count: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
    countText: { fontSize: 12, fontWeight: '800' },
    loading: { paddingVertical: 24 },
    empty: { color: colors.muted, fontSize: 14, paddingVertical: 20, textAlign: 'center' },
    error: { color: colors.danger, fontSize: 13, fontWeight: '600', marginTop: 8 },
  });
