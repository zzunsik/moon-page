// 읽기 화면의 쪽 넘김과 스크롤을 잰다(docs/architecture.md 13장). 통과·실패를 판정하지 않고 값만 찍는다.
// 화면 시험용 페이지(지어낸 책, 조각 하나가 약 43,000자)를 배포와 같은 설정으로 빌드해 쓴다.
//
//   npm run perf:web
//
// PERF_CHANNEL=msedge처럼 주면 설치된 브라우저로 잰다. 포트는 UI_TEST_PORT를 따른다.
import { chromium } from '@playwright/test';
import { build, preview } from 'vite';

const configFile = 'tests/ui/vite.config.ts';

/** @param {number[]} values @param {number} ratio */
function percentile(values, ratio) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1)];
}

/** @param {string} name @param {number[]} values */
function report(name, values) {
  const [half, most, max] = [0.5, 0.95, 1].map((ratio) => percentile(values, ratio).toFixed(1));
  console.log(`${name}: ${values.length}번, 중앙값 ${half}ms, p95 ${most}ms, 최대 ${max}ms`);
}

/** @param {import('@playwright/test').Page} page */
async function noteSearches(page) {
  const count = await page.evaluate(() => document.body.dataset.searches);
  if (count) console.log(`재는 동안 검색을 ${count}번 했다`);
  await page.close();
}

/** @param {import('@playwright/test').Page} page @param {string} when */
async function turnPages(page, when) {
  const { inside, across } = await page.evaluate(async () => {
    const shown = () =>
      /** @type {HTMLElement} */ (document.querySelector('.clip:not(.hidden) article'));
    // 키를 누른 때부터 바뀐 화면을 그린 프레임이 끝날 때까지다.
    const painted = () =>
      new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    /** @type {number[]} */
    const inside = [];
    /** @type {number[]} */
    const across = [];
    for (let same = 0; same < 1;) {
      const [article, transform] = [shown(), shown().style.transform];
      const from = performance.now();
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true }),
      );
      await painted();
      const took = performance.now() - from;
      if (shown() !== article) across.push(took);
      else if (shown().style.transform !== transform) inside.push(took);
      else same += 1;
      // 사람이 빠르게 넘기는 정도로 쉰다. 다음 조각은 이때 미리 받는다.
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    return { inside, across };
  });
  report(`${when}쪽 넘김, 장 안`, inside);
  report(`${when}쪽 넘김, 장 경계`, across);
  await noteSearches(page);
}

/** @param {import('@playwright/test').Page} page @param {string} when */
async function scrollDown(page, when) {
  const frames = await page.evaluate(async () => {
    const scroller = /** @type {HTMLElement} */ (document.querySelector('.scroller'));
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    /** @type {number[]} */
    const frames = [];
    let last = await frame();
    for (let still = 0; still < 30;) {
      const from = scroller.scrollTop;
      scroller.scrollTop += 120;
      still = scroller.scrollTop === from ? still + 1 : 0;
      const now = await frame();
      frames.push(now - last);
      last = now;
    }
    return frames;
  });
  report(`${when}스크롤 프레임`, frames);
  const slow = frames.filter((each) => each > 33).length;
  console.log(
    `${when}33ms를 넘은 프레임: ${slow}개(${((slow / frames.length) * 100).toFixed(2)}%)`,
  );
  await noteSearches(page);
}

await build({ configFile, logLevel: 'warn' });
const server = await preview({ configFile, logLevel: 'warn' });
const browser = await chromium.launch({ channel: process.env.PERF_CHANNEL });
try {
  const site = server.resolvedUrls?.local[0];
  const context = await browser.newContext({ viewport: { width: 960, height: 720 } });
  console.log(`Chromium ${browser.version()}, 960×720, 헤드리스`);

  /**
   * `searching`이면 서랍을 열어 둔 채 끝나는 대로 다시 찾는다. 결과 50개가 10ms마다 온다.
   * @param {'page' | 'scroll'} mode
   * @param {boolean} [searching]
   */
  const open = async (mode, searching = false) => {
    const page = await context.newPage();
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

  for (const searching of [false, true]) {
    const when = searching ? '검색 중 ' : '';
    await turnPages(await open('page', searching), when);
    await scrollDown(await open('scroll', searching), when);
  }
} finally {
  await browser.close();
  await server.close();
}
