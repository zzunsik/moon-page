// 넘기기, 설정, 창 크기, 패널, 모드를 섞어 바꿔도 읽던 자리가 남는지 정해진 순서로 본다(#31).
// 차례는 씨앗으로 정해져 늘 같다. 시험 하나로 좁히기 어려운 그리기 문제를 찾는다. 2·4번은 움직이던 쪽의 자리를
// 저장하는 결함을, 12번은 편 쪽이 숨은 채로 남는 결함을 찾은 차례다.
import type { Page } from '@playwright/test';
import { change, lastSaved, openBook, shows, visible } from './reading';
import { expect, test } from './screens';

const seeds = process.env.MIXED_SEEDS?.split(',').map(Number) ?? [2, 4, 12];

function randomFrom(seed: number): () => number {
  let state = seed * 7919;
  return () => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
}

for (const seed of seeds) {
  test(`섞어 바꿔도 읽던 자리가 보이고 글자가 잘리지 않는다: ${seed}번 차례`, async ({ page }) => {
    test.setTimeout(90_000);
    const random = randomFrom(seed);
    const pick = <T>(all: readonly T[]) => all[Math.floor(random() * all.length)];

    await page.setViewportSize({ width: 1700, height: 800 });
    const book = `${pick(['short', 'long'])}&slow=${pick([0, 40])}`;
    await openBook(page, book, { 'reader.turn_animation': seed % 2 === 0 });

    const done: string[] = [];
    for (let i = 0; i < 32; i += 1) {
      const kind = Math.floor(random() * 11);
      if (kind < 5) {
        await turnSome(page, kind < 3 ? 'key' : 'wheel');
        if (random() < 0.5) await page.waitForTimeout(400);
      }
      if (kind >= 5 || random() < 0.3) await changeSomething(page);
      await page.waitForTimeout(450);

      const at = await lastSaved(page);
      const message = done.join(' → ');
      if (at) {
        await expect.poll(() => shows(page, at), { message, timeout: 2000 }).toBe(true);
      }
      if (await page.locator('.view').count()) {
        expect((await visible(page)).cut, message).toBe('');
      }
    }

    /** 쉬지 않고 한 번에서 세 번 넘긴다. */
    async function turnSome(page: Page, by: 'key' | 'wheel') {
      const times = 1 + Math.floor(random() * 3);
      for (let i = 0; i < times; i += 1) {
        const back = random() < 0.35;
        done.push(`${by} ${back ? '이전' : '다음'}`);
        if (by === 'key') {
          await page.keyboard.press(back ? 'PageUp' : 'PageDown');
        } else {
          await page.mouse.move(600, 400);
          await page.mouse.wheel(0, back ? -100 : 100);
        }
      }
    }

    async function changeSomething(page: Page) {
      const what = Math.floor(random() * 6);
      if (random() < 0.5) await page.waitForTimeout(400);
      if (what === 0) {
        const columns = pick(['auto', '1', '2'] as const);
        done.push(`단 ${columns}`);
        await change(page, { 'reader.columns': columns });
      } else if (what === 1) {
        const size = pick([14, 17, 19, 23, 28, 32]);
        const margin = pick(['narrow', 'normal', 'wide'] as const);
        done.push(`글자 ${size}px, 여백 ${margin}`);
        await change(page, { 'typo.size': size, 'typo.margin': margin });
      } else if (what === 2) {
        const width = pick([800, 960, 1141, 1300, 1599, 1600, 1921, 2560]);
        const height = pick([600, 733, 1080]);
        done.push(`창 ${width}×${height}`);
        await page.setViewportSize({ width, height });
      } else {
        const key =
          what === 3 ? pick(['Control+,', 'Control+t']) : what === 4 ? 'Escape' : 'Control+m';
        done.push(key);
        await page.keyboard.press(key);
      }
    }
  });
}
