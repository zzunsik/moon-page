import { describe, expect, it } from 'vitest';
import { errorAction, toAppError, type ShownCode } from './errors';
import errorCodeSource from './ipc/types/ErrorCode.ts?raw';
import { ko } from './strings/ko';

// 생성된 타입 파일에서 읽어, Rust에 코드를 더하면 문구를 빠뜨렸을 때 실패한다.
const codes = [...errorCodeSource.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/"([a-z_]+)"/g)].map(
  (match) => match[1],
);
const silent = ['index_pending', 'cancelled'];

describe('오류 문구', () => {
  it('문구를 두지 않기로 한 코드만 빼고 제목과 할 일이 있다', () => {
    expect(codes).toContain('file_not_found');
    const expected = codes
      .filter((code) => !silent.includes(code))
      .flatMap((code) => [`error.${code}.title`, `error.${code}.action`]);
    const actual = Object.keys(ko).filter((key) => key.startsWith('error.'));
    expect(actual.sort()).toEqual(expected.sort());
  });

  it('할 일은 한 문장이고 "~하세요"나 "~해 주세요"로 끝난다', () => {
    const bad = Object.entries(ko)
      .filter(([key]) => /^error\..*\.action$/.test(key))
      // 상한에 걸린 오류는 허용 범위를 알리는 문장으로 대신한다(docs/DESIGN.md 12장).
      .filter(([key]) => key !== 'error.input_too_long.action')
      .filter(([, value]) => !/^[^.]*(세요|주세요)\.$/.test(value));
    expect(bad).toEqual([]);
  });
});

describe('errorAction', () => {
  it.each<[ShownCode, boolean, string | null]>([
    ['file_not_found', false, 'relocate'],
    ['file_changed', false, 'reopen'],
    ['db_corrupt', false, 'open_data_folder'],
    ['db_restore_failed', false, 'open_data_folder'],
    ['db_migration_failed', false, 'report'],
    ['invalid_input', false, 'report'],
    ['internal', false, 'report'],
    ['file_locked', true, 'retry'],
    ['not_text', false, null],
  ])('%s(retry: %s)의 주 단추는 %s', (code, retry, expected) => {
    expect(errorAction({ code, retry })).toBe(expected);
  });
});

describe('toAppError', () => {
  it('Rust가 준 오류는 그대로 둔다', () => {
    const locked = { code: 'file_locked', retry: true };
    expect(toAppError(locked)).toEqual(locked);
    const cancelled = { code: 'cancelled', retry: false };
    expect(toAppError(cancelled)).toEqual(cancelled);
  });

  it.each([
    [new Error('달빛이 창가에 앉았다')],
    ['Command app_x not found'],
    [{ code: 'unknown_code', retry: true }],
    [null],
    [undefined],
  ])('그 밖의 값은 예상하지 못한 오류다: %s', (reason) => {
    expect(toAppError(reason)).toEqual({ code: 'internal', retry: false });
  });
});
