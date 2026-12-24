// 연기 시험을 앱과 드라이버, NVDA 없이 돌려 보는 흉내(scripts/smoke-cleanup.test.mjs). `node --import`로 먼저 읽힌다.
// `FAKE_FAILURE`가 무엇을 실패시킬지 정한다: `button`은 첫 단추를 찾지 못하고, `nvda`는 NVDA가 뜨지 않는다.

import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = JSON.stringify(join(tmpdir(), 'moon-page-fake-')); // 플랫폼을 바꾸면 임시 폴더를 찾지 못한다
Object.defineProperty(process, 'platform', { value: 'win32' });
process.env.CI = 'true';

const launch = `
import { mkdtempSync, rmSync } from 'node:fs';
export const application = 'moon-page';
export const makeDataDir = () => mkdtempSync(${folder});
export const removeDataDir = (dir) => rmSync(dir, { recursive: true, force: true });
export async function launchApp() {
  // 진짜 드라이버처럼 닫을 때까지 시험 프로세스를 붙잡는다.
  const running = setInterval(() => {}, 1_000);
  console.log('[흉내] 앱을 띄움');
  return {
    driver: {
      wait: async () => {
        if (process.env.FAKE_FAILURE === 'button') throw new Error('흉내: 첫 단추가 없다');
        return { click: async () => {} };
      },
    },
    close: async () => {
      clearInterval(running);
      console.log('[흉내] 앱을 닫음');
    },
  };
}`;

// 진짜 Guidepup도 NVDA가 떠 있지 않으면 stop이 실패한다.
const guidepup = `
export const nvda = {
  start: async () => { throw new Error('흉내: NVDA가 뜨지 않았다'); },
  stop: async () => { throw new Error('흉내: NVDA가 떠 있지 않다'); },
};`;

const fakes = [
  [/\/launch\.mjs$/, launch],
  [/\/connections\.mjs$/, `export const powershell = () => '0';`],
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
