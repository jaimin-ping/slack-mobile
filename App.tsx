import {
  createNavigationContainerRef,
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StatusBar, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { loadSession, logout, onSessionEnded, Session, getLastWorkspace } from './src/api';
import { RootStack } from './src/navigation';
import { startUpdateWatch } from './src/appUpdate';
import { openBuzzChat, startBuzzWatch, stopBuzzWatch } from './src/buzz';
import BuzzHost from './src/BuzzHost';
import { promptBuzzSetupOnce } from './src/buzzSetup';
import { loadSoundChoices } from './src/notificationSounds';
import { onNotificationOpened, registerForNotifications } from './src/notifications';
import { connect, disconnect } from './src/realtime';
import ChatScreen from './src/screens/ChatScreen';
import MainTabs from './src/screens/MainTabs';
import HuddleScreen from './src/screens/HuddleScreen';
import { ActivityScreen, SearchScreen, WorkspacesScreen } from './src/screens/ListScreens';
import LoginScreen from './src/screens/LoginScreen';
import {
  BrowseScreen,
  CanvasScreen,
  DraftsScreen,
  FilesScreen,
  ForwardScreen,
  NewChannelScreen,
  SavedScreen,
  ScheduledScreen,
  ThreadsScreen,
  TodosScreen,
} from './src/screens/MoreScreens';
import { InvitesScreen, WorkspaceSettingsScreen } from './src/screens/AdminScreens';
import { SearchResultsScreen, UnreadsScreen } from './src/screens/DiscoveryScreens';
import { EditProfileScreen, UserProfileScreen } from './src/screens/PeopleScreens';
import { ProfileScreen } from './src/screens/ProfileScreen';
import ChannelDetailsScreen from './src/screens/ChannelDetailsScreen';
import ChannelFilesScreen from './src/screens/ChannelFilesScreen';
import PinsScreen from './src/screens/PinsScreen';
import PreferencesScreen from './src/screens/PreferencesScreen';
import ColorModeScreen from './src/screens/ColorModeScreen';
import NotificationsScreen from './src/screens/NotificationsScreen';
import NewMessageScreen from './src/screens/NewMessageScreen';
import CreateChannelScreen from './src/screens/CreateChannelScreen';
import ImageViewerScreen from './src/screens/ImageViewerScreen';
import ShareFileScreen from './src/screens/ShareFileScreen';
import { loadDisplaySettings } from './src/displaySettings';
import { syncTimezone } from './src/timezone';
import IncomingHuddle from './src/IncomingHuddle';
import { getChannelMeta } from './src/workspaceData';
import { ThemeProvider, useTheme } from './src/ui';

const Stack = createNativeStackNavigator<RootStack>();
const navigation = createNavigationContainerRef<RootStack>();

function AppContent() {
  const { colors: themeColors, isDark } = useTheme();
  // The app draws behind the system navigation bar (edge-to-edge). On phones with three buttons that bar
  // would cover the bottom of every screen, so each screen gets that much room. Home, Chat, New message
  // and the image viewer place their own bottom bars, so they opt out below.
  const bottomInset = useSafeAreaInsets().bottom;
  const [session, setSession] = useState<Session | null>(null);
  const [initialRoute, setInitialRoute] = useState<{ name: 'Workspaces' | 'Home'; params?: { slug: string } } | null>(null);

  // Without this, React Navigation falls back to its own palette -- an iOS blue
  // and a grey window -- which has nothing to do with the chosen colour mode.
  const navigationTheme = useMemo(() => {
    const base = isDark ? DarkTheme : DefaultTheme;

    return {
      ...base,
      colors: {
        ...base.colors,
        primary: themeColors.accent,
        background: themeColors.dark,
        card: themeColors.dark,
        text: themeColors.text,
        border: themeColors.line,
        notification: themeColors.danger,
      },
    };
  }, [isDark, themeColors]);
  const [ready, setReady] = useState(false);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);

  const start = async (current: Session | null) => {
    if (current) {
      await connect().catch((error) => console.warn('Realtime could not connect', error));
      registerForNotifications();
      // Once, a few seconds after the app is up: explain the phone setting that lets buzzes ring with the screen off.
      setTimeout(() => promptBuzzSetupOnce().catch(() => {}), 4000);
      // A newer build on the server shows an "Update available" banner in the header.
      startUpdateWatch();
      // Buzzes (urgent full-screen alerts) arrive live; this also loads the ones still ringing or missed.
      startBuzzWatch();
      // Keeps "It's 4:54 PM for Name" right for the people this person talks to.
      syncTimezone();

      // Check for last workspace and set initial route
      const lastWorkspace = await getLastWorkspace();
      if (lastWorkspace) {
        setInitialRoute({ name: 'Home', params: { slug: lastWorkspace } });
      } else {
        setInitialRoute({ name: 'Workspaces' });
      }
    } else {
      setInitialRoute({ name: 'Workspaces' });
    }
    setSession(current);
    setReady(true);
  };

  useEffect(() => {
    loadDisplaySettings();
    // The call sound this person picked is needed the moment a huddle rings.
    loadSoundChoices();
    loadSession().then(start);

    return onNotificationOpened(({ slug, channel_id, thread }) => {
      if (navigation.isReady()) {
        navigation.navigate('Chat', {
          slug,
          channelId: channel_id,
          title: getChannelMeta(channel_id)?.title ?? 'Conversation',
          parentId: thread ?? undefined,
        });
      }
    });
  }, []);

  // A token the server no longer accepts (or a deactivated account) sends the person back to sign in.
  useEffect(() => {
    let ending = false;

    onSessionEnded(async (message) => {
      if (ending) return;
      ending = true;

      stopBuzzWatch();
      disconnect();
      await logout();
      setLoginNotice(message);
      setInitialRoute({ name: 'Workspaces' });
      setSession(null);
      ending = false;
    });

    return () => onSessionEnded(null);
  }, []);

  const signOut = async () => {
    setLoginNotice(null);
    stopBuzzWatch();
    disconnect();
    await logout();
    setInitialRoute({ name: 'Workspaces' });
    setSession(null);
  };

  if (!ready || !initialRoute) {
    return (
      <View style={{ alignItems: 'center', backgroundColor: themeColors.dark, flex: 1, justifyContent: 'center' }}>
        <ActivityIndicator color="#fff" />
      </View>
    );
  }

  if (!session) {
    return (
      <>
        <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
        <LoginScreen notice={loginNotice} onSignedIn={start} />
      </>
    );
  }

  return (
    <NavigationContainer ref={navigation} theme={navigationTheme}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <IncomingHuddle
        onJoin={(ring, choice) => {
          if (navigation.isReady()) {
            navigation.navigate('Huddle', { slug: ring.slug, channelId: ring.channelId, title: ring.title, ...choice });
          }
        }}
      />
      <Stack.Navigator
        initialRouteName={initialRoute.name}
        screenOptions={{
          headerStyle: { backgroundColor: themeColors.dark },
          headerTintColor: themeColors.text,
          contentStyle: { paddingBottom: bottomInset },
        }}
      >
        <Stack.Screen name="Workspaces" options={{ title: 'Your workspaces' }}>
          {(props) => <WorkspacesScreen {...props} onSignOut={signOut} />}
        </Stack.Screen>
        <Stack.Screen
          component={MainTabs}
          name="Home"
          options={{ headerShown: false, contentStyle: { paddingBottom: 0 } }}
          initialParams={initialRoute.name === 'Home' ? initialRoute.params : undefined}
        />
        <Stack.Screen component={ChatScreen} name="Chat" options={{ contentStyle: { paddingBottom: 0 } }} />
        <Stack.Screen component={ActivityScreen} name="Activity" />
        <Stack.Screen component={SearchScreen} name="Search" options={{ title: 'Search' }} />
        <Stack.Screen component={BrowseScreen} name="Browse" options={{ title: 'Browse channels' }} />
        <Stack.Screen component={NewChannelScreen} name="NewChannel" options={{ title: 'New channel' }} />
        <Stack.Screen component={NewMessageScreen} name="NewMessage" options={{ headerShown: false, contentStyle: { paddingBottom: 0 } }} />
        <Stack.Screen component={CreateChannelScreen} name="CreateChannel" options={{ headerShown: false }} />
        <Stack.Screen component={SavedScreen} name="Saved" options={{ title: 'Saved items' }} />
        <Stack.Screen component={FilesScreen} name="Files" />
        <Stack.Screen component={TodosScreen} name="Todos" options={{ title: 'To-dos' }} />
        <Stack.Screen component={InvitesScreen} name="Invites" options={{ title: 'Invite people' }} />
        <Stack.Screen component={WorkspaceSettingsScreen} name="WorkspaceSettings" options={{ title: 'Workspace settings' }} />
        <Stack.Screen component={SearchResultsScreen} name="SearchResults" options={{ title: 'Search results' }} />
        <Stack.Screen component={UnreadsScreen} name="Unreads" options={{ title: 'All unreads' }} />
        <Stack.Screen component={UserProfileScreen} name="UserProfile" options={{ title: 'Profile' }} />
        <Stack.Screen component={EditProfileScreen} name="EditProfile" options={{ title: 'Edit profile' }} />
        <Stack.Screen component={HuddleScreen} name="Huddle" options={{ title: 'Huddle' }} />
        <Stack.Screen component={DraftsScreen} name="Drafts" />
        <Stack.Screen component={ScheduledScreen} name="Scheduled" />
        <Stack.Screen component={ThreadsScreen} name="Threads" />
        <Stack.Screen name="Profile">{() => <ProfileScreen onSignOut={signOut} />}</Stack.Screen>
        <Stack.Screen component={PreferencesScreen} name="Preferences" options={{ title: 'Preferences' }} />
        <Stack.Screen component={ColorModeScreen} name="ColorMode" options={{ title: 'Color mode' }} />
        <Stack.Screen component={NotificationsScreen} name="Notifications" options={{ title: 'Notifications' }} />
        <Stack.Screen component={ChannelDetailsScreen} name="ChannelInfo" options={{ title: 'Details' }} />
        <Stack.Screen component={ChannelFilesScreen} name="ChannelFiles" options={{ title: 'Files & links' }} />
        <Stack.Screen component={PinsScreen} name="Pins" options={{ title: 'Pins' }} />
        <Stack.Screen component={CanvasScreen} name="Canvas" />
        <Stack.Screen component={ForwardScreen} name="Forward" options={{ title: 'Forward to' }} />
        <Stack.Screen
          component={ImageViewerScreen}
          name="ImageViewer"
          options={{ headerShown: false, presentation: 'fullScreenModal', contentStyle: { paddingBottom: 0 } }}
        />
        <Stack.Screen
          component={ShareFileScreen}
          name="ShareFile"
          options={{ headerShown: false }}
        />
      </Stack.Navigator>
      {/* A buzz rings over everything, so it sits after the navigator. */}
      <BuzzHost
        onOpenChat={async (buzz) => {
          const chat = await openBuzzChat(buzz).catch(() => null);

          if (chat && buzz.sender && navigation.isReady()) {
            navigation.navigate('Chat', { slug: chat.slug, channelId: chat.channelId, title: buzz.sender.name, channelType: 'dm', dmUser: buzz.sender });
          }
        }}
      />
    </NavigationContainer>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppContent />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
