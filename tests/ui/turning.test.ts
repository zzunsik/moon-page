// 휠과 클릭으로 넘기기, 넘김 애니메이션(#31).
import type { Page } from '@playwright/test';
import { lastSaved, openBook, press, shows, spot, visible } from './reading';
import { scaledTest } from './scaled';
import { expect, test } from './screens';

// 마우스는 page.mouse.wheel(0, 100)으로 굴린다. 기본 설정(3줄)의 한 칸이다. DevTools는 거리와 상관없이
// wheelDelta를 120으로 보내므로 120을 넘기면 두 값이 같은 정밀 터치패드가 된다(#140).

const settled = (page: Page) => page.waitForTimeout(450);

/** 책의 첫 쪽에서 몇 쪽 넘어왔는지. 조각을 넘지 않는 만큼만 센다. */
const pageNumber = (page: Page) =>
  page.locator('.clip:not(.hidden) article').evaluate((article: HTMLElement) => {
    const { width } = article.getBoundingClientRect();
    const x = new DOMMatrix(getComputedStyle(article).transform).e;
    // -0이 나오지 않게 0을 더한다.
    return Math.round(-x / (width + parseFloat(getComputedStyle(article).columnGap))) + 0;
  });

/** 터치패드처럼 잘게 나뉜 휠을 한 프레임에 하나씩 보낸다. */
const swipe = (page: Page, deltas: number[]) =>
  page.evaluate(async (deltas) => {
    const target = document.querySelector('main')!;
    for (const deltaY of deltas) {
      // 정밀 터치패드의 wheelDelta는 움직인 거리와 같다(#140).
      const wheel = { deltaY, wheelDeltaY: -deltaY, bubbles: true, cancelable: true };
      target.dispatchEvent(new WheelEvent('wheel', wheel));
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
  }, deltas);

/** 손을 뗀 뒤 천천히 잦아드는 관성. 손가락이 흔들려 고르지 않다. */
const inertia = (peak: number, length: number) =>
  Array.from({ length }, (_, i) =>
    Math.max(1, Math.round(peak * 0.93 ** i * (i % 3 === 1 ? 0.8 : 1))),
  );

test.describe('휠', () => {
  test.beforeEach(async ({ page }) => {
    await openBook(page, 'short');
    await page.mouse.move(480, 400);
  });

  test('한 칸마다 한 쪽씩 넘기고 되돌아온다', async ({ page }) => {
    const start = await visible(page);
    await page.mouse.wheel(0, 100);
    await expect.poll(() => pageNumber(page)).toBe(1);
    await page.mouse.wheel(0, -100);
    await expect.poll(() => visible(page)).toEqual(start);
  });

  test('빠르게 여러 칸을 굴리면 굴린 만큼 넘긴다', async ({ page }) => {
    for (let i = 0; i < 3; i += 1) await page.mouse.wheel(0, 100);
    await expect.poll(() => pageNumber(page)).toBe(3);
    await settled(page);
    expect(await pageNumber(page)).toBe(3);
    const at = (await lastSaved(page))!;
    expect(await shows(page, at)).toBe(true);
  });
});

/** 합쳐진 휠. 웹뷰는 앞의 휠을 처리하는 동안 온 칸을 이벤트 하나로 합친다. */
const merged = (page: Page, ...notches: number[]) =>
  page.evaluate((notches) => {
    for (const count of notches) {
      const wheel = { deltaY: 100 * count, wheelDeltaY: -120 * count };
      const init = { ...wheel, bubbles: true, cancelable: true };
      document.querySelector('main')!.dispatchEvent(new WheelEvent('wheel', init));
    }
  }, notches);

/** 키로 한 쪽씩 넘기며 적은 쪽들. 적은 뒤 처음으로 돌아온다. */
async function pagesByKey(page: Page, turns: number) {
  const spots = [await spot(page)];
  for (let i = 0; i < turns; i += 1) {
    await press(page, 'PageDown');
    spots.push(await spot(page));
  }
  await page.keyboard.press('Control+Home');
  await expect.poll(() => spot(page)).toBe(spots[0]);
  return spots;
}

test.describe('기다리지 않고 굴린 휠', () => {
  for (const [columns, width] of [
    ['1', 960],
    ['2', 1700],
  ] as const) {
    test(`잇달아 굴린 칸마다 한 쪽씩 넘기고 되돌아온다: ${columns}단`, async ({ page }) => {
      await page.setViewportSize({ width, height: 720 });
      await openBook(page, 'full', { 'reader.columns': columns });
      const spots = await pagesByKey(page, 10);
      const session = await page.context().newCDPSession(page);
      const roll = (notches: number, deltaY: number) =>
        Promise.all(
          Array.from({ length: notches }, () =>
            session.send('Input.dispatchMouseEvent', {
              type: 'mouseWheel',
              x: 480,
              y: 400,
              deltaX: 0,
              deltaY,
            }),
          ),
        );
      await roll(10, 100);
      await settled(page);
      expect(spots.indexOf(await spot(page))).toBe(10);
      expect(await shows(page, (await lastSaved(page))!)).toBe(true);
      await roll(7, -100);
      await settled(page);
      expect(spots.indexOf(await spot(page))).toBe(3);
    });
  }

  for (const animated of [false, true]) {
    for (const slow of [0, 150]) {
      test(`조각을 여럿 넘어도 굴린 만큼 가고 그 자리를 저장한다: 애니메이션 ${animated}, 조각 ${slow}ms`, async ({
        page,
      }) => {
        await openBook(page, `tiny&slow=${slow}`, { 'reader.turn_animation': animated });
        const spots = await pagesByKey(page, 9);
        const at = async () => spots.indexOf(await spot(page));

        await merged(page, 3, 1, 2);
        await expect.poll(at).toBe(6);
        await settled(page);
        expect(await at()).toBe(6);
        expect(await shows(page, (await lastSaved(page))!)).toBe(true);
        expect((await visible(page)).cut).toBe('');

        await merged(page, -2, -2);
        await expect.poll(at).toBe(2);
        await settled(page);
        expect(await at()).toBe(2);
        expect(await shows(page, (await lastSaved(page))!)).toBe(true);
      });
    }
  }

  test('한 조각 안에서 넘긴 쪽은 다음 조각을 기다리는 동안에도 보인다', async ({ page }) => {
    await openBook(page, 'short&hold');
    // 첫 장은 세 쪽이 넘는다. 두 쪽은 바로 넘기고 나머지는 조각이 와야 넘긴다.
    const count = await page.locator('.clip:not(.hidden) article').evaluate((article) => {
      const { width } = article.getBoundingClientRect();
      return Math.round((article.scrollWidth + 48) / (width + 48));
    });
    await merged(page, count + 1);
    await expect.poll(() => pageNumber(page)).toBe(count - 1);
    const at = await lastSaved(page);
    expect(at, '넘긴 쪽의 자리를 저장했다').toBeDefined();
    expect(await shows(page, at!)).toBe(true);
    const seg = await page.locator('.clip:not(.hidden) article').getAttribute('data-seg');
    await page.evaluate(() => dispatchEvent(new Event('segment-go')));
    await expect
      .poll(() => page.locator('.clip:not(.hidden) article').getAttribute('data-seg'))
      .not.toBe(seg);
    expect(await pageNumber(page)).toBe(1);
  });

  test('기다리는 동안 반대로 굴리면 나중에 굴린 쪽으로 간다', async ({ page }) => {
    await openBook(page, 'short&hold');
    await merged(page, 2);
    await expect.poll(() => pageNumber(page)).toBe(2);
    await merged(page, 9);
    await settled(page);
    const last = await pageNumber(page);
    await merged(page, -2);
    await expect.poll(() => pageNumber(page)).toBe(last - 2);
    await page.evaluate(() => dispatchEvent(new Event('segment-go')));
    await settled(page);
    expect(await pageNumber(page)).toBe(last - 2);
  });

  test('누르고 있는 키는 조각을 기다리는 동안 쌓이지 않는다', async ({ page }) => {
    await openBook(page, 'tiny&hold');
    await page.evaluate(() => {
      for (let i = 0; i < 10; i += 1) {
        const init = { key: 'PageDown', repeat: i > 0, bubbles: true, cancelable: true };
        document.querySelector('main')!.dispatchEvent(new KeyboardEvent('keydown', init));
      }
    });
    await settled(page);
    await page.evaluate(() => dispatchEvent(new Event('segment-go')));
    await expect.poll(async () => (await visible(page)).text.slice(0, 3)).toBe('제2화');
    for (let i = 0; i < 4; i += 1) {
      await page.waitForTimeout(100);
      await page.evaluate(() => dispatchEvent(new Event('segment-go')));
    }
    expect((await visible(page)).text.slice(0, 3)).toBe('제2화');
  });

  test('조각을 받지 못하면 한 번만 알리고, 다시 시도하면 남은 만큼 넘긴다', async ({ page }) => {
    await openBook(page, 'tiny');
    const spots = await pagesByKey(page, 5);
    await openBook(page, 'tiny&reader_segment=file_locked');
    await merged(page, 2, 1, 1);
    const dialog = page.locator('dialog[open]');
    await expect(dialog).toHaveCount(1);
    await page.evaluate(() => dispatchEvent(new Event('recover')));
    await dialog.getByRole('button', { name: '다시 시도' }).click();
    await expect.poll(async () => spots.indexOf(await spot(page))).toBe(4);
    await settled(page);
    expect(spots.indexOf(await spot(page))).toBe(4);
    await expect(dialog).toHaveCount(0);
  });

  test('책의 처음과 끝에서 멈춘다', async ({ page }) => {
    await openBook(page, 'short');
    const start = await visible(page);
    await merged(page, 2);
    await expect.poll(() => pageNumber(page)).toBe(2);
    await merged(page, -5);
    await settled(page);
    expect(await visible(page)).toEqual(start);
    await merged(page, 1);
    await expect.poll(() => pageNumber(page)).toBe(1);

    await openBook(page, 'short&at=999999');
    const end = await visible(page);
    await merged(page, -2);
    await expect.poll(() => visible(page)).not.toEqual(end);
    await merged(page, 6);
    await settled(page);
    expect(await visible(page)).toEqual(end);
    await merged(page, -1);
    await expect.poll(() => visible(page)).not.toEqual(end);
  });
});

for (const [name, deltas, turned] of [
  ['세게 밀어 길게 이어지는 관성', [4, 18, 47, 96, 120, ...inertia(110, 70)], 1],
  ['천천히 끌기', Array(60).fill(4), 1],
  ['첫 값이 마우스 한 칸과 같은 관성', [120, ...inertia(90, 60)], 1],
  ['첫 값이 마우스 두 칸과 같은 관성', [240, ...inertia(100, 60)], 1],
  ['마우스 한 칸과 같은 값이 이어지는 관성', [120, 120, ...inertia(90, 60)], 1],
  ['살짝 스치기', [2, 5, 6, 4, 2, 1], 0],
  ['끝에서 손가락이 조금 되돌아온 것', [10, 40, 60, 30, 10, -2, -3, -1, ...inertia(30, 30)], 1],
] as [string, number[], number][]) {
  test(`터치패드로 한 번 밀면 많아야 한 쪽 넘긴다: ${name}`, async ({ page }) => {
    await openBook(page, 'short');
    await swipe(page, deltas);
    await settled(page);
    expect(await pageNumber(page)).toBe(turned);
  });
}

test('터치패드로 쉬었다 다시 밀면 또 넘기고, 반대로 밀면 되돌아온다', async ({ page }) => {
  await openBook(page, 'short');
  for (const expected of [1, 2, 3]) {
    await swipe(page, [10, 30, 50, ...inertia(40, 20)]);
    expect(await pageNumber(page)).toBe(expected);
    await page.waitForTimeout(250);
  }
  await swipe(page, [-10, -30, -50, -20]);
  expect(await pageNumber(page)).toBe(2);
});

scaledTest('배율 125%에서 휠을 "한 화면씩"으로 두어도 한 칸에 한 쪽이다', async ({ page }) => {
  await openBook(page, 'short');
  const roll = (...notches: number[]) =>
    page.evaluate((notches) => {
      for (const count of notches) {
        // 이 설정에서는 값이 배율로 나뉘어 온다. deltaMode 2는 쪽 단위라는 뜻이다(#140).
        const wheel = { deltaY: 0.8 * count, wheelDeltaY: -96 * count, deltaMode: 2 };
        const init = { ...wheel, bubbles: true, cancelable: true };
        document.querySelector('main')!.dispatchEvent(new WheelEvent('wheel', init));
      }
    }, notches);
  await roll(1);
  await expect.poll(() => pageNumber(page)).toBe(1);
  await roll(1, 1);
  await expect.poll(() => pageNumber(page)).toBe(3);
  await roll(-2);
  await expect.poll(() => pageNumber(page)).toBe(1);
  await settled(page);
  expect(await pageNumber(page)).toBe(1);
});

test('Ctrl+휠과 옆으로 미는 휠로는 넘기지 않는다', async ({ page }) => {
  await openBook(page, 'short');
  await page.mouse.move(480, 400);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 100);
  await page.keyboard.up('Control');
  await page.mouse.wheel(120, 0);
  await settled(page);
  expect(await pageNumber(page)).toBe(0);
});

