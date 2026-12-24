import type { Page } from '@playwright/test';
import { ko } from '../../src/lib/strings/ko';
import { allScreens, expect, openScreen, screens, settled, test } from './screens';

// UI 글자를 200%로 키워도 잘리거나 겹치지 않는다(NF-A11Y-11). 두 가지로 본다.
// - 글자만 200%: 루트 글자 크기를 키운다.
// - Windows의 "텍스트 크기" 200%: WebView2가 화면 전체를 키워 창 안쪽이 절반이 된다
//   (tests/smoke/accessibility.test.mjs). 기본 창(960×720)은 480×360, 최소 창(800×600)은 400×300이다.

/** 바뀌는 값이 없는 화면 문구. 책 제목이나 장 이름과 달리 줄여 보이면 안 된다. */
const labels: string[] = Object.values(ko).filter((sentence) => !sentence.includes('{'));

/** 잘린 글, 다른 요소에 가린 글, 창 밖에 있는 글과, 본 글의 수. 쪽으로 나뉘는 본문은 다른 시험이 본다. */
const checkText = (page: Page) =>
  page.evaluate((labels) => {
    // 대화 상자가 겹치면 나중 것이 위에 있다.
    const modal = [...document.querySelectorAll('dialog:modal')].at(-1);
    const problems = new Set<string>();
    let count = 0;

    /** 그 자리에 무엇이든 칠하는 요소인지. 누르는 영역만 넓히는 투명한 요소는 가리지 않는다. */
    const paints = (element: Element, x: number, y: number) => {
      const style = getComputedStyle(element);
      if (!/^rgba\(.*, 0\)$/.test(style.backgroundColor) || element.matches('svg, img'))
        return true;
      return [...element.childNodes].some((child) => {
        if (child.nodeType !== Node.TEXT_NODE) return false;
        const range = document.createRange();
        range.selectNodeContents(child);
        return [...range.getClientRects()].some(
          ({ left, right, top, bottom }) => x >= left && x <= right && y >= top && y <= bottom,
        );
      });
    };

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const parent = node.parentElement!;
      const sentence = node.data.trim();
      if (!sentence || !parent.checkVisibility({ visibilityProperty: true })) continue;
      if (parent.closest('article, option, [inert]') || (modal && !modal.contains(parent)))
        continue;

      const scrollers: Element[] = [];
      /** 글을 자르는 조상과 그 방향. 스크롤하면 보이는 것은 자르는 것이 아니다. */
      const clips: { element: Element; x: boolean; y: boolean }[] = [];
      let [x, y, shortened, unseen, fixed] = [true, true, false, false, false];
      for (let at: HTMLElement | null = parent; at && at !== document.body; at = at.parentElement) {
        const style = getComputedStyle(at);
        const scrolls = (overflow: string) => overflow === 'auto' || overflow === 'scroll';
        shortened ||= style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none';
        // 화면 읽기 프로그램에만 읽히는 글이다.
        unseen ||= at.offsetWidth <= 1 && at.offsetHeight <= 1;
        if (scrolls(style.overflowY)) scrollers.push(at);
        x &&= !scrolls(style.overflowX);
        y &&= !scrolls(style.overflowY);
        if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
          clips.push({ element: at, x, y });
        }
        fixed = style.position === 'fixed';
        if (fixed) break;
      }
      if (unseen) continue;
      if (!fixed) scrollers.push(document.scrollingElement!);
      count += 1;

      const range = document.createRange();
      range.selectNodeContents(node);
      const lines = () => [...range.getClientRects()].filter(({ width }) => width > 0);
      // 라이선스 고지처럼 아주 긴 글은 앞부분만 본다. 뒤의 줄도 같은 칸에서 똑같이 줄을 바꾼다.
      const seen = Math.min(lines().length, 40);
      for (let i = 0; i < seen; i += 1) {
        // 초점이 가듯 그 줄이 보이게 스크롤한다. scrollIntoView는 자르기만 하는 칸까지 움직인다.
        for (const scroller of scrollers) {
          const box = scroller.getBoundingClientRect();
          const root = scroller === document.scrollingElement;
          const middle = root ? innerHeight / 2 : (box.top + box.bottom) / 2;
          scroller.scrollTop += (lines()[i].top + lines()[i].bottom) / 2 - middle;
        }
        const { left, right, top, bottom, height } = lines()[i];
        // 줄의 위아래에는 글자가 없는 틈이 있다.
        const gap = height * 0.2;
        const cut = clips.some(({ element, x, y }) => {
          const box = element.getBoundingClientRect();
          // 줄임표는 안쪽 여백 앞에 붙는다.
          const end = box.right - parseFloat(getComputedStyle(element).paddingRight);
          return (
            (x && (left < box.left - 1 || right > end + 1)) ||
            (y && (top < box.top - gap || bottom > box.bottom + gap))
          );
        });
        if (cut) {
          if (!shortened || labels.includes(sentence)) problems.add(`잘림: ${sentence}`);
          continue;
        }
        const middle = (top + bottom) / 2;
        for (const at of [left + 2, (left + right) / 2, right - 2]) {
          const stack = document.elementsFromPoint(at, middle);
          if (stack.length === 0) problems.add(`창 밖: ${sentence}`);
          const own = stack.findIndex((each) => each.contains(parent) || parent.contains(each));
          const cover = stack.slice(0, own).find((each) => paints(each, at, middle));
          if (!cover || getComputedStyle(parent).pointerEvents === 'none') continue;
          // 열린 서랍 뒤의 글은 서랍을 닫으면 보인다.
          const drawer = cover.closest('dialog');
          if (drawer && !drawer.contains(parent)) continue;
          problems.add(`가림: ${sentence} ← <${cover.outerHTML.slice(1, 100)}`);
        }
      }
    }
    return { count, problems: [...problems] };
  }, labels);

