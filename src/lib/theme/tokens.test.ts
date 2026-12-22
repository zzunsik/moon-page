import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const design = readFileSync('docs/DESIGN.md', 'utf8');
const css = readFileSync('src/lib/theme/tokens.css', 'utf8');

/** 색 표기만 맞춘다: 소문자, 공백 없음, `.22` → `0.22` */
const normalize = (value: string) =>
  value
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/(?<!\d)\./g, '0.');

/** DESIGN.md 3.1절 표에서 테마별 토큰 값을 읽는다. 뒤의 세 열이 밝게, 어둡게, 세피아다. */
function designTokens() {
  const section = design.slice(design.indexOf('### 3.1 '), design.indexOf('### 3.2 '));
  const tokens: Record<string, Record<string, string>> = { light: {}, dark: {}, sepia: {} };
  for (const line of section.split('\n')) {
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.replaceAll('`', '').trim());
    if (!/^--\w/.test(cells[0])) continue;
    const [name] = cells;
    const values = cells.slice(-3).map(normalize);
    [tokens.light[name], tokens.dark[name], tokens.sepia[name]] = values;
  }
  return tokens;
}

function cssTokens(selector: string) {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThan(-1);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [
      name,
      normalize(value),
    ]),
  );
}

it.each(['light', 'dark', 'sepia'])('%s 색 토큰이 DESIGN.md 3.1절 표와 같다', (theme) => {
  const expected = designTokens()[theme];
  expect(Object.keys(expected)).toHaveLength(11);
  expect(cssTokens(`[data-theme='${theme}']`)).toEqual(expected);
});

it('스크립트가 돌기 전 첫 그림의 어둡게 색이 어둡게 테마와 같다', () => {
  const firstPaint = '@media (prefers-color-scheme: dark) {\n  :root:not([data-theme])';
  expect(cssTokens(firstPaint)).toEqual(cssTokens("[data-theme='dark']"));
});
