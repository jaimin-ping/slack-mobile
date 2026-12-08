import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import { Dimensions, PanResponder, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import ActivityTheme from '../activity/ActivityTheme';
import { Entry, LogChange, useAttendance } from '../activity/attendance';
import { useKeyboardLift } from '../activity/keyboardLift';
import AttendanceCard from '../activity/AttendanceCard';
import NeedTaskCard from '../activity/NeedTaskCard';
import { DayBar, DayTimeline, DayTotals, TimelineEdit } from '../activity/DayView';
import TimeFixSheet, { takeBackFix } from '../activity/TimeFixSheet';
import TeamActivity from '../activity/TeamActivity';
import TimeLog from '../activity/TimeLog';
import LeaveTab from '../activity/LeaveTab';
import TimeNotice from '../activity/TimeNotice';
import { getSession } from '../api';
import { RootStack } from '../navigation';
import { ThemeColors } from '../theme';
import { useTheme } from '../ui';

/**
 * "My Activity": the same module as the web app's (attendance, time log, late coming, early going, leave, and for HR,
 * admins and the owner the team's activity). Today is done; the other tabs are filled in step by step.
 */
type TabKey = 'today' | 'history' | 'late' | 'early' | 'leave' | 'team';

const TABS: { key: TabKey; label: string; icon: string; blurb: string }[] = [
  { key: 'today', label: 'Today', icon: '🟢', blurb: '' },
  { key: 'history', label: 'Time log', icon: '🕘', blurb: 'Your last 7 or 30 days: when you worked and your breaks.' },
  { key: 'late', label: 'Late coming', icon: '⏰', blurb: 'Tell the team you will arrive late.' },
  { key: 'early', label: 'Early going', icon: '🚪', blurb: 'Tell the team you will leave early.' },
  { key: 'leave', label: 'Leave', icon: '🌴', blurb: 'Apply for leave and follow your requests.' },
  { key: 'team', label: 'Team activity', icon: '👥', blurb: 'Time, late coming, early going, leave, tasks and time fixes of the team.' },
];

export default function MyActivityScreen(props: NativeStackScreenProps<RootStack, 'MyActivity'>) {
  // Its own colours (blue to tap, red to warn), only for this screen.
  return (
    <ActivityTheme>
      <MyActivityContent {...props} />
    </ActivityTheme>
  );
}

function MyActivityContent({ route }: NativeStackScreenProps<RootStack, 'MyActivity'>) {
  const { slug } = route.params;
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [tab, setTab] = useState<TabKey>('today');
  const [refreshing, setRefreshing] = useState(false);
  // Pulling to refresh also reloads the lists of the other tabs.
  const [reloads, setReloads] = useState(0);
  const attendance = useAttendance(slug);
  const { data } = attendance;
  // The entry being fixed, and whether it came from the WFO / WFH chip.
  const [fixing, setFixing] = useState<{ entry: Entry; focus: 'place' | null } | null>(null);
  const meId = getSession()?.user.id;

  // Only HR, admins and the owner see the team's activity.
  const tabs = TABS.filter((item) => item.key !== 'team' || data?.can_see_team);
  const current = tabs.find((item) => item.key === tab) ?? tabs[0];
  const today = data?.today ?? null;

  // Swiping the screen sideways moves to the next tab (left) or the previous one (right).
  const bodyScroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const tabScroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const tabX = useRef<Record<string, number>>({});
  const moveBy = useRef((_by: number) => {});

  moveBy.current = (by: number) => {
    const index = tabs.findIndex((item) => item.key === current.key);
    const next = tabs[index + by];

    if (next) setTab(next.key);
  };

  const swipe = useRef(
    PanResponder.create({
      // Only a clearly sideways move is a swipe: scrolling up and down, and the tab bar's own sideways scroll, keep working.
      onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) > 24 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 2,
      onPanResponderRelease: (_event, gesture) => {
        if (Math.abs(gesture.dx) > 60 || Math.abs(gesture.vx) > 0.5) moveBy.current(gesture.dx < 0 ? 1 : -1);
      },
    }),
  ).current;

  // A note field inside the page (Approve / Reject with a note...) must not hide behind the keyboard: the page gets room below, and
  // scrolls so the field being typed in sits just above the keyboard.
  const lift = useKeyboardLift();
  const scrollY = useRef(0);

  useEffect(() => {
    if (!lift) return;

    const timer = setTimeout(() => {
      TextInput.State.currentlyFocusedInput()?.measureInWindow((_x, y, _width, height) => {
        // Room under the field too (the Approve / Cancel buttons sit right below it), not just the field itself.
        const over = y + height + 150 - (Dimensions.get('screen').height - lift);

        if (over > 0) bodyScroller.current?.scrollTo({ y: scrollY.current + over, animated: true });
      });
    }, 250);

    return () => clearTimeout(timer);
  }, [lift]);

  // A new tab starts at the top, and the tab bar brings the chosen tab into view.
  useEffect(() => {
    bodyScroller.current?.scrollTo({ y: 0, animated: false });
    tabScroller.current?.scrollTo({ x: Math.max(0, (tabX.current[current.key] ?? 0) - 24), animated: true });
  }, [current.key]);

  // After a fix or a take-back: Today and the Time log load again.
  const fixed = () => {
    setReloads((n) => n + 1);
    attendance.refresh();
  };

  const edit: TimelineEdit | undefined = meId
    ? {
        meId,
        onEdit: (entry) => setFixing({ entry, focus: null }),
        onPlace: (entry) => setFixing({ entry, focus: 'place' }),
        onTakeBack: async (change: LogChange) => {
          await takeBackFix(slug, change.id);
          fixed();
        },
      }
    : undefined;

  const refresh = async () => {
    setRefreshing(true);
    setReloads((n) => n + 1);
    await attendance.refresh();
    setRefreshing(false);
  };

  return (
    <View style={styles.screen}>
      <View style={styles.tabsWrap}>
        <ScrollView ref={tabScroller} contentContainerStyle={styles.tabs} horizontal showsHorizontalScrollIndicator={false}>
          {tabs.map((item) => (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: item.key === current.key }}
              onLayout={(event) => {
                tabX.current[item.key] = event.nativeEvent.layout.x;
              }}
              onPress={() => setTab(item.key)}
              style={[styles.tab, item.key === current.key && styles.tabOn]}
            >
              <Text style={[styles.tabText, item.key === current.key && styles.tabTextOn]}>{item.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      <View style={styles.swipe} {...swipe.panHandlers}>
      <ScrollView
        ref={bodyScroller}
        contentContainerStyle={[styles.body, lift ? { paddingBottom: lift + 32 } : null]}
        // One tap on Approve / Cancel / a chip presses it even while the keyboard is open (otherwise the first tap only closed the keyboard).
        keyboardShouldPersistTaps="handled"
        onScroll={(event) => {
          scrollY.current = event.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={32}
        refreshControl={<RefreshControl colors={[colors.accent]} onRefresh={refresh} refreshing={refreshing} tintColor={colors.accent} />}
      >
        {current.key === 'today' ? (
          <>
            <AttendanceCard attendance={attendance} />
            {meId ? <NeedTaskCard meId={meId} onChanged={() => attendance.refresh()} refreshKey={reloads} slug={slug} working={data?.state === 'working'} /> : null}
            <DayTotals day={today} />

            <View style={styles.card}>
              <View style={styles.cardHead}>
                <Text style={styles.cardTitle}>Today's time log</Text>
                <Text style={styles.cardDate}>{new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
              </View>

              {today && today.entries.length > 0 ? (
                <>
                  <DayBar day={today} />
                  <View style={styles.gap} />
                  <DayTimeline day={today} edit={edit} />
                </>
              ) : (
                <Text style={styles.empty}>You haven't checked in today. Use 🟢 Check in above.</Text>
              )}
            </View>
          </>
        ) : current.key === 'history' ? (
          <TimeLog edit={edit} refreshKey={reloads} slug={slug} />
        ) : (current.key === 'late' || current.key === 'early') && meId ? (
          <TimeNotice key={current.key} kind={current.key} meId={meId} refreshKey={reloads} slug={slug} />
        ) : current.key === 'team' && meId && data ? (
          <TeamActivity fixesWaiting={data.fixes_waiting} isAdmin={data.is_admin} meId={meId} onChanged={fixed} refreshKey={reloads} settings={data.settings} slug={slug} />
        ) : current.key === 'leave' && meId ? (
          <LeaveTab key={current.key} meId={meId} refreshKey={reloads} slug={slug} />
        ) : (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              {current.icon} {current.label}
            </Text>
            <Text style={styles.cardText}>{current.blurb}</Text>
            <Text style={styles.soon}>Coming next</Text>
          </View>
        )}
      </ScrollView>
      </View>

      {/* HR, admins and the owner change a time straight away (their own too); everyone else asks. */}
      <TimeFixSheet asHr={Boolean(data?.can_see_team)} entry={fixing?.entry ?? null} focus={fixing?.focus ?? null} onClose={() => setFixing(null)} onSaved={fixed} slug={slug} />
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    screen: { backgroundColor: colors.dark, flex: 1 },
    swipe: { flex: 1 },
    tabsWrap: { borderBottomColor: colors.line, borderBottomWidth: 1 },
    tabs: { gap: 6, paddingHorizontal: 12, paddingVertical: 10 },
    tab: { borderColor: colors.line, borderRadius: 18, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 7 },
    tabOn: { backgroundColor: colors.action, borderColor: colors.action },
    tabText: { color: colors.textSecondary, fontSize: 14, fontWeight: '600' },
    tabTextOn: { color: '#ffffff' },
    body: { gap: 12, padding: 16, paddingBottom: 32 },
    card: { backgroundColor: colors.cardBg, borderColor: colors.line, borderRadius: 16, borderWidth: 1, padding: 16 },
    cardHead: { alignItems: 'baseline', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginBottom: 14 },
    cardTitle: { color: colors.text, fontSize: 18, fontWeight: '800' },
    cardDate: { color: colors.muted, fontSize: 12 },
    cardText: { color: colors.textSecondary, fontSize: 14, lineHeight: 20, marginTop: 6 },
    soon: { color: colors.muted, fontSize: 12, fontWeight: '700', marginTop: 12 },
    gap: { height: 16 },
    empty: { color: colors.muted, fontSize: 14 },
  });
