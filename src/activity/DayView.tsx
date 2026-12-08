import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import { Day, ENTRY_COLOR, ENTRY_ICON, ENTRY_LABEL, Entry, LogChange } from './attendance';
import { clock, hm, mins } from './time';

/** The four cards of a day: checked in, checked out, worked and breaks (the web app's "Today" cards). */
export function DayTotals({ day }: { day: Day | null }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const breaks = day ? day.entries.filter((entry) => entry.type !== 'day').length : 0;
  const stillWorking = Boolean(day && !day.last_out);
  const cards: { icon: string; label: string; value: string; tint: string; sub?: string }[] = [
    { icon: '🕘', label: 'Checked in', value: clock(day?.first_in), tint: 'rgba(20,184,166,0.16)' },
    { icon: '🚪', label: 'Checked out', value: day?.last_out ? clock(day.last_out) : day ? 'Still working' : '—', tint: 'rgba(148,163,184,0.16)' },
    { icon: '⏱', label: 'Worked', value: day ? hm(day.worked_minutes) : '0h 00m', tint: 'rgba(20,184,166,0.16)' },
    {
      icon: '☕',
      label: 'Breaks',
      // "None" only when there was no break at all (a break of a few seconds still counts: "<1 min").
      value: day ? (breaks > 0 ? mins(day.break_minutes) : 'None') : '—',
      tint: 'rgba(148,163,184,0.16)',
      sub: day ? `${breaks} ${breaks === 1 ? 'break' : 'breaks'}${day.overs > 0 ? ` · ${day.overs} over` : ''}` : undefined,
    },
  ];

  return (
    <View style={styles.grid}>
      {cards.map((card) => (
        <View key={card.label} style={styles.stat}>
          <View style={[styles.statIcon, { backgroundColor: card.tint }]}>
            <Text style={styles.statIconText}>{card.icon}</Text>
          </View>
          <View style={styles.statText}>
            <Text style={styles.statLabel}>{card.label}</Text>
            <Text numberOfLines={1} style={[styles.statValue, card.value === 'Still working' && stillWorking && { color: colors.online }]}>
              {card.value}
            </Text>
            {card.sub && <Text style={[styles.statSub, day && day.overs > 0 && { color: colors.danger }]}>{card.sub}</Text>}
          </View>
        </View>
      ))}
    </View>
  );
}

/**
 * The day as a bar: working time in green and each break in its own colour, side by side, with the start and end time under
 * it and a marker while the day is still running (a break that ran over its plan is red).
 */
export function DayBar({ day }: { day: Day }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const days = day.entries.filter((entry) => entry.type === 'day');

  if (days.length === 0) return null;

  const at = (iso: string | null) => (iso ? new Date(iso).getTime() : Date.now());
  const start = Math.min(...days.map((entry) => at(entry.started_at)));
  const end = Math.max(...days.map((entry) => at(entry.ended_at)));
  const live = days.some((entry) => !entry.ended_at);
  const span = Math.max(end - start, 60_000);

  // Each working stretch is split around the breaks inside it, so the blocks never overlap.
  type Block = { type: Entry['type']; from: number; to: number; over: boolean };
  const breaks = day.entries.filter((entry) => entry.type !== 'day').map((entry): Block => ({ type: entry.type, from: at(entry.started_at), to: at(entry.ended_at), over: entry.over }));
  const blocks: Block[] = [];

  for (const stretch of days) {
    let cursor = at(stretch.started_at);
    const stop = at(stretch.ended_at);

    for (const pause of breaks.filter((item) => item.from >= cursor && item.from < stop).sort((a, b) => a.from - b.from)) {
      if (pause.from > cursor) blocks.push({ type: 'day', from: cursor, to: pause.from, over: false });
      blocks.push({ ...pause, to: Math.min(pause.to, stop) });
      cursor = Math.max(cursor, Math.min(pause.to, stop));
    }

    if (stop > cursor) blocks.push({ type: 'day', from: cursor, to: stop, over: false });
  }

  const present = (['day', 'lunch', 'tea', 'away', 'out_for_work'] as const).filter((type) => day.entries.some((entry) => entry.type === type));

  return (
    <View>
      <View style={styles.bar}>
        {blocks.map((block, index) => (
          <View
            key={index}
            style={[
              styles.block,
              {
                backgroundColor: block.over ? colors.danger : ENTRY_COLOR[block.type],
                left: `${((block.from - start) / span) * 100}%`,
                width: `${Math.max(0.8, ((block.to - block.from) / span) * 100)}%`,
              },
            ]}
          />
        ))}
        {live && <View style={[styles.now, { backgroundColor: colors.online }]} />}
      </View>
      <View style={styles.barEnds}>
        <Text style={styles.barEnd}>{clock(start)}</Text>
        <Text style={[styles.barEnd, styles.barEndRight]}>{live ? 'Now' : clock(end)}</Text>
      </View>
      <View style={styles.legend}>
        {present.map((type) => (
          <View key={type} style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: ENTRY_COLOR[type] }]} />
            <Text style={styles.legendText}>{ENTRY_LABEL[type]}</Text>
          </View>
        ))}
        {day.entries.some((entry) => entry.over) && (
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: colors.danger }]} />
            <Text style={styles.legendText}>Over time</Text>
          </View>
        )}
      </View>
    </View>
  );
}

