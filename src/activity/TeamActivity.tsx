import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { personName } from '../api';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';
import AttendanceSettings from './AttendanceSettings';
import DateRangeSheet from './DateRangeSheet';
import { usePeople } from './people';
import PeoplePickerSheet from './PeoplePickerSheet';
import TeamFixes from './TeamFixes';
import TeamLeave from './TeamLeave';
import TeamNeedTask from './TeamNeedTask';
import TeamNotices from './TeamNotices';
import TeamTime from './TeamTime';
import { rangeLabel, todayKey } from './teamTypes';

export type TeamView = 'time' | 'late' | 'early' | 'leave' | 'needtask' | 'fixes';

const VIEWS: { key: TeamView; icon: string; label: string }[] = [
  { key: 'time', icon: '⏱️', label: 'Time' },
  { key: 'late', icon: '⏰', label: 'Late coming' },
  { key: 'early', icon: '🚪', label: 'Early going' },
  { key: 'leave', icon: '🌴', label: 'Leave' },
  { key: 'needtask', icon: '🙋', label: 'Need a task' },
  { key: 'fixes', icon: '🕘', label: 'Time fixes' },
];

/** The filter stays as it was picked while the app is open (switching tabs, leaving and coming back), like the web app's. */
const saved: { from: string; to: string; person: number | null; view: TeamView } = { from: todayKey(), to: todayKey(), person: null, view: 'time' };

/**
 * "Team activity" for HR, admins and the owner: one place for everyone's time, late coming, early going, leave, task requests and
 * time fixes. One filter (the dates and the person) holds for every view, the same as the web app.
 */
export default function TeamActivity({
  slug,
  meId,
  isAdmin,
  fixesWaiting,
  settings,
  refreshKey,
  onChanged,
}: {
  slug: string;
  meId: number;
  isAdmin: boolean;
  fixesWaiting: number;
  settings: { lunch_minutes: number; tea_minutes: number; checkin_alert_at: string };
  refreshKey: number;
  onChanged: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const people = usePeople(slug);
  const [view, setViewState] = useState<TeamView>(saved.view);
  const [from, setFrom] = useState(saved.from);
  const [to, setTo] = useState(saved.to);
  const [person, setPersonState] = useState<number | null>(saved.person);
  const [pickingPerson, setPickingPerson] = useState(false);
  const [pickingDates, setPickingDates] = useState(false);

  const setView = (next: TeamView) => {
    saved.view = next;
    setViewState(next);
  };
  const setPerson = (next: number | null) => {
    saved.person = next;
    setPersonState(next);
  };
  const chosen = people.find((member) => member.id === person);

  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <Text style={styles.title}>Team activity</Text>
        <ScrollView contentContainerStyle={styles.views} horizontal showsHorizontalScrollIndicator={false}>
          {VIEWS.map((item) => (
            <Pressable key={item.key} accessibilityRole="tab" accessibilityState={{ selected: view === item.key }} onPress={() => setView(item.key)} style={[styles.view, view === item.key && styles.viewOn]}>
              <Text style={[styles.viewText, view === item.key && styles.viewTextOn]}>
                {item.icon} {item.label}
              </Text>
              {item.key === 'fixes' && fixesWaiting > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{fixesWaiting}</Text>
                </View>
              )}
            </Pressable>
          ))}
        </ScrollView>

        {/* One filter for every view. */}
        <View style={styles.filters}>
          <Pressable accessibilityLabel={`Person: ${chosen ? personName(chosen) : 'Everyone'}`} accessibilityRole="button" onPress={() => setPickingPerson(true)} style={styles.filter}>
            <Text numberOfLines={1} style={styles.filterText}>
              👤 {chosen ? personName(chosen) : 'Everyone'}
            </Text>
          </Pressable>
          <Pressable accessibilityLabel={`Dates: ${rangeLabel(from, to)}`} accessibilityRole="button" onPress={() => setPickingDates(true)} style={styles.filter}>
            <Text numberOfLines={1} style={styles.filterText}>
              📅 {rangeLabel(from, to)}
            </Text>
          </Pressable>
        </View>
      </View>

      {view === 'time' ? (
        <TeamTime from={from} meId={meId} onChanged={onChanged} personId={person} refreshKey={refreshKey} slug={slug} to={to} />
      ) : view === 'late' || view === 'early' ? (
        <TeamNotices key={view} from={from} kind={view} meId={meId} personId={person} refreshKey={refreshKey} slug={slug} to={to} />
      ) : view === 'needtask' ? (
        <TeamNeedTask from={from} meId={meId} personId={person} refreshKey={refreshKey} slug={slug} to={to} />
      ) : view === 'leave' ? (
        <TeamLeave from={from} meId={meId} onChanged={onChanged} personId={person} refreshKey={refreshKey} slug={slug} to={to} />
      ) : view === 'fixes' ? (
        <TeamFixes from={from} meId={meId} onChanged={onChanged} personId={person} refreshKey={refreshKey} slug={slug} to={to} />
      ) : (
        <View style={styles.card}>
          <Text style={styles.soon}>Coming next</Text>
        </View>
      )}

      {isAdmin && <AttendanceSettings onSaved={onChanged} settings={settings} slug={slug} />}

      <PeoplePickerSheet
        onCancel={() => setPickingPerson(false)}
        onDone={(ids) => {
          setPerson(ids[0] ?? null);
          setPickingPerson(false);
        }}
        people={people.filter((member) => member.id > 0)}
        single
        title="Person"
        value={person === null ? [] : [person]}
        visible={pickingPerson}
      />
      <DateRangeSheet
        from={from}
        max={view === 'time' ? todayKey() : undefined}
        onCancel={() => setPickingDates(false)}
        onDone={(nextFrom, nextTo) => {
          saved.from = nextFrom;
          saved.to = nextTo;
          setFrom(nextFrom);
          setTo(nextTo);
          setPickingDates(false);
        }}
        to={to}
        visible={pickingDates}
      />
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    wrap: { gap: 12 },
    card: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, gap: 12, padding: 16 },
    title: { color: colors.text, fontSize: 18, fontWeight: '800' },
    views: { gap: 6 },
    view: { alignItems: 'center', borderColor: colors.line, borderRadius: 16, borderWidth: 1, flexDirection: 'row', gap: 6, paddingHorizontal: 12, paddingVertical: 7 },
    viewOn: { backgroundColor: colors.action, borderColor: colors.action },
    viewText: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
    viewTextOn: { color: '#ffffff' },
    badge: { backgroundColor: 'rgba(245,158,11,0.25)', borderRadius: 10, paddingHorizontal: 6, paddingVertical: 1 },
    badgeText: { color: '#fbbf24', fontSize: 11, fontWeight: '800' },
    filters: { flexDirection: 'row', gap: 8 },
    filter: { backgroundColor: colors.inputBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, flex: 1, paddingHorizontal: 12, paddingVertical: 10 },
    filterText: { color: colors.text, fontSize: 14, fontWeight: '600' },
    soon: { color: colors.muted, fontSize: 14, textAlign: 'center' },
  });
