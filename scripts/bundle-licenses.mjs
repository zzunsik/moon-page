#!/usr/bin/env node
// 앱에 들어가는 글꼴마다 라이선스 전문이 함께 들어가는지 본다(TYPO-01, SIL OFL 1.1 조건 2).
// Tauri는 빌드한 dist/를 그대로 앱에 넣는다. 그래서 `vite build` 뒤에 그 폴더를 본다.
//
// 사용: node scripts/bundle-licenses.mjs [폴더]
// 종료 코드: 0 통과, 1 검사 실패.

import './node-version.mjs';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

/** 글꼴 파일 이름의 앞부분과, 함께 들어가야 하는 라이선스 파일. */
const licenses = {
  MaruBuri: ['MaruBuri-OFL.txt'],
  Pretendard: ['Pretendard-OFL.txt', 'Pretendard-sources-OFL.txt'],
};

/** 문제를 적은 문장들. 없으면 빈 배열이다. */
export function findProblems(dir) {
  if (!existsSync(dir)) return [`폴더가 없다: ${dir}. npm run build를 먼저 돌린다.`];
  const fonts = readdirSync(dir, { recursive: true })
    .map((path) => basename(path))
    .filter((name) => /\.(otf|ttf|ttc|woff2?)$/i.test(name));
  const families = new Set(fonts.map((name) => name.split('-')[0]));
  const problems = Object.keys(licenses)
    .filter((family) => !families.has(family))
    .map((family) => `글꼴이 들어 있지 않다: ${family}`);
  for (const family of families) {
    if (!Object.hasOwn(licenses, family)) {
      problems.push(`라이선스를 정하지 않은 글꼴이다: ${family}`);
      continue;
    }
    for (const name of licenses[family]) {
      const path = join(dir, 'licenses', name);
      const license = existsSync(path) ? readFileSync(path, 'utf8') : '';
      const whole =
        /^Copyright /m.test(license) &&
        /SIL OPEN FONT LICENSE Version 1\.1/i.test(license) &&
        license.includes('OTHER DEALINGS IN THE FONT SOFTWARE.');
      if (!whole) problems.push(`${family}의 라이선스 전문이 없다: licenses/${name}`);
    }
  }
  return problems;
}

if (import.meta.main) {
  const problems = findProblems(process.argv[2] ?? 'dist');
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
  console.log('글꼴의 라이선스가 모두 들어 있다.');
}
