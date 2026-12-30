import type { Page } from '@playwright/test';
import { expect, test } from './screens';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const checkbox = (page: Page, name: RegExp) => page.getByRole('checkbox', { name });
const calls = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]') as unknown[];
const titles = (page: Page) => page.locator('li .open .title').allTextContents();
const files = (page: Page) => page.locator('[data-volume] .name').allTextContents();
const workPanel = (page: Page) => page.getByRole('complementary', { name: '작품 정보' });

const [one, two, three] = ['1-100화', '101-200화', '201-250화'].map(
  (part) => `소금바람 연대기 ${part}`,
);

async function openWork(page: Page, query = '') {
  await page.goto(`/app.html?library=6&works${query}`);
  await button(page, '소금바람 연대기 작품 정보').click();
  await expect(workPanel(page)).toBeVisible();
}

/** 책 정보에서 묶기를 시작한다. */
async function startPicking(page: Page, title = '달빛 정류장') {
  await button(page, `${title} 책 정보`).click();
  await button(page, '작품으로 묶기').click();
}

test('책을 골라 작품으로 묶으면 한 칸이 되고 순서를 볼 수 있다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await startPicking(page);

  await expect(checkbox(page, /^달빛 정류장/)).toBeFocused();
  await expect(checkbox(page, /^달빛 정류장/)).toBeChecked();
  await expect(button(page, '묶기')).toBeDisabled();
  await checkbox(page, /^별을 세는 밤/).click();
  await expect(page.getByRole('status').getByText('2권 고름')).toBeVisible();
  await button(page, '묶기').click();
  const dialog = page.getByRole('dialog', { name: '작품으로 묶기' });
  await expect(dialog.getByLabel('작품 제목')).toBeFocused();
  await expect(dialog).not.toContainText('이미 다른 작품에');
  await dialog.getByLabel('작품 제목').fill('밤 연작');
  await page.keyboard.press('Enter');

  await expect(workPanel(page).getByRole('heading', { name: '밤 연작' })).toBeVisible();
  expect(await files(page)).toEqual(['달빛 정류장', '별을 세는 밤']);
  expect(await titles(page)).toContain('밤 연작');
  expect(await titles(page)).not.toContain('별을 세는 밤');
  await expect(page.getByText('6권', { exact: true })).toBeVisible();
  const [[command, args]] = (await calls(page)) as [[string, { title: string; books: number[] }]];
  expect(command).toBe('work_create');
  expect(args.title).toBe('밤 연작');
  expect(args.books).toHaveLength(2);
});

test('제목이 비었거나 너무 길면 묶지 않고 칸 아래에 알린다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await startPicking(page);
  await checkbox(page, /^별을 세는 밤/).click();
  await button(page, '묶기').click();
  const title = page.getByLabel('작품 제목');

  await title.fill(' ');
  await page.keyboard.press('Enter');
  await expect(title).toHaveAccessibleDescription('제목을 입력하세요.');
  expect(await calls(page)).toEqual([]);
  await title.fill('가'.repeat(501));
  await page.keyboard.press('Enter');

  await expect(title).toHaveAccessibleDescription('작품 제목은 500자까지 쓸 수 있습니다.');
  await expect(title).toBeFocused();
  await title.fill('🌙'.repeat(500));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(workPanel(page)).toBeVisible();
});

test('고르기를 Esc나 취소로 그만두면 그대로고 초점이 고르던 책에 있다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  for (const cancel of [() => page.keyboard.press('Escape'), () => button(page, '취소').click()]) {
    await startPicking(page);
    await expect(checkbox(page, /^달빛 정류장/)).toBeFocused();
    await cancel();
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await expect(button(page, '달빛 정류장 42% · 어제')).toBeFocused();
  }
  expect(await calls(page)).toEqual([]);
});

test('고르기는 키보드로 되고 책을 열지 않는다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await startPicking(page);

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await expect(page.getByText('2권 고름')).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Space');

  await expect(page.getByText('1권 고름')).toBeVisible();
  await expect(checkbox(page, /^달빛 정류장/)).not.toBeChecked();
  expect(await calls(page)).toEqual([]);
});

