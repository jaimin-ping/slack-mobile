import { ReactNode } from 'react';
import { ThemeColors, ThemeOverride } from '../theme';

/**
 * My Activity's look: one brand colour, teal, for everything you can tap (the chosen tab, links, Apply, Done, Submit, Approve) and a
 * clean red for what warns or rejects, instead of the app's purple, pink and green. It is only for My Activity and the Ping Team
 * cards; the rest of the app keeps its theme. The teals are deep enough for white text on them and read as text on every theme.
 */
// The deep teal of the buttons and the chosen tab is the same on every theme (white text reads well on it); on the dark themes the
// teal used for text, icons and spinners is a lighter one, so small text stays easy to read.
const TEAL = '#0f766e';

const patch = (_colors: ThemeColors, isDark: boolean): Partial<ThemeColors> => ({
  action: TEAL,
  primary: TEAL,
  accent: isDark ? '#2dd4bf' : '#0f766e',
  danger: isDark ? '#ef4444' : '#dc2626',
});

export default function ActivityTheme({ children }: { children: ReactNode }) {
  return <ThemeOverride patch={patch}>{children}</ThemeOverride>;
}