import type { Theme } from '../../../src/lib/ipc/types/Theme';
import { systemTheme, type ThemeSettings } from '../../../src/lib/theme/theme';

/** 주소의 `?theme=`에 적은 테마를 고른 설정. 적지 않으면 저장한 적 없는 설정이다. */
export function themeFromUrl(): ThemeSettings {
  const theme = new URLSearchParams(location.search).get('theme');
  if (!theme) return systemTheme;
  return { ...systemTheme, 'theme.name': theme as Theme, 'theme.follow_os': false };
}
