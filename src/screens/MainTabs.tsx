import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import Ionicons, { IoniconsIconName } from '../Ionicons';
import { useEffect, useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { saveLastWorkspace } from '../api';
import { RootStack } from '../navigation';
import { useTheme } from '../ui';
import { ThemeColors } from '../theme';
import HomeTab from './HomeTab';
import DMsTab from './DMsTab';
import ActivityTab from './ActivityTab';
import SearchTab from './SearchTab';
import MoreTab from './MoreTab';

export type MainTabsParamList = {
  HomeTab: undefined;
  DMsTab: undefined;
  ActivityTab: undefined;
  SearchTab: undefined;
  MoreTab: undefined;
};

const Tab = createBottomTabNavigator<MainTabsParamList>();

const TAB_NAMES: (keyof MainTabsParamList)[] = ['HomeTab', 'DMsTab', 'ActivityTab', 'SearchTab', 'MoreTab'];

const SWIPE_DISTANCE_THRESHOLD = 60;

/** Chat fills the tab icon in when it is the active tab, and outlines it when it is not. */
const TAB_ICONS: Record<string, { active: IoniconsIconName; inactive: IoniconsIconName }> = {
  Home: { active: 'home', inactive: 'home-outline' },
  DMs: { active: 'chatbubble', inactive: 'chatbubble-outline' },
  Activity: { active: 'notifications', inactive: 'notifications-outline' },
  Search: { active: 'search', inactive: 'search-outline' },
  More: { active: 'menu', inactive: 'menu-outline' },
};

const TabIcon = ({ name, focused, color }: { name: string; focused: boolean; color: string }) => {
  const icon = TAB_ICONS[name] ?? TAB_ICONS.Home;

  return <Ionicons name={focused ? icon.active : icon.inactive} size={24} color={color} />;
};

export default function MainTabs({ route }: NativeStackScreenProps<RootStack, 'Home'>) {
  const { slug } = route.params;
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  // The tab bar keeps its old size on gesture phones, and grows to clear the system buttons on three-button ones.
  const inset = useSafeAreaInsets().bottom;
  const bottomPad = Math.max(inset, 20);
  // A little more room above the system buttons, so the icon and its label are not cut off by them.
  const extra = inset > 20 ? 8 : 0;

  // Save last workspace when entering
  useEffect(() => {
    saveLastWorkspace(slug);
  }, [slug]);

  // Lets a horizontal swipe anywhere on a tab's content switch to the next/previous tab, like
  // flipping between adjacent pages -- tracked via refs so the gesture handlers below (created once)
  // always read the latest active tab without needing to be recreated every render.
  const activeTabRef = useRef<keyof MainTabsParamList>('HomeTab');
  const tabNavigationRef = useRef<{ navigate: (name: keyof MainTabsParamList) => void } | null>(null);

  const panResponder = useRef(
    PanResponder.create({
      // Only a clearly sideways move is a swipe: scrolling up and down, and any horizontal
      // scroller inside the tab (e.g. a card row), keep working -- same rule as My Activity's.
      onMoveShouldSetPanResponder: (_evt, gestureState) =>
        Math.abs(gestureState.dx) > 24 && Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 2,
      onPanResponderRelease: (_evt, gestureState) => {
        if (Math.abs(gestureState.dx) <= SWIPE_DISTANCE_THRESHOLD && Math.abs(gestureState.vx) <= 0.5) return;

        const currentIndex = TAB_NAMES.indexOf(activeTabRef.current);
        const nextIndex = currentIndex + (gestureState.dx < 0 ? 1 : -1);
        const nextTab = TAB_NAMES[nextIndex];

        if (nextTab) tabNavigationRef.current?.navigate(nextTab);
      },
    }),
  ).current;

  return (
    <View style={styles.flexFill} {...panResponder.panHandlers}>
      <Tab.Navigator
        screenListeners={({ route }) => ({
          focus: () => {
            activeTabRef.current = route.name as keyof MainTabsParamList;
          },
        })}
        screenOptions={({ navigation, route }) => {
          tabNavigationRef.current = navigation;
          return {
            headerShown: false,
            tabBarStyle: [styles.tabBar, { height: 52 + extra + bottomPad, paddingBottom: bottomPad }],
            tabBarActiveTintColor: colors.text,
            tabBarInactiveTintColor: colors.muted,
            tabBarLabelStyle: styles.tabLabel,
            tabBarIcon: ({ focused, color }) => (
              <TabIcon name={route.name.replace('Tab', '')} focused={focused} color={color} />
            ),
          };
        }}
      >
        <Tab.Screen
          name="HomeTab"
          options={{ tabBarLabel: 'Home' }}
        >
          {(props) => <HomeTab {...props} slug={slug} />}
        </Tab.Screen>
        <Tab.Screen
          name="DMsTab"
          options={{ tabBarLabel: 'DMs' }}
        >
          {(props) => <DMsTab {...props} slug={slug} />}
        </Tab.Screen>
        <Tab.Screen
          name="ActivityTab"
          options={{ tabBarLabel: 'Activity' }}
        >
          {(props) => <ActivityTab {...props} slug={slug} />}
        </Tab.Screen>
        <Tab.Screen
          name="SearchTab"
          options={{ tabBarLabel: 'Search' }}
        >
          {(props) => <SearchTab {...props} slug={slug} />}
        </Tab.Screen>
        <Tab.Screen
          name="MoreTab"
          options={{ tabBarLabel: 'More' }}
        >
          {(props) => <MoreTab {...props} slug={slug} />}
        </Tab.Screen>
      </Tab.Navigator>
    </View>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    flexFill: { flex: 1 },
    tabBar: {
      backgroundColor: colors.dark,
      borderTopColor: colors.line,
      borderTopWidth: 1,
      paddingTop: 8,
      paddingBottom: 20,
      height: 72,
    },
    tabLabel: {
      fontSize: 11,
      fontWeight: '600',
      marginTop: 2,
    },
  });
