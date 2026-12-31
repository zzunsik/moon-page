import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { text } from '../strings/ko';
import { actionOf, keyNames, keyText, sections, shelfKeys } from './key-map';

/** 표에서는 한 이름으로 묶어 적은 동작. */
const merged: Record<string, string[]> = {
  '글자 크기 키우기·줄이기·기본': ['글자 크기 키우기', '줄이기', '글자 크기 기본'],
  '고른 파일을 위·아래로 옮기기': ['고른 파일을 위로', '아래로 옮기기'],
};

/** DESIGN.md 10장 표의 줄. 동작과 키는 " / "로 짝지어 적는다. */
function designRows(): [string, string, string[]][] {
  const design = readFileSync('docs/DESIGN.md', 'utf8');
  const table = design.slice(design.indexOf('## 10. '), design.indexOf('근거(요구사항 9.2'));
  const rows = table
    .split('\n')
    .filter((line) => line.startsWith('| '))
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
  return rows.slice(1).flatMap(([section, names, keys]) => {
    const each = merged[names] ?? names.split(' / ');
    const combos = keys.split(' / ');
    expect(combos, names).toHaveLength(each.length);
    return each.map((name, i): [string, string, string[]] => [
      section,
      name,
      combos[i].split(' ').flatMap((combo) => combo.replace(/\((.+)\)$/, ' $1').split(' ')),
    ]);
  });
}

it('구역, 동작, 키가 DESIGN.md 10장 표와 같다', () => {
  const rows = sections.flatMap(({ section, rows }) =>
    rows
      .flat()
      .map(({ action, keys, also = [] }) => [
        text(`keys.section.${section}`),
        text(`keys.${action}`),
        [...keys, ...also],
      ]),
  );
  expect(rows).toHaveLength(28);
  expect(rows).toEqual(designRows());
});

const combos = sections.flatMap(({ rows }) =>
  rows.flat().flatMap(({ keys, also = [] }) => [...keys, ...also]),
);

it('글자, 숫자, 기호 하나로 된 단축키가 없고 같은 키를 두 번 쓰지 않는다', () => {
  for (const combo of combos) {
    const names = keyNames(combo);
    const key = names.at(-1)!;
    const single = key.length === 1 && !'→←↑↓'.includes(key);
    if (single) expect(names.slice(0, -1), combo).toContain('Ctrl');
  }
  expect(new Set(combos).size).toBe(combos.length);
});

const press = (key: string, init: KeyboardEventInit = {}) =>
  actionOf(new KeyboardEvent('keydown', { key, ...init }));
const ctrl = (key: string, code: string, init: KeyboardEventInit = {}) =>
  press(key, { ctrlKey: true, code, ...init });

describe('누른 키의 동작', () => {
  it('글자 크기는 자판과 숫자판에서 모두 듣는다', () => {
    expect(ctrl('=', 'Equal')).toBe('larger');
    expect(ctrl('+', 'Equal', { shiftKey: true })).toBe('larger');
    expect(ctrl('+', 'NumpadAdd')).toBe('larger');
    expect(ctrl('-', 'Minus')).toBe('smaller');
    expect(ctrl('-', 'NumpadSubtract')).toBe('smaller');
    expect(ctrl('0', 'Digit0')).toBe('default_size');
    expect(ctrl('0', 'Numpad0')).toBe('default_size');
    // NumLock을 끈 숫자판의 0은 복사(Ctrl+Insert)다.
    expect(ctrl('Insert', 'Numpad0')).toBeNull();
    expect(press('+')).toBeNull();
    expect(press('0', { code: 'Digit0' })).toBeNull();
  });

  it('더 누른 조합키가 있으면 다른 키다', () => {
    expect(press('F1')).toBe('shortcuts');
    expect(press('F1', { shiftKey: true })).toBeNull();
    expect(press('F11', { altKey: true })).toBeNull();
    expect(press('Enter', { ctrlKey: true })).toBeNull();
    expect(press('ArrowUp', { altKey: true })).toBe('volume_up');
    expect(press('ArrowUp', { altKey: true, shiftKey: true })).toBeNull();
    expect(ctrl('b', 'KeyB', { shiftKey: true })).toBe('bookmarks');
    expect(ctrl('b', 'KeyB', { metaKey: true })).toBeNull();
  });

  it('한글을 조합하는 중이면 듣지 않는다', () => {
    for (const key of ['Enter', 'Escape', 'F1', 'F11', ' ', 'ArrowRight']) {
      expect(press(key), key).not.toBeNull();
      expect(press(key, { isComposing: true }), key).toBeNull();
    }
    expect(ctrl('ㅐ', 'KeyO')).toBe('open_files');
    expect(ctrl('ㅐ', 'KeyO', { isComposing: true })).toBeNull();
  });

  it('조합을 키 이름으로 나눈다', () => {
    expect(keyNames('Ctrl++')).toEqual(['Ctrl', '+']);
    expect(keyNames('Ctrl+Shift+B')).toEqual(['Ctrl', 'Shift', 'B']);
    expect(keyNames('Ctrl+-')).toEqual(['Ctrl', '-']);
    expect(keyNames('F1')).toEqual(['F1']);
    expect(keyText('back')).toBe('Alt+←');
  });
});

it('서재의 키가 DESIGN.md 10장의 표와 같고, 바꿀 수 있는 키에 들어 있지 않다', () => {
  const design = readFileSync('docs/DESIGN.md', 'utf8');
  const table = design.slice(
    design.indexOf('서재의 책 사이에서 듣는 키'),
    design.indexOf('키 바꾸기(KEY-04, #227)\n- 동작마다'),
  );
  const rows = [...table.matchAll(/^\| 서재 \| (.+) \| (.+) \|$/gm)].map(([, name, keys]) => [
    name,
    keys.split(' '),
  ]);
  expect(rows).toEqual(
    shelfKeys.flat().map(({ name, keys }) => [text(`keys.shelf.${name}`), [...keys]]),
  );
  expect(rows).toHaveLength(4);
  expect(actionOf(new KeyboardEvent('keydown', { key: 'Enter', altKey: true }))).toBeNull();
});