type Row = { key: string; at: string; entry: Entry; kind: 'in' | 'out' | 'break' };

/** Fixing times on a timeline: the pencil, the WFO / WFH chip and Take back (left out, the timeline only shows). */
export interface TimelineEdit {
  meId: number;
  onEdit: (entry: Entry) => void;
  /** The WFO / WFH chip was tapped: the place is what they want to change. */
  onPlace: (entry: Entry) => void;
  onTakeBack: (change: LogChange) => void;
}

/** "Checked in", the breaks and "Checked out" of one day, in time order. */
export function DayTimeline({ day, edit }: { day: Day; edit?: TimelineEdit }) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const rows: Row[] = [];

  // A working day shows as two moments; breaks sit between them.
  for (const entry of day.entries) {
    if (entry.type === 'day') {
      rows.push({ key: `${entry.id}-in`, at: entry.started_at, entry, kind: 'in' });
      if (entry.ended_at) rows.push({ key: `${entry.id}-out`, at: entry.ended_at, entry, kind: 'out' });
    } else {
      rows.push({ key: String(entry.id), at: entry.started_at, entry, kind: 'break' });
    }
  }

  rows.sort((a, b) => a.at.localeCompare(b.at) || (a.kind === 'out' ? 1 : -1));

  return (
    <View>
      {rows.map(({ key, entry, kind }, index) => {
        const live = !entry.ended_at;
        const tint = kind === 'out' ? '#94a3b8' : ENTRY_COLOR[entry.type];
        const where = entry.location === 'home' ? '🏠 WFH' : entry.location === 'office' ? '🏢 WFO' : null;
        const pending = entry.change?.status === 'pending';
        // Your own fix that is waiting cannot be fixed again until it is taken back (or decided).
        const waitingOnMe = pending && entry.change?.by?.id === edit?.meId;

        return (
          <View key={key} style={styles.row}>
            <View style={styles.rail}>
              <View style={[styles.dot, { backgroundColor: `${tint}33` }]}>
                <Text style={styles.dotIcon}>{kind === 'out' ? '🚪' : ENTRY_ICON[entry.type]}</Text>
                {live && kind !== 'out' && <View style={[styles.livePulse, { backgroundColor: colors.online }]} />}
              </View>
              {index < rows.length - 1 && <View style={styles.line} />}
            </View>

            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>
                {kind === 'in' ? 'Checked in' : kind === 'out' ? 'Checked out' : ENTRY_LABEL[entry.type]}
                {entry.note ? <Text style={styles.rowNote}> · {entry.note}</Text> : null}
              </Text>
              <Text style={styles.rowTime}>
                {kind === 'in'
                  ? `${clock(entry.started_at)}${live ? ' · still checked in' : ''}`
                  : kind === 'out'
                    ? clock(entry.ended_at)
                    : `${clock(entry.started_at)} – ${live ? 'now' : clock(entry.ended_at)}${entry.planned_minutes !== null ? ` · planned ${mins(entry.planned_minutes)}` : ''}`}
              </Text>

              <View style={styles.chips}>
                {kind === 'in' && where && <Chip colors={colors} onPress={edit && !waitingOnMe ? () => edit.onPlace(entry) : undefined} text={where} />}
                {kind === 'break' && entry.ended_at && where && <Chip colors={colors} onPress={edit && !waitingOnMe ? () => edit.onPlace(entry) : undefined} text={`then ${where}`} />}
                {kind === 'out' && entry.auto && <Chip colors={colors} text="ended automatically" />}
                {kind === 'break' && (
                  <Chip
                    colors={colors}
                    danger={entry.over}
                    text={`${mins(entry.minutes)}${entry.over ? ` · +${entry.minutes - (entry.planned_minutes ?? 0)} over` : ''}`}
                  />
                )}
                {kind !== 'break' && (kind === 'out' || live) && <Chip colors={colors} text={`${hm(entry.minutes)} on the clock`} />}
              </View>
              {entry.change && kind !== 'out' && entry.change.status !== 'cancelled' && <FixNote change={entry.change} colors={colors} isDark={isDark} meId={edit?.meId} onTakeBack={edit?.onTakeBack} />}
            </View>

            {edit && (
              <Text
                accessibilityLabel={kind === 'in' ? 'Edit check in' : kind === 'out' ? 'Edit check out' : `Edit ${ENTRY_LABEL[entry.type].toLowerCase()}`}
                accessibilityRole="button"
                accessibilityState={{ disabled: waitingOnMe }}
                onPress={waitingOnMe ? undefined : () => edit.onEdit(entry)}
                style={[styles.edit, waitingOnMe && styles.editOff]}
              >
                ✎
              </Text>
            )}
          </View>
        );
      })}
    </View>
  );
}

