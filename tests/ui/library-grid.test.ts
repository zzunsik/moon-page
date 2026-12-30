import type { Page } from '@playwright/test';
import { expect, test } from './screens';

// 서재는 100칸을 넘으면 화면 근처의 칸만 그린다(#132). 모두 그릴 때와 다르게 보이거나 움직이지 않는지 본다.

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** 추가한 순이면 n번째 칸(0부터)이 "지어낸 이야기 {994 - n}"이다. 정보 칸을 닫아 한 줄이 네 칸이다. */
const added = 'settings={"library.sort":"added","library.details":false}';

async function open(page: Page, query = '', scale = 100) {
  await page.goto(`/app.html?library=1000&${added}&${query}`);
  await expect(page.getByText('1,000권')).toBeVisible();
  await page.evaluate((scale) => {
    document.documentElement.style.fontSize = `${scale}%`;
  }, scale);
  await painted(page);
}

/** 바뀐 것을 그릴 때까지 기다린다. 글자 크기처럼 다음 프레임에 맞추는 것도 끝난 뒤다. */
const painted = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 4; i++) await new Promise((done) => requestAnimationFrame(done));
  });

async function jump(page: Page, y: number) {
  await page.evaluate((y) => scrollTo(0, y), y);
  await painted(page);
}

/** 창에 보이는 칸의 번호(1부터), 제목, 자리와 잘못 놓인 것. */
const look = (page: Page) =>
  page.evaluate(() => {
    const cells = [...document.querySelectorAll('main li')].map((cell) => {
      const { left, top, bottom } = cell.getBoundingClientRect();
      const count = Number(cell.getAttribute('aria-setsize'));
      const title = cell.querySelector('.open > .title')!.textContent;
      return { at: Number(cell.getAttribute('aria-posinset')), count, title, left, top, bottom };
    });
    const rows: (typeof cells)[] = [];
    for (const cell of cells) {
      const row = rows.find(([other]) => Math.abs(other.top - cell.top) < 1);
      if (row) row.push(cell);
      else rows.push([cell]);
    }
    // 같은 줄이라도 칸마다 높이가 달라, 창에 걸친 줄은 가장 높은 칸으로 정한다.
    const visible = rows
      .filter((row) => Math.max(...row.map(({ bottom }) => bottom)) > 0 && row[0].top < innerHeight)
      .sort(([a], [b]) => a.top - b.top);
    const seen = visible.flat();
    const flaws: string[] = [];
    if (seen.length === 0) return { drawn: cells.length, seen, flaws: ['보이는 칸이 없다'] };
    const columns = getComputedStyle(document.querySelector('main ul')!).gridTemplateColumns.split(
      ' ',
    ).length;
    for (const [i, row] of visible.entries()) {
      const next = visible[i + 1];
      const bottom = Math.max(...row.map((cell) => cell.bottom));
      const full = row[0].at + columns - 1 <= row[0].count;
      if (full && row.length !== columns) flaws.push(`${row[0].at}번 줄에 칸이 ${row.length}개다`);
      if (next && Math.abs(next[0].top - bottom - 30) > 1) {
        flaws.push(`${row[0].at}번 줄과 다음 줄 사이가 ${next[0].top - bottom}px이다`);
      }
      if (row.some(({ left }, k) => k > 0 && left < row[k - 1].left + 148)) {
        flaws.push(`${row[0].at}번 줄에 겹친 칸이 있다`);
      }
    }
    if (seen.some(({ at }, i) => i > 0 && at !== seen[i - 1].at + 1)) flaws.push('빠진 칸이 있다');
    if (seen[0].at > 1 && seen[0].top > 30) flaws.push('위가 비었다');
    const end = Math.max(...seen.map(({ bottom }) => bottom));
    if (seen.at(-1)!.at < seen[0].count && end < innerHeight - 31) flaws.push('아래가 비었다');
    return { drawn: cells.length, seen, flaws };
  });

/** 이름이 `title`인 책의 칸이 창 위쪽에서 떨어진 px. */
const topOf = (page: Page, title: string) =>
  button(page, `${title} 책 정보`).evaluate(
    (element) => element.closest('li')!.getBoundingClientRect().top,
  );

/** 창에 다 보이는 칸 하나의 제목. */
async function wholeCell(page: Page) {
  const { seen } = await look(page);
  const { height } = page.viewportSize()!;
  return seen.filter(({ top, bottom }) => top >= 0 && bottom <= height)[1].title;
}

