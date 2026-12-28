import { expect, test, type Page } from '@playwright/test';

/** 화면에서 할 일. 이름은 `id`다. */
type Step =
  | ['key', string]
  | [
      'click' | 'right' | 'middle' | 'tap' | 'focus' | 'remove' | 'hide' | 'disable' | 'inert',
      string,
    ]
  | ['refill' | 'select', string]
  | ['drag' | 'move', string, string]
  | ['blur' | 'modal' | 'show' | 'close'];

const tab: Step = ['key', 'Tab'];
const back: Step = ['key', 'Shift+Tab'];

async function take(page: Page, step: Step) {
  const [kind, id = '', to = ''] = step;
  const spot = async (id: string) => {
    const box = await page.locator(`#${id}`).boundingBox();
    return box && { x: box.x + Math.min(8, box.width / 2), y: box.y + box.height / 2 };
  };
  if (kind === 'key') return page.keyboard.press(id);
  if (['click', 'right', 'middle', 'tap', 'drag'].includes(kind)) {
    if ((await page.locator(`#${id}`).count()) === 0) return;
    const at = await spot(id);
    if (!at) return;
    if (kind === 'tap') return page.touchscreen.tap(at.x, at.y);
    if (kind !== 'drag')
      return page.mouse.click(at.x, at.y, {
        button: kind === 'click' ? 'left' : (kind as 'right' | 'middle'),
      });
    if ((await page.locator(`#${to}`).count()) === 0) return;
    const end = await spot(to);
    if (!end) return;
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 2 });
    return page.mouse.up();
  }
  await page.evaluate(
    async ([kind, id, to]) => {
      const element = document.getElementById(id) as HTMLButtonElement | null;
      const target = document.getElementById(to);
      const dialog = document.querySelector('dialog')!;
      if (kind === 'focus') element?.focus();
      if (kind === 'blur') (document.activeElement as HTMLElement).blur();
      if (kind === 'remove') element?.remove();
      if (kind === 'hide' && element) element.hidden = !element.hidden;
      if (kind === 'disable' && element) element.disabled = !element.disabled;
      if (kind === 'inert' && element) element.inert = !element.inert;
      if (kind === 'refill' && element)
        element.replaceChildren(...[...element.childNodes].map((node) => node.cloneNode(true)));
      if (kind === 'select' && element) getSelection()!.selectAllChildren(element);
      if (kind === 'move' && element && target && !element.contains(target))
        target.prepend(element);
      if (kind === 'modal' && dialog?.open === false) dialog.showModal();
      if (kind === 'show' && dialog?.open === false) dialog.show();
      if (kind === 'close') dialog?.close();
      // 숨기거나 끈 요소의 초점은 화면을 그릴 때 사라진다.
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    },
    [kind, id, to] as const,
  );
}

/** 할 일마다 초점이 간 곳. */
async function walk(page: Page, steps: Step[], aside: boolean) {
  await page.goto(`/tab-start.html${aside ? '?aside' : ''}`);
  await page.locator('html[data-ready]').waitFor({ state: 'attached' });
  const spots: string[] = [];
  for (const step of steps) {
    if (aside) await page.evaluate(() => void dispatchEvent(new Event('aside')));
    await take(page, step);
    spots.push(
      await page.evaluate(() => document.activeElement!.id || document.activeElement!.localName),
    );
  }
  return spots;
}

/** 앱이 초점을 잠깐 주었다가 거두어도, 주지 않은 브라우저와 초점이 같은 곳으로 가는지 본다. */
async function same(page: Page, steps: Step[]) {
  const browser = await walk(page, steps, false);
  expect(await walk(page, steps, true), JSON.stringify(steps)).toEqual(browser);
  return browser;
}

test.use({ hasTouch: true });

