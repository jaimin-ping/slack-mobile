import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError } from '../api';
import { ThemeColors } from '../theme';
import { Avatar, useTheme } from '../ui';
import { Day, Entry } from './attendance';
import { DayBar, DayTimeline, TimelineEdit } from './DayView';
import { prettyDay, clock, hm } from './time';
import TimeFixSheet from './TimeFixSheet';
import { nowDisplay, TeamPerson } from './teamTypes';

type Where = 'all' | 'office' | 'home';

/**
 * Team activity → Time: everyone's day (or days), their state right now, where they worked, and what they did. Tapping a person
 * opens their timeline, where HR, an admin or the owner can fix a time straight away. The same numbers as the web app.
 */
export default function TeamTime({ slug, meId, from, to, personId, refreshKey, onChanged }: { slug: string; meId: number; from: string; to: string; personId: number | null; refreshKey: number; onChanged: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [people, setPeople] = useState<TeamPerson[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [where, setWhere] = useState<Where>('all');
  const [open, setOpen] = useState<number | null>(null);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [fixing, setFixing] = useState<{ entry: Entry; person: { id: number; name: string }; focus: 'place' | null } | null>(null);
  const [tick, setTick] = useState(0);
  const single = from === to;

  const load = useCallback(() => {
    // Changing the dates quickly: an older answer must not land over the newer one.
    let current = true;

    setLoading(true);
    api<{ people: TeamPerson[] }>(`/w/${slug}/attendance/team?from=${from}&to=${to}`)
      .then((data) => {
        if (!current) return;

        setPeople(data.people);
        setError(null);
      })
      .catch((e) => {
        if (!current) return;

        setError((e as ApiError).message || 'Could not load the team. Try again.');
        setPeople((shown) => shown ?? []);
      })
      .finally(() => current && setLoading(false));

    return () => {
      current = false;
    };
  }, [slug, from, to]);

  useEffect(() => load(), [load, refreshKey, tick]);
  // A different day or person: nothing stays open.
  useEffect(() => {
    setOpen(null);
    setOpenDay(null);
  }, [from, to, personId]);

  const shown = (people ?? [])
    .filter((person) => personId === null || person.id === personId)
    .filter((person) => (where === 'all' ? true : single ? (person.location ?? person.now.location ?? null) === where : ((where === 'office' ? person.office_days : person.home_days) ?? 0) > 0));

  const editFor = (person: TeamPerson): TimelineEdit => ({
    meId,
    onEdit: (entry) => setFixing({ entry, person: { id: person.id, name: person.name }, focus: null }),
    onPlace: (entry) => setFixing({ entry, person: { id: person.id, name: person.name }, focus: 'place' }),
    onTakeBack: () => {},
  });
  const dayOf = (person: TeamPerson): Day => ({ date: from, first_in: person.first_in, last_out: person.last_out, worked_minutes: person.worked_minutes, break_minutes: person.break_minutes, overs: person.overs, auto: person.auto, entries: person.entries ?? [] });
  const fixed = () => {
    setTick((n) => n + 1);
    onChanged();
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.where}>
        {(['all', 'office', 'home'] as const).map((key) => (
          <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: where === key }} onPress={() => setWhere(key)} style={[styles.whereItem, where === key && styles.whereOn]}>
            <Text style={[styles.whereText, where === key && styles.whereTextOn]}>{key === 'all' ? 'All' : key === 'office' ? '🏢 Office' : '🏠 Home'}</Text>
          </Pressable>
        ))}
        {loading && <ActivityIndicator color={colors.accent} style={styles.spinner} />}
      </View>

      {people === null ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : shown.length === 0 ? (
        <Text style={styles.empty}>{where === 'all' ? 'Nobody to show for this filter.' : `Nobody worked from ${where === 'home' ? 'home' : 'the office'} ${single ? 'on this day' : 'in these dates'}.`}</Text>
      ) : (
        shown.map((person) => {
          const display = nowDisplay(person.now);
          const worked = single ? Boolean(person.first_in) : (person.days_worked ?? 0) > 0;
          const isOpen = open === person.id;
          const place = single ? (person.location ?? null) : null;

          return (
            <View key={person.id} style={styles.person}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: isOpen }} onPress={() => setOpen(isOpen ? null : person.id)} style={styles.head}>
                <Avatar size={38} user={person} />
                <View style={styles.headText}>
                  <Text numberOfLines={1} style={styles.name}>
                    {person.id === meId ? `${person.name} (you)` : person.name}
                  </Text>
                  <Text numberOfLines={1} style={styles.state}>
                    {display.icon} {display.label}
                    {place ? (place === 'home' ? ' · 🏠 WFH' : ' · 🏢 WFO') : ''}
                    {!single && ((person.office_days ?? 0) > 0 || (person.home_days ?? 0) > 0) ? `  · 🏢 ${person.office_days ?? 0} · 🏠 ${person.home_days ?? 0}` : ''}
                  </Text>
                </View>
                <Text style={styles.chevron}>{isOpen ? '▾' : '▸'}</Text>
              </Pressable>

              <View style={styles.stats}>
                {single ? (
                  <>
                    <Stat colors={colors} label="In" value={clock(person.first_in)} />
                    <Stat colors={colors} label="Out" value={person.first_in ? (person.last_out ? clock(person.last_out) : '—') : '—'} note={person.auto ? 'auto' : undefined} />
                  </>
                ) : (
                  <>
                    <Stat colors={colors} label="Days" value={person.days_worked ? `${person.days_worked}` : '—'} />
                    <Stat colors={colors} label="Avg / day" value={person.days_worked ? hm(Math.round(person.worked_minutes / person.days_worked)) : '—'} />
                  </>
                )}
                <Stat colors={colors} label="Worked" strong value={worked ? hm(person.worked_minutes) : '—'} />
                <Stat colors={colors} danger={person.overs > 0} label="Breaks" note={person.overs > 0 ? `${person.overs} over` : undefined} value={worked ? hm(person.break_minutes) : '—'} />
              </View>

              {isOpen && (
                <View style={styles.detail}>
                  {single ? (
                    (person.entries ?? []).length === 0 ? (
                      <Text style={styles.none}>😴 {person.name} has no activity on this day.</Text>
                    ) : (
                      <>
                        <DayBar day={dayOf(person)} />
                        <View style={styles.gap} />
                        <DayTimeline day={dayOf(person)} edit={editFor(person)} />
                      </>
                    )
                  ) : (person.days ?? []).length === 0 ? (
                    <Text style={styles.none}>😴 {person.name} has no activity in these dates.</Text>
                  ) : (
                    <>
                      <View style={styles.minis}>
                        <Mini colors={colors} icon="🕘" label="Avg working hours" value={person.days_worked ? hm(Math.round(person.worked_minutes / person.days_worked)) : '—'} />
                        <Mini colors={colors} icon="⏸️" label="Away duration" value={hm(person.break_minutes)} />
                        <Mini colors={colors} icon="💼" label="Net working" value={hm(person.worked_minutes)} />
                      </View>
                      {(person.days ?? []).map((day) => {
                        const key = `${person.id}-${day.date}`;
                        const dayOpen = openDay === key;

                        return (
                          <View key={day.date} style={styles.dayRow}>
                            <Pressable accessibilityRole="button" accessibilityState={{ expanded: dayOpen }} onPress={() => setOpenDay(dayOpen ? null : key)} style={styles.dayHead}>
                              <Text style={styles.dayName}>
                                {dayOpen ? '▾' : '▸'} {prettyDay(day.date)}
                              </Text>
                              <Text style={styles.dayTimes}>
                                {clock(day.first_in)} – {day.last_out ? clock(day.last_out) : '—'}
                                {day.auto ? ' (auto)' : ''}
                              </Text>
                              <Text style={styles.dayWorked}>{hm(day.worked_minutes)}</Text>
                            </Pressable>
                            {dayOpen && (
                              <View style={styles.dayBody}>
                                <DayBar day={day} />
                                <View style={styles.gap} />
                                <DayTimeline day={day} edit={editFor(person)} />
                              </View>
                            )}
                          </View>
                        );
                      })}
                    </>
                  )}
                </View>
              )}
            </View>
          );
        })
      )}
      {error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}

      {/* HR, admins and the owner change a time straight away, for anyone. */}
      <TimeFixSheet asHr entry={fixing?.entry ?? null} focus={fixing?.focus ?? null} onClose={() => setFixing(null)} onSaved={fixed} personName={fixing && fixing.person.id !== meId ? fixing.person.name : null} slug={slug} />
    </View>
  );
}