for (const scale of [100, 200]) {
  test(`스크롤하면 1,000권이 빠짐없이 차례대로 보이고 화면 근처만 그린다: 글자 ${scale}%`, async ({
    page,
  }) => {
    await open(page, 'varied', scale);
    const wrong: unknown[] = [];
    const found = new Map<number, string>();
    let most = 0;
    for (let step = 0; ; step++) {
      const { drawn, seen, flaws } = await look(page);
      if (flaws.length > 0) wrong.push({ step, flaws });
      most = Math.max(most, drawn);
      for (const { at, title } of seen) found.set(at, title);
      const before = await page.evaluate(() => scrollY);
      // 스크롤을 알리는 그 프레임에 이미 채워져 있어야 빈 곳이 보이지 않는다.
      await page.evaluate(async () => {
        scrollBy(0, innerHeight * 0.8);
        await new Promise((done) => requestAnimationFrame(done));
      });
      if ((await page.evaluate(() => scrollY)) === before) break;
    }

    expect(wrong).toEqual([]);
    expect([...found.keys()]).toEqual(Array.from({ length: 1000 }, (_, i) => i + 1));
    expect(new Set(found.values()).size).toBe(1000);
    expect(most).toBeLessThan(100);
  });
}

test('100칸까지는 모두 그리고, 넘으면 화면 근처만 그린다', async ({ page }) => {
  for (const [count, drawn] of [
    [100, 100],
    // 한 줄이 네 칸이다. 창 두 개에 걸친 네 줄과, 한 칸뿐인 마지막 줄.
    [101, 17],
  ]) {
    await page.goto(`/app.html?library=${count}&${added}`);
    await expect(page.getByText(`${count}권`, { exact: true })).toBeVisible();
    await painted(page);
    await expect(page.getByRole('listitem')).toHaveCount(drawn);
    await expect(page.getByRole('listitem').last()).toHaveAttribute('aria-posinset', `${count}`);
  }
});

test('화면 읽기 프로그램에 모두 몇 권이고 몇 번째인지 알린다', async ({ page }) => {
  await open(page);
  for (const y of [0, 30_000, 1_000_000]) {
    await jump(page, y);
    const { seen } = await look(page);
    for (const { at, count, title } of seen) {
      expect(count).toBe(1000);
      if (at <= 994) expect(title).toBe(`지어낸 이야기 ${995 - at}`);
    }
  }
  expect((await look(page)).seen.at(-1)).toMatchObject({ at: 1000, title: '바람이 머무는 언덕' });
});

test('끝에서 거꾸로 올라와도 보던 칸이 튀지 않는다', async ({ page }) => {
  await open(page, 'varied', 200);
  await jump(page, 1_000_000);

  const jumps: unknown[] = [];
  for (let step = 0; step < 60; step++) {
    // 200px 내려가도 창 안에 남을 칸 하나가 스크롤한 만큼만 움직이는지 본다. 그리지 않은 줄의 높이는
    // 어림한 것이다. 글자 200%에서는 한 줄이 창의 절반보다 높아 위쪽 절반에서 시작하는 칸이 없을 수 있다.
    const { title, moved, flaws } = await page.evaluate(async () => {
      const cell = [...document.querySelectorAll<HTMLElement>('main li')].find((each) => {
        const { top } = each.getBoundingClientRect();
        return top >= 0 && top < innerHeight - 200;
      })!;
      const before = cell.getBoundingClientRect().top;
      scrollBy(0, -200);
      const flaws: string[] = [];
      for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done));
      if (!cell.isConnected) flaws.push('칸이 사라졌다');
      const moved = cell.getBoundingClientRect().top - before;
      return { title: cell.querySelector('.open > .title')!.textContent, moved, flaws };
    });
    if (Math.abs(moved - 200) > 1 || flaws.length > 0) jumps.push({ step, title, moved, flaws });
  }

  expect(jumps).toEqual([]);
  expect((await look(page)).flaws).toEqual([]);
});