test('스크롤 모드의 휠은 넘김이 아니라 굴린 만큼 스크롤한다', async ({ page }) => {
  await openBook(page, 'short', { 'reader.mode': 'scroll' });
  await page.mouse.move(480, 400);
  await page.mouse.wheel(0, 120);
  await settled(page);
  expect(await page.locator('.scroller').evaluate(({ scrollTop }) => scrollTop)).toBe(120);
});

test('열린 패널 위의 휠은 본문을 넘기지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 720 });
  await openBook(page, 'serial');
  await page.keyboard.press('Control+t');
  await page.mouse.move(150, 400);
  const before = await spot(page);
  await page.mouse.wheel(0, 360);
  await settled(page);
  expect(await spot(page)).toBe(before);
});

test.describe('클릭', () => {
  // 본문 칸은 960px라 왼쪽 320px과 오른쪽 320px이 넘기는 곳이다.
  test.beforeEach(({ page }) => openBook(page, 'short'));

  test('오른쪽 1/3은 다음 쪽, 왼쪽 1/3은 이전 쪽이고 가운데는 그대로다', async ({ page }) => {
    const click = async (x: number, expected: number) => {
      await page.mouse.click(x, 400);
      await settled(page);
      expect(await pageNumber(page), `${x}px`).toBe(expected);
    };
    await click(645, 1);
    await click(950, 2);
    await click(480, 2);
    await click(325, 2);
    await click(635, 2);
    await click(315, 1);
    await click(10, 0);
    const at = (await lastSaved(page))!;
    expect(await shows(page, at)).toBe(true);
  });

  test('두 번 클릭은 낱말을 고르고 넘기지 않는다', async ({ page }) => {
    await page.mouse.dblclick(700, 300, { delay: 30 });
    await settled(page);
    expect(await pageNumber(page)).toBe(0);
    expect(await page.evaluate(() => String(getSelection()).trim())).not.toBe('');
  });

  test('글을 끌어 고르거나, 고른 글을 푸는 클릭으로는 넘기지 않는다', async ({ page }) => {
    await page.mouse.move(700, 300);
    await page.mouse.down();
    await page.mouse.move(800, 340, { steps: 4 });
    await page.mouse.up();
    await settled(page);
    expect(await pageNumber(page)).toBe(0);
    expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(false);

    await page.mouse.click(720, 500);
    await settled(page);
    expect(await pageNumber(page)).toBe(0);
    expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
    await page.mouse.click(720, 500);
    await expect.poll(() => pageNumber(page)).toBe(1);
  });

  test('글자가 없는 곳에서 끌어도 넘기지 않는다', async ({ page }) => {
    await page.mouse.move(940, 700);
    await page.mouse.down();
    await page.mouse.move(900, 690, { steps: 4 });
    await page.mouse.up();
    await settled(page);
    expect(await pageNumber(page)).toBe(0);
  });

  test('오른쪽·가운데 단추와 조합 키를 누른 클릭으로는 넘기지 않는다', async ({ page }) => {
    await page.mouse.click(700, 400, { button: 'middle' });
    await page.keyboard.down('Shift');
    await page.mouse.click(700, 400);
    await page.keyboard.up('Shift');
    await page.evaluate(() => getSelection()!.removeAllRanges());
    await page.mouse.click(700, 400, { button: 'right' });
    await expect(page.getByRole('toolbar')).toBeVisible();
    await settled(page);
    expect(await pageNumber(page)).toBe(0);
  });

  test('막대나 패널이 열려 있으면 넘기지 않고, 닫으면 넘긴다', async ({ page }) => {
    await page.setViewportSize({ width: 1300, height: 720 });
    await page.keyboard.press('Enter');
    await page.mouse.click(1200, 400);
    await settled(page);
    expect(await pageNumber(page), '막대').toBe(0);
    await page.keyboard.press('Control+t');
    await page.mouse.click(1200, 400);
    await settled(page);
    expect(await pageNumber(page), '목차').toBe(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('toolbar')).toHaveCount(0);
    await page.mouse.click(1200, 400);
    await expect.poll(() => pageNumber(page)).toBe(1);
  });

  test('누른 직후에 막대를 부르면 넘기지 않는다', async ({ page }) => {
    await page.mouse.click(700, 400);
    await page.keyboard.press('Enter');
    await settled(page);
    expect(await pageNumber(page)).toBe(0);
  });

  test('쉬지 않고 이어서 클릭해도 누를 때마다 넘긴다', async ({ page }) => {
    // 윈도우는 0.5초 안에 다시 누르면 두 번 클릭으로 센다. 넘어간 뒤에 누른 것은 새 클릭이다.
    for (let count = 1; count <= 3; count += 1) {
      await page.mouse.move(700, 400);
      await page.mouse.down({ clickCount: count });
      await page.mouse.up({ clickCount: count });
      await expect.poll(() => pageNumber(page)).toBe(count);
    }
    expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
  });

  test('자리를 옮겨 빠르게 누르면 둘 다 넘긴다', async ({ page }) => {
    await page.mouse.click(700, 300);
    await page.mouse.click(900, 500);
    await expect.poll(() => pageNumber(page)).toBe(2);
  });

  test('토스트와 안내의 단추를 눌러도 쪽은 그대로다', async ({ page }) => {
    await openBook(page, 'short&guide');
    await page.getByRole('button', { name: '알겠습니다' }).click();
    await settled(page);
    expect(await pageNumber(page)).toBe(0);
  });

  test('스크롤 모드에서는 넘기지 않는다', async ({ page }) => {
    await openBook(page, 'short', { 'reader.mode': 'scroll' });
    await page.mouse.click(700, 400);
    await settled(page);
    expect(await page.locator('.scroller').evaluate(({ scrollTop }) => scrollTop)).toBe(0);
  });

  test('누르고 바로 서재로 나가도 오류가 없다', async ({ page }) => {
    await page.mouse.click(700, 400);
    await page.keyboard.press('Control+w');
    await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
    await settled(page);
  });
});

