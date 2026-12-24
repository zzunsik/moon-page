import type { CustomTheme } from '../ipc/types/CustomTheme';
import type { Settings } from '../ipc/types/Settings';
import type { Theme } from '../ipc/types/Theme';
import { activeTheme } from '../state/theme.svelte';
import { luminance, mutedOn } from './contrast';

/** 토큰이 정해진 테마. `<html data-theme>`에는 이것만 적는다. */
export type BaseTheme = Exclude<Theme, 'custom'>;

/** 테마를 정하는 설정. */
export type ThemeSettings = Pick<
  Settings,
  'theme.name' | 'theme.custom' | 'theme.follow_os' | 'theme.light_pair' | 'theme.dark_pair'
>;

/** 화면에 늘어놓는 순서. */
export const themes: readonly Theme[] = ['light', 'dark', 'sepia', 'custom'];

/** 저장된 설정을 받기 전이나 받지 못했을 때 쓴다. 저장한 적 없는 설정과 같은 모습이다. */
export const systemTheme: ThemeSettings = {
  'theme.name': 'light',
  'theme.custom': null,
  'theme.follow_os': true,
  'theme.light_pair': 'light',
  'theme.dark_pair': 'dark',
};

/** 고친 적 없는 사용자 색(docs/DESIGN.md 3.4절). */
export const defaultCustom: CustomTheme = { background: '#e8eee9', text: '#22302a' };

/** 밝은 두 테마의 `--bg`. 사용자 색이 어느 쪽에 가까운지 볼 때 쓴다. */
export const lightBackgrounds = { light: '#fbf8f1', sepia: '#f1e7d0' };

function distance(a: string, b: string): number {
  const channels = (color: string) =>
    [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16));
  const other = channels(b);
  return Math.hypot(...channels(a).map((channel, i) => channel - other[i]));
}

/**
 * 사용자 색이 고치지 않는 토큰을 가져올 테마(docs/DESIGN.md 3.4절).
 *
 * 바탕색만 보면 중간 밝기 바탕에 흰 글자를 골랐을 때 밝은 패널에 흰 글자가 놓인다.
 * 그래서 글자가 바탕보다 밝은지를 먼저 본다.
 */
export function customBase({ background, text }: CustomTheme): BaseTheme {
  if (luminance(text) > luminance(background)) return 'dark';
  const { light, sepia } = lightBackgrounds;
  return distance(background, sepia) < distance(background, light) ? 'sepia' : 'light';
}

function apply(name: Theme, custom: CustomTheme): void {
  const base = name === 'custom' ? customBase(custom) : name;
  const { dataset, style } = document.documentElement;
  dataset.theme = base;
  if (name === 'custom') {
    style.setProperty('--bg', custom.background);
    style.setProperty('--fg', custom.text);
    style.setProperty('--muted', mutedOn(custom.background, custom.text));
  } else {
    style.removeProperty('--bg');
    style.removeProperty('--fg');
    style.removeProperty('--muted');
  }
  activeTheme.name = name;
  activeTheme.base = base;
}

let stopFollowing = () => {};

/**
 * 고른 테마를 `<html>`에 적용한다. 색은 tokens.css가 `data-theme`을 보고 바꾸고, 사용자 색은 그 위에 덮는다.
 * OS를 따르면 다시 부를 때까지 OS의 밝게·어둡게 변화에 맞춰 고른 짝으로 바꾼다.
 */
export function setTheme(settings: ThemeSettings): void {
  stopFollowing();
  stopFollowing = () => {};

  const custom = settings['theme.custom'] ?? defaultCustom;
  if (!settings['theme.follow_os']) {
    apply(settings['theme.name'], custom);
    return;
  }

  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const follow = () =>
    apply(settings[dark.matches ? 'theme.dark_pair' : 'theme.light_pair'], custom);
  follow();
  dark.addEventListener('change', follow);
  stopFollowing = () => dark.removeEventListener('change', follow);
}