function Stat({ label, value, note, strong, danger, colors }: { label: string; value: string; note?: string; strong?: boolean; danger?: boolean; colors: ThemeColors }) {
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={{ color: colors.muted, fontSize: 11, fontWeight: '700' }}>{label}</Text>
      <Text numberOfLines={1} style={{ color: colors.text, fontSize: 14, fontWeight: strong ? '800' : '600', marginTop: 1 }}>
        {value}
      </Text>
      {!!note && <Text style={{ color: danger ? colors.danger : colors.muted, fontSize: 11, fontWeight: '700' }}>{note}</Text>}
    </View>
  );
}

function Mini({ icon, label, value, colors }: { icon: string; label: string; value: string; colors: ThemeColors }) {
  return (
    <View style={{ alignItems: 'center', backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, flex: 1, gap: 2, padding: 10 }}>
      <Text style={{ fontSize: 16 }}>{icon}</Text>
      <Text style={{ color: colors.text, fontSize: 14, fontWeight: '800' }}>{value}</Text>
      <Text style={{ color: colors.muted, fontSize: 10, fontWeight: '700', textAlign: 'center' }}>{label}</Text>
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    wrap: { gap: 10 },
    where: { alignItems: 'center', alignSelf: 'flex-start', borderColor: colors.line, borderRadius: 12, borderWidth: 1, flexDirection: 'row', padding: 2 },
    whereItem: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 },
    whereOn: { backgroundColor: colors.action },
    whereText: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
    whereTextOn: { color: '#ffffff' },
    spinner: { marginHorizontal: 8 },
    loading: { paddingVertical: 28 },
    empty: { color: colors.muted, fontSize: 14, paddingVertical: 24, textAlign: 'center' },
    person: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, gap: 10, padding: 12 },
    head: { alignItems: 'center', flexDirection: 'row', gap: 10 },
    headText: { flex: 1, minWidth: 0 },
    name: { color: colors.text, fontSize: 15, fontWeight: '800' },
    state: { color: colors.textSecondary, fontSize: 12, marginTop: 1 },
    chevron: { color: colors.muted, fontSize: 14 },
    stats: { flexDirection: 'row', gap: 8 },
    detail: { borderTopColor: colors.line, borderTopWidth: 1, gap: 8, paddingTop: 10 },
    none: { color: colors.muted, fontSize: 14, paddingVertical: 12, textAlign: 'center' },
    gap: { height: 12 },
    minis: { flexDirection: 'row', gap: 8 },
    dayRow: { borderTopColor: colors.line, borderTopWidth: 1 },
    dayHead: { alignItems: 'center', flexDirection: 'row', gap: 8, paddingVertical: 10 },
    dayName: { color: colors.text, flex: 1.1, fontSize: 13, fontWeight: '800' },
    dayTimes: { color: colors.textSecondary, flex: 1.3, fontSize: 12 },
    dayWorked: { color: colors.text, fontSize: 13, fontWeight: '800', textAlign: 'right' },
    dayBody: { paddingBottom: 12 },
    error: { color: colors.danger, fontSize: 13, fontWeight: '600' },
  });