test('다른 작품에 든 책을 묶으면 그 묶음이 없어진다고 먼저 알린다', async ({ page }) => {
  await page.goto('/app.html?library=6&works');
  await startPicking(page);
  await checkbox(page, /^소금바람 연대기/).click();
  await expect(page.getByText('4권 고름')).toBeVisible();
  await button(page, '묶기').click();

  const dialog = page.getByRole('dialog', { name: '작품으로 묶기' });
  await expect(dialog).toContainText(
    '"소금바람 연대기"의 파일 3개가 옮겨 오고, "소금바람 연대기" 묶음은 없어집니다.',
  );
  await dialog.getByLabel('작품 제목').fill('모음');
  await page.keyboard.press('Enter');

  await expect(workPanel(page)).toContainText('파일 4개');
  expect(await titles(page)).toContain('모음');
  expect(await titles(page)).not.toContain('소금바람 연대기');
});

test('작품에 파일을 더하면 끝에 붙고 묻지 않는다', async ({ page }) => {
  await openWork(page);
  await button(page, '파일 더하기').click();
  await expect(page.getByText('"소금바람 연대기"에 더할 책을 고르세요.')).toBeVisible();
  await expect(checkbox(page, /^소금바람 연대기/)).toHaveCount(0);
  await expect(button(page, '더하기')).toBeDisabled();
  await checkbox(page, /^별을 세는 밤/).click();
  await button(page, '더하기').click();

  await expect(workPanel(page)).toContainText('파일 4개');
  expect(await files(page)).toEqual([one, two, three, '별을 세는 밤']);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test.describe('순서 바꾸기', () => {
  const ways: Record<string, (page: Page) => Promise<void>> = {
    끌기: async (page) => {
      const grip = page.locator('[data-volume="9"] .grip');
      const target = await page.locator('[data-volume="7"]').boundingBox();
      await grip.hover();
      await page.mouse.down();
      await page.mouse.move(target!.x + 10, target!.y + 5, { steps: 8 });
      await page.mouse.up();
    },
    'Alt+↑': async (page) => {
      await button(page, `${three} 열기`).focus();
      await page.keyboard.press('Alt+ArrowUp');
      await page.keyboard.press('Alt+ArrowUp');
      await expect(button(page, `${three} 열기`)).toBeFocused();
    },
    단추: async (page) => {
      await button(page, `${three} 위로`).click();
      await button(page, `${three} 위로`).click();
      await expect(button(page, `${three} 위로`)).toBeDisabled();
    },
  };
  for (const [name, move] of Object.entries(ways)) {
    test(`${name}로 셋째를 첫째로 옮기고 알린다`, async ({ page }) => {
      await openWork(page);
      await move(page);

      await expect(page.getByRole('status').getByText('1번째로 옮김')).toBeAttached();
      expect(await files(page)).toEqual([three, one, two]);
      await expect
        .poll(async () => (await calls(page)).at(-1))
        .toEqual(['work_reorder', { work: 1, books: [9, 7, 8] }]);
      // 저장된 순서로 다시 열린다. 읽던 책은 이제 셋째다.
      await button(page, '닫기').click();
      await button(page, '소금바람 연대기 작품 정보').click();
      expect(await files(page)).toEqual([three, one, two]);
      await expect(workPanel(page)).toContainText('3/3 파일');
    });
  }

  test('끌다가 Esc를 누르면 제자리로 돌아가고 패널은 열려 있다', async ({ page }) => {
    await openWork(page);
    const target = await page.locator('[data-volume="7"]').boundingBox();
    await page.locator('[data-volume="9"] .grip').hover();
    await page.mouse.down();
    await page.mouse.move(target!.x + 10, target!.y + 5, { steps: 8 });
    await expect.poll(() => files(page)).toEqual([three, one, two]);
    await page.keyboard.press('Escape');
    await page.mouse.up();

    expect(await files(page)).toEqual([one, two, three]);
    await expect(workPanel(page)).toBeVisible();
    expect(await calls(page)).toEqual([]);
  });

  test('저장하는 동안 또 옮기면 마지막 순서까지 저장한다', async ({ page }) => {
    await openWork(page, '&work_ms=150');
    await button(page, `${one} 열기`).focus();
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Alt+ArrowDown');
    expect(await files(page)).toEqual([two, three, one]);

    await expect
      .poll(async () => (await calls(page)).at(-1))
      .toEqual(['work_reorder', { work: 1, books: [8, 9, 7] }]);
    await expect(workPanel(page)).toContainText('1/3 파일');
    expect(await files(page)).toEqual([two, three, one]);
  });

  test('저장하지 못하면 알리고 앞의 순서로 돌아간다', async ({ page }) => {
    await openWork(page, '&work_reorder=db_unavailable');
    await button(page, `${one} 아래로`).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await files(page)).toEqual([one, two, three]);
  });

  /** 줄의 손잡이를 눌러 `to`의 바깥쪽 끝까지 끈다. */
  async function dragTo(page: Page, from: number, to: number) {
    const grip = (await page.locator(`[data-volume="${from}"] .grip`).boundingBox())!;
    const target = (await page.locator(`[data-volume="${to}"]`).boundingBox())!;
    const x = grip.x + grip.width / 2;
    const y = target.y + (from < to ? target.height - 4 : 4);
    await page.mouse.move(x, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 8 });
    return { x, y };
  }
  const lifted = (page: Page) => page.locator('.lifted');
  const names: Record<number, string> = { 7: one, 8: two, 9: three };
  const directions = [
    [7, 8, [8, 7, 9]],
    [7, 9, [8, 9, 7]],
    [8, 9, [7, 9, 8]],
    [8, 7, [8, 7, 9]],
    [9, 8, [7, 9, 8]],
    [9, 7, [9, 7, 8]],
  ] as const;
  const places: Record<string, (at: { x: number; y: number }) => [number, number]> = {
    '손잡이 위': ({ x, y }) => [x, y],
    '손잡이 밖': ({ x, y }) => [x + 90, y],
    '창 밖': ({ y }) => [4000, y],
  };
  for (const [place, away] of Object.entries(places)) {
    test(`어느 줄을 어느 쪽으로 끌든 ${place}에서 놓으면 저장된다`, async ({ page }) => {
      for (const [from, to, books] of directions) {
        await openWork(page);
        const at = await dragTo(page, from, to);
        await page.mouse.move(...away(at), { steps: 4 });
        await page.mouse.up();

        const label = `${from} → ${to}`;
        await expect(lifted(page), label).toHaveCount(0);
        await expect
          .poll(() => calls(page), label)
          .toEqual([['work_reorder', { work: 1, books: [...books] }]]);
        expect(await files(page), label).toEqual(books.map((book) => names[book]));
        // 이어서 단추로도 옮길 수 있다.
        await button(page, `${names[books[0]]} 아래로`).click();
        await expect
          .poll(async () => (await calls(page)).at(-1), label)
          .toEqual(['work_reorder', { work: 1, books: [books[1], books[0], books[2]] }]);
      }
    });
  }

  const interruptions: Record<string, (page: Page) => Promise<unknown>> = {
    'Esc를 누르면': (page) => page.keyboard.press('Escape'),
    '다른 창으로 가면': (page) => page.evaluate(() => dispatchEvent(new Event('blur'))),
    '서재 목록을 다시 받으면': async (page) => {
      const event = { type: 'files_added', added: 1, existing: 0, failed: 0 };
      await page.evaluate(
        (detail) => dispatchEvent(new CustomEvent('app-event', { detail })),
        event,
      );
      await expect(page.getByText('10권', { exact: true })).toBeVisible();
    },
  };
  for (const [name, interrupt] of Object.entries(interruptions)) {
    test(`끄는 중에 ${name} 되돌리고 뜬 줄을 남기지 않는다`, async ({ page }) => {
      for (const [from, to] of directions) {
        await openWork(page);
        const { x, y } = await dragTo(page, from, to);
        await expect(lifted(page)).toHaveCount(1);
        await interrupt(page);

        const label = `${from} → ${to}`;
        await expect(lifted(page), label).toHaveCount(0);
        expect(await files(page), label).toEqual([one, two, three]);
        // 아직 누르고 있는 포인터를 더 움직이거나 놓아도 옮기지 않는다.
        await page.mouse.move(x, y - 30, { steps: 3 });
        await page.mouse.up();
        expect(await files(page), label).toEqual([one, two, three]);
        expect(await calls(page), label).toEqual([]);
        await button(page, `${one} 아래로`).click();
        expect(await files(page), label).toEqual([two, one, three]);
      }
    });
  }

  test('놓은 것을 알지 못했어도 포인터가 돌아오면 줄을 내려놓는다', async ({ page }) => {
    await openWork(page);
    const { x, y } = await dragTo(page, 7, 9);
    await page.evaluate(() => {
      const swallow = (event: Event) => event.stopImmediatePropagation();
      for (const type of ['pointerup', 'lostpointercapture']) {
        addEventListener(type, swallow, { capture: true });
      }
    });
    await page.mouse.up();
    await page.mouse.move(x - 40, y - 60, { steps: 3 });
    await expect(lifted(page)).toHaveCount(0);
    expect(await files(page)).toEqual([two, three, one]);
  });

  for (const end of ['touchEnd', 'touchCancel'] as const) {
    test(`손가락으로 아래로 끌다가 끝난다: ${end}`, async ({ page }) => {
      await openWork(page);
      const grip = (await page.locator('[data-volume="7"] .grip').boundingBox())!;
      const target = (await page.locator('[data-volume="9"]').boundingBox())!;
      const touch = await page.context().newCDPSession(page);
      const send = (type: 'touchStart' | 'touchMove', x: number, y: number) =>
        touch.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x, y }] });
      const x = grip.x + grip.width / 2;
      const [top, bottom] = [grip.y + grip.height / 2, target.y + target.height - 4];
      await send('touchStart', x, top);
      for (let step = 1; step <= 8; step++) {
        await send('touchMove', x + step * 10, top + ((bottom - top) * step) / 8);
      }
      await expect(lifted(page)).toHaveCount(1);
      await expect.poll(() => files(page)).toEqual([two, three, one]);
      await touch.send('Input.dispatchTouchEvent', { type: end, touchPoints: [] });

      await expect(lifted(page)).toHaveCount(0);
      const dropped = end === 'touchEnd';
      await expect.poll(() => files(page)).toEqual(dropped ? [two, three, one] : [one, two, three]);
      expect(await calls(page)).toEqual(
        dropped ? [['work_reorder', { work: 1, books: [8, 9, 7] }]] : [],
      );
    });
  }

  test('끄는 중에 다른 손가락을 움직이고 떼어도 첫 손가락만 따라간다', async ({ page }) => {
    await openWork(page);
    const middle = async (selector: string) => {
      const { x, y, width, height } = (await page.locator(selector).boundingBox())!;
      return { x: x + width / 2, y: y + height / 2 };
    };
    const grip = await middle('[data-volume="7"] .grip');
    const rows = [await middle('[data-volume="7"]'), await middle('[data-volume="9"]')];
    // 어느 손가락의 어떤 이벤트가 목록에 왔는지 적는다. 오지 않으면 아무것도 확인하지 못한다.
    await page.evaluate(() => {
      const log: string[] = [];
      Object.assign(globalThis, { pointerLog: log });
      for (const type of ['pointermove', 'pointerup']) {
        document
          .querySelector('[data-volume]')!
          .parentElement!.addEventListener(
            type,
            (event) => log.push(`${type} ${(event as PointerEvent).isPrimary ? '첫째' : '둘째'}`),
            { capture: true },
          );
      }
    });
    const log = () =>
      page.evaluate(() => (globalThis as unknown as { pointerLog: string[] }).pointerLog);

    const touch = await page.context().newCDPSession(page);
    type Point = { x: number; y: number };
    const send = (type: string, first?: Point, second?: Point) =>
      touch.send('Input.dispatchTouchEvent', {
        type: type as 'touchMove',
        touchPoints: [first, second].flatMap((at, id) => (at ? [{ ...at, id }] : [])),
      });
    const held = { x: grip.x, y: grip.y + 12 };
    await send('touchStart', grip);
    await send('touchMove', held);
    await expect(page.locator('.lifted')).toHaveCount(1);
    const place = await page.locator('.lifted').boundingBox();

    await send('touchStart', held, rows[0]);
    for (let step = 1; step <= 8; step++) {
      const y = rows[0].y + ((rows[1].y + 10 - rows[0].y) * step) / 8;
      await send('touchMove', held, { x: rows[0].x, y });
    }
    await expect.poll(log).toContain('pointermove 둘째');
    expect(await files(page)).toEqual([one, two, three]);
    expect(await page.locator('.lifted').boundingBox()).toEqual(place);

    // 둘째 손가락만 뗀다.
    await send('touchEnd', undefined, { x: rows[0].x, y: rows[1].y + 10 });
    await expect.poll(log).toContain('pointerup 둘째');
    await expect(page.locator('.lifted')).toHaveCount(1);

    // 첫 손가락으로 이어서 끌고 놓는다.
    await send('touchMove', { x: grip.x, y: rows[1].y + 10 });
    await expect.poll(() => files(page)).toEqual([two, three, one]);
    expect(await calls(page)).toEqual([]);
    await send('touchEnd');
    await expect(page.locator('.lifted')).toHaveCount(0);
    await expect.poll(() => calls(page)).toEqual([['work_reorder', { work: 1, books: [8, 9, 7] }]]);
  });

  for (const [end, name, way, back, order] of [
    ['맨 위', three, '위로', 'ArrowDown', [one, three, two]],
    ['맨 아래', one, '아래로', 'ArrowUp', [two, one, three]],
  ] as const) {
    test(`단추로 ${end}까지 옮기면 초점이 파일 이름으로 가고 키로 이어서 옮긴다`, async ({
      page,
    }) => {
      await openWork(page);
      await button(page, `${name} ${way}`).click();
      await expect(button(page, `${name} ${way}`)).toBeFocused();
      await button(page, `${name} ${way}`).click();
      await expect(button(page, `${name} ${way}`)).toBeDisabled();
      await expect(button(page, `${name} 열기`)).toBeFocused();

      await page.keyboard.press(`Alt+${back}`);
      expect(await files(page)).toEqual(order);
      await expect(button(page, `${name} 열기`)).toBeFocused();
    });
  }
});