test('초점이 있는 칸을 멀리 지나가도 초점이 남고 화살표는 그 다음 책으로 간다', async ({
  page,
}) => {
  await open(page);
  const second = button(page, '지어낸 이야기 993 새 책');
  await second.focus();

  await page.mouse.move(400, 400);
  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 3000);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(25_000);
  await painted(page);
  await expect(second).toBeFocused();
  expect((await look(page)).flaws).toEqual([]);

  await page.keyboard.press('ArrowRight');
  const third = button(page, '지어낸 이야기 992 새 책');
  await expect(third).toBeFocused();
  await expect(third).toBeInViewport({ ratio: 1 });

  await jump(page, 30_000);
  await page.keyboard.press('ArrowLeft');
  await expect(second).toBeFocused();
  await expect(second).toBeInViewport({ ratio: 1 });
});

test('초점이 있는 줄을 멀리 지나가도 줄 끝에서 →, 줄 처음에서 ←가 옆 줄로 간다', async ({
  page,
}) => {
  await open(page);
  const columns = await page.evaluate(
    () =>
      getComputedStyle(document.querySelector('main ul')!).gridTemplateColumns.split(' ').length,
  );
  const title = (index: number) => `지어낸 이야기 ${994 - index}`;
  const lastOfRow = button(page, `${title(2 * columns - 1)} 새 책`);
  const firstOfNext = button(page, `${title(2 * columns)} 새 책`);

  await lastOfRow.focus();
  await jump(page, 30_000);
  await page.keyboard.press('ArrowRight');
  await expect(firstOfNext).toBeFocused();
  await expect(firstOfNext).toBeInViewport({ ratio: 1 });

  await jump(page, 30_000);
  await page.keyboard.press('ArrowLeft');
  await expect(lastOfRow).toBeFocused();
  await expect(lastOfRow).toBeInViewport({ ratio: 1 });
});

test('한참 내린 곳에서도 이어 읽기 카드 다음은 첫 책이고, 마지막 책에서 거꾸로 간다', async ({
  page,
}) => {
  await open(page);
  await expect(button(page, '이어 읽기')).toBeFocused();
  await jump(page, 30_000);
  await page.keyboard.press('Tab');
  await expect(button(page, '지어낸 이야기 994 새 책')).toBeFocused();
  await expect(button(page, '지어낸 이야기 994 새 책')).toBeInViewport({ ratio: 1 });

  await jump(page, 1_000_000);
  await button(page, '바람이 머무는 언덕 책 정보').focus();
  await jump(page, 0);
  // 뒤에서 20번째 책.
  for (let i = 0; i < 19; i++) await page.keyboard.press('ArrowLeft');
  await expect(button(page, '지어낸 이야기 14 새 책')).toBeFocused();
  await expect(button(page, '지어낸 이야기 14 새 책')).toBeInViewport({ ratio: 1 });
});

test('책 정보를 열었다 닫으면 보던 자리와 초점이 그대로다', async ({ page }) => {
  await open(page);
  await jump(page, 30_000);
  const title = await wholeCell(page);
  const info = button(page, `${title} 책 정보`);
  const [top, scrolled] = [await topOf(page, title), await page.evaluate(() => scrollY)];

  for (let i = 0; i < 5; i++) {
    await info.click();
    await expect(page.getByRole('heading', { name: '책 정보' })).toBeInViewport();
    // 열이 반으로 줄어도 연 책은 제자리에 있다.
    expect(Math.abs((await topOf(page, title)) - top)).toBeLessThanOrEqual(1);
    expect((await look(page)).flaws).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(info).toBeFocused();
  }

  expect(Math.abs((await topOf(page, title)) - top)).toBeLessThanOrEqual(1);
  expect(Math.abs((await page.evaluate(() => scrollY)) - scrolled)).toBeLessThanOrEqual(1);
});

test('책 정보를 연 채 멀리 스크롤한 뒤 닫아도 초점이 연 단추로 돌아온다', async ({ page }) => {
  await open(page);
  await jump(page, 30_000);
  const title = await wholeCell(page);
  await button(page, `${title} 책 정보`).click();
  await expect(page.getByRole('heading', { name: '책 정보' })).toBeVisible();
  await jump(page, 5000);
  // 마지막으로 초점이 있던 칸이 연 칸과 달라도 연 칸으로 돌아온다.
  await button(page, `${await wholeCell(page)} 책 정보`).focus();
  await jump(page, 60_000);

  await page.getByRole('button', { name: '닫기' }).click();

  await expect(button(page, `${title} 책 정보`)).toBeFocused();
  await expect(button(page, `${title} 책 정보`)).toBeInViewport({ ratio: 1 });
  expect((await look(page)).flaws).toEqual([]);
});

