import { expect, it } from 'vitest';
import { splitNumber } from './headings';

it.each([
  ['제12화 마지막 등불', ['제12화', ' 마지막 등불']],
  ['3장  등대', ['3장', '  등대']],
  // 번호만 있거나 번호가 없으면 한 줄이다.
  ['제12화', null],
  ['프롤로그 시작', null],
  ['12화까지의 이야기', null],
])('%s', (title, parts) => {
  expect(splitNumber(title)).toEqual(parts);
});
