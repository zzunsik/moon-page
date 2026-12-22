import { setTheme, type ThemeChoice } from '../../../src/lib/theme/theme';

/** 주소의 `?theme=`에 적은 테마를 고른다. 적지 않으면 앱이 처음 고른 테마를 그대로 둔다. */
export function setThemeFromUrl(): void {
  const theme = new URLSearchParams(location.search).get('theme');
  if (theme) {
    setTheme(theme as ThemeChoice);
  }
}