test('창과 글자의 크기를 바꿔도 보던 책이 보이고 칸이 겹치거나 비지 않는다', async ({ page }) => {
  await open(page, 'varied');
  await jump(page, 30_000);
  const { title } = (await look(page)).seen[0];

  for (const [width, height] of [
    [1600, 900],
    [800, 600],
    [640, 480],
    [2560, 1400],
    [960, 720],
  ]) {
    for (const scale of [200, 100]) {
      await page.setViewportSize({ width, height });
      await page.evaluate((scale) => {
        document.documentElement.style.fontSize = `${scale}%`;
      }, scale);
      await painted(page);
      const { seen, flaws } = await look(page);
      const label = `${width}×${height} ${scale}%`;
      expect(flaws, label).toEqual([]);
      expect(
        seen.map((each) => each.title),
        label,
      ).toContain(title);
    }
  }
});

test('글자 크기를 바꾸면 그리지 않은 칸의 자리도 새 크기에 맞춘다', async ({ page }) => {
  const height = () => page.evaluate(() => document.documentElement.scrollHeight);
  await open(page, '', 200);
  const large = await height();
  await open(page);
  const normal = await height();
  expect(large).toBeGreaterThan(normal * 1.1);
  await jump(page, 30_000);

  // 어긋난 채로 두면 스크롤 막대가 가리키는 곳이 틀리고, 내릴수록 문서가 길어진다.
  for (const [size, expected] of [
    ['200%', large],
    ['100%', normal],
  ] as const) {
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = size;
    }, size);
    await painted(page);
    expect(Math.abs((await height()) - expected), size).toBeLessThan(expected * 0.01);
  }
});

/**
 * 격자보다 먼저, 글자나 창의 크기가 바뀐 바로 그 프레임에 `by`만큼 스크롤한다. 휠이나 스크롤 막대처럼 있던 곳에서
 * 옮긴다. 머리의 높이가 달라진 만큼은 브라우저가 따로 맞춘다.
 */
async function scrollWhileResizing(page: Page, to: Size, by: number) {
  if ('font' in to) {
    await page.evaluate(
      ([size, by]) => {
        document.documentElement.style.fontSize = `${size}%`;
        scrollBy(0, by);
      },
      [to.font, by],
    );
  } else {
    await page.evaluate((by) => {
      document.documentElement.dataset.scrollOnResize = `${by}`;
    }, by);
    await page.setViewportSize(to);
    await expect(page.locator('html[data-scroll-on-resize]')).toHaveCount(0);
  }
  await painted(page);
}

/** 앱보다 먼저 `resize`를 듣는다. 앱이 뜬 뒤에 더하면 격자가 다 맞춘 다음에 스크롤하게 된다. */
const listenFirst = (page: Page) =>
  page.addInitScript(() => {
    addEventListener('resize', () => {
      const { dataset } = document.documentElement;
      if (dataset.scrollOnResize === undefined) return;
      scrollBy(0, Number(dataset.scrollOnResize));
      delete dataset.scrollOnResize;
    });
  });

type Size = { font: number } | { width: number; height: number };

for (const [name, from, to] of [
  ['글자를 키우는', 100, { font: 200 }],
  ['글자를 줄이는', 200, { font: 100 }],
  ['창을 좁히는', 100, { width: 700, height: 720 }],
  ['창을 넓히는', 100, { width: 1600, height: 900 }],
] as [string, number, Size][]) {
  test(`${name} 순간 멀리 스크롤해도 고른 자리의 책이 제자리에 있다`, async ({ page }) => {
    await listenFirst(page);
    await open(page, 'varied', from);
    for (const [start, y] of [
      [30_000, 45_000],
      [30_000, 31_500],
      [30_000, 5_000],
    ]) {
      // 크기가 그대로일 때 그 자리에 있는 책. 처음 가 본 줄은 높이를 새로 재므로, 두 곳을 모두 먼저 가 본다.
      await jump(page, start);
      await jump(page, y);
      const [{ title, top }] = (await look(page)).seen;
      const chosen = await page.evaluate(() => scrollY);
      await jump(page, start);
      const by = chosen - (await page.evaluate(() => scrollY));

      await scrollWhileResizing(page, to, by);

      const label = `${start} → ${y}`;
      expect((await look(page)).flaws, label).toEqual([]);
      expect(await button(page, `${title} 책 정보`).count(), `${label}: 고른 책을 그렸다`).toBe(1);
      expect(Math.abs((await topOf(page, title)) - top), label).toBeLessThanOrEqual(1);

      await page.setViewportSize({ width: 960, height: 720 });
      await page.evaluate((from) => {
        document.documentElement.style.fontSize = `${from}%`;
      }, from);
      await painted(page);
    }
  });
}

