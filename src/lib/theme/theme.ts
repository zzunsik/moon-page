export type Theme = 'light' | 'dark' | 'sepia';
/** 사용자가 고르는 값. `system`은 OS 따르기다(THEME-03). */
export type ThemeChoice = Theme | 'system';

let stopFollowing = () => {};

/**
 * 고른 테마를 `<html data-theme>`에 적용한다. 색은 tokens.css가 이 속성을 보고 바꾼다.
 * `system`이면 다른 테마를 고를 때까지 OS의 밝게·어둡게 변화를 따라간다.
 */
export function setTheme(choice: ThemeChoice): void {
  stopFollowing();
  stopFollowing = () => {};

  if (choice !== 'system') {
    document.documentElement.dataset.theme = choice;
    return;
  }

  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const follow = () => {
    document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light';
  };
  follow();
  dark.addEventListener('change', follow);
  stopFollowing = () => dark.removeEventListener('change', follow);
}