const sizes = {
  '글자만 200%': undefined,
  '텍스트 크기 200%, 기본 창': { width: 480, height: 360 },
  '텍스트 크기 200%, 최소 창': { width: 400, height: 300 },
};
for (const [name, size] of Object.entries(sizes)) {
  for (const screen of allScreens) {
    test(`글이 잘리거나 가리지 않는다: ${screen.name}, ${name}`, async ({ page }) => {
      await openScreen(page, screen, { theme: 'light', scale: size ? 100 : 200 });
      if (size) await page.setViewportSize(size);
      // 바뀐 크기에 맞춰 다시 배치할 때까지 기다린다.
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
      await settled(page);
      const { count, problems } = await checkText(page);
      expect(problems).toEqual([]);
      expect(count).toBeGreaterThan(0);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, '창 너비를 넘은 px').toBe(0);
    });
  }
}

test('다음 파일 카드의 단추가 가장 작은 창에서도 보인다', async ({ page }) => {
  const card = screens.find(({ name }) => name === 'next-file-page')!;
  await openScreen(page, card, { theme: 'light' });
  await page.setViewportSize({ width: 400, height: 300 });
  const next = page.getByRole('button', { name: '이어 읽기' });
  await expect(next).toBeFocused();
  await expect(next).toBeInViewport({ ratio: 1 });
});

// 꺾인 글은 잘리지도 가리지도 않아 위의 시험이 잡지 못한다(#131).
const headers = {
  '책이 있는 서재': 'library',
  '비정상 종료 띠가 있는 서재': 'library-400',
  '여러 권 고르는 중': 'work-pick',
} as const;
for (const [name, screenName] of Object.entries(headers)) {
  for (const width of [400, 480]) {
    test(`서재 머리의 단추가 꺾이거나 겹치지 않는다: ${name}, 폭 ${width}`, async ({ page }) => {
      const screen = screens.find(({ name }) => name === screenName)!;
      await openScreen(page, screen, { theme: 'light' });
      await page.setViewportSize({ width, height: width * 0.75 });
      await settled(page);
      for (const button of ['파일 열기', '폴더 추가', '설정']) {
        await expect(page.getByRole('button', { name: button, exact: true })).toBeVisible();
      }
      await expect(page.getByLabel('정렬', { exact: true })).toBeVisible();

      const { folded, overlaps, overflow } = await page.evaluate(() => {
        const controls = [
          ...document.querySelectorAll(
            'header :is(h1, .count, label, select, button), .bands button, [role="group"] button',
          ),
        ];
        const label = (element: Element) => element.textContent.trim() || element.ariaLabel;
        const folded = controls.filter((element) => {
          if (element.matches('select')) return false;
          const range = document.createRange();
          range.selectNodeContents(element);
          const lines = [...range.getClientRects()].filter(({ width }) => width > 0);
          return lines.some(({ top }) => top >= lines[0].bottom);
        });
        const overlaps = controls.flatMap((element, i) => {
          const a = element.getBoundingClientRect();
          return controls.slice(i + 1).flatMap((other) => {
            const b = other.getBoundingClientRect();
            const apart =
              a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
            return apart ? [] : `${label(element)} × ${label(other)}`;
          });
        });
        const { scrollWidth, clientWidth } = document.documentElement;
        return { folded: folded.map(label), overlaps, overflow: scrollWidth - clientWidth };
      });
      expect(folded, '두 줄로 꺾인 글').toEqual([]);
      expect(overlaps, '겹친 것').toEqual([]);
      expect(overflow, '창 너비를 넘은 px').toBe(0);
    });
  }
}

// 잘리거나 가린 글을 정말 잡는지 본다.
const breaks = {
  '단추의 글이 칸보다 길면': [
    (button: HTMLElement) =>
      Object.assign(button.style, { width: '40px', overflow: 'hidden', whiteSpace: 'nowrap' }),
    '잘림: 파일 열기',
  ],
  '옆 단추가 글을 덮으면': [
    (button: HTMLElement) => {
      const next = button.nextElementSibling as HTMLElement;
      Object.assign(next.style, { marginLeft: '-60px', background: 'white', position: 'relative' });
    },
    '가림: 파일 열기 ← <button',
  ],
} as const;
for (const [name, [change, problem]] of Object.entries(breaks)) {
  test(`${name} 실패한다`, async ({ page }) => {
    const library = screens.find(({ name }) => name === 'library')!;
    await openScreen(page, library, { theme: 'light' });
    await page
      .getByRole('button', { name: '파일 열기' })
      .evaluate(change as (button: HTMLElement) => void);
    const { problems } = await checkText(page);
    expect(problems).toEqual([expect.stringContaining(problem)]);
  });
}
