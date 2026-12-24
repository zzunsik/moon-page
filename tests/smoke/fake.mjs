// 연기 시험을 앱과 드라이버, NVDA 없이 돌려 보는 흉내(scripts/smoke-cleanup.test.mjs, smoke-input-cleanup.test.mjs).
// `node --import`로 먼저 읽힌다. `FAKE_FAILURE`에 실패시킬 것을 쉼표로 이어 적는다: `button`은 첫 단추를 찾지 못하고,
// `nvda`는 NVDA가 뜨지 않는다. `close`는 앱을, `input`은 입력용 PowerShell을 닫다가, `scale`은 배율을 되돌리다가 실패한다.

import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = JSON.stringify(join(tmpdir(), 'moon-page-fake-')); // 플랫폼을 바꾸면 임시 폴더를 찾지 못한다
Object.defineProperty(process, 'platform', { value: 'win32' });
process.env.CI = 'true';

const fails = `const fails = (what) => (process.env.FAKE_FAILURE ?? '').split(',').includes(what);`;

const launch = `${fails}
import { mkdtempSync, rmSync } from 'node:fs';
export const application = 'moon-page';
export const makeDataDir = () => {
  console.log('[흉내] 폴더를 만듦');
  return mkdtempSync(${folder});
};
export const removeDataDir = (dir) => {
  rmSync(dir, { recursive: true, force: true });
  console.log('[흉내] 폴더를 지움');
};
export const waitForNoApp = async () => {};
export async function launchApp() {
  // 진짜 드라이버처럼 닫을 때까지 시험 프로세스를 붙잡는다.
  const running = setInterval(() => {}, 1_000);
  console.log('[흉내] 앱을 띄움');
  return {
    driver: {
      wait: async () => {
        if (fails('button')) throw new Error('흉내: 첫 단추가 없다');
        return { click: async () => {} };
      },
    },
    close: async () => {
      clearInterval(running);
      console.log('[흉내] 앱을 닫음');
      if (fails('close')) throw new Error('흉내: 닫은 뒤에도 프로세스가 남았다');
    },
  };
}`;

// 진짜 Guidepup도 NVDA가 떠 있지 않으면 stop이 실패한다.
const guidepup = `
export const nvda = {
  start: async () => { throw new Error('흉내: NVDA가 뜨지 않았다'); },
  stop: async () => { throw new Error('흉내: NVDA가 떠 있지 않다'); },
};`;

const input = `${fails}
export function openInput() {
  // 진짜 PowerShell처럼 닫을 때까지 시험 프로세스를 붙잡는다.
  const running = setInterval(() => {}, 1_000);
  console.log('[흉내] 입력을 띄움');
  return {
    close: async () => {
      clearInterval(running);
      console.log('[흉내] 입력을 닫음');
      if (fails('input')) throw new Error('흉내: 입력을 닫지 못했다');
    },
  };
}`;

// 읽은 값은 늘 0이다. Windows의 설정을 바꾸는 명령은 시험이 볼 수 있게 적는다.
const connections = `${fails}
export const powershell = (script) => {
  const change = /\\b(Resize|Scale|Set-WinUserLanguageList)\\b[^;\\n]*$/.exec(script.trim());
  if (change) console.log('[흉내] ' + change[0]);
  return change?.[1] === 'Scale' && fails('scale') ? '1' : '0';
};`;

const fakes = [
  [/\/launch\.mjs$/, launch],
  [/\/input\.mjs$/, input],
  [/\/connections\.mjs$/, connections],
  [/^node:child_process$/, `export const execFile = (file, args, options, done) => done(null);`],
  [/^@guidepup\/guidepup$/, guidepup],
];

registerHooks({
  resolve(specifier, context, next) {
    const fake =
      context.parentURL?.includes('/tests/smoke/') &&
      fakes.find(([pattern]) => pattern.test(specifier));
    if (!fake) return next(specifier, context);
    return { url: `data:text/javascript,${encodeURIComponent(fake[1])}`, shortCircuit: true };
  },
});
