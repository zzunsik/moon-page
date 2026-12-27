// 읽기 화면의 쪽 넘김과 스크롤을 잰다(docs/architecture.md 13장). 빠르기는 판정하지 않고 값만 찍는다.
// 재지 못한 값이 있으면 모두 찍은 뒤 실패한다(#185).
// 화면 시험용 페이지(지어낸 책, 조각 하나가 약 43,000자)를 배포와 같은 설정으로 빌드해 쓴다.
//
//   npm run perf:web
//
// PERF_CHANNEL=msedge처럼 주면 설치된 브라우저로 잰다. 포트는 UI_TEST_PORT를 따른다.
import { chromium } from '@playwright/test';
import { build, preview } from 'vite';
import { describe, describeFrames, missing, scrollDown, turnPages } from './perf-stats.mjs';

const configFile = 'tests/ui/vite.config.ts';
/** 앱 창의 기본 크기(src-tauri/tauri.conf.json). */
const usual = { width: 960, height: 720 };
/** 서랍이 본문을 덮지 않고 비키는 창. 덮인 동안에는 이동 키를 듣지 않아 쪽이 넘어가지 않는다(#76). */
const beside = { width: 1200, height: 720 };

/** 재지 못한 것의 이름. @type {string[]} */
const unmeasured = [];

/** @param {import('@playwright/test').Page} page */
async function noteSearches(page) {
  const count = await page.evaluate(() => document.body.dataset.searches);
  if (count) console.log(`재는 동안 검색을 ${count}번 했다`);
  await page.close();
}

/** @param {import('@playwright/test').Page} page @param {string} when */
async function turn(page, when) {
  const { inside, across } = await page.evaluate(turnPages, Infinity);
  const measured = { [`${when}쪽 넘김, 장 안`]: inside, [`${when}쪽 넘김, 장 경계`]: across };
  for (const [name, values] of Object.entries(measured)) console.log(describe(name, values));
  unmeasured.push(...missing(measured));
  await noteSearches(page);
}

/** @param {import('@playwright/test').Page} page @param {string} when */
async function scroll(page, when) {
  const frames = await page.evaluate(scrollDown, Infinity);
  for (const line of describeFrames(when, frames)) console.log(line);
  unmeasured.push(...missing({ [`${when}스크롤 프레임`]: frames }));
  await noteSearches(page);
}

await build({ configFile, logLevel: 'warn' });
const server = await preview({ configFile, logLevel: 'warn' });
const browser = await chromium.launch({ channel: process.env.PERF_CHANNEL });
try {
  const site = server.resolvedUrls?.local[0];
  const context = await browser.newContext();
  console.log(`Chromium ${browser.version()}, 960×720, 헤드리스`);

  /**
   * `searching`이면 서랍을 열어 둔 채 끝나는 대로 다시 찾는다. 결과 50개가 10ms마다 온다.
   * @param {'page' | 'scroll'} mode
   * @param {boolean} searching
   * @param {{ width: number, height: number }} size
   */
  const open = async (mode, searching, size) => {
    const page = await context.newPage();
    await page.setViewportSize(size);
    const settings = encodeURIComponent(JSON.stringify({ 'reader.mode': mode }));
    await page.goto(`${site}app.html?book=full&search_ms=10&settings=${settings}`);
    await page.locator('[data-seg]').first().waitFor({ state: 'attached' });
    await page.evaluate(() => document.fonts.ready);
    if (searching) {
      await page.keyboard.press('Control+f');
      await page.getByRole('textbox').fill('이');
      await page.evaluate(() => {
        const form = /** @type {HTMLFormElement} */ (document.querySelector('aside form'));
        /** 찾는 동안에만 취소 단추가 있다. */
        const running = () => document.querySelector('aside .status button.ghost');
        const again = () => {
          if (running()) return;
          document.body.dataset.searches = String(Number(document.body.dataset.searches ?? 0) + 1);
          form.requestSubmit();
        };
        again();
        setInterval(again, 50);
      });
    }
    return page;
  };

  await turn(await open('page', false, usual), '');
  await scroll(await open('scroll', false, usual), '');
  await turn(await open('page', true, beside), `검색 중(너비 ${beside.width}) `);
  await scroll(await open('scroll', true, usual), '검색 중 ');
} finally {
  await browser.close();
  await server.close();
}

if (unmeasured.length > 0) {
  console.error(`재지 못한 값이 있습니다: ${unmeasured.join(', ')}`);
  process.exitCode = 1;
}
