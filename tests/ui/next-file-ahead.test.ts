// 화면 읽기 프로그램으로 책의 끝을 지나면 다음 파일을 읽고 열 수 있는지 본다(#204).
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { change, press, spot, visible, focusReturned } from './reading';
import { answer, expect, test, waitsFor } from './screens';

const book = mockBook('short');
const last = book.segments.at(-1)!;
const lastText = last.paragraphs.at(-1)!.t;
const finished = '소금바람 연대기 1-100화 파일을 다 읽었습니다.';
const next = '다음 파일: 소금바람 연대기 101-200화';
const missing = '다음 파일을 찾을 수 없습니다. 옮겼다면 다시 찾아 주세요.';

const card = (page: Page) => page.getByRole('region', { name: '다음 파일 이어 읽기' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const data = async <T>(page: Page, name: string, empty: string) =>
  JSON.parse((await page.locator('html').getAttribute(name)) ?? empty) as T;
const calls = (page: Page) => data<[string, unknown][]>(page, 'data-calls', '[]');
const opens = async (page: Page) =>
  (await calls(page)).filter(([name]) => name === 'reader_open').map(([, opened]) => opened);
const shelf = (page: Page) =>
  data<{ positions: Record<number, number>; finished: number[] }>(page, 'data-shelf', '{}');

/** 작품의 `volume`을 `at`에서 연다. 적지 않으면 책의 끝이다. */
async function open(
  page: Page,
  { volume = 7, query = '', at = 999_999, settings = {} as Partial<Settings> } = {},
) {
  const saved = encodeURIComponent(JSON.stringify(settings));
  await page.goto(`/app.html?book=short&open=${volume}&works&at=${at}${query}&settings=${saved}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}

/** 읽기 프로그램이 받는 본문의 글과 단추를 읽는 차례대로 적은 것. */
async function heard(page: Page): Promise<string[]> {
  const client = await page.context().newCDPSession(page);
  const { nodes } = await client.send('Accessibility.getFullAXTree');
  await client.detach();
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const read: string[] = [];
  const textOf = (id: string): string => {
    const { role, name, childIds } = byId.get(id) ?? {};
    if (role?.value === 'StaticText') return String(name?.value ?? '');
    return (childIds ?? []).map(textOf).join('');
  };
  const walk = (node: (typeof nodes)[number], inside: boolean) => {
    const role = node.ignored ? undefined : node.role?.value;
    inside ||= role === 'main';
    const button = role === 'button';
    if (inside && (button || role === 'StaticText')) {
      read.push(`${button ? '단추: ' : ''}${node.name?.value}`);
    }
    // 긴 문단은 읽는 줄마다 나뉘어 있다.
    if (inside && role === 'paragraph') read.push(textOf(node.nodeId));
    if (button || role === 'paragraph') return;
    for (const id of node.childIds ?? []) if (byId.has(id)) walk(byId.get(id)!, inside);
  };
  walk(nodes[0], false);
  return read;
}

/** 책의 마지막 문단 뒤에 읽히는 것. 맨 끝의 진행 정보("제3화 3번째 정류장 · 100%")는 뺀다. */
async function afterBook(page: Page): Promise<string[]> {
  const read = await heard(page);
  const at = read.lastIndexOf(lastText);
  expect(at, '마지막 문단이 읽힌다').toBeGreaterThan(-1);
  return read
    .slice(at + 1)
    .filter((each) => !/^(제\d화 \d번째 정류장|[· ]*\d+%|·)+$/.test(each.trim()));
}
async function expectAfterBook(page: Page, expected: string[]) {
  // 앞 장을 폈으면 마지막 장은 화면을 그린 뒤에 온다.
  await expect.poll(() => heard(page), { timeout: 15_000 }).toContain(lastText);
  await expect.poll(() => afterBook(page), { timeout: 15_000 }).toEqual(expected);
}

/**
 * 읽기 프로그램이 그 글을 읽는다. 앱에 오는 것은 글을 품은 틀마다의 스크롤뿐이다. 보이지 않으면 가운데가 틀의
 * 가운데에 오게 스크롤한다.
 */
const read = (page: Page, text: string) =>
  page.evaluate(async (text) => {
    const found = [...document.querySelectorAll('main p, main button')].find(
      (each) => each.textContent.trim() === text,
    )!;
    for (let box = found.parentElement; box; box = box.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(box);
      const scrolls = [overflowX, overflowY].some((each) => !['visible', 'clip'].includes(each));
      if (!scrolls && box !== document.scrollingElement) continue;
      const view = box.getBoundingClientRect();
      const { left, right, top, bottom } = found.getBoundingClientRect();
      if (left < view.left - 1 || right > view.right + 1)
        box.scrollLeft += (left + right - view.left - view.right) / 2;
      if (top < view.top - 1 || bottom > view.bottom + 1)
        box.scrollTop += (top + bottom - view.top - view.bottom) / 2;
    }
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  }, text);

/** 읽기 프로그램이 단추를 누른다. 키도 마우스도 아니고 누른 것만 온다. */
const activate = (page: Page, name: string) =>
  page
    .getByRole('button', { name, exact: true })
    .evaluate((each: HTMLButtonElement) => each.click());

for (const columns of ['1', '2'] as const) {
  test(`마지막 문단 다음에 다음 파일과 단추를 읽고, 누르면 열린다: ${columns}단`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1500, height: 800 });
    await open(page, { settings: { 'reader.columns': columns } });
    await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
    const before = [await spot(page), (await visible(page)).text, (await shelf(page)).positions[7]];
    const image = await page.screenshot();
    for (const text of [finished, next, '이어 읽기', lastText]) {
      await read(page, text);
      // 읽는 동안 화면은 마지막 쪽 그대로고 카드도 나오지 않는다.
      expect([
        await spot(page),
        (await visible(page)).text,
        (await shelf(page)).positions[7],
      ]).toEqual(before);
      expect((await page.screenshot()).equals(image), `${text}을 읽을 때의 화면`).toBe(true);
    }
    await expect(card(page)).toHaveCount(0);

    await activate(page, '이어 읽기');
    await expect.poll(() => opens(page)).toEqual([7, 8]);
    expect((await shelf(page)).positions[7]).toBe(before[2]);
  });
}

test('읽던 중에 단추로 건너뛰기만 해서는 쪽과 저장한 자리가 바뀌거나 다 읽은 책이 되지 않는다', async ({
  page,
}) => {
  await open(page, { volume: 8, at: last.start });
  const [finished, next] = [
    '소금바람 연대기 101-200화 파일을 다 읽었습니다.',
    '다음 파일: 소금바람 연대기 201-250화',
  ];
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  await press(page, 'PageDown');
  await page.waitForTimeout(300);
  const before = [await spot(page), await shelf(page)];
  for (const text of ['이어 읽기', next, finished]) await read(page, text);
  await page.waitForTimeout(300);
  expect([await spot(page), await shelf(page)]).toEqual(before);
  expect((await shelf(page)).finished).not.toContain(8);
});

for (const columns of ['1', '2'] as const) {
  test(`여백까지 끌어 고른 글이 다음 파일이 읽히지 않을 때와 같다: ${columns}단`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1500, height: 800 });
    await open(page, { settings: { 'reader.columns': columns } });
    await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
    const view = (await page.locator('.view').boundingBox())!;
    const [left, right] = [view.x, view.x + view.width];
    const [top, bottom] = [view.y, view.y + view.height];
    const from = { x: left + 80, y: top + 60 };
    const to = [
      [left - 60, from.y],
      [left - 60, top - 20],
      [left - 60, bottom + 10],
      [right + 60, from.y],
      [right + 60, top - 20],
      [right + 60, bottom + 10],
      [from.x, top - 20],
      [from.x, bottom + 10],
      [right - 20, bottom - 20],
    ];
    const dragAll = async () => {
      const picked: string[] = [];
      for (const [x, y] of to) {
        await page.evaluate(() => getSelection()!.removeAllRanges());
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(from.x + 50, from.y);
        await page.mouse.move(x, y);
        picked.push(await page.evaluate(() => getSelection()!.toString()));
        await page.mouse.up();
      }
      return picked;
    };
    const picked = await dragAll();
    expect(picked.every((each) => each.length > 0)).toBe(true);
    await page.evaluate(() => document.querySelector<HTMLElement>('.tail')!.remove());
    expect(await dragAll()).toEqual(picked);
  });
}

test('앞 장에서 읽어 와도, 닫았다 다시 열어도 다음 파일이 읽힌다', async ({ page }) => {
  await open(page, { at: book.segments[1].start });
  // 마지막 장이 아니면 읽히지 않는다.
  await expectAfterBook(page, []);
  await read(page, last.paragraphs[1].t);
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);

  await page.keyboard.press('Control+w');
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
  await page.evaluate(() =>
    dispatchEvent(new CustomEvent('app-event', { detail: { type: 'open_requested', book: 7 } })),
  );
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
});

test('장 색인이 끝나 글을 다시 나눠도 다음 파일이 한 번만 읽힌다', async ({ page }) => {
  await open(page, { query: '&unsplit' });
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  await page.evaluate(() =>
    dispatchEvent(new CustomEvent('book-event', { detail: { type: 'index_ready' } })),
  );
  await page.waitForTimeout(300);
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
});

test('다음 파일이 없어졌으면 그렇게 읽고, 다시 찾으면 이어 읽을 수 있다', async ({ page }) => {
  await open(page, { query: '&works_missing=8' });
  await expectAfterBook(page, [finished, next, missing, '단추: 다시 찾기']);
  await button(page, '다시 찾기').focus();
  await activate(page, '다시 찾기');
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  // 같은 단추라 읽던 자리와 초점을 잃지 않는다.
  await expect(button(page, '이어 읽기')).toBeFocused();
  await activate(page, '이어 읽기');
  await expect.poll(() => opens(page)).toEqual([7, 8]);
});

for (const [name, volume] of [
  ['작품의 마지막 파일', 9],
  ['작품에 들지 않은 책', 2],
] as const) {
  test(`${name}의 끝에서는 더 읽히는 것이 없다`, async ({ page }) => {
    await open(page, { volume, query: '&library=6' });
    // 늦게 온 것까지 본다.
    await page.waitForTimeout(500);
    await expectAfterBook(page, []);
  });
}

test('미리 묻다가 실패하면 알리지 않고, 마지막 쪽을 넘기면 다시 묻고 알린다', async ({ page }) => {
  await open(page, { query: '&reader_next_file=io' });
  await page.waitForTimeout(500);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectAfterBook(page, []);
  await page.keyboard.press('PageDown');
  await page.getByRole('dialog').getByRole('button', { name: '다시 시도' }).click();
  await expect(card(page)).toBeVisible();
});

test('미리 물은 답이 오기 전에 서재로 나가도 알리지 않고, 다시 열면 읽힌다', async ({ page }) => {
  await open(page, { query: '&next_ms=600' });
  await page.keyboard.press('Control+w');
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.evaluate(() =>
    dispatchEvent(new CustomEvent('app-event', { detail: { type: 'open_requested', book: 7 } })),
  );
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
});

test('마지막 쪽을 넘겨 나온 카드가 있으면 카드만 읽힌다', async ({ page }) => {
  await open(page);
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  await page.keyboard.press('PageDown');
  await expect(card(page)).toBeVisible();
  await expect(button(page, '이어 읽기')).toBeFocused();
  const read = await heard(page);
  expect(read.filter((each) => each === finished || each === '단추: 이어 읽기')).toEqual([
    finished,
    '단추: 이어 읽기',
  ]);
  await page.keyboard.press('PageUp');
  await expect(card(page)).toHaveCount(0);
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
});

test('Tab으로 멈추지 않고, 전체 선택과 복사에 들어가지 않는다', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    expect(await page.evaluate(() => document.activeElement!.textContent.trim())).not.toBe(
      '이어 읽기',
    );
  }
  await page.getByRole('main').focus();
  const copied = await page.evaluate(async () => {
    document.execCommand('selectAll');
    document.execCommand('copy');
    return navigator.clipboard.readText();
  });
  expect(copied).toContain(lastText);
  expect(copied).not.toContain('다음 파일');
  expect(copied).not.toContain('이어 읽기');
});

test('마지막 장을 펴서 다음 파일을 물어도 읽던 자리와 다 읽은 책은 그대로다', async ({ page }) => {
  // 책 7은 이미 다 읽은 책이다.
  await open(page, { volume: 8, at: last.start });
  const before = await shelf(page);
  expect(before.finished ?? []).not.toContain(8);
  await expectAfterBook(page, [
    '소금바람 연대기 101-200화 파일을 다 읽었습니다.',
    '다음 파일: 소금바람 연대기 201-250화',
    '단추: 이어 읽기',
  ]);
  await page.waitForTimeout(300);
  expect(await shelf(page)).toEqual(before);
});

test('초점이 가 있는 채로 쪽을 넘기면 본문이나 카드로 초점이 온다', async ({ page }) => {
  await open(page);
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  await button(page, '이어 읽기').focus();
  await page.keyboard.press('Shift+Space');
  await focusReturned(page);
  expect(await opens(page)).toEqual([7]);
  await page.keyboard.press('Control+End');
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  await button(page, '이어 읽기').focus();
  await page.keyboard.press('PageDown');
  await expect(card(page).getByRole('button', { name: '이어 읽기' })).toBeFocused();
  expect(await opens(page)).toEqual([7]);
});

test('초점이 가 있는 채로 읽다가 누른 Enter는 다음 파일을 열지 않는다', async ({ page }) => {
  await open(page, { at: last.start });
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  await button(page, '이어 읽기').focus();
  await press(page, 'PageDown');
  await focusReturned(page);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('toolbar')).toBeVisible();
  expect(await opens(page)).toEqual([7]);
});

test('스크롤 모드에서는 글 끝의 카드가 한 번만 읽히고, 모드를 바꿔도 읽힌다', async ({ page }) => {
  await open(page, { settings: { 'reader.mode': 'scroll' } });
  const inCard = [finished, next, '단추: 이어 읽기', '다음 쪽 키로도 넘어갑니다.'];
  await expectAfterBook(page, inCard);
  await change(page, { 'reader.mode': 'page' });
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  await change(page, { 'reader.mode': 'scroll' });
  await expectAfterBook(page, inCard);
});

const wheel = async (page: Page) => {
  await page.mouse.move(700, 400);
  await page.mouse.wheel(0, 120);
};
for (const [name, at, move] of [
  ['휠로 넘긴', last.start, wheel],
  ['읽기 프로그램이 앞 쪽의 글을 읽은', 999_999, (page: Page) => read(page, last.paragraphs[1].t)],
  ['창을 줄인', 999_999, (page: Page) => page.setViewportSize({ width: 700, height: 500 })],
  ['글자를 키운', 999_999, (page: Page) => change(page, { 'typo.size': 30 })],
] as const) {
  test(`단추에 초점이 있다가 ${name} 뒤의 Space는 다음 파일을 열지 않는다`, async ({ page }) => {
    await open(page, { at });
    await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
    await button(page, '이어 읽기').focus();
    const before = await visible(page);
    await move(page);
    await expect.poll(async () => (await visible(page)).text).not.toBe(before.text);
    await page.waitForTimeout(300);
    await page.keyboard.press('Space');
    await page.waitForTimeout(300);
    expect(await opens(page)).toEqual([7]);
  });
}

test('보이는 글이 그대로면 단추의 초점도 그대로다', async ({ page }) => {
  await open(page);
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  await button(page, '이어 읽기').focus();
  const before = (await visible(page)).text;
  for (const text of [lastText, finished, next, '이어 읽기']) await read(page, text);
  const { width, height } = page.viewportSize()!;
  await page.setViewportSize({ width: width + 1, height });
  await change(page, { 'reader.theme': 'dark' } as Partial<Settings>);
  await page.waitForTimeout(300);
  expect((await visible(page)).text).toBe(before);
  await expect(button(page, '이어 읽기')).toBeFocused();
});

/** 다음 파일을 처음 물은 답만 늦게 온다. */
const late = (first: { ms: number; code?: string }) =>
  `&next_first=${encodeURIComponent(JSON.stringify(first))}`;

test('미리 물은 답이 늦게 실패해도 나온 카드가 남는다', async ({ page }) => {
  await open(page, { query: late({ ms: 1200, code: 'io' }) });
  await page.keyboard.press('PageDown');
  await expect(card(page)).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(card(page)).toBeVisible();
  // 앞 장에 갔다가 돌아와도 마지막 장의 첫 쪽부터 보인다.
  await page.keyboard.press('Control+PageUp');
  await page.keyboard.press('Control+PageUp');
  await page.keyboard.press('Control+PageDown');
  await page.waitForTimeout(300);
  await expect(card(page)).toHaveCount(0);
});

test('다시 찾은 뒤에 미리 물은 답이 늦게 와도 찾은 파일을 이어 읽을 수 있다', async ({ page }) => {
  await open(page, { query: `&works_missing=8${late({ ms: 2500 })}` });
  await page.keyboard.press('PageDown');
  await card(page).getByRole('button', { name: '다시 찾기' }).click();
  await expect(card(page).getByRole('button', { name: '이어 읽기' })).toBeFocused();
  await page.waitForTimeout(3000);
  await expect(card(page).getByRole('button', { name: '이어 읽기' })).toBeFocused();
});

test('마지막 장에서 앞 장으로 돌아오면 다음 파일이 읽히지 않는다', async ({ page }) => {
  await open(page, { at: last.start });
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  await press(page, 'PageUp');
  await expect.poll(() => spot(page)).toMatch(new RegExp(`^${book.segments.at(-2)!.start} `));
  await page.waitForTimeout(300);
  expect(await heard(page)).not.toContain(finished);
  expect(await heard(page)).not.toContain('단추: 이어 읽기');
});

test('마지막 장을 편 책이 다른 책에 합쳐지면 그 책의 다음 파일이 읽힌다', async ({ page }) => {
  await open(page);
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  await page.evaluate(() =>
    dispatchEvent(
      new CustomEvent('book-event', {
        detail: { type: 'identity', kind: 'merged', book: 8, saved_byte: null },
      }),
    ),
  );
  await expectAfterBook(page, [
    '소금바람 연대기 101-200화 파일을 다 읽었습니다.',
    '다음 파일: 소금바람 연대기 201-250화',
    '단추: 이어 읽기',
  ]);
});

/** 책을 확인했다. `book`이 연 책과 다르면 그 책에 합쳤다. */
const identified = (page: Page, book: number) =>
  page.evaluate(
    (detail) => dispatchEvent(new CustomEvent('book-event', { detail })),
    book === 7
      ? { type: 'identity', kind: 'same', book, saved_byte: null }
      : { type: 'identity', kind: 'merged', book, saved_byte: null },
  );

test('책이 다른 책에 합쳐지면 새 답이 올 때까지 앞의 다음 파일이 읽히지 않는다', async ({
  page,
}) => {
  await open(page, { query: '&next_ms=1500' });
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  await identified(page, 8);
  await expect.poll(() => afterBook(page), { timeout: 1000 }).toEqual([]);
  await expectAfterBook(page, [
    '소금바람 연대기 101-200화 파일을 다 읽었습니다.',
    '다음 파일: 소금바람 연대기 201-250화',
    '단추: 이어 읽기',
  ]);
});

test('같은 책으로 확인되면 읽던 단추와 초점이 그대로다', async ({ page }) => {
  await open(page, { query: '&next_ms=500' });
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  await button(page, '이어 읽기').focus();
  await identified(page, 7);
  await page.waitForTimeout(200);
  await expect(button(page, '이어 읽기')).toBeFocused();
  await page.waitForTimeout(800);
  await expect(button(page, '이어 읽기')).toBeFocused();
});

test('카드가 나온 채로 다른 책에 합쳐지면 새 다음 파일의 카드로 바뀐다', async ({ page }) => {
  await open(page, { query: '&next_ms=go' });
  await page.keyboard.press('PageDown');
  await answer(page, 'next_ms');
  await expect(card(page)).toContainText('소금바람 연대기 101-200화');
  await identified(page, 8);
  await expect(card(page)).toHaveCount(0);
  await answer(page, 'next_ms');
  await expect(card(page)).toContainText('소금바람 연대기 201-250화');
});

// 첫 번째는 책의 끝을 펴고, 두 번째는 끝을 넘겨, 세 번째는 합쳐진 뒤에 묻는다.
for (const [name, order] of [
  ['새 답보다 먼저', [2, 3]],
  ['새 답보다 늦게', [3, 2]],
] as const) {
  test(`끝을 넘겨 묻는 동안 다른 책에 합쳐지면, 앞의 답이 ${name} 와도 새 다음 파일의 카드만 나온다`, async ({
    page,
  }) => {
    const late = encodeURIComponent(JSON.stringify({ 2: 'go', 3: 'go' }));
    await open(page, { query: `&next_late=${late}` });
    await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
    await page.evaluate(() => {
      const seen = new Set<string>();
      Object.assign(window, { seen });
      new MutationObserver(() => {
        const text = document.querySelector('[role="region"], section')?.textContent;
        const found = text?.match(/다음 파일: 소금바람 연대기 \S+화/);
        if (found) seen.add(found[0]);
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await page.keyboard.press('PageDown');
    await waitsFor(page, 'next_late_2');
    await identified(page, 8);
    await waitsFor(page, 'next_late_3');
    for (const ask of order) await answer(page, `next_late_${ask}`);
    await expect(card(page)).toContainText('소금바람 연대기 201-250화');
    expect(
      await page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen]),
    ).toEqual(['다음 파일: 소금바람 연대기 201-250화']);
  });
}

test('다른 책에 합쳐져 다시 묻는 동안 앞 쪽으로 넘기면 카드가 나오지 않는다', async ({ page }) => {
  await open(page, { query: '&next_ms=go' });
  await page.keyboard.press('PageDown');
  await answer(page, 'next_ms');
  await expect(card(page)).toBeVisible();
  await identified(page, 8);
  await expect(card(page)).toHaveCount(0);
  await press(page, 'PageUp');
  const before = await visible(page);
  await answer(page, 'next_ms');
  await expect(card(page)).toHaveCount(0);
  expect(await visible(page)).toEqual(before);
});

test('단추에 초점이 있다가 쪽 번호는 그대로인데 글만 바뀐 뒤의 Space는 다음 파일을 열지 않는다', async ({
  page,
}) => {
  await open(page, { at: last.start });
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  await button(page, '이어 읽기').focus();
  const [place, before] = [await spot(page), await visible(page)];
  // 장의 첫 쪽이라 낮춰도 첫 쪽이고 첫 글자도 같다. 쪽의 끝만 달라진다.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 420 });
  await expect.poll(async () => (await visible(page)).text).not.toBe(before.text);
  expect(await spot(page)).toBe(place);
  await page.waitForTimeout(300);
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  expect(await opens(page)).toEqual([7]);
});

test('마지막 문단만 골라 복사하면 다음 파일이 읽히지 않을 때와 같다', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await expectAfterBook(page, [finished, next, '단추: 이어 읽기']);
  const paragraph = page.locator('.clip:not(.hidden) [data-p]').last();
  const copies = async () => {
    await paragraph.click({ clickCount: 3, position: { x: 30, y: 10 } });
    await page.evaluate(() => document.execCommand('copy'));
    const one = await page.evaluate(() => navigator.clipboard.readText());
    await page.evaluate(() => {
      document.execCommand('selectAll');
      document.execCommand('copy');
    });
    return [one, await page.evaluate(() => navigator.clipboard.readText())];
  };
  const copied = await copies();
  expect(copied[0]).toContain(lastText);
  await page.evaluate(() => document.querySelector<HTMLElement>('.tail')!.remove());
  expect(copied).toEqual(await copies());
});