test.describe('뺀 책이 있는 작품', () => {
  const dialog = (page: Page) => page.getByRole('dialog', { name: '작품으로 묶기' });

  /** 작품에서 책을 뺀다. `forget`이면 읽기 기록도 지운다. */
  async function removeVolume(page: Page, name: string, forget: boolean) {
    await button(page, `${name} 책 정보`).click();
    await button(page, '서재에서 빼기').click();
    const dialog = page.getByRole('dialog');
    if (forget) await dialog.getByRole('checkbox', { name: '읽기 기록도 지우기' }).check();
    await dialog.getByRole('button', { name: '빼기' }).click();
    await expect(dialog).toHaveCount(0);
  }

  test('보통 책으로 보여도 묶기 전에 원래 작품이 없어진다고 알린다', async ({ page }) => {
    await openWork(page);
    await removeVolume(page, three, true);
    await removeVolume(page, two, false);
    await expect(button(page, `${one} 다 읽음`)).toBeVisible();

    await startPicking(page);
    await checkbox(page, new RegExp(`^${one}`)).click();
    await button(page, '묶기').click();

    await expect(dialog(page)).toContainText(
      '"소금바람 연대기"의 파일 1개가 옮겨 오고, "소금바람 연대기" 묶음은 없어집니다.',
    );
    await expect(dialog(page)).toContainText(
      '서재에서 뺀 파일 1개는 다시 넣어도 이 작품으로 돌아오지 않습니다.',
    );
    await button(page, '취소').last().click();
    expect((await calls(page)).filter((call) => (call as unknown[])[0] === 'work_create')).toEqual(
      [],
    );
  });

  test('보통 책으로 보이는 책을 다른 작품에 더할 때도 먼저 알린다', async ({ page }) => {
    await openWork(page);
    await removeVolume(page, three, true);
    await removeVolume(page, two, false);
    await startPicking(page);
    await checkbox(page, /^별을 세는 밤/).click();
    await button(page, '묶기').click();
    await dialog(page).getByLabel('작품 제목').fill('밤 연작');
    await page.keyboard.press('Enter');
    await expect(workPanel(page)).toContainText('파일 2개');

    await button(page, '파일 더하기').click();
    await checkbox(page, new RegExp(`^${one}`)).click();
    await button(page, '더하기').click();
    const adding = page.getByRole('dialog', { name: '파일 더하기' });
    await expect(adding).toContainText('"소금바람 연대기" 묶음은 없어집니다.');
    await adding.getByRole('button', { name: '더하기' }).click();

    await expect(workPanel(page)).toContainText('파일 3개');
    expect((await calls(page)).at(-1)).toEqual(['work_add', { work: 2, books: [7] }]);
  });

  test('뺀 책이 두 권이면 묶음이 남으므로 없어진다고 하지 않는다', async ({ page }) => {
    await openWork(page);
    await removeVolume(page, three, false);
    await removeVolume(page, two, false);
    await startPicking(page);
    await checkbox(page, new RegExp(`^${one}`)).click();
    await button(page, '묶기').click();

    await expect(dialog(page)).toContainText(
      '"소금바람 연대기"의 파일 1개가 옮겨 옵니다. 서재에서 뺀 파일 2개는 "소금바람 연대기" 묶음에 남습니다.',
    );
    await expect(dialog(page)).not.toContainText('없어집니다');
  });
});