test.describe('초점을 잠깐 주었다가 거두어도 Tab은 브라우저가 기억하던 자리에서 시작한다', () => {
  // 브라우저가 자리를 정하고, 옮기고, 잊는 경우. `to`는 브라우저가 가는 곳이다.
  const cases: { name: string; steps: Step[]; to: [string, string] }[] = [
    { name: '아무것도 하지 않음', steps: [], to: ['ask', 'three'] },
    { name: 'Tab으로 끝을 지나감', steps: [['focus', 'three'], tab], to: ['ask', 'three'] },
    { name: 'Shift+Tab으로 처음을 지나감', steps: [['focus', 'ask'], back], to: ['ask', 'three'] },
    { name: '글을 누름', steps: [['click', 'second-text']], to: ['scroller', 'one'] },
    { name: '글을 두드림', steps: [['tap', 'second-text']], to: ['scroller', 'one'] },
    { name: '글을 끌어 고름', steps: [['drag', 'first-text', 'last-text']], to: ['one', 'close'] },
    { name: '누르지 않고 글을 고름', steps: [['select', 'last-text']], to: ['ask', 'three'] },
    {
      name: '누르면 다른 단추에 초점을 주는 글을 누름',
      steps: [['click', 'end-text'], ['blur']],
      to: ['scroller', 'close'],
    },
    {
      name: '누르면 다른 단추에 초점을 주는 글을 두드림',
      steps: [['tap', 'end-text'], ['blur']],
      to: ['scroller', 'close'],
    },
    { name: '꺼진 단추를 누름', steps: [['click', 'off']], to: ['one', 'close'] },
    { name: '꺼진 단추를 두드림', steps: [['tap', 'off']], to: ['one', 'close'] },
    {
      name: '단추를 가운데 단추로 누름',
      steps: [['middle', 'one'], ['blur']],
      to: ['scroller', 'one'],
    },
    { name: '초점을 놓음', steps: [['focus', 'one'], ['blur']], to: ['scroller', 'close'] },
    {
      name: '빈 요소에서 초점을 놓음',
      steps: [['focus', 'field'], ['blur']],
      to: ['three', 'scroller'],
    },
    {
      name: '요소가 사라짐',
      steps: [
        ['focus', 'one'],
        ['remove', 'one'],
      ],
      to: ['scroller', 'close'],
    },
    {
      name: '둘레가 사라짐',
      steps: [
        ['focus', 'one'],
        ['remove', 'first'],
      ],
      to: ['scroller', 'close'],
    },
    {
      name: '내용이 바뀜',
      steps: [
        ['focus', 'one'],
        ['refill', 'first'],
      ],
      to: ['one', 'close'],
    },
    {
      name: '요소를 숨김',
      steps: [
        ['focus', 'one'],
        ['hide', 'one'],
      ],
      to: ['scroller', 'close'],
    },
    {
      name: '둘레를 숨김',
      steps: [
        ['focus', 'one'],
        ['hide', 'first'],
      ],
      to: ['scroller', 'close'],
    },
    {
      name: '단추를 끔',
      steps: [
        ['focus', 'one'],
        ['disable', 'one'],
      ],
      to: ['scroller', 'close'],
    },
    {
      name: '둘레가 inert가 됨',
      steps: [
        ['focus', 'one'],
        ['inert', 'first'],
      ],
      to: ['scroller', 'close'],
    },
    {
      name: '대화 상자를 닫음',
      steps: [['focus', 'one'], ['blur'], ['modal'], ['close']],
      to: ['body', 'three'],
    },
    {
      name: '대화 상자의 글을 누르고 닫음',
      steps: [['modal'], ['click', 'dialog-text'], ['close']],
      to: ['body', 'three'],
    },
    {
      name: '초점을 옮기지 않는 Ctrl+Tab',
      steps: [
        ['click', 'second-text'],
        ['key', 'Control+Tab'],
      ],
      to: ['scroller', 'one'],
    },
  ];
  for (const { name, steps, to } of cases) {
    test(name, async ({ page }) => {
      expect((await same(page, [...steps, tab])).at(-1)).toBe(to[0]);
      expect((await same(page, [...steps, back])).at(-1)).toBe(to[1]);
    });
  }
});

test.describe('무엇을 이어 해도 같다', () => {
  const texts = [
    'band-text',
    'close-text',
    'first-text',
    'second-text',
    'bold',
    'empty',
    'scroller-text',
    'last-text',
    'end-text',
    'dialog-text',
  ];
  const controls = ['ask', 'close', 'off', 'one', 'field', 'three', 'yes', 'no'];
  const boxes = ['band', 'first', 'scroller', 'last'];

  /** 씨앗이 같으면 같은 차례를 준다(mulberry32). */
  function random(seed: number) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function sequence(seed: number): Step[] {
    const next = random(seed);
    const pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)];
    const any = () => pick([...texts, ...controls, ...boxes]);
    const kinds: (() => Step)[] = [
      ...Array.from({ length: 5 }, () => () => pick([tab, back])),
      () => [pick(['click', 'right', 'middle', 'tap'] as const), any()],
      () => [pick(['click', 'tap'] as const), pick(controls)],
      () => [pick(['focus', 'remove', 'hide', 'inert', 'refill', 'select'] as const), any()],
      () => ['disable', pick(controls)],
      () => [pick(['drag', 'move'] as const), any(), any()],
      () => [pick(['blur', 'modal', 'show', 'close'] as const)],
    ];
    return [...Array.from({ length: 14 }, () => pick(kinds)()), tab, back];
  }

  for (let seed = 1; seed <= 24; seed += 1) {
    test(`무작위 ${seed}`, async ({ page }) => {
      await same(page, sequence(seed));
    });
  }
});
