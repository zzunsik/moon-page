import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { customBase, lightBackgrounds } from './theme';

it.each([
  ['처음 색', '#e8eee9', '#22302a', 'light'],
  ['누런 바탕', '#efe3c8', '#332211', 'sepia'],
  ['검은 바탕에 밝은 글자', '#101418', '#d0d8e0', 'dark'],
  // 바탕만 보면 밝은 테마에 가깝지만, 밝은 패널에 흰 글자가 놓이면 안 된다.
  ['중간 바탕에 흰 글자', '#8c8c8c', '#ffffff', 'dark'],
  ['중간 바탕에 검은 글자', '#8c8c8c', '#000000', 'sepia'],
])('사용자 색의 나머지 토큰을 가져올 테마: %s', (_, background, text, expected) => {
  expect(customBase({ background, text })).toBe(expected);
});

it.each(Object.entries(lightBackgrounds))('%s 바탕색이 tokens.css와 같다', (theme, color) => {
  const css = readFileSync('src/lib/theme/tokens.css', 'utf8');
  expect(css).toMatch(
    new RegExp(`\\[data-theme='${theme}'\\] \\{\\n  color-scheme: \\w+;\\n  --bg: ${color};`),
  );
});
