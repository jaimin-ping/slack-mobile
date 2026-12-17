import {
  createNavigationContainerRef,
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, StatusBar, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { loadSession, logout, onSessionEnded, Session, getLastWorkspace, clearLastWorkspace } from './src/api';
import { RootStack } from './src/navigation';
import { openBuzzChat, showIncomingBuzz } from './src/buzz';
import { ringHuddle } from './src/huddleRing';
import BuzzHost, { BuzzBoundary } from './src/BuzzHost';
import { startSessionTasks, stopSessionTasks } from './src/bootstrap';
import { loadSoundChoices } from './src/notificationSounds';
import { onNotificationOpened } from './src/notifications';
import ChatScreen from './src/screens/ChatScreen';
import MainTabs from './src/screens/MainTabs';
import HuddleScreen from './src/screens/HuddleScreen';
import { ActivityScreen, SearchScreen, WorkspacesScreen } from './src/screens/ListScreens';
import MyActivityScreen from './src/screens/MyActivityScreen';
import CardsPreviewScreen from './src/screens/CardsPreviewScreen';
import StillWorkingPrompt from './src/activity/StillWorkingPrompt';
import { findPingTeam } from './src/activity/pingTeam';
import LoginScreen from './src/screens/LoginScreen';
import { activateParkedAccount, getParkedAccounts } from './src/accounts';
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
import { CustomEmojiScreen, GroupsScreen, InvitesScreen, WorkspaceSettingsScreen } from './src/screens/AdminScreens';
import { SearchResultsScreen, UnreadsScreen } from './src/screens/DiscoveryScreens';
import { EditProfileScreen, UserProfileScreen } from './src/screens/PeopleScreens';
import { ProfileScreen } from './src/screens/ProfileScreen';
import ChannelDetailsScreen, {
  AddPeopleScreen,
  ChannelMembersScreen,
  ChannelNotificationsScreen,
  ChannelSettingsScreen,
  CredentialsScreen,
  EditChannelScreen,
} from './src/screens/ChannelDetailsScreen';
import ChannelFilesScreen from './src/screens/ChannelFilesScreen';
import PinsScreen from './src/screens/PinsScreen';
import PreferencesScreen from './src/screens/PreferencesScreen';
import ColorModeScreen from './src/screens/ColorModeScreen';
import TextSizeScreen from './src/screens/TextSizeScreen';
import NotificationsScreen from './src/screens/NotificationsScreen';
import NewMessageScreen from './src/screens/NewMessageScreen';
import CreateChannelScreen from './src/screens/CreateChannelScreen';
import ImageViewerScreen from './src/screens/ImageViewerScreen';
import VideoPlayerScreen from './src/screens/VideoPlayerScreen';
import ShareFileScreen from './src/screens/ShareFileScreen';
import { loadDisplaySettings } from './src/displaySettings';
import IncomingHuddle from './src/IncomingHuddle';
import HuddleMiniBar from './src/HuddleMiniBar';
import { ConfirmHost } from './src/confirm';
import { getChannelMeta, resetWorkspaceData } from './src/workspaceData';
import { hydrateMessageCache, resetMessageCache } from './src/messageCache';
import { hydrateDataCache, resetDataCache } from './src/dataCache';
import { ThemeProvider, useTheme } from './src/ui';
import TopLoadingBar from './src/components/TopLoadingBar';

const Stack = createNativeStackNavigator<RootStack>();
const navigation = createNavigationContainerRef<RootStack>();

/** Opens whatever a push (or MessageRinger.kt's own native notification) points at: a tapped message
 * notification, "Reply in thread", or a Ping Team alert carrying only a workspace. */
async function openNotificationTarget({ slug, channel_id, thread }: { slug: string; channel_id: number; thread: number | null }) {
  if (!navigation.isReady()) return;

  // A Ping Team push (leave, late coming, task, time fix): open that conversation.
  if (channel_id === 0) {
    const pingTeam = await findPingTeam(slug);

    if (pingTeam) navigation.navigate('Chat', { slug, channelId: pingTeam, title: 'Ping Team', channelType: 'dm' });
    else navigation.navigate('MyActivity', { slug });

    return;
  }

  navigation.navigate('Chat', {
    slug,
    channelId: channel_id,
    title: getChannelMeta(channel_id)?.title ?? 'Conversation',
    parentId: thread ?? undefined,
  });
}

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
    // A different account's cached members/extras/channel titles must never bleed into this one.
    resetWorkspaceData();

    if (current) {
      // Same account as whatever was last persisted (most often: this very phone, restarted) reuses its
      // message and screen-data caches instead of wiping them, so a chat or section already opened before
      // shows up at once again instead of loading from zero -- a different account's data is never loaded,
      // only cleared, by the same call.
      await hydrateMessageCache(current.user.id);
      await hydrateDataCache(current.user.id);
      await startSessionTasks();

      // Check for last workspace and set initial route
      const lastWorkspace = await getLastWorkspace();
      if (lastWorkspace) {
        setInitialRoute({ name: 'Home', params: { slug: lastWorkspace } });
      } else {
        setInitialRoute({ name: 'Workspaces' });
      }
    } else {
      resetMessageCache();
      resetDataCache();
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

    return onNotificationOpened(openNotificationTarget);
  }, []);

  // A token the server no longer accepts (or a deactivated account) sends the person back to sign in.
  useEffect(() => {
    let ending = false;

    onSessionEnded(async (message) => {
      if (ending) return;
      ending = true;

      stopSessionTasks();
      await logout();
      await resumeAnotherAccountOrSignOut(message);
      ending = false;
    });

    return () => onSessionEnded(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** After this account is gone (signed out or kicked off): pick up a parked one if there is one, Chat-desktop style, otherwise show sign-in. */
  const resumeAnotherAccountOrSignOut = async (notice: string | null) => {
    const [first] = await getParkedAccounts();
    const resumed = first ? await activateParkedAccount(first.user.id) : null;

    if (resumed) {
      await start({ server: resumed.server, token: resumed.token, user: resumed.user });
    } else {
      setLoginNotice(notice);
      setInitialRoute({ name: 'Workspaces' });
      setSession(null);
    }
  };

  const signOut = async () => {
    setLoginNotice(null);
    stopSessionTasks();
    await logout();
    await resumeAnotherAccountOrSignOut(null);
  };

  /** A second account signed in from the workspace switcher: the one that was on screen is already parked by then. */
  const handleAccountAdded = async (newSession: Session) => {
    stopSessionTasks();
    await clearLastWorkspace();
    await start(newSession);
    if (navigation.isReady()) navigation.reset({ index: 0, routes: [{ name: 'Workspaces' }] });
  };

  if (!ready || !initialRoute) {
    return (
      <View style={{ alignItems: 'center', backgroundColor: themeColors.dark, flex: 1, justifyContent: 'center' }}>
        <TopLoadingBar />
        <ActivityIndicator color="#fff" />
      </View>
    );
  }

  if (!session) {
    return (
      <>
        <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
        <TopLoadingBar />
        <LoginScreen notice={loginNotice} onSignedIn={start} />
      </>
    );
  }

  return (
    <NavigationContainer ref={navigation} theme={navigationTheme}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <TopLoadingBar />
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
        <Stack.Screen name="AddAccount" options={{ title: 'Add an account' }}>
          {() => <LoginScreen onSignedIn={handleAccountAdded} />}
        </Stack.Screen>
        <Stack.Screen
          component={MainTabs}
          name="Home"
          options={{ headerShown: false, contentStyle: { paddingBottom: 0 } }}
          initialParams={initialRoute.name === 'Home' ? initialRoute.params : undefined}
        />
        <Stack.Screen component={ChatScreen} name="Chat" options={{ contentStyle: { paddingBottom: 0 } }} />
        <Stack.Screen component={ActivityScreen} name="Activity" />
        <Stack.Screen component={MyActivityScreen} name="MyActivity" options={{ title: 'My Activity' }} />
        {__DEV__ && <Stack.Screen component={CardsPreviewScreen} name="CardsPreview" options={{ title: 'Ping Team cards' }} />}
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
        <Stack.Screen component={GroupsScreen} name="Groups" options={{ title: 'Groups' }} />
        <Stack.Screen component={CustomEmojiScreen} name="CustomEmoji" options={{ title: 'Custom emoji' }} />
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
        <Stack.Screen component={TextSizeScreen} name="TextSize" options={{ title: 'Text size' }} />
        <Stack.Screen component={NotificationsScreen} name="Notifications" options={{ title: 'Notifications' }} />
        <Stack.Screen component={ChannelDetailsScreen} name="ChannelInfo" options={{ title: 'Details' }} />
        <Stack.Screen component={EditChannelScreen} name="EditChannelDetails" options={{ headerShown: false }} />
        <Stack.Screen component={AddPeopleScreen} name="AddChannelPeople" options={{ headerShown: false }} />
        <Stack.Screen component={ChannelFilesScreen} name="ChannelFiles" options={{ title: 'Files & links' }} />
        <Stack.Screen component={PinsScreen} name="Pins" options={{ title: 'Pins' }} />
        <Stack.Screen component={CanvasScreen} name="Canvas" />
        <Stack.Screen component={CredentialsScreen} name="Credentials" options={{ title: 'Credentials' }} />
        <Stack.Screen component={ChannelSettingsScreen} name="ChannelSettings" options={{ headerShown: false }} />
        <Stack.Screen component={ChannelNotificationsScreen} name="ChannelNotifications" options={{ headerShown: false }} />
        <Stack.Screen component={ChannelMembersScreen} name="ChannelMembers" options={{ headerShown: false }} />
        <Stack.Screen component={ForwardScreen} name="Forward" options={{ title: 'Forward to' }} />
        <Stack.Screen
          component={ImageViewerScreen}
          name="ImageViewer"
          // iOS cannot show the app's own pop-ups over a native modal, so there it is a normal screen
          // that slides up. Swipe-back stays off so it does not fight with panning a zoomed photo.
          options={{
            headerShown: false,
            contentStyle: { paddingBottom: 0 },
            ...(Platform.OS === 'ios'
              ? { animation: 'slide_from_bottom', gestureEnabled: false }
              : { presentation: 'fullScreenModal' }),
          }}
        />
        <Stack.Screen
          component={VideoPlayerScreen}
          name="VideoPlayer"
          options={{ headerShown: false, presentation: 'fullScreenModal', contentStyle: { paddingBottom: 0 } }}
        />
        <Stack.Screen
          component={ShareFileScreen}
          name="ShareFile"
          options={{ headerShown: false }}
        />
      </Stack.Navigator>
      {/* A huddle ring (and its "declined"/"soon" note) sits over everything, so it sits after the navigator. */}
      <IncomingHuddle
        onJoin={(ring, choice) => {
          console.log('[HuddleDebug] IncomingHuddle onJoin -> navigate Huddle', ring.channelId, 'navReady=', navigation.isReady());
          if (navigation.isReady()) {
            navigation.navigate('Huddle', { slug: ring.slug, channelId: ring.channelId, title: ring.title, ...choice });
          }
        }}
      />
      {/* A connected huddle whose full screen isn't open keeps running; this is how you get back to it
          (or leave it) from anywhere else in the app, the mobile equivalent of the web app's huddle bar. */}
      <HuddleMiniBar
        onReopen={(params) => {
          if (navigation.isReady()) navigation.navigate('Huddle', params);
        }}
      />
      {/* A buzz rings over everything, so it sits after the navigator. */}
      <BuzzBoundary>
        <BuzzHost
          onOpenChat={async (buzz) => {
            const chat = await openBuzzChat(buzz).catch(() => null);

            if (chat && buzz.sender && navigation.isReady()) {
              navigation.navigate('Chat', { slug: chat.slug, channelId: chat.channelId, title: buzz.sender.name, channelType: 'dm', dmUser: buzz.sender });
            }
          }}
        />
      </BuzzBoundary>
      <StillWorkingPrompt />
      <ConfirmHost />
    </NavigationContainer>
  );
}

/** Set by the phone when the app is opened by a buzz or an incoming-call notification: the alert can show at once. */
interface LaunchProps {
  buzz_batch?: string;
  buzz_title?: string;
  buzz_body?: string;
  /** Tapped "Join" on the native incoming-call screen (IncomingCallActivity): rings the in-app sheet at once. */
  huddle_channel_id?: number;
  huddle_slug?: string;
  huddle_title?: string;
  huddle_by_name?: string;
  huddle_by_id?: number;
  /** Speaker on/off, pre-selected on the native incoming-call screen before accepting. */
  huddle_speaker?: boolean;
  /** Tapped a message notification (or its "Reply in thread"): MessageRinger.kt's own, native notification,
   * so there is no Firebase push event here -- this is how the app learns where it points. */
  message_slug?: string;
  message_channel_id?: number;
  message_thread?: number;
}

export default function App(props: LaunchProps) {
  useEffect(() => {
    if (props.buzz_batch) showIncomingBuzz({ batch: props.buzz_batch, title: props.buzz_title, body: props.buzz_body });

    if (props.huddle_channel_id && props.huddle_slug) {
      ringHuddle({
        slug: props.huddle_slug,
        channelId: props.huddle_channel_id,
        title: props.huddle_by_name || props.huddle_title || 'Huddle',
        by: props.huddle_by_name || '',
        byId: props.huddle_by_id ?? -1,
        invited: false,
        autoJoin: true,
        speaker: props.huddle_speaker ?? true,
      });
    }

    if (props.message_slug && props.message_channel_id) {
      openNotificationTarget({ slug: props.message_slug, channel_id: props.message_channel_id, thread: props.message_thread ?? null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppContent />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
