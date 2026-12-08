import { ReactElement, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import ActivityTheme from '../activity/ActivityTheme';
import { Entry } from '../activity/attendance';
import { DayTimeline } from '../activity/DayView';
import LeaveApplySheet from '../activity/LeaveApplySheet';
import LeaveRow from '../activity/LeaveRow';
import LeaveWorkedSheet from '../activity/LeaveWorkedSheet';
import NeedTaskCard from '../activity/NeedTaskCard';
import TimeFixSheet from '../activity/TimeFixSheet';
import { CheckinAlertCard, LeaveCard, LeaveChangeCard, LogChangeCard, NoticeCard, TaskRequestCard } from '../activity/PingTeamCards';
import { AttnItem, LeaveChangeItem, LeaveItem, LogChangeItem, NoticeItem, PersonRef, TaskRequestItem } from '../activity/cardTypes';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';

/**
 * Development only: every Ping Team card, with sample data, to check how they look in each theme and for each person (it is
 * reached from Notifications in debug builds, and is not part of release builds).
 */
const ME = 1;
const ASHA: PersonRef = { id: 2, name: 'Asha Patel' };
const RAVI: PersonRef = { id: 3, name: 'Ravi Shah' };
const HR: PersonRef = { id: 4, name: 'Meera (HR)' };

const leave = (extra: Partial<LeaveItem>): LeaveItem => ({
  kind: 'request',
  id: 1,
  workspace_id: 1,
  user: ASHA,
  type: 'sick',
  type_label: 'Sick leave',
  half: null,
  from_time: null,
  to_time: null,
  availability: null,
  start_date: '2026-12-03',
  end_date: '2026-12-04',
  dates_label: 'Dec 3 – Dec 4, 2026',
  days: 2,
  reason: 'Fever and a doctor visit.',
  status: 'pending',
  decided_by: null,
  decided_at: null,
  decision_note: null,
  auto: false,
  worked_minutes: 0,
  informs: [],
  created_at: '2026-11-30T10:00:00Z',
  ...extra,
});

const change = (extra: Partial<LeaveChangeItem>): LeaveChangeItem => ({
  card: 'request',
  id: 1,
  leave_id: 1,
  kind: 'edit',
  data: { reason: 'Doctor asked me to rest one more day.' },
  summary: 'Sick leave · Dec 3 – Dec 5, 2026',
  note: null,
  status: 'pending',
  user: ASHA,
  decided_by: null,
  decided_at: null,
  decision_note: null,
  created_at: '2026-11-30T10:00:00Z',
  leave: leave({ kind: 'approved', status: 'approved' }),
  ...extra,
});

const fix = (extra: Partial<LogChangeItem>): LogChangeItem => ({
  card: 'request',
  id: 1,
  log_id: 1,
  type: 'day',
  what: 'Working day · Mon, Nov 30',
  lines: ['Check in: 11:44 AM → 10:00 AM', 'Place: WFO → WFH'],
  note: 'I forgot to check in when I reached the office.',
  status: 'pending',
  user: RAVI,
  by: RAVI,
  decided_by: null,
  decided_at: null,
  decision_note: null,
  created_at: '2026-11-30T10:00:00Z',
  ...extra,
});

const notice = (extra: Partial<NoticeItem>): NoticeItem => ({
  kind: 'team',
  id: 1,
  type: 'late',
  user: ASHA,
  date: '2026-11-30',
  date_label: 'Mon, Nov 30, 2026',
  time: '10:30',
  time_label: '10:30 AM',
  reason: 'Traffic on the highway.',
  informs: [HR, RAVI],
  actual_label: '10:55 AM',
  actual_diff_minutes: 25,
  ...extra,
});

const ask = (extra: Partial<TaskRequestItem>): TaskRequestItem => ({
  kind: 'asked',
  id: 1,
  user: RAVI,
  note: 'Finished the reports module.',
  asked: true,
  status: 'open',
  resolved_by: null,
  task: null,
  resolved_at: null,
  found: null,
  created_at: '2026-11-30T10:00:00Z',
  ...extra,
});

const at = (hours: number, minutes: number) => {
  const d = new Date();

  d.setHours(hours, minutes, 0, 0);

  return d.toISOString();
};

/** Sample entries for the time fix sheet (they do not exist on the server, so saving shows the error, nothing is changed). */
const entry = (extra: Partial<Entry>): Entry => ({ id: 999999, type: 'day', started_at: at(9, 12), ended_at: at(13, 5), planned_minutes: null, note: null, auto: false, minutes: 233, over: false, location: 'office', change: null, ...extra });
const SAMPLES: { label: string; entry: Entry; asHr: boolean; focus?: 'place' }[] = [
  { label: 'Member: working day (finished)', entry: entry({}), asHr: false },
  { label: 'Member: still checked in', entry: entry({ ended_at: null }), asHr: false },
  { label: 'Member: lunch break', entry: entry({ id: 999998, type: 'lunch', started_at: at(12, 30), ended_at: at(13, 10), location: 'home' }), asHr: false },
  { label: 'Member: change WFO / WFH', entry: entry({}), asHr: false, focus: 'place' },
  { label: 'HR: working day', entry: entry({}), asHr: true },
];

const DAY = { date: '2026-11-30', first_in: at(9, 12), last_out: null, worked_minutes: 200, break_minutes: 30, overs: 0, auto: false };
const FIX = { id: 5, log_id: 1, type: 'day', what: 'Working day', lines: ['Check in: 9:12 AM → 9:00 AM'], status: 'pending' as const, note: 'Forgot', user: { id: 1, name: 'You' }, by: { id: 1, name: 'You' }, decided_by: null, decision_note: null, created_at: at(9, 20) };

const mineLeave = (extra: Partial<LeaveItem>) => leave({ user: { id: ME, name: 'You' }, informs: [ASHA, RAVI], ...extra });
const worked = (extra: Partial<LeaveChangeItem>) => change({ id: 2, kind: 'worked', data: { date: '2026-11-27', minutes: 210 }, summary: 'Worked 3h 30m on Nov 27, 2026', user: { id: ME, name: 'You' }, note: 'Fixed the POS sync issue', ...extra });

const MISSING: AttnItem = { kind: 'missing', date: '2026-11-30', people: [{ id: ME, name: 'You' }] };

export default function CardsPreviewScreen() {
  return (
    <ActivityTheme>
      <CardsPreviewContent />
    </ActivityTheme>
  );
}

function CardsPreviewContent() {
  const [leaveSheet, setLeaveSheet] = useState<'apply' | 'edit' | 'worked' | null>(null);
  const [sample, setSample] = useState<(typeof SAMPLES)[number] | null>(null);
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const slug = 'preview';
  const group = (title: string, ...cards: ReactElement[]) => (
    <View key={title} style={styles.group}>
      <Text style={styles.title}>{title}</Text>
      {cards}
    </View>
  );

  return (
    <ScrollView contentContainerStyle={styles.body} style={styles.screen}>
      <View style={styles.group}>
        <Text style={styles.title}>Time fix sheet (sample entries, nothing is saved)</Text>
        {SAMPLES.map((item) => (
          <Pressable key={item.label} accessibilityRole="button" onPress={() => setSample(item)} style={styles.sample}>
            <Text style={styles.sampleText}>{item.label}</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.group}>
        <Text style={styles.title}>Timeline with a fix waiting</Text>
        <DayTimeline
          day={{ ...DAY, entries: [entry({ ended_at: null, change: FIX }), entry({ id: 999997, type: 'tea', started_at: at(11, 0), ended_at: at(11, 12), planned_minutes: 15, minutes: 12, location: null })] }}
          edit={{ meId: 1, onEdit: (item) => setSample({ label: '', entry: item, asHr: false }), onPlace: (item) => setSample({ label: '', entry: item, asHr: false, focus: 'place' }), onTakeBack: () => {} }}
        />
      </View>
      <View style={styles.group}>
        <Text style={styles.title}>Need a task card (sample, nothing is sent)</Text>
        <NeedTaskCard meId={1} onChanged={() => {}} preset={{ has_open_task: false, mine: null }} refreshKey={0} slug="preview" working />
        <NeedTaskCard meId={1} onChanged={() => {}} preset={{ has_open_task: false, mine: ask({ user: { id: 1, name: 'You' }, note: 'Finished the POS report', created_at: at(10, 5) }) }} refreshKey={0} slug="preview" working />
      </View>
      <View style={styles.group}>
        <Text style={styles.title}>Leave tab rows and sheets (samples, nothing is sent)</Text>
        <View style={styles.sampleBox}>
          <LeaveRow first leave={mineLeave({ status: 'pending' })} meId={ME} onChanged={() => {}} onEdit={() => setLeaveSheet('edit')} onWorked={() => setLeaveSheet('worked')} slug="preview" />
          <LeaveRow first={false} leave={mineLeave({ status: 'approved', type: 'casual', type_label: 'Casual leave', start_date: '2026-11-26', end_date: '2026-11-27', dates_label: 'Nov 26 – Nov 27, 2026', decided_by: HR, decision_note: 'Enjoy!', worked_minutes: 210, changes: [worked({ status: 'pending' }), change({ status: 'pending', user: { id: ME, name: 'You' }, summary: 'Casual leave · Nov 26 – Nov 28, 2026' })] })} meId={ME} onChanged={() => {}} onEdit={() => setLeaveSheet('edit')} onWorked={() => setLeaveSheet('worked')} slug="preview" />
          <LeaveRow first={false} leave={mineLeave({ status: 'approved', type: 'absent', type_label: 'No check-in', auto: true, dates_label: 'Nov 27, 2026', days: 1, start_date: '2026-11-27', end_date: '2026-11-27', informs: [], decided_by: HR })} meId={ME} onChanged={() => {}} onEdit={() => setLeaveSheet('edit')} onWorked={() => setLeaveSheet('worked')} slug="preview" />
        </View>
        <Pressable accessibilityRole="button" onPress={() => setLeaveSheet('apply')} style={styles.sample}>
          <Text style={styles.sampleText}>Apply for Leave sheet</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => setLeaveSheet('worked')} style={styles.sample}>
          <Text style={styles.sampleText}>I worked on this leave sheet</Text>
        </Pressable>
      </View>
      {leaveSheet === 'apply' && <LeaveApplySheet meId={ME} onClose={() => setLeaveSheet(null)} onSaved={() => {}} people={[ASHA, RAVI, HR]} slug="preview" />}
      {leaveSheet === 'edit' && <LeaveApplySheet editing={mineLeave({ status: 'approved', half: 'first', to_time: '13:00', dates_label: 'Dec 3, 2026', start_date: '2026-12-03', end_date: '2026-12-03', days: 0.5 })} meId={ME} onClose={() => setLeaveSheet(null)} onSaved={() => {}} people={[ASHA, RAVI, HR]} slug="preview" />}
      {leaveSheet === 'worked' && <LeaveWorkedSheet leave={mineLeave({ status: 'approved', start_date: '2026-11-26', end_date: '2026-11-30', dates_label: 'Nov 26 – Nov 30, 2026', changes: [worked({ status: 'pending' })] })} onClose={() => setLeaveSheet(null)} onSaved={() => {}} slug="preview" />}
      <TimeFixSheet asHr={sample?.asHr ?? false} entry={sample?.entry ?? null} focus={sample?.focus ?? null} onClose={() => setSample(null)} onSaved={() => {}} slug="preview" />
      {group(
        'Leave',
        <LeaveCard key="a" asApprover leave={leave({})} meId={ME} slug={slug} />,
        <LeaveCard key="b" leave={leave({ kind: 'approved', status: 'approved', user: { id: ME, name: 'You' }, type: 'casual', type_label: 'Casual leave', half: 'first', availability: 'Back at 1:00 PM', dates_label: 'Dec 5, 2026 (first half, back at 1:00 PM)', days: 0.5, decided_by: HR, decided_at: '2026-11-30T12:15:00Z', decision_note: 'Enjoy!' })} meId={ME} slug={slug} />,
        <LeaveCard key="c" leave={leave({ kind: 'rejected', status: 'rejected', type: 'festival', type_label: 'Festival leave', decided_by: HR, decided_at: '2026-11-30T12:15:00Z', decision_note: 'Release week' })} meId={ME} slug={slug} />,
        <LeaveCard key="d" leave={leave({ kind: 'absent', status: 'approved', type: 'absent', type_label: 'No check-in', user: { id: ME, name: 'You' }, dates_label: 'Nov 28, 2026', days: 1, reason: 'No check-in and no leave on Sat, Nov 28.', auto: true })} meId={ME} slug={slug} />,
      )}
      {group(
        'Leave change',
        <LeaveChangeCard key="a" asApprover change={change({})} meId={ME} slug={slug} />,
        <LeaveChangeCard key="b" change={change({ card: 'approved', kind: 'worked', status: 'approved', data: { date: '2026-12-03', minutes: 210 }, summary: 'Worked 3h 30m on Dec 3, 2026', user: { id: ME, name: 'You' }, decided_by: HR, decided_at: '2026-11-30T13:00:00Z' })} meId={ME} slug={slug} />,
      )}
      {group(
        'Late coming / Early going',
        <NoticeCard key="a" meId={ME} notice={notice({})} />,
        <NoticeCard key="b" meId={ME} notice={notice({ kind: 'reported', user: { id: ME, name: 'You' }, actual_diff_minutes: -12, actual_label: '10:18 AM' })} />,
        <NoticeCard key="c" meId={ME} notice={notice({ type: 'early', time: '17:00', time_label: '5:00 PM', reason: 'Bank work.', actual_label: null, actual_diff_minutes: null, date: '2099-01-01', date_label: 'Fri, Jan 1, 2099' })} />,
        <NoticeCard key="d" meId={ME} notice={{ kind: 'team', removed: true, id: 9 }} />,
      )}
      {group(
        'Need a task',
        <TaskRequestCard key="a" ask={ask({})} meId={ME} />,
        <TaskRequestCard key="b" ask={ask({ kind: 'got', user: { id: ME, name: 'You' }, status: 'done', resolved_by: { id: 4, name: 'Meera', role: 'HR' }, task: { id: 5, title: 'Fix the payroll export', status: 'pending' } })} meId={ME} />,
        <TaskRequestCard key="c" ask={ask({ status: 'found', found: { note: 'Dashboard bugs', from: { id: 2, name: 'Asha Patel', role: 'Admin' } } })} meId={ME} />,
      )}
      {group(
        'Time fix',
        <LogChangeCard key="a" asApprover change={fix({})} meId={ME} slug={slug} />,
        <LogChangeCard key="b" change={fix({ card: 'approved', status: 'approved', user: { id: ME, name: 'You' }, decided_by: HR, decided_at: '2026-11-30T14:00:00Z', decision_note: 'Fine' })} meId={ME} slug={slug} />,
        <LogChangeCard key="c" change={fix({ card: 'edited', status: 'approved', user: { id: ME, name: 'You' }, by: HR, lines: ['Check out: 6:05 PM → 6:30 PM'] })} meId={ME} slug={slug} />,
      )}
      {group(
        'Not checked in',
        <CheckinAlertCard key="a" alert={MISSING} />,
        <CheckinAlertCard key="b" alert={{ kind: 'missing_team', date: '2026-11-30', people: [ASHA, RAVI, { id: 6, name: 'Kiran Joshi' }] }} />,
      )}
    </ScrollView>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { backgroundColor: colors.dark, flex: 1 },
    body: { gap: 20, padding: 16, paddingBottom: 40 },
    group: { gap: 10 },
    title: { color: colors.muted, fontSize: 12, fontWeight: '800', textTransform: 'uppercase' },
    sampleBox: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, padding: 14 },
    sample: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 12, borderWidth: 1, padding: 14 },
    sampleText: { color: colors.text, fontSize: 15, fontWeight: '700' },
  });