// Windows의 "텍스트 크기" 200%는 창 안쪽을 절반으로 줄인다. 이때 머리도 높아지는데, 창의 크기가 바뀔 때는
// 브라우저가 그만큼을 맞추지 않아 바로 윗줄이 보일 수 있다.
test('화면 전체를 키우는 순간 멀리 스크롤해도 고른 자리에서 한 줄 넘게 벗어나지 않는다', async ({
  page,
}) => {
  await listenFirst(page);
  await open(page, 'varied');
  await jump(page, 30_000);
  await jump(page, 45_000);
  const [{ at }] = (await look(page)).seen;
  const chosen = await page.evaluate(() => scrollY);
  await jump(page, 30_000);
  const by = chosen - (await page.evaluate(() => scrollY));

  await scrollWhileResizing(page, { width: 480, height: 360 }, by);

  const { seen, flaws } = await look(page);
  expect(flaws).toEqual([]);
  // 바뀌기 전의 한 줄은 네 칸이다.
  expect(Math.abs(seen[0].at - at)).toBeLessThanOrEqual(4);
});

test('책에 초점을 준 뒤 창을 좁히는 순간 맨 끝으로 가도 마지막 책이 보인다', async ({ page }) => {
  await listenFirst(page);
  await open(page, 'varied');
  await jump(page, 30_000);
  await button(page, `${await wholeCell(page)} 책 정보`).focus();

  await scrollWhileResizing(page, { width: 700, height: 720 }, 1_000_000);

  const { seen, flaws } = await look(page);
  expect(flaws).toEqual([]);
  expect(seen.at(-1)).toMatchObject({ at: 1000, title: '바람이 머무는 언덕' });
});

// 첫 줄이 아닌 곳에 초점을 둔다. 첫 줄의 첫 책을 붙들면 창이 좁아질 때 이 책이 아래로 밀린다.
test('고른 자리에 초점이 있던 책이 보이면 창을 좁히는 순간 스크롤해도 그 책이 제자리에 있다', async ({
  page,
}) => {
  await listenFirst(page);
  await open(page, 'varied');
  await jump(page, 45_000);
  const { seen } = await look(page);
  const second = seen.filter(({ top }) => top > seen[0].top + 1);
  const { title } = second.filter(({ top }) => top < second[0].top + 1).at(-1)!;
  await button(page, `${title} 책 정보`).focus();
  await painted(page);
  const [top, chosen] = [await topOf(page, title), await page.evaluate(() => scrollY)];
  await jump(page, 30_000);
  const by = chosen - (await page.evaluate(() => scrollY));

  await scrollWhileResizing(page, { width: 700, height: 720 }, by);

  expect((await look(page)).flaws).toEqual([]);
  await expect(button(page, `${title} 책 정보`)).toBeFocused();
  expect(Math.abs((await topOf(page, title)) - top)).toBeLessThanOrEqual(1);
});

test('고른 자리의 위쪽 끝에 줄 사이만 걸치면 창을 넓히는 순간 스크롤해도 그 아랫줄이 제자리에 있다', async ({
  page,
}) => {
  await listenFirst(page);
  await open(page, 'varied');
  await jump(page, 45_000);
  // 넓힌 뒤의 한 줄은 여덟 칸이다. 그 가운데에서 시작하는 줄이라야 윗줄을 붙들었을 때 이 줄도 위로 사라진다.
  const next = (await look(page)).seen.find(({ at, top }) => at % 8 === 5 && top > 0)!;
  await jump(page, (await page.evaluate(() => scrollY)) + next.top - 15);
  const [{ title, top }] = (await look(page)).seen;
  expect(title).toBe(next.title);
  const chosen = await page.evaluate(() => scrollY);
  await jump(page, 30_000);
  const by = chosen - (await page.evaluate(() => scrollY));

  await scrollWhileResizing(page, { width: 1600, height: 900 }, by);

  expect((await look(page)).flaws).toEqual([]);
  expect(await button(page, `${title} 책 정보`).count(), '고른 책을 그렸다').toBe(1);
  expect(Math.abs((await topOf(page, title)) - top)).toBeLessThanOrEqual(1);
});

