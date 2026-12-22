import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrast, formatContrast } from './contrast';

const css = readFileSync('src/lib/theme/tokens.css', 'utf8');

function tokens(theme: string): Record<string, string> {
  const start = css.indexOf(`[data-theme='${theme}'] {`);
  expect(start, theme).toBeGreaterThan(-1);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries(
    [...body.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(([, name, value]) => [name, value]),
  );
}

describe('대비 계산', () => {
  it.each([
    ['#000000', '#ffffff', 21],
    ['#ffffff', '#ffffff', 1],
    // WebAIM Contrast Checker가 보이는 값
    ['#777777', '#ffffff', 4.48],
    ['#767676', '#ffffff', 4.54],
    ['#0000ff', '#ffffff', 8.59],
    ['#ff0000', '#ffffff', 4.0],
    // docs/DESIGN.md 3.4절
    ['#22302a', '#e8eee9', 11.7],
  ])('%s와 %s', (a, b, expected) => {
    expect(contrast(a, b)).toBeCloseTo(expected, 2);
    expect(contrast(b, a)).toBeCloseTo(expected, 2);
  });

  it('기준에 조금 못 미친 값을 기준으로 올려 적지 않는다', () => {
    expect(formatContrast(4.4999)).toBe('4.49');
    expect(formatContrast(21)).toBe('21.00');
  });
});

// docs/DESIGN.md 3.2절의 토큰 쌍과 기준(NF-A11Y-02)
const surfaces = ['bg', 'panel', 'ui', 'hover'];
const pairs: [string, string, number][] = [
  ['fg', 'bg', 7],
  ...surfaces.flatMap((on): [string, string, number][] => [
    ['fg', on, 4.5],
    ['muted', on, 4.5],
    ['accent', on, 4.5],
  ]),
  ['accent-fg', 'accent', 4.5],
];

describe.each(['light', 'dark', 'sepia'])('기본 테마 %s의 대비', (theme) => {
  it.each(pairs)('--%s / --%s는 %s:1 이상이다', (front, back, minimum) => {
    const values = tokens(theme);
    expect(contrast(values[front], values[back])).toBeGreaterThanOrEqual(minimum);
  });

  // 컨트롤 테두리는 --muted, 포커스 표시와 고른 테두리는 --accent다(3.3절, 11.1절).
  it.each(surfaces)('테두리와 포커스 표시가 --%s 위에서 3:1 이상이다', (on) => {
    const values = tokens(theme);
    expect(contrast(values.muted, values[on])).toBeGreaterThanOrEqual(3);
    expect(contrast(values.accent, values[on])).toBeGreaterThanOrEqual(3);
  });
});