function Chip({ text, danger, colors, onPress }: { text: string; danger?: boolean; colors: ThemeColors; onPress?: () => void }) {
  const body = (
    <View style={{ backgroundColor: danger ? 'rgba(220,38,38,0.16)' : colors.inputBg, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 }}>
      <Text style={{ color: danger ? colors.danger : colors.textSecondary, fontSize: 12, fontWeight: '700' }}>{text}</Text>
    </View>
  );

  // Tapping it changes the place (WFO / WFH).
  return onPress ? (
    <Pressable accessibilityHint="Change WFO or WFH" accessibilityRole="button" onPress={onPress}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

/** Under an entry: a fix waiting for HR (with Take back), or how the last one ended. */
function FixNote({ change, colors, isDark, meId, onTakeBack }: { change: LogChange; colors: ThemeColors; isDark: boolean; meId?: number; onTakeBack?: (change: LogChange) => void }) {
  const byHr = change.status === 'approved' && change.by && change.decided_by && change.by.id === change.decided_by.id;
  const tone = change.status === 'pending' ? 'amber' : change.status === 'approved' ? 'emerald' : 'rose';
  const bg = { amber: 'rgba(245,158,11,0.18)', emerald: 'rgba(16,185,129,0.18)', rose: 'rgba(244,63,94,0.16)' }[tone];
  const fg = { amber: isDark ? '#fbbf24' : '#92400e', emerald: isDark ? '#34d399' : '#065f46', rose: isDark ? '#fb7185' : '#9f1239' }[tone];
  const label =
    change.status === 'pending' ? '⏳ Fix waiting for HR' : change.status === 'approved' ? (byHr ? `✏️ Changed by ${change.by?.id === meId ? 'you' : change.by?.name}` : '✅ Fix approved') : '❌ Fix not approved';

  return (
    <View style={{ gap: 4, marginTop: 6 }}>
      <View style={{ alignSelf: 'flex-start', backgroundColor: bg, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 }}>
        <Text style={{ color: fg, fontSize: 12, fontWeight: '700' }}>{label}</Text>
      </View>
      <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>{change.lines.join(' · ')}</Text>
      {change.status === 'pending' && change.by?.id === meId && onTakeBack && (
        <Text accessibilityRole="button" onPress={() => onTakeBack(change)} style={{ color: colors.accent, fontSize: 13, fontWeight: '700', paddingVertical: 4 }}>
          Take back
        </Text>
      )}
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    stat: { alignItems: 'center', backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 14, borderWidth: 1, flexDirection: 'row', gap: 10, padding: 12, width: '48.4%' },
    statIcon: { alignItems: 'center', borderRadius: 12, height: 42, justifyContent: 'center', width: 42 },
    statIconText: { fontSize: 20 },
    statText: { flex: 1, minWidth: 0 },
    statLabel: { color: colors.muted, fontSize: 12, fontWeight: '700' },
    statValue: { color: colors.text, fontSize: 17, fontWeight: '800', marginTop: 1 },
    statSub: { color: colors.muted, fontSize: 11, marginTop: 1 },
    bar: { backgroundColor: colors.inputBg, borderRadius: 12, height: 38, overflow: 'hidden' },
    block: { borderRadius: 8, bottom: 4, position: 'absolute', top: 4 },
    now: { bottom: 0, position: 'absolute', right: 0, top: 0, width: 3 },
    barEnds: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
    barEnd: { color: colors.muted, fontSize: 12 },
    barEndRight: { color: colors.online, fontWeight: '700' },
    legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 8 },
    legendItem: { alignItems: 'center', flexDirection: 'row', gap: 6 },
    legendDot: { borderRadius: 3, height: 10, width: 10 },
    legendText: { color: colors.textSecondary, fontSize: 12 },
    row: { flexDirection: 'row', gap: 10 },
    rail: { alignItems: 'center', width: 38 },
    dot: { alignItems: 'center', borderRadius: 19, height: 38, justifyContent: 'center', width: 38 },
    dotIcon: { fontSize: 17 },
    livePulse: { borderColor: colors.cardBg, borderRadius: 6, borderWidth: 2, height: 12, position: 'absolute', right: -1, top: -1, width: 12 },
    line: { backgroundColor: colors.line, flex: 1, marginVertical: 2, width: 1 },
    rowBody: { flex: 1, minWidth: 0, paddingBottom: 14 },
    rowTitle: { color: colors.text, fontSize: 15, fontWeight: '800' },
    rowNote: { color: colors.textSecondary, fontWeight: '400' },
    rowTime: { color: colors.muted, fontSize: 13, marginTop: 2 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
    edit: { color: colors.textSecondary, fontSize: 20, padding: 8 },
    editOff: { opacity: 0.3 },
  });