test.describe('넘김 애니메이션', () => {
  /** 넘긴 직후에 움직이는 것의 길이(ms)와 옮기는 거리(px). */
  const turnAndLook = (page: Page, key: string) =>
    page.evaluate(async (key) => {
      const init = { key, bubbles: true, cancelable: true };
      document.querySelector('main')!.dispatchEvent(new KeyboardEvent('keydown', init));
      await new Promise((resolve) => setTimeout(resolve));
      return document.getAnimations().map(({ effect }) => {
        const [from, to] = (effect as KeyframeEffect)
          .getKeyframes()
          .map(({ transform }) => new DOMMatrix(transform as string).e);
        return { duration: effect!.getTiming().duration as number, moved: to - from };
      });
    }, key);

  test('기본은 끔이다', async ({ page }) => {
    await openBook(page, 'short');
    expect(await turnAndLook(page, 'PageDown')).toEqual([]);
    expect(await pageNumber(page)).toBe(1);
  });

  test('켜면 150ms 안에 한 쪽 너비만큼 밀고, 조각을 넘을 때는 두 쪽이 함께 움직인다', async ({
    page,
  }) => {
    await openBook(page, 'tiny', { 'reader.turn_animation': true });
    await expect(page.locator('.clip')).toHaveCount(2);
    const { width } = (await page.locator('.view').boundingBox())!;
    const next = await turnAndLook(page, 'PageDown');
    expect(next.map(({ moved }) => moved)).toEqual([-width - 48, -width - 48]);
    for (const { duration } of next) {
      expect(duration).toBeGreaterThan(0);
      expect(duration).toBeLessThanOrEqual(150);
    }
    expect((await visibleAfter(page)).slice(0, 3)).toBe('제2화');
    const back = await turnAndLook(page, 'PageUp');
    expect(back.map(({ moved }) => moved)).toEqual([width + 48, width + 48]);
    expect((await visibleAfter(page)).slice(0, 3)).toBe('제1화');

    await openBook(page, 'short', { 'reader.turn_animation': true });
    expect((await turnAndLook(page, 'PageDown')).map(({ moved }) => moved)).toEqual([-width - 48]);
  });

  test('조각을 넘을 때 미는 동안 앞 쪽의 글도 보인다', async ({ page }) => {
    await openBook(page, 'tiny', { 'reader.turn_animation': true });
    await expect(page.locator('.clip')).toHaveCount(2);
    /** 화면에 그려진 문단. 숨긴 글은 `elementsFromPoint`에 나오지 않는다. */
    const drawn = () =>
      page.locator('.view').evaluate((view) => {
        const { left, top, width, height } = view.getBoundingClientRect();
        const found = new Set<string>();
        for (let x = 5; x < width; x += 20) {
          for (let y = 5; y < height; y += 10) {
            for (const element of document.elementsFromPoint(left + x, top + y)) {
              const paragraph = element.closest<HTMLElement>('[data-p]');
              const segment = element.closest<HTMLElement>('[data-seg]');
              if (paragraph) found.add(`${segment!.dataset.seg}:${paragraph.dataset.p}`);
            }
          }
        }
        return [...found].sort();
      });
    for (const key of ['PageDown', 'PageUp']) {
      const before = await drawn();
      expect(before.length).toBeGreaterThan(0);
      // 두 쪽이 함께 보이는 데서 멈춘다.
      await page.evaluate(async (key) => {
        const init = { key, bubbles: true, cancelable: true };
        document.querySelector('main')!.dispatchEvent(new KeyboardEvent('keydown', init));
        while (document.getAnimations().length === 0) await new Promise((done) => setTimeout(done));
        for (const animation of document.getAnimations()) {
          animation.pause();
          animation.currentTime = Number(animation.effect!.getTiming().duration) / 4;
        }
      }, key);
      const during = await drawn();
      await page.evaluate(() => document.getAnimations().forEach((each) => each.play()));
      await visibleAfter(page);
      const after = await drawn();
      expect(
        after.filter((each) => before.includes(each)),
        key,
      ).toEqual([]);
      const from = (shown: string[]) => during.filter((each) => shown.includes(each)).length;
      expect(from(before), `${key}: 앞 쪽`).toBeGreaterThan(0);
      expect(from(after), `${key}: 넘긴 쪽`).toBeGreaterThan(0);
    }
  });

  /** 움직임이 끝난 뒤에 보이는 글. */
  async function visibleAfter(page: Page) {
    await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
    return (await visible(page)).text;
  }

  test('움직이는 중에 이어서 넘겨도 끈 때와 같은 쪽에 가고 같은 곳을 저장한다', async ({
    page,
  }) => {
    const run = async (animated: boolean) => {
      await openBook(page, 'short', { 'reader.turn_animation': animated });
      await press(page, 'PageDown');
      for (const key of ['PageDown', 'PageDown', 'PageUp', 'PageDown', 'PageDown', 'PageDown']) {
        await page.keyboard.press(key);
      }
      const text = await visibleAfter(page);
      return { text, spot: await spot(page), saved: await lastSaved(page) };
    };
    expect(await run(true)).toEqual(await run(false));
  });

  // 움직이는 글의 부모를 숨겼다 보이면 Chromium이 숨긴 채로 두기도 한다. 넘기는 간격을 바꿔 가며 본다.
  for (const shape of ['short', 'tiny']) {
    test(`조각을 넘나들며 빠르게 넘겨도 편 쪽의 글이 보이고 그 자리를 저장한다: ${shape}`, async ({
      page,
    }) => {
      await openBook(page, shape, { 'reader.turn_animation': true, 'typo.size': 28 });
      const wrong = await page.evaluate(async () => {
        const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
        const press = (key: string) =>
          document
            .querySelector('main')!
            .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        // 마우스에 닿지 않게 해 둔 글도 화면에 그려지는지 본다.
        const sheet = new CSSStyleSheet();
        sheet.replaceSync('.clip, .clip * { pointer-events: auto !important; }');
        document.adoptedStyleSheets.push(sheet);
        const view = document.querySelector('.view')!.getBoundingClientRect();
        /** 화면에 글이 비치는 조각. 불투명한 바탕에 덮인 것은 뺀다. */
        const drawn = () => {
          const found = new Set<Element>();
          for (let x = 10; x < view.width; x += 150) {
            for (let y = 8; y < view.height; y += 60) {
              for (const each of document.elementsFromPoint(view.left + x, view.top + y)) {
                if (each.closest('[data-p]') && each.checkVisibility({ opacityProperty: true }))
                  found.add(each.closest('.clip')!);
                if (/^rgb\(/.test(getComputedStyle(each).backgroundColor)) break;
              }
            }
          }
          return found;
        };
        const wrong: string[] = [];
        for (let turn = 0; turn < 160; turn += 1) {
          press(turn % 16 < 9 ? 'PageDown' : 'PageUp');
          await wait((turn * 37) % 170);
          const seen = drawn();
          for (const clip of document.querySelectorAll('.clip')) {
            const shown = !clip.classList.contains('hidden') || clip.classList.contains('leaving');
            const { visibility } = getComputedStyle(clip.querySelector('[data-p]')!);
            if (shown && visibility !== 'visible') wrong.push(`${turn}: ${visibility}`);
            if (!shown && seen.has(clip)) wrong.push(`${turn}: 숨은 조각이 비친다`);
          }
          // 다 움직였으면 편 쪽의 글이 그려져 있다.
          if (document.getAnimations().length === 0) {
            const current = document.querySelector('.clip:not(.hidden)')!;
            if (!seen.has(current)) wrong.push(`${turn}: 편 쪽의 글이 없다`);
          }
          // 저장한 자리는 움직임이 끝난 뒤의 쪽에 있어야 한다. 움직이는 만큼은 빼고 본다.
          const saved = JSON.parse(document.documentElement.dataset.reads!).at(-1);
          if (saved[0] !== 'save') continue;
          const article = document.querySelector<HTMLElement>('.clip:not(.hidden) article')!;
          const paragraph = article.querySelector(`[data-p="${saved[1].para}"]`)!;
          const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
          let rest = saved[1].ch;
          while (walker.nextNode() && rest >= (walker.currentNode as Text).length) {
            rest -= (walker.currentNode as Text).length;
          }
          const range = document.createRange();
          range.setStart(walker.currentNode, rest);
          range.setEnd(walker.currentNode, rest + 1);
          const x = range.getBoundingClientRect().left - article.getBoundingClientRect().left;
          const { width } = article.getBoundingClientRect();
          const page = -new DOMMatrix(article.style.transform).e / (width + 48);
          if (
            String(saved[1].seg) !== article.dataset.seg ||
            Math.floor(x / (width + 48)) !== page
          ) {
            wrong.push(`${turn}: ${page}쪽인데 ${JSON.stringify(saved[1])}을 저장했다`);
          }
        }
        return wrong;
      });
      expect(wrong).toEqual([]);
    });
  }

  test('밀리는 중에 북마크를 넣어도 넘긴 쪽의 첫 글자에 넣는다', async ({ page }) => {
    await openBook(page, 'short', { 'reader.turn_animation': true });
    for (const wait of [0, 20, 40, 60, 0, 30]) {
      const moving = await page.evaluate(async (wait) => {
        const press = (init: KeyboardEventInit) =>
          document
            .querySelector('main')!
            .dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true }));
        const sliding = () =>
          document.querySelector('.view')!.getAnimations({ subtree: true }).length;
        press({ key: 'PageDown', code: 'PageDown' });
        while (sliding() === 0) await new Promise((resolve) => setTimeout(resolve));
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        const moving = sliding();
        press({ key: 'b', code: 'KeyB', ctrlKey: true });
        return moving;
      }, wait);
      expect(moving, `${wait}ms`).toBeGreaterThan(0);
      await expect(
        page.getByRole('toolbar').getByRole('button', { name: '북마크', exact: true }),
      ).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(300);
      const { at, marks } = await page.evaluate(() => {
        const shelf = JSON.parse(document.documentElement.dataset.shelf!);
        return { at: shelf.positions[1], marks: shelf.bookmarks[1] };
      });
      expect(marks.at(-1), `${wait}ms`).toBe(at);
    }
  });

  test('움직임을 줄이면 켜 두었어도 바로 넘기고, 막대와 패널도 바로 나온다', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openBook(page, 'short', { 'reader.turn_animation': true });
    expect(await turnAndLook(page, 'PageDown')).toEqual([]);
    expect(await pageNumber(page)).toBe(1);
    const moving = () =>
      page.evaluate(() =>
        document
          .getAnimations()
          .filter(({ effect }) => Number(effect!.getComputedTiming().duration) > 0),
      );
    for (const key of ['Enter', 'Control+,', 'Control+t', 'Escape', 'Escape']) {
      await page.keyboard.press(key);
      expect(await moving(), key).toEqual([]);
    }
  });

  test('설정 시트에서 켜고 끈다', async ({ page }) => {
    await openBook(page, 'short');
    await page.keyboard.press('Control+,');
    const toggle = page.getByRole('switch', { name: '넘김 애니메이션' });
    await expect(toggle).not.toBeChecked();
    await toggle.press('Space');
    await expect
      .poll(() => page.locator('html').getAttribute('data-saved'))
      .toBe('{"reader.turn_animation":true}');
    await expect(toggle).toBeChecked();
  });
});
