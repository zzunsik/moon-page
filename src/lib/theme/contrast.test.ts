import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrast, formatContrast, mutedOn } from './contrast';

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

describe('사용자 색 위의 흐린 글자', () => {
  const grays = Array.from(
    { length: 52 },
    (_, i) => `#${(i * 5).toString(16).padStart(2, '0').repeat(3)}`,
  );

  it('바탕과 글자색을 어떻게 골라도 4.5:1 이상이다', () => {
    const colors = [...grays, '#ff0000', '#00ff00', '#0000ff', '#e8eee9', '#22302a'];
    const low = colors.flatMap((background) =>
      colors
        .map((text) => ({ background, text, muted: mutedOn(background, text) }))
        .filter(({ muted }) => contrast(muted, background) < 4.5),
    );
    expect(low).toEqual([]);
  });

  it('글자색이 넉넉히 진하면 글자보다 옅다', () => {
    // 글자색에서 바탕 쪽으로 35% 옮긴 색
    expect(mutedOn('#ffffff', '#000000')).toBe('#595959');
    expect(mutedOn('#000000', '#ffffff')).toBe('#a6a6a6');
  });

  it('글자색이 바탕과 비슷하면 읽힐 때까지 멀어진다', () => {
    // 흰색은 4.48:1이라 이 바탕에서는 검정 쪽으로만 읽힌다.
    expect(contrast('#777777', '#ffffff')).toBeLessThan(4.5);
    expect(contrast(mutedOn('#777777', '#808080'), '#000000')).toBeLessThan(1.1);
  });
});
