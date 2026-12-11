export type RootStack = {
  Workspaces: undefined;
  Home: { slug: string };
  /** Signing into a second account while the first stays parked (Chat-desktop style account switching). */
  AddAccount: undefined;
  Chat: {
    slug: string;
    channelId: number;
    title: string;
    parentId?: number;
    channelType?: 'public' | 'private' | 'dm';
    dmUser?: { id: number; name: string; avatar_url?: string | null; status_emoji?: string | null };
  };
  Activity: { slug: string };
  MyActivity: { slug: string };
  /** Development only: every Ping Team card with sample data. */
  CardsPreview: undefined;
  Search: { slug: string };
  Browse: { slug: string };
  NewChannel: { slug: string };
  NewMessage: { slug: string };
  CreateChannel: { slug: string };
  Saved: { slug: string };
  Drafts: { slug: string };
  Scheduled: { slug: string };
  Threads: { slug: string };
  Files: { slug: string };
  Todos: undefined;
  Invites: { slug: string };
  WorkspaceSettings: { slug: string };
  Groups: { slug: string };
  CustomEmoji: { slug: string };
  SearchResults: { slug: string; q: string };
  Unreads: { slug: string };
  UserProfile: { slug: string; userId: number };
  EditProfile: undefined;
  Profile: undefined;
  Preferences: undefined;
  ColorMode: undefined;
  TextSize: undefined;
  Notifications: undefined;
  ChannelInfo: {
    slug: string;
    channelId: number;
    title: string;
    /** Opens straight to that tab instead of the default About tab. */
    tab?: 'about' | 'members' | 'settings';
  };
  /** A dedicated full-screen "Edit channel" page (description + topic), opened directly, with no Details screen underneath. */
  EditChannelDetails: { slug: string; channelId: number; title: string };
  /** A dedicated full-screen "Add people" page, opened directly, with no Details screen underneath. */
  AddChannelPeople: { slug: string; channelId: number; title: string };
  ChannelFiles: { slug: string; channelId: number; title: string };
  Pins: { slug: string; channelId: number; title: string };
  /**
   * `mic` and `camera` are the choices made on the incoming-huddle sheet (microphone on and camera off when left out).
   * `invitee` is the other person in a 1:1 huddle, shown as an "Invited" placeholder tile while they haven't joined yet.
   */
  Huddle: {
    slug: string;
    channelId: number;
    title: string;
    mic?: boolean;
    camera?: boolean;
    /** Pre-selected on the incoming-call screen before accepting; false joins on the earpiece instead. */
    speaker?: boolean;
    invitee?: { id: number; name: string; avatar_url?: string | null; status_emoji?: string | null };
  };
  Canvas: { slug: string; channelId: number; title: string };
  /** A channel-scoped secure note (passwords, access info), the same shape and editing flow as Canvas. */
  Credentials: { slug: string; channelId: number; title: string };
  /** The channel menu's "Settings & details" row: a dedicated page, not a tab, matching Chat's own app. */
  ChannelSettings: { slug: string; channelId: number; title: string };
  /** The channel menu's "Notifications" row: a dedicated page, not a tab. */
  ChannelNotifications: { slug: string; channelId: number; title: string };
  /** The channel menu's "Members" row: a dedicated page (All Members / Channel Managers), not a tab. */
  ChannelMembers: { slug: string; channelId: number; title: string };
  Forward: { slug: string; channelId: number; messageId: number };
  ImageViewer: {
    slug: string;
    fileId: number;
    fileUrl: string;
    fileName: string;
    userName: string;
    userAvatar?: string;
    timestamp: string;
    sharedIn?: string;
  };
  VideoPlayer: { fileUrl: string; fileName: string };
  ShareFile: { slug: string; fileId: number; fileName: string };
};