// 같은 칸 안에서 초점을 옮기면 그릴 칸이 그대로라, 격자가 제자리에 둘 칸을 아직 다시 고르지 않았다.
test('한 책의 단추 사이에서 초점을 옮긴 뒤 창을 넓히는 순간 멀리 스크롤해도 고른 자리의 책이 제자리에 있다', async ({
  page,
}) => {
  await listenFirst(page);
  await open(page, 'varied');
  await jump(page, 30_000);
  await jump(page, 45_000);
  const [{ title, top }] = (await look(page)).seen;
  const chosen = await page.evaluate(() => scrollY);
  await jump(page, 30_000);
  const by = chosen - (await page.evaluate(() => scrollY));
  const info = button(page, `${await wholeCell(page)} 책 정보`);
  await info.focus();
  await painted(page);
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('li:focus-within .open')).toBeFocused();

  await scrollWhileResizing(page, { width: 1600, height: 900 }, by);

  expect((await look(page)).flaws).toEqual([]);
  expect(await button(page, `${title} 책 정보`).count(), '고른 책을 그렸다').toBe(1);
  expect(Math.abs((await topOf(page, title)) - top)).toBeLessThanOrEqual(1);
});

// 줄마다 높이가 달라야 한다. 새 열로 다시 그린 뒤에 잰 높이만큼 문서가 길어져, 브라우저가 당겨 놓은 곳이 더는 맨 끝이
// 아니다.
test('맨 끝에서 창을 넓혀도 보던 책이 보인다', async ({ page }) => {
  await open(page, 'varied');
  await jump(page, 1_000_000);
  const title = await wholeCell(page);

  await page.setViewportSize({ width: 1600, height: 720 });
  await painted(page);

  const { seen, flaws } = await look(page);
  expect(flaws).toEqual([]);
  expect(seen.map((each) => each.title)).toContain(title);
});

const more = ['app-event', { type: 'files_added', added: 250, existing: 0, failed: 0 }] as const;
const byTitle = ['change-settings', { 'library.sort': 'title' }] as const;
for (const [name, from, to, by, [type, detail]] of [
  ['맨 끝에서 창을 넓히는 순간 책이 더해져도', 960, 1600, 0, more],
  ['맨 끝에서 창을 좁히는 순간 책이 더해져도', 1600, 960, 0, more],
  ['맨 끝에서 조금 올리며 창을 넓히는 순간 정렬이 바뀌어도', 960, 1600, -100, byTitle],
] as const) {
  test(`${name} 보던 책이 보인다`, async ({ page }) => {
    // 앱보다 먼저 `resize`를 듣고 그 자리에서 목록을 바꾼다. 다음 프레임을 그리기 전에 둘 다 바뀌어 있어야 한다.
    await page.addInitScript(() => {
      const firstCell = () => {
        const cell = document.querySelector('main li')!;
        return `${cell.getAttribute('aria-setsize')} ${cell.textContent}`;
      };
      addEventListener('resize', () => {
        const { dataset } = document.documentElement;
        if (dataset.changeOnResize === undefined) return;
        const { by, type, detail } = JSON.parse(dataset.changeOnResize);
        delete dataset.changeOnResize;
        const before = firstCell();
        scrollBy(0, by);
        dispatchEvent(new CustomEvent(type, { detail }));
        requestAnimationFrame(() => {
          dataset.changedTogether = `${firstCell() !== before}`;
        });
      });
    });
    await page.setViewportSize({ width: from, height: 720 });
    await open(page);
    await jump(page, 1_000_000);
    const title = await wholeCell(page);
    await page.evaluate((change) => {
      document.documentElement.dataset.changeOnResize = change;
    }, JSON.stringify({ by, type, detail }));

    await page.setViewportSize({ width: to, height: 720 });

    await expect(page.locator('html')).toHaveAttribute('data-changed-together', 'true');
    await painted(page);
    const { seen, flaws } = await look(page);
    expect(flaws).toEqual([]);
    expect(seen.map((each) => each.title)).toContain(title);
  });
}

