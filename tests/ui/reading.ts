import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import type { ViewPos } from '../../src/lib/ipc/types/ViewPos';
import { expect } from './screens';

/** 지어낸 책을 읽기 화면으로 연다. `query`는 책의 모양과 덧붙일 주소다(pages/app.ts). */
export async function openBook(page: Page, query: string, settings: Partial<Settings> = {}) {
  const saved = encodeURIComponent(JSON.stringify(settings));
  await page.goto(`/app.html?book=${query}&settings=${saved}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}

/** 시트에서 바꾼 것처럼 설정을 바꾼다. */
export const change = (page: Page, detail: Partial<Settings>) =>
  page.evaluate((detail) => dispatchEvent(new CustomEvent('change-settings', { detail })), detail);

/** 마지막으로 저장한 자리. */
export const lastSaved = (page: Page) =>
  page.evaluate(() => {
    const reads = JSON.parse(document.documentElement.dataset.reads ?? '[]') as [string, unknown][];
    return reads.filter(([name]) => name === 'save').at(-1)?.[1] as ViewPos | undefined;
  });

/** 화면에 보이는 글자를 차례대로 이은 것, 위아래나 옆이 잘린 글자, 글자가 놓인 단의 수. */
export const visible = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
    let text = '';
    let cut = '';
    const spans: [number, number][] = [];
    const range = document.createRange();
    for (const paragraph of document.querySelectorAll<HTMLElement>('[data-p]')) {
      if (paragraph.closest('.clip.hidden:not(.leaving)')) continue;
      if (getComputedStyle(paragraph).visibility === 'hidden') continue;
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        for (let i = 0; i < node.length; i += 1) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const [rect] = range.getClientRects();
          if (!rect?.width || !node.data[i].trim()) continue;
          const middle = (rect.left + rect.right) / 2;
          if (middle < view.left || middle > view.right) continue;
          if (rect.bottom <= view.top || rect.top >= view.bottom) continue;
          text += node.data[i];
          const inside =
            rect.top >= view.top - 1 &&
            rect.bottom <= view.bottom + 1 &&
            rect.left >= view.left - 1 &&
            rect.right <= view.right + 1;
          if (!inside) cut += node.data[i];
          spans.push([rect.left, rect.right]);
        }
      }
    }
    // 단 사이만큼 넓게 빈 곳이 있으면 다른 단이다.
    spans.sort(([a], [b]) => a - b);
    let columns = 0;
    let end = -Infinity;
    for (const [left, right] of spans) {
      if (left > end + 60) columns += 1;
      end = Math.max(end, right);
    }
    return { text, cut, columns };
  });

/** 책 전체의 글. 빈칸은 뺀다. */
export const plain = (shape: string) =>
  mockBook(shape)
    .segments.flatMap(({ paragraphs }) => paragraphs.map(({ t }) => t))
    .join('')
    .replace(/\s/g, '');

/** 지금 편 쪽. 조각과 그 안의 위치다. */
export const spot = (page: Page) =>
  page
    .locator('.clip:not(.hidden) article')
    .evaluate((article: HTMLElement) => `${article.dataset.seg} ${article.style.transform}`);

/** 그 자리의 글자가 화면에 온전히 보이는지. */
export const shows = (page: Page, at: ViewPos) =>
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
          // 스크롤 모드는 맨 윗줄이 조금 잘려도 읽는 줄로 친다.
          top >= view.top - 2 &&
          bottom <= view.bottom + 1
        );
      }
      rest -= node.length;
    }
    return false;
  }, at);

/** 키로 넘기고 쪽이 바뀔 때까지 기다린다. */
export async function press(page: Page, key: 'PageDown' | 'PageUp', times = 1) {
  for (let i = 0; i < times; i += 1) {
    const before = await spot(page);
    await page.keyboard.press(key);
    await expect.poll(() => spot(page)).not.toBe(before);
  }
}

/**
 * 초점이 막대, 서랍, 카드에서 본문으로 돌아왔는지. `main`에 두면 NVDA가 책 제목부터 읽으므로 곧 거둔다(#212).
 */
export async function focusReturned(page: Page) {
  await expect(page.locator('body')).toBeFocused();
}
