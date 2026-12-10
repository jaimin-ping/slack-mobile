import { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { confirmAlert } from '../confirm';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import { AttendanceApi, BreakType, ENTRY_COLOR, ENTRY_ICON, Place, STATE_ICON, STATE_LABEL } from './attendance';
import BreakSheet from './BreakSheet';
import ProgressRing from './ProgressRing';
import { clock, hm } from './time';

const PLACE: Record<Place, { icon: string; short: string; long: string }> = {
  office: { icon: '🏢', short: 'WFO', long: 'Office' },
  home: { icon: '🏠', short: 'WFH', long: 'Home' },
};

/** The four breaks, in the order of the web app's tiles. */
const BREAKS: { type: BreakType; label: string; custom: boolean }[] = [
  { type: 'lunch', label: 'Lunch', custom: false },
  { type: 'tea', label: 'Tea', custom: false },
  { type: 'away', label: 'Away', custom: true },
  { type: 'out_for_work', label: 'Out for work', custom: true },
];

/**
 * Your status and what you can do about it: check in (office or home), take a break, come back, switch where you work,
 * and end the day. The same rules as the web app's check-in card (the server decides what is allowed).
 */
export default function AttendanceCard({ attendance }: { attendance: AttendanceApi }) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const { data, busy, error } = attendance;
  const [asking, setAsking] = useState<BreakType | null>(null);
  const [placeMenu, setPlaceMenu] = useState(false);

  if (!data) {
    return (
      <View style={styles.card}>
        <Text style={styles.muted}>{error ?? 'Loading…'}</Text>
      </View>
    );
  }

  const onBreak = data.state !== 'working' && data.state !== 'off';
  const checkedIn = data.state !== 'off';
  const since = data.since ? new Date(data.since).getTime() : Date.now();
  const elapsed = Math.max(0, Math.floor((Date.now() - since) / 60000));
  const planned = data.planned_minutes ?? null;
  const left = planned !== null ? planned - elapsed : null;
  const over = left !== null && left < 0;
  const worked = data.today?.worked_minutes ?? Math.max(0, Math.floor((Date.now() - new Date(data.day_started_at ?? data.since ?? Date.now()).getTime()) / 60000));
  const color = over ? colors.danger : ENTRY_COLOR[data.state === 'off' ? 'day' : data.state === 'working' ? 'day' : data.state];
  const fraction = data.state === 'off' ? 0 : onBreak ? (planned ? Math.min(1, elapsed / planned) : 0.5) : Math.min(1, worked / 480);
  const place = data.location ?? null;

  const endDay = () =>
    confirmAlert('End your day?', 'End your day and check out now?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'End day', style: 'destructive', onPress: () => attendance.checkOut() },
    ]);

  const heroTitle = data.state === 'off' ? 'Not working' : onBreak ? `On a break` : 'Working';
  const heroText =
    data.state === 'off'
      ? signedOffText(data.since)
      : onBreak
        ? planned !== null && left !== null
          ? over
            ? `${-left} min over · was due back at ${clock(since + planned * 60000)}`
            : `Back at ${clock(since + planned * 60000)} · ${left} min left`
          : `Since ${clock(since)} · ${elapsed} min`
        : `Since ${clock(data.day_started_at ?? data.since)} · ${hm(worked)} worked today`;

  return (
    <View style={styles.card}>
      {/* The status */}
      <View style={styles.hero}>
        <ProgressRing color={color} fraction={fraction} track={colors.line}>
          <Text style={styles.heroIcon}>{STATE_ICON[data.state]}</Text>
        </ProgressRing>
        <View style={styles.heroText}>
          <Text style={styles.label}>{onBreak ? 'On a break' : 'Status'}</Text>
          <Text style={[styles.heroTitle, over && { color: colors.danger }]}>
            {onBreak ? `${STATE_LABEL[data.state]}${data.note ? `: ${data.note}` : ''}` : heroTitle}
          </Text>
          <Text style={[styles.sub, over && { color: colors.danger, fontWeight: '700' }]}>{heroText}</Text>

          {data.state === 'working' && place && (
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => setPlaceMenu(true)} style={[styles.chip, place === 'home' ? styles.chipHome : styles.chipOffice]}>
              <Text style={[styles.chipText, place === 'home' ? styles.chipHomeText : styles.chipOfficeText]}>
                {PLACE[place].icon} {PLACE[place].short} ✎
              </Text>
            </Pressable>
          )}
        </View>
      </View>

      {error && (
        <Pressable accessibilityRole="alert" onPress={attendance.dismissError} style={styles.error}>
          <Text style={styles.errorText}>{error}</Text>
        </Pressable>
      )}

      {/* Not checked in: where are you working today? */}
      {!checkedIn && (
        <>
          <Text style={styles.ask}>Check in: where are you working today?</Text>
          <View style={styles.row}>
            {(['office', 'home'] as const).map((where) => (
              <Pressable key={where} accessibilityRole="button" disabled={busy} onPress={() => attendance.checkIn(where)} style={[styles.checkIn, busy && styles.off]}>
                <Text style={styles.checkInIcon}>{PLACE[where].icon}</Text>
                <Text style={styles.checkInTitle}>Work from {PLACE[where].long.toLowerCase()}</Text>
                <Text style={styles.checkInSub}>Check in · {PLACE[where].short}</Text>
              </Pressable>
            ))}
          </View>
        </>
      )}

      {/* Back from a break: where do you work from now? */}
      {onBreak && (
        <>
          <Text style={styles.ask}>↩ Back to work from</Text>
          <View style={styles.row}>
            {(['office', 'home'] as const).map((where) => (
              <Pressable
                key={where}
                accessibilityHint={place === where ? 'Same as before the break' : undefined}
                accessibilityRole="button"
                disabled={busy}
                onPress={() => attendance.back(where)}
                style={[styles.back, place === where && styles.backSame, busy && styles.off]}
              >
                <Text style={styles.backText}>
                  {PLACE[where].icon} {PLACE[where].long}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      )}

      {/* Breaks and ending the day */}
      {checkedIn && (
        <View style={styles.tiles}>
          {BREAKS.map((item) => {
            const current = data.state === item.type;

            return (
              <Pressable
                key={item.type}
                accessibilityRole="button"
                accessibilityState={{ disabled: busy || current }}
                disabled={busy || current}
                onPress={() => setAsking(item.type)}
                style={[styles.tile, (busy || current) && styles.off]}
              >
                <Text style={styles.tileIcon}>{ENTRY_ICON[item.type]}</Text>
                <Text style={styles.tileTitle}>{item.label}</Text>
                <Text style={styles.tileSub}>{current ? 'Now' : item.custom ? 'Custom' : `${minutesOf(data.settings, item.type)} min`}</Text>
              </Pressable>
            );
          })}
          <Pressable accessibilityRole="button" disabled={busy} onPress={endDay} style={[styles.tile, styles.tileEnd, busy && styles.off]}>
            <Text style={styles.tileIcon}>🚪</Text>
            <Text style={styles.tileTitle}>End day</Text>
            <Text style={styles.tileSub}>Check out</Text>
          </Pressable>
        </View>
      )}

      <BreakSheet
        busy={busy}
        defaultMinutes={asking === 'lunch' ? data.settings.lunch_minutes : asking === 'tea' ? data.settings.tea_minutes : 30}
        onCancel={() => setAsking(null)}
        onStart={async (minutes, note) => {
          if (asking && (await attendance.startBreak(asking, minutes, note))) setAsking(null);
        }}
        type={asking}
      />

      {/* WFO / WFH while working */}
      <Modal animationType="fade" onRequestClose={() => setPlaceMenu(false)} transparent visible={placeMenu}>
        <Pressable onPress={() => setPlaceMenu(false)} style={styles.menuBackdrop}>
          <View style={styles.menu}>
            <Text style={styles.menuTitle}>Working from</Text>
            {(['office', 'home'] as const).map((where) => (
              <Pressable
                key={where}
                accessibilityRole="button"
                onPress={async () => {
                  setPlaceMenu(false);
                  if (place !== where) await attendance.setPlace(where);
                }}
                style={styles.menuRow}
              >
                <Text style={styles.menuText}>
                  {PLACE[where].icon} {PLACE[where].long} ({PLACE[where].short})
                </Text>
                {place === where && <Text style={styles.menuCheck}>✓</Text>}
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

const minutesOf = (settings: { lunch_minutes: number; tea_minutes: number }, type: BreakType) => (type === 'lunch' ? settings.lunch_minutes : settings.tea_minutes);

/** "You signed off at 6:10 PM." or when it was a day ago, the same sentences as the web app. */
function signedOffText(since: string | null): string {
  if (!since) return "You haven't started your day yet.";

  const date = new Date(since);

  if (date.toDateString() === new Date().toDateString()) return `You signed off at ${clock(date)}.`;

  return `You haven't started your day yet. Last signed off ${date.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}.`;
}

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    card: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, padding: 16 },
    muted: { color: colors.muted, fontSize: 14 },
    hero: { alignItems: 'center', flexDirection: 'row', gap: 16 },
    heroIcon: { fontSize: 38 },
    heroText: { flex: 1, minWidth: 0 },
    label: { color: colors.muted, fontSize: 12, fontWeight: '700', textTransform: 'uppercase' },
    heroTitle: { color: colors.text, fontSize: 22, fontWeight: '800', marginTop: 2 },
    sub: { color: colors.textSecondary, fontSize: 14, lineHeight: 20, marginTop: 4 },
    chip: { alignSelf: 'flex-start', borderRadius: 14, marginTop: 8, paddingHorizontal: 12, paddingVertical: 5 },
    chipOffice: { backgroundColor: 'rgba(16,185,129,0.16)' },
    chipHome: { backgroundColor: 'rgba(14,165,233,0.16)' },
    chipText: { fontSize: 13, fontWeight: '800' },
    // Lighter greens and blues on the dark themes, deeper ones on the light theme, so the chip reads in both.
    chipOfficeText: { color: isDark ? '#34d399' : '#047857' },
    chipHomeText: { color: isDark ? '#38bdf8' : '#0369a1' },
    error: { backgroundColor: 'rgba(220,38,38,0.14)', borderRadius: 10, marginTop: 14, padding: 10 },
    errorText: { color: colors.danger, fontSize: 14, fontWeight: '600' },
    ask: { color: colors.text, fontSize: 15, fontWeight: '700', marginTop: 18 },
    row: { flexDirection: 'row', gap: 10, marginTop: 10 },
    checkIn: { alignItems: 'center', backgroundColor: colors.action, borderRadius: 16, flex: 1, paddingHorizontal: 8, paddingVertical: 18 },
    checkInIcon: { fontSize: 28 },
    checkInTitle: { color: '#ffffff', fontSize: 15, fontWeight: '800', marginTop: 6, textAlign: 'center' },
    checkInSub: { color: 'rgba(255,255,255,0.8)', fontSize: 12, fontWeight: '600', marginTop: 2 },
    back: { alignItems: 'center', backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 14, borderWidth: 1, flex: 1, paddingVertical: 14 },
    backSame: { borderColor: colors.action, borderWidth: 2 },
    backText: { color: colors.text, fontSize: 16, fontWeight: '800' },
    tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 18 },
    tile: { alignItems: 'center', backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 14, borderWidth: 1, paddingVertical: 14, width: '31.2%' },
    tileEnd: { borderColor: colors.danger },
    tileIcon: { fontSize: 24 },
    tileTitle: { color: colors.text, fontSize: 14, fontWeight: '800', marginTop: 4, textAlign: 'center' },
    tileSub: { color: colors.muted, fontSize: 12, fontWeight: '600', marginTop: 2 },
    off: { opacity: 0.5 },
    menuBackdrop: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.55)', flex: 1, justifyContent: 'center', padding: 24 },
    menu: { backgroundColor: colors.cardBg, borderRadius: 16, padding: 8, width: '85%' },
    menuTitle: { color: colors.muted, fontSize: 12, fontWeight: '700', padding: 10, textTransform: 'uppercase' },
    menuRow: { alignItems: 'center', borderRadius: 12, flexDirection: 'row', justifyContent: 'space-between', padding: 14 },
    menuText: { color: colors.text, fontSize: 17, fontWeight: '600' },
    menuCheck: { color: colors.accent, fontSize: 18, fontWeight: '800' },
  });
