import { StyleSheet } from 'react-native';

/**
 * App-wide text size preference (independent of the OS accessibility font scale). `StyleSheet.create`
 * is patched once below so every existing `fontSize`/`lineHeight` in the app scales by this factor —
 * no need to touch the dozens of per-screen `createStyles(colors)` functions individually.
 */
let currentScale = 1;

export const getFontScale = () => currentScale;

export const setFontScale = (scale: number) => {
  currentScale = scale;
};

type AnyStyle = Record<string, unknown>;

function scaled(style: AnyStyle): AnyStyle {
  if (typeof style.fontSize !== 'number') return style;

  const next: AnyStyle = { ...style, fontSize: Math.round(style.fontSize * currentScale) };
  if (typeof style.lineHeight === 'number') next.lineHeight = Math.round(style.lineHeight * currentScale);

  return next;
}

let installed = false;

/** Called once, before the app renders, so every `StyleSheet.create({...})` call picks up the current text size. */
export function installFontScaling() {
  if (installed) return;
  installed = true;

  const originalCreate = StyleSheet.create.bind(StyleSheet);
  const mutableStyleSheet = StyleSheet as unknown as { create: (obj: Record<string, unknown>) => unknown };

  mutableStyleSheet.create = (obj: Record<string, unknown>) => {
    const transformed: Record<string, unknown> = {};

    for (const key in obj) {
      const value = obj[key];
      transformed[key] = value && typeof value === 'object' ? scaled(value as AnyStyle) : value;
    }

    return originalCreate(transformed as Parameters<typeof originalCreate>[0]);
  };
}
