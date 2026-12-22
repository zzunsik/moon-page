import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// 원 배포처(hangeul.naver.com/font)의 maruburi.zip에서 꺼낸 파일의 SHA-256.
// 예약 이름 MaruBuri는 고치지 않은 원본에만 쓸 수 있다(SIL OFL 1.1 조건 3).
it.each([
  ['MaruBuri-Regular.otf', '79451e27328ba230b6b39ab41ac039390fce3de41be2a3f745d5eb8b24f35b90'],
  ['MaruBuri-SemiBold.otf', '18dfd1167d44877a5afc1386db5f09c3ea494ab83a5adf0a64953c43c208dd21'],
])('%s은 원 배포처의 파일 그대로다', (name, sha256) => {
  const file = readFileSync(`public/fonts/maruburi/${name}`);
  expect(createHash('sha256').update(file).digest('hex')).toBe(sha256);
});

it('앱에 넣는 Pretendard 라이선스가 패키지의 것과 같다', () => {
  const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  expect(read('public/licenses/Pretendard-OFL.txt')).toBe(
    read('node_modules/pretendard/dist/LICENSE.txt'),
  );
});

it('Pretendard에 들어간 원본 글꼴의 저작권 고지가 원 저장소의 것과 같다', () => {
  // 1.3.9 배포본에 빠진 고지를 원 저장소가 커밋 0189074f에서 더했다. 그 LICENSE의 SHA-256이다.
  const license = readFileSync('public/licenses/Pretendard-sources-OFL.txt', 'utf8');
  const lf = license.replaceAll('\r\n', '\n');
  expect(createHash('sha256').update(lf).digest('hex')).toBe(
    '82e9c8a4b203261f10ddba1296422d64914ff3d4b7bd8a12896d03f0f088d70a',
  );
  for (const owner of ['Kil Hyung-jin', 'Adobe', 'The Inter Project', 'The M+ FONTS Project']) {
    expect(lf).toMatch(new RegExp(`^Copyright .*${owner.replace('+', '\\+')}`, 'm'));
  }
});

it('마루 부리 라이선스에 저작권 줄과 OFL 전문이 있다', () => {
  const license = readFileSync('public/licenses/MaruBuri-OFL.txt', 'utf8');
  expect(license).toMatch(
    /^Copyright \(c\) 2010, NAVER Corporation .*Reserved Font Name.*MaruBuri/,
  );
  expect(license).toContain('SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007');
  expect(license).toContain('OTHER DEALINGS IN THE FONT SOFTWARE.');
});