test('묶음을 풀면 책과 읽던 위치가 그대로 남는다', async ({ page }) => {
  await openWork(page);
  await button(page, '묶음 풀기').click();
  const dialog = page.getByRole('dialog', { name: '작품 묶음을 풀까요?' });
  await expect(dialog).toContainText('책과 읽던 위치, 북마크는 서재에 그대로 남습니다.');
  await expect(dialog.getByRole('button', { name: '취소' })).toBeFocused();
  await dialog.getByRole('button', { name: '묶음 풀기' }).click();

  await expect(workPanel(page)).toHaveCount(0);
  await expect(page.getByText('9권', { exact: true })).toBeVisible();
  await expect(button(page, `${one} 다 읽음`)).toBeVisible();
  await expect(button(page, `${two} 28% · 오늘`)).toBeVisible();
  expect(await calls(page)).toEqual([['work_dissolve', { work: 1 }]]);
});

test('북마크한 책을 묶고 풀어도 북마크가 그 책에 남는다', async ({ page }) => {
  // 서랍이 본문을 덮지 않는 너비다.
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/app.html?library=6');
  const rows = page.getByRole('complementary').locator('.go');
  const read = async () => {
    await expect(page.locator('[data-seg]').first()).toBeAttached();
    await page.keyboard.press('Control+Shift+B');
    await expect(page.getByRole('complementary')).toBeVisible();
  };
  const leave = async () => {
    await page.keyboard.press('Control+w');
    await expect(page.getByText('6권', { exact: true })).toBeVisible();
  };
  const open = (title: string) => page.getByRole('button', { name: new RegExp(`^${title} `) });
  await open('달빛 정류장').filter({ hasNotText: '정보' }).first().dblclick();
  await read();
  await page.keyboard.press('Control+b');
  await expect(rows).toHaveCount(1);
  const snippet = await rows.textContent();
  await leave();

  await startPicking(page);
  await checkbox(page, /^별을 세는 밤/).click();
  await button(page, '묶기').click();
  await page.getByRole('dialog').getByLabel('작품 제목').fill('밤 연작');
  await page.keyboard.press('Enter');
  await button(page, '달빛 정류장 열기').dblclick();
  await read();
  await expect(rows).toHaveText([snippet!]);
  await leave();

  // 같은 작품의 다른 책에는 없다.
  await button(page, '밤 연작 작품 정보').click();
  await button(page, '별을 세는 밤 열기').dblclick();
  await read();
  await expect(rows).toHaveCount(0);
  await leave();

  await button(page, '밤 연작 작품 정보').click();
  await button(page, '묶음 풀기').click();
  await page.getByRole('dialog').getByRole('button', { name: '묶음 풀기' }).click();
  await expect(workPanel(page)).toHaveCount(0);
  await open('달빛 정류장').filter({ hasNotText: '정보' }).first().dblclick();
  await read();
  await expect(rows).toHaveText([snippet!]);
});

