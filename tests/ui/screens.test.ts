import { readdirSync } from 'node:fs';
import { cases, expect, test } from './screens';

// 화면, 테마, 글자 크기를 screens.ts에서 빼면 시험이 조용히 줄어든다. 남은 기준 이미지로 그것을 잡는다.
// 기준 이미지까지 지우면 test-guard가 막는다. 기준 이미지가 없는 새 화면은 스크린샷 비교가 실패로 알린다.
test('기준 이미지마다 시험 목록에 화면이 있다', () => {
  const names = new Set(cases.map(({ name }) => `${name}.png`));
  const untested = readdirSync('tests/ui/baseline').filter((file) => !names.has(file));
  expect(untested, 'screens.ts에서 빠진 화면').toEqual([]);
});
