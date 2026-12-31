import type { Locator, Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import type { ViewPos } from '../../src/lib/ipc/types/ViewPos';
import { expect, test } from './screens';

/** Rust가 받는 값의 끝(docs/DESIGN.md 4.2절). */
const largest = {
  'typo.size': 32,
  'typo.line_height': 2.4,
  'typo.margin': 'wide',
  'typo.paragraph_spacing': 1.5,
  'typo.max_line': 30,
} satisfies Partial<Settings>;

const query = (settings: Partial<Settings>, more: Record<string, string> = {}) =>
  String(new URLSearchParams({ settings: JSON.stringify(settings), ...more }));

async function openSheet(
  page: Page,
  settings: Partial<Settings> = {},
  more: Record<string, string> = {},
) {
  await page.setViewportSize({ width: 960, height: 1200 });
  await page.goto(`/app.html?${query(settings, more)}`);
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await expect(page.getByRole('heading', { name: '보기 설정' })).toBeVisible();
}

async function openBook(
  page: Page,
  settings: Partial<Settings> = {},
  more: Record<string, string> = {},
) {
  await page.goto(`/app.html?${query(settings, { book: 'short', ...more })}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}

/** 읽기 화면에서 설정을 바꾼다. 하나씩 넘기면 앞의 것이 그려지기를 기다리지 않는다. */
const change = (page: Page, ...changes: Partial<Settings>[]) =>
  page.evaluate((changes) => {
    for (const detail of changes) dispatchEvent(new CustomEvent('change-settings', { detail }));
  }, changes);

const saved = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-saved')) ?? 'null');

const savedPlace = (page: Page) =>
  page.evaluate(() => {
    const reads = JSON.parse(document.documentElement.dataset.reads ?? '[]') as [string, unknown][];
    return reads.filter(([name]) => name === 'save').at(-1)?.[1] as ViewPos | undefined;
  });

/** 그 자리의 글자가 화면에 온전히 보이는지. */
const shows = (page: Page, at: ViewPos) =>
  page.evaluate(({ seg, para, ch }) => {
    const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
    const paragraph = document.querySelector(`[data-seg="${seg}"] [data-p="${para}"]`);
    if (!paragraph || paragraph.closest('.clip.hidden:not(.leaving)')) return false;
    if (getComputedStyle(paragraph).visibility === 'hidden') return false;
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    let rest = ch;
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (rest < node.length) {
        const range = document.createRange();
        range.setStart(node, rest);
        range.setEnd(node, rest + 1);
        const { left, right, top, bottom } = range.getBoundingClientRect();
        const middle = (left + right) / 2;
        return (
          middle > view.left &&
          middle < view.right &&
          top >= view.top - 1 &&
          bottom <= view.bottom + 1
        );
      }
      rest -= node.length;
    }
    return false;
  }, at);

/** 몇 쪽 넘기고 그 자리가 저장될 때까지 기다린다. */
async function read(page: Page, turns: number): Promise<ViewPos> {
  const before = await savedPlace(page);
  for (let i = 0; i < turns; i += 1) await page.keyboard.press('PageDown');
  await expect.poll(() => savedPlace(page)).not.toEqual(before);
  // 스크롤 모드는 멈춘 뒤에 저장한다.
  await page.waitForTimeout(250);
  const at = (await savedPlace(page))!;
  expect(await shows(page, at), '넘긴 직후').toBe(true);
  return at;
}

const family = (target: Locator) =>
  target.evaluate((element) => getComputedStyle(element).fontFamily);
const paragraph = (page: Page) => page.locator('[data-seg] [data-p="1"]').first();

/** 본문 모양을 바꾸는 설정 하나씩. */
const steps: Partial<Settings>[] = [
  { 'typo.font': 'malgun_gothic' },
  { 'typo.size': 28 },
  { 'typo.line_height': 2.4 },
  { 'typo.paragraph_spacing': 1.5 },
  { 'typo.margin': 'wide' },
  { 'typo.max_line': 30 },
  { 'typo.align': 'justify' },
  { 'typo.indent': false },
  { 'typo.size': 14 },
  { 'typo.line_height': 1.4 },
  { 'typo.margin': 'narrow' },
  { 'typo.max_line': 50 },
  { 'typo.paragraph_spacing': 0 },
  { 'typo.font': 'maru_buri' },
];

for (const mode of ['page', 'scroll'] as const) {
  test.describe(`읽던 글자가 화면에 남는다: ${mode}`, () => {
    test('몇 쪽 넘긴 뒤 설정을 하나씩 바꿔도', async ({ page }) => {
      await openBook(page, { 'reader.mode': mode });
      const at = await read(page, 5);
      for (const step of steps) {
        await change(page, step);
        await expect.poll(() => shows(page, at), { message: JSON.stringify(step) }).toBe(true);
      }
      expect(await savedPlace(page), '독자가 넘기지 않았으면 저장한 곳도 그대로다').toEqual(at);
    });

    test('기다리지 않고 이어서 바꿔도', async ({ page }) => {
      await openBook(page, { 'reader.mode': mode });
      const at = await read(page, 5);
      const sizes = Array.from({ length: 13 }, (_, i) => ({ 'typo.size': 20 + i }));
      await change(page, ...steps, ...sizes);
      await expect.poll(() => shows(page, at), { message: '한꺼번에' }).toBe(true);

      // 그림이 그려질 때마다 하나씩, 스크롤이나 글꼴이 자리를 잡기 전에 바꾼다.
      await page.evaluate(
        async (changes) => {
          for (const detail of changes) {
            dispatchEvent(new CustomEvent('change-settings', { detail }));
            await new Promise(requestAnimationFrame);
          }
        },
        [...[...sizes].reverse(), ...steps, ...sizes] as Partial<Settings>[],
      );
      await expect.poll(() => shows(page, at), { message: '프레임마다' }).toBe(true);
      await page.waitForTimeout(1200);
      expect(await shows(page, at), '잠시 뒤').toBe(true);
      expect(await savedPlace(page)).toEqual(at);
    });

    test('넘기자마자 바꿔도', async ({ page }) => {
      await openBook(page, { 'reader.mode': mode });
      await read(page, 3);
      const top = await page.evaluate(async () => {
        const init = { key: 'PageDown', bubbles: true };
        document.body.dispatchEvent(new KeyboardEvent('keydown', init));
        await new Promise(requestAnimationFrame);
        // 넘긴 화면의 첫 글자. 스크롤이 멈춘 것으로 보기 전이라 아직 저장되지 않았다.
        const { left } = document.querySelector('.view, .column')!.getBoundingClientRect();
        const { top } = document.querySelector('.view, .scroller')!.getBoundingClientRect();
        const caretAt = (y: number) => document.caretPositionFromPoint(left + 30, y)!;
        let caret = caretAt(top + 18);
        // 앱처럼 위가 2px 넘게 잘린 줄은 건너뛴다. 얼마나 잘리는지는 OS마다 다르다(#176).
        const line = caret.getClientRect()!;
        if (line.top < top - 2) caret = caretAt(line.bottom + 18);
        const paragraph = caret.offsetNode.parentElement!.closest<HTMLElement>('[data-p]')!;
        const before = document.createRange();
        before.setStart(paragraph, 0);
        before.setEnd(caret.offsetNode, caret.offset);
        const place = {
          seg: Number(paragraph.closest<HTMLElement>('[data-seg]')!.dataset.seg),
          para: Number(paragraph.dataset.p),
          ch: before.toString().length,
        };
        dispatchEvent(new CustomEvent('change-settings', { detail: { 'typo.size': 30 } }));
        return place;
      });
      await page.waitForTimeout(400);
      expect(await shows(page, top)).toBe(true);
    });

    test('사용자 글꼴이 늦게 와도', async ({ page }) => {
      await openBook(
        page,
        { 'reader.mode': mode, 'typo.font': { user: 1 }, 'typo.size': 24 },
        { fonts: '1', font_ms: '2500' },
      );
      const at = await read(page, 5);
      expect(await family(paragraph(page)), '글꼴이 오기 전').toContain('MaruBuri');
      expect(await family(paragraph(page))).not.toContain('user-font');

      await expect.poll(() => family(paragraph(page))).toContain('user-font-1');
      await expect.poll(() => shows(page, at)).toBe(true);
      expect(await savedPlace(page)).toEqual(at);
    });

    test('가장 큰 글자와 가장 넓은 여백을 작은 창에서 함께 써도 줄이 온전히 보인다', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 800, height: 600 });
      await openBook(page, { ...largest, 'reader.mode': mode });
      const at = await read(page, 3);
      // 가로 한 줄에 글자가 열 자 넘게 들어간다.
      const line = await page.evaluate(({ seg, para }) => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector(`[data-seg="${seg}"] [data-p="${para}"]`)!);
        return Math.max(...[...range.getClientRects()].map(({ width }) => width));
      }, at);
      expect(line).toBeGreaterThan(10 * 32);
    });
  });
}

test('가장 큰 값으로 끝까지 넘겨도 글자가 빠지지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await openBook(page, largest, { book: 'tiny' });
  const expected = mockBook('tiny')
    .segments.flatMap(({ paragraphs }) => paragraphs.map(({ t }) => t))
    .join('')
    .replace(/\s/g, '');
  const visible = () =>
    page.evaluate(() => {
      const view = document.querySelector('.view')!.getBoundingClientRect();
      let text = '';
      for (const paragraph of document.querySelectorAll('.clip:not(.hidden) [data-p]')) {
        const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode as Text;
          for (let i = 0; i < node.length; i += 1) {
            const range = document.createRange();
            range.setStart(node, i);
            range.setEnd(node, i + 1);
            const { left, right, top, bottom, width } = range.getBoundingClientRect();
            const middle = (left + right) / 2;
            const whole = top >= view.top - 1 && bottom <= view.bottom + 1;
            if (width && middle > view.left && middle < view.right && whole) text += node.data[i];
          }
        }
      }
      return text.replace(/\s/g, '');
    });
  let text = '';
  while (text.length < expected.length) {
    const now = await visible();
    expect(now, '빈 쪽').not.toBe('');
    text += now;
    if (text.length >= expected.length) break;
    await page.keyboard.press('PageDown');
    await expect.poll(visible).not.toBe(now);
  }
  expect(text).toBe(expected);
});

test.describe('사용자 글꼴', () => {
  const font = (page: Page, name: string) => page.getByRole('radio', { name });
  const importButton = (page: Page) =>
    page.getByRole('button', { name: '글꼴 파일 불러오기(ttf, otf)' });
  const unusable = (page: Page) =>
    page.locator('.band', { hasText: '고른 글꼴을 쓸 수 없어 마루 부리로 보입니다.' });

  /** 글자를 실제로 그린 글꼴. */
  async function drawnWith(page: Page, selector: string) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    return fonts.map(({ familyName }) => familyName.split(' ')[0]);
  }

  test('배포 CSP에서 본문을 고른 글꼴로 그린다', async ({ page }) => {
    await openBook(page, { 'typo.font': { user: 1 } }, { fonts: '1' });
    await expect.poll(() => family(paragraph(page))).toContain('user-font-1');
    await expect.poll(() => drawnWith(page, '[data-seg] [data-p="1"]')).toEqual(['Pretendard']);
    await change(page, { 'typo.font': 'maru_buri' });
    await expect.poll(() => drawnWith(page, '[data-seg] [data-p="1"]')).toEqual(['MaruBuriOTF']);
  });

  test('불러오면 목록에 보이고 바로 고른 글꼴이 된다', async ({ page }) => {
    await openSheet(page);
    await expect(font(page, '마루 부리')).toBeChecked();
    await importButton(page).click();
    await expect(font(page, '프리텐다드 굵게')).toBeChecked();
    expect(await saved(page)).toEqual({ 'typo.font': { user: 1 } });

    await font(page, '맑은 고딕').check();
    expect(await saved(page)).toEqual({ 'typo.font': 'malgun_gothic' });
    // 같은 파일을 다시 고르면 줄이 늘지 않는다.
    await importButton(page).click();
    await expect(font(page, '프리텐다드 굵게')).toBeChecked();
    await expect(page.getByRole('radiogroup', { name: '글꼴' }).getByRole('radio')).toHaveCount(3);
  });

  for (const [code, title, action] of [
    ['font_invalid', '이 글꼴 파일은 쓸 수 없습니다.', 'ttf·otf 파일인지 확인하세요.'],
    ['font_too_large', '글꼴 파일이 너무 큽니다.', '50MB 이하의 글꼴 파일을 고르세요.'],
  ]) {
    test(`거절한 까닭을 단추 아래에 보이고, 다시 불러오면 지운다: ${code}`, async ({ page }) => {
      await openSheet(page, {}, { font_import: code });
      await importButton(page).click();
      await expect(importButton(page)).toHaveAccessibleDescription(`${title} ${action}`);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(font(page, '마루 부리')).toBeChecked();

      await importButton(page).click();
      await expect(font(page, '프리텐다드 굵게')).toBeChecked();
      await expect(page.getByText(title)).toBeHidden();
    });
  }

  test('고르지 않고 닫으면 아무 말도 하지 않는다', async ({ page }) => {
    await openSheet(page, {}, { font_import: 'cancelled' });
    await importButton(page).click();
    await expect(importButton(page)).toHaveAttribute('aria-disabled', 'false');
    await expect(importButton(page)).toHaveAccessibleDescription('');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('웹뷰가 받지 않는 글꼴도 거절하고 목록에 남기지 않는다', async ({ page }) => {
    await openSheet(page, {}, { font_garbage: '' });
    await importButton(page).click();
    await expect(page.getByText('이 글꼴 파일은 쓸 수 없습니다.')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute(
      'data-calls',
      /\["font_remove",\{"font":1\}\]/,
    );
    await expect(font(page, '프리텐다드 굵게')).toHaveCount(0);
    expect(await saved(page)).toBeNull();
  });

  test('쓰던 글꼴을 다시 불러왔는데 거절되면 목록에서 빠지고 기본 글꼴이 골라진다', async ({
    page,
  }) => {
    await openSheet(page, { 'typo.font': { user: 1 } }, { fonts: '1', font_garbage: '' });
    await expect(unusable(page)).toBeVisible();
    await importButton(page).click();

    await expect(page.getByText('이 글꼴 파일은 쓸 수 없습니다.')).toBeVisible();
    await expect(font(page, '프리텐다드 굵게')).toHaveCount(0);
    await expect(font(page, '마루 부리')).toBeChecked();
    // 고른 글꼴이 이제 없으니 그 글꼴의 알림도 없다.
    await expect(unusable(page)).toHaveCount(0);
  });

  test('결과가 오기 전에 시트를 닫아도 다시 열면 거절한 까닭이 보이고, 본 뒤에는 지운다', async ({
    page,
  }) => {
    await openSheet(page, {}, { font_garbage: '', font_waits: '' });
    const reason = page.getByText('이 글꼴 파일은 쓸 수 없습니다.');
    const opener = page.getByRole('button', { name: '설정', exact: true });
    await importButton(page).click();
    await page.keyboard.press('Escape');
    await expect(importButton(page)).toHaveCount(0);
    // 아직 불러오는 중이면 다시 열어도 또 고를 수 없다.
    await opener.click();
    await expect(importButton(page)).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    // 시트가 닫힌 뒤에 결과가 온다. 열려 있을 때 오면 본 것으로 친다.
    await expect(importButton(page)).toHaveCount(0);
    await page.evaluate(() => dispatchEvent(new Event('font-go')));
    await expect(page.locator('html')).toHaveAttribute('data-calls', /font_remove/);

    await opener.click();
    await expect(reason).toBeVisible();
    await expect(importButton(page)).toHaveAttribute('aria-disabled', 'false');
    await page.keyboard.press('Escape');
    await expect(reason).toHaveCount(0);
    await opener.click();
    await expect(importButton(page)).toBeVisible();
    await expect(reason).toHaveCount(0);
  });

  for (const [how, more] of [
    ['복사본이 없어졌으면', { font_bytes: 'font_invalid' }],
    ['웹뷰가 받지 않으면', { font_garbage: '' }],
  ] as const) {
    test(`${how} 기본 글꼴로 읽을 수 있고 알린다`, async ({ page }) => {
      await openBook(page, { 'typo.font': { user: 1 } }, { fonts: '1', ...more });
      await expect(unusable(page)).toBeVisible();
      expect(await drawnWith(page, '[data-seg] [data-p="1"]')).toEqual(['MaruBuriOTF']);
      await read(page, 2);
    });
  }

  test('쓸 수 없던 글꼴을 다시 불러오면 알림이 사라지고 그 글꼴로 보인다', async ({ page }) => {
    await openSheet(page, { 'typo.font': { user: 1 } }, { fonts: '2', font_bytes: 'font_invalid' });
    await expect(unusable(page)).toBeVisible();
    const row = page.locator('label', { has: font(page, '프리텐다드 굵게') });
    await expect(row).toContainText('쓸 수 없음');

    await importButton(page).click();
    await expect(unusable(page)).toBeHidden();
    await expect(row).not.toContainText('쓸 수 없음');
    await expect(font(page, '프리텐다드 굵게')).toBeChecked();
  });

  test('다른 설정을 바꿔도 닫은 알림이 다시 뜨지 않는다', async ({ page }) => {
    await openSheet(page, { 'typo.font': { user: 1 } }, { fonts: '1', font_garbage: '' });
    await unusable(page).getByRole('button', { name: '닫기' }).click();
    await page.getByRole('switch', { name: '첫 줄 들여쓰기' }).uncheck();
    await expect.poll(() => saved(page)).toEqual({ 'typo.indent': false });
    await expect(unusable(page)).toHaveCount(0);
  });
});

test('저장이 늦어도 이어서 누른 만큼 바뀌고, 옛 값으로 돌아가지 않는다', async ({ page }) => {
  await openSheet(page, {}, { settings_ms: '150' });
  const size = page.getByRole('group', { name: '글자 크기' }).locator('output');
  const seen = await size.evaluate(async (output) => {
    const values: number[] = [];
    const observer = new MutationObserver(() => values.push(Number(output.textContent)));
    observer.observe(output, { childList: true, characterData: true, subtree: true });
    const larger = document.querySelector<HTMLElement>('[aria-label="글자 크게"]')!;
    for (let i = 0; i < 5; i += 1) {
      larger.click();
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return values;
  });
  expect(seen).toEqual([20, 21, 22, 23, 24]);
  expect(await saved(page)).toEqual({ 'typo.size': 24 });
});

test('저장하지 못하면 알리고 저장된 값으로 돌아간다', async ({ page }) => {
  await openSheet(page, {}, { settings_set: 'internal' });
  await page.getByRole('button', { name: '글자 크게' }).click();
  await expect(
    page.getByRole('dialog', { name: '예상하지 못한 문제가 생겼습니다.' }),
  ).toBeVisible();
  await expect(page.getByRole('group', { name: '글자 크기' }).locator('output')).toHaveText('19');
});

test('글자 크기는 14에서 32까지고, 끝에서는 그쪽 단추가 꺼진다', async ({ page }) => {
  await openSheet(page, { 'typo.size': 31 });
  const [smaller, larger] = ['글자 작게', '글자 크게'].map((name) =>
    page.getByRole('button', { name }),
  );
  await larger.click();
  await expect(larger).toHaveAttribute('aria-disabled', 'true');
  await larger.click({ force: true });
  await expect(larger).toBeFocused();
  expect(await saved(page)).toEqual({ 'typo.size': 32 });
  await expect(smaller).toHaveAttribute('aria-disabled', 'false');
});

for (const scale of [100, 200]) {
  test(`작은 창에서 초점이 있는 컨트롤이 바닥 줄에 가리지 않는다: ${scale}%`, async ({ page }) => {
    await openSheet(page, {}, { fonts: '6' });
    await page.setViewportSize({ width: 800, height: 600 });
    await page.evaluate((scale) => {
      document.documentElement.style.fontSize = `${scale}%`;
    }, scale);
    const covered = () =>
      page.evaluate(() => {
        const element = document.activeElement as HTMLInputElement;
        if (element === document.body || element.closest('footer')) return null;
        const target = element.type === 'radio' ? element.closest('label')! : element;
        const { bottom } = target.getBoundingClientRect();
        const footer = document.querySelector('aside footer')!.getBoundingClientRect();
        return bottom > footer.top ? target.textContent || target.ariaLabel : null;
      });
    for (const key of [...Array(18).fill('Tab'), ...Array(18).fill('Shift+Tab')]) {
      await page.keyboard.press(key);
      expect(await covered()).toBeNull();
    }
    const sheet = page.locator('aside');
    expect(await sheet.evaluate((e) => e.scrollWidth - e.clientWidth), '옆으로 넘침').toBe(0);
  });
}

test('설정을 바꾸면 본문의 계산된 스타일이 바로 바뀐다', async ({ page }) => {
  await openBook(page, { 'typo.indent': true });
  const look = () =>
    paragraph(page).evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        size: style.fontSize,
        line: style.lineHeight,
        gap: getComputedStyle(element.nextElementSibling!).marginTop,
        align: style.textAlign,
        indent: style.textIndent,
        width: Math.round(element.getBoundingClientRect().width),
      };
    });
  const before = await look();
  expect(before).toMatchObject({
    size: '19px',
    line: '35.15px',
    gap: '0px',
    align: 'left',
    indent: '19px',
    width: 38 * 19,
  });

  await change(page, { 'typo.size': 20 });
  await expect.poll(look).toMatchObject({ size: '20px', line: '37px', indent: '20px' });
  await change(page, { 'typo.line_height': 2 });
  await expect.poll(look).toMatchObject({ line: '40px' });
  await change(page, { 'typo.max_line': 30 });
  await expect.poll(look).toMatchObject({ width: 600 });
  await change(page, { 'typo.paragraph_spacing': 1.5 });
  await expect.poll(look).toMatchObject({ gap: '30px' });
  await change(page, { 'typo.align': 'justify' }, { 'typo.indent': false });
  await expect.poll(look).toMatchObject({ align: 'justify', indent: '0px' });
  await change(page, { 'typo.font': 'malgun_gothic' });
  await expect.poll(() => family(paragraph(page))).toContain('Malgun Gothic');
});

test('시트의 컨트롤마다 그 설정 하나를 저장한다', async ({ page }) => {
  await openSheet(page);
  const slider = (name: string) => page.getByRole('slider', { name });
  const controls: [Partial<Settings>, () => Promise<void>][] = [
    [{ 'typo.size': 18 }, () => page.getByRole('button', { name: '글자 작게' }).click()],
    [{ 'typo.line_height': 2.4 }, () => slider('줄 간격').press('End')],
    [{ 'reader.mode': 'scroll' }, () => page.getByRole('radio', { name: '스크롤' }).check()],
    [{ 'reader.columns': '1' }, () => page.getByRole('radio', { name: '1단' }).check()],
    [{ 'typo.max_line': 39 }, () => slider('최대 줄 길이').press('ArrowRight')],
    [{ 'typo.margin': 'narrow' }, () => slider('여백').press('Home')],
    [{ 'typo.paragraph_spacing': 0.25 }, () => slider('문단 간격').press('ArrowRight')],
    [{ 'typo.align': 'justify' }, () => page.getByRole('radio', { name: '양쪽' }).check()],
    [
      { 'typo.indent': false },
      () => page.getByRole('switch', { name: '첫 줄 들여쓰기' }).press('Space'),
    ],
    [
      { 'reader.turn_animation': true },
      () => page.getByRole('switch', { name: '넘김 애니메이션' }).press('Space'),
    ],
  ];
  for (const [patch, act] of controls) {
    await act();
    await expect.poll(() => saved(page)).toEqual(patch);
  }
});

test('기본값으로 되돌리면 글꼴과 본문 모양만 돌아간다', async ({ page }) => {
  await openSheet(page, {
    ...largest,
    'typo.font': 'malgun_gothic',
    'typo.align': 'justify',
    'typo.indent': false,
    'reader.mode': 'scroll',
    'reader.columns': '2',
    'reader.turn_animation': true,
  });
  await page.getByRole('button', { name: '기본값으로 되돌리기' }).click();
  await expect(page.getByRole('radio', { name: '마루 부리' })).toBeChecked();
  await expect(page.getByRole('group', { name: '글자 크기' }).locator('output')).toHaveText('19');
  await expect(page.getByRole('slider', { name: '줄 간격' })).toHaveValue('1.85');
  await expect(page.getByRole('slider', { name: '최대 줄 길이' })).toHaveValue('38');
  await expect(page.getByRole('slider', { name: '여백' })).toHaveAttribute(
    'aria-valuetext',
    '보통',
  );
  await expect(page.getByRole('slider', { name: '문단 간격' })).toHaveValue('0');
  await expect(page.getByRole('radio', { name: '왼쪽' })).toBeChecked();
  await expect(page.getByRole('switch', { name: '첫 줄 들여쓰기' })).toBeChecked();
  await expect(page.getByRole('radio', { name: '자동' })).toBeChecked();
  await expect(page.getByRole('radio', { name: '스크롤' })).toBeChecked();
  await expect(page.getByRole('switch', { name: '넘김 애니메이션' })).toBeChecked();
  const patch = (await saved(page)) as Record<string, unknown>;
  const others = Object.keys(patch).filter((key) => !key.startsWith('typo.'));
  expect(others).toEqual(['reader.columns']);
  expect(new Set(Object.values(patch))).toEqual(new Set([null]));
});

test('글자가 200%여도 분할 단추의 이름이 한 줄이다', async ({ page }) => {
  await openSheet(page);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  const lines = await page.locator('aside .segments label').evaluateAll((labels) =>
    labels.map((label) => {
      // 글자 노드만 잰다. 고르는 칸은 단추 전체를 덮는다.
      const range = document.createRange();
      range.selectNodeContents([...label.childNodes].find((node) => node.textContent?.trim())!);
      return range.getClientRects().length;
    }),
  );
  expect(lines).toEqual(Array(7).fill(1));
});

for (const mode of ['page', 'scroll'] as const) {
  test(`읽기 화면의 시트에서 바꾸면 본문이 바로 바뀌고 읽던 글자가 남는다: ${mode}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openBook(page, { 'reader.mode': mode });
    const at = await read(page, 3);
    await page.keyboard.press('Control+,');
    await expect(page.getByRole('heading', { name: '보기 설정' })).toBeVisible();
    await expect.poll(() => shows(page, at), { message: '시트를 연 뒤' }).toBe(true);

    const larger = page.getByRole('button', { name: '글자 크게' });
    for (let i = 0; i < 6; i += 1) await larger.click({ delay: 0 });
    const size = () => paragraph(page).evaluate((element) => getComputedStyle(element).fontSize);
    await expect.poll(size).toBe('25px');
    await page.getByRole('slider', { name: '줄 간격' }).press('End');
    await page.getByRole('slider', { name: '여백' }).press('End');
    await page.waitForTimeout(400);
    expect(await shows(page, at), '바꾼 뒤').toBe(true);

    await page.getByRole('button', { name: '기본값으로 되돌리기' }).click();
    await expect.poll(size).toBe('19px');
    await page.waitForTimeout(400);
    expect(await shows(page, at), '되돌린 뒤').toBe(true);
    expect(await savedPlace(page)).toEqual(at);
  });
}

test('설정을 바꾸자마자 창을 닫으면 저장이 끝난 뒤에 닫아도 된다고 답한다', async ({ page }) => {
  await openSheet(page, {}, { settings_ms: '200' });
  const [early, late] = await page.evaluate(async () => {
    const { dataset } = document.documentElement;
    const state = () => [dataset.saved, dataset.reads ?? '[]'];
    document.querySelector<HTMLElement>('[aria-label="글자 크게"]')!.click();
    dispatchEvent(new CustomEvent('app-event', { detail: { type: 'close_requested' } }));
    await new Promise((resolve) => setTimeout(resolve, 80));
    const early = state();
    await new Promise((resolve) => setTimeout(resolve, 500));
    return [early, state()];
  });
  expect(early).toEqual([undefined, '[]']);
  expect(late).toEqual(['{"typo.size":20}', '[["close_ready"]]']);
});