test('작품은 마지막으로 읽은 책을 열고 카드에 몇 번째인지 보인다', async ({ page }) => {
  await page.goto('/app.html?library=6&works');
  const card = page.getByRole('region', { name: '소금바람 연대기' });
  await expect(card).toContainText('서해인 · 2/3 파일');
  await expect(card).toContainText('49%');
  await page.keyboard.press('Enter');
  await expect.poll(() => calls(page)).toEqual([['reader_open', 8]]);

  // 다른 권을 읽고 나오면 그 권이 이어 읽을 책이다.
  await page.keyboard.press('Control+w');
  await button(page, '소금바람 연대기 작품 정보').click();
  await button(page, `${three} 열기`).dblclick();
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.keyboard.press('Control+w');
  await expect(card).toContainText('3/3 파일');
  await expect(button(page, '이어 읽기')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await calls(page)).at(-1)).toEqual(['reader_open', 9]);
});

test('작품에서 한 권의 정보를 보고 닫으면 작품으로 돌아온다', async ({ page }) => {
  await openWork(page);
  await button(page, `${one} 책 정보`).click();
  await expect(page.getByRole('complementary', { name: '책 정보' })).toBeVisible();
  await expect(page.getByLabel('제목', { exact: true })).toHaveValue(one);
  // 이미 작품에 든 책은 여기서 새로 묶지 않는다.
  await expect(button(page, '작품으로 묶기')).toHaveCount(0);
  await button(page, '닫기').click();
  await expect(workPanel(page)).toBeVisible();
});

