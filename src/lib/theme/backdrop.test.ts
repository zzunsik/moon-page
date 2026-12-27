import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { setTheme, systemTheme, type ThemeSettings } from './theme';

interface Case {
  name: string;
  os: 'light' | 'dark';
  settings: Partial<ThemeSettings>;
  background: string;
}

/** Rust가 창에 미리 칠하는 색의 표. `src-tauri/src/backdrop.rs`도 이 표로 시험한다. */
const cases = JSON.parse(readFileSync('tests/fixtures/backdrops.json', 'utf8')) as Case[];
const css = readFileSync('src/lib/theme/tokens.css', 'utf8');

/** 화면이 그리는 바탕색. 사용자 색은 `<html style>`에, 나머지는 tokens.css에 있다. */
function background(): string {
  const { dataset, style } = document.documentElement;
  const rule = css.slice(css.indexOf(`[data-theme='${dataset.theme}'] {`));
  return (style.getPropertyValue('--bg') || /--bg: ([^;]+);/.exec(rule)![1]).toLowerCase();
}

afterEach(() => vi.unstubAllGlobals());

it('표를 모두 읽는다', () => {
  expect(cases).toHaveLength(10);
});

it.each(cases)('창에 미리 칠한 색이 화면의 바탕색과 같다: $name', (each) => {
  const media = { matches: each.os === 'dark', addEventListener() {}, removeEventListener() {} };
  vi.stubGlobal('matchMedia', () => media);
  setTheme({ ...systemTheme, ...each.settings });
  expect(background()).toBe(each.background);
});
