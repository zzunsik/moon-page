import { describe, expect, it } from 'vitest';
import { ko, text } from './ko';

const sources = import.meta.glob<string>(
  ['/src/**/*.svelte', '/src/**/*.ts', '!/src/**/*.test.ts', '!/src/lib/strings/ko.ts'],
  { query: '?raw', import: 'default', eager: true },
);

const withoutComments = (source: string) =>
  source.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm, '');

describe('화면 문구', () => {
  it('코드가 쓰는 키가 ko.ts에 모두 있다', () => {
    const used = Object.values(sources).flatMap((source) =>
      [...withoutComments(source).matchAll(/\btext\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]),
    );
    expect(used).toContain('app.name');
    expect(used.filter((key) => !(key in ko))).toEqual([]);
  });

  it('빈 문구가 없다', () => {
    const empty = Object.entries(ko).filter(([, value]) => value.trim() === '');
    expect(empty).toEqual([]);
  });

  it('키 이름이 규칙을 따른다', () => {
    const bad = Object.keys(ko).filter((key) => !/^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(key));
    expect(bad).toEqual([]);
  });

  it('화면 파일에 한글 문구를 직접 쓰지 않는다', () => {
    const screens = Object.entries(sources).filter(([path]) => path.endsWith('.svelte'));
    expect(screens.map(([path]) => path)).toContain('/src/App.svelte');
    const bad = screens.filter(([, source]) => /[가-힣]/.test(withoutComments(source)));
    expect(bad.map(([path]) => path)).toEqual([]);
  });
});

describe('text', () => {
  it('자리에 값을 채운다', () => {
    expect(text('start.version.ready', { version: '1.2.3' })).toBe('버전 1.2.3');
  });

  it('채울 값이 없으면 예외를 던진다', () => {
    expect(() => text('start.version.ready')).toThrow('version');
  });
});
