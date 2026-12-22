import type { Theme } from '../ipc/types/Theme';

/** 지금 화면에 적용된 테마. `setTheme`(theme/theme.ts)만 바꾼다. */
class ActiveTheme {
  name = $state<Theme>('light');
  /** `<html data-theme>`의 값. 사용자 색이면 나머지 토큰을 가져온 테마다. */
  base = $state<Exclude<Theme, 'custom'>>('light');
}

export const activeTheme = new ActiveTheme();