test('권을 빼면 작품에 남은 책을 보이고 한 권만 남으면 보통 책이다', async ({ page }) => {
  await openWork(page);
  const remove = async (name: string) => {
    await button(page, `${name} 책 정보`).click();
    await button(page, '서재에서 빼기').click();
    await page.getByRole('dialog').getByRole('button', { name: '빼기' }).click();
  };
  await remove(three);
  await expect(workPanel(page)).toContainText('파일 2개');
  expect(await files(page)).toEqual([one, two]);
  await remove(two);

  await expect(page.getByRole('complementary')).toHaveAccessibleName('고른 책');
  await expect(button(page, `${one} 다 읽음`)).toBeVisible();
  await expect(page.getByText('작품', { exact: true })).toHaveCount(0);
});

test('없는 파일은 작품 안에서 다시 찾는다', async ({ page }) => {
  await openWork(page, '&works_missing=9');
  const row = page.locator('[data-volume="9"]');
  await expect(row).toContainText('파일을 찾을 수 없음');
  await button(page, `${three} 다시 찾기`).click();
  await expect(row).toContainText('1.2MB · 안 읽음');
  await expect(button(page, `${three} 열기`)).toBeFocused();
  expect(await calls(page)).toEqual([['library_relocate', { book: 9 }]]);
});

test('최소 창과 글자 200%에서도 작품 패널이 가로로 넘치지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await page.goto('/app.html?library=6&works');
  await button(page, '소금바람 연대기 작품 정보').click();
  // 작은 창에서는 패널이 본문을 덮는다.
  const panel = page.getByRole('dialog', { name: '작품 정보' });
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  const overflow = await panel.evaluate((panel) =>
    [panel, ...panel.querySelectorAll('*')]
      .filter((each) => each.getBoundingClientRect().right > innerWidth + 0.5)
      .map((each) => each.className),
  );
  expect(overflow).toEqual([]);
});