test('보던 중에 책이 더해져도 보던 책과 초점이 제자리에 있다', async ({ page }) => {
  await open(page);
  await jump(page, 30_000);
  const title = await wholeCell(page);
  const info = button(page, `${title} 책 정보`);
  await info.focus();
  const top = await topOf(page, title);

  // 한 번은 줄 안에서, 한 번은 창 몇 개만큼 밀린다.
  for (const [count, total] of [
    [3, '1,003권'],
    [250, '1,253권'],
  ] as const) {
    await page.evaluate((added) => {
      const detail = { type: 'files_added', added, existing: 0, failed: 0 };
      dispatchEvent(new CustomEvent('app-event', { detail }));
    }, count);
    await expect(page.getByText(total)).toBeAttached();
    await painted(page);

    await expect(info).toBeFocused();
    expect(Math.abs((await topOf(page, title)) - top), total).toBeLessThanOrEqual(1);
    const { seen, flaws } = await look(page);
    expect(flaws, total).toEqual([]);
    expect(seen[0].count, total).toBe(Number(total.replace(/\D/g, '')));
  }
});

test('한참 내린 곳의 책을 빼면 전체 권수와 번호가 준다', async ({ page }) => {
  await open(page);
  await jump(page, 30_000);
  const title = await wholeCell(page);
  await button(page, `${title} 책 정보`).click();
  await button(page, '서재에서 빼기').click();
  await page.getByRole('dialog').getByRole('button', { name: '빼기' }).click();
  await expect(page.getByText('999권')).toBeVisible();

  await jump(page, 30_000);
  const { seen, flaws } = await look(page);
  expect(flaws).toEqual([]);
  expect(seen[0].count).toBe(999);
  expect(seen.map((each) => each.title)).not.toContain(title);
});

test('격자 위에 있던 띠가 사라져도 보던 책이 제자리에 있다', async ({ page }) => {
  await open(page, 'ask_update');
  await expect(button(page, '확인하지 않기')).toBeVisible();
  await jump(page, 30_000);
  const title = await wholeCell(page);
  const top = await topOf(page, title);

  await button(page, '확인하지 않기').evaluate((element: HTMLElement) => element.click());

  await expect(button(page, '확인하지 않기')).toHaveCount(0);
  await painted(page);
  expect(Math.abs((await topOf(page, title)) - top)).toBeLessThanOrEqual(1);
  expect((await look(page)).flaws).toEqual([]);
});

test('멀리 떨어진 책을 골라 작품으로 묶고, 그만두면 고르던 책으로 돌아온다', async ({ page }) => {
  await open(page, 'varied');
  await jump(page, 30_000);
  const title = await wholeCell(page);
  const chosen = page.getByRole('checkbox', { name: new RegExp(`^${title} `) });
  const start = async () => {
    await button(page, `${title} 책 정보`).click();
    await button(page, '작품으로 묶기').click();
    await expect(chosen).toBeFocused();
    await expect(chosen).toBeInViewport({ ratio: 1 });
    expect((await look(page)).flaws).toEqual([]);
  };

  await start();
  await jump(page, 2000);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  const reader = page.locator('li .open', { has: page.getByText(title, { exact: true }) });
  await expect(reader.first()).toBeFocused();
  await expect(reader.first()).toBeInViewport({ ratio: 1 });

  await start();
  await jump(page, 1_000_000);
  await page.getByRole('checkbox', { name: /^바람이 머무는 언덕/ }).click();
  await expect(page.getByText('2권 고름')).toBeVisible();
  await button(page, '묶기').click();
  await page.getByRole('dialog').getByLabel('작품 제목').fill('먼 연작');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('complementary', { name: '작품 정보' })).toContainText('파일 2개');
  await page.keyboard.press('Escape');
  await painted(page);
  const { seen, flaws } = await look(page);
  expect(flaws).toEqual([]);
  expect(seen[0].count).toBe(999);
});

test('한참 내린 곳의 책을 열지 못하고 돌아오면 초점이 그 책에 있다', async ({ page }) => {
  await open(page, 'reader_open=file_locked');
  await jump(page, 30_000);
  const title = await wholeCell(page);
  await button(page, `${title} 새 책`).dblclick();
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();

  await expect(button(page, `${title} 새 책`)).toBeFocused();
  await expect(button(page, `${title} 새 책`)).toBeInViewport({ ratio: 1 });
  expect((await look(page)).flaws).toEqual([]);
});
