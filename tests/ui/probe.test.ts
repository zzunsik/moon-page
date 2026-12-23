// 임시 진단(#108): 전체 화면을 찍는 동안 책 정보 패널이 내려가는 까닭을 찾는다. 다음 커밋에서 지운다.
import { expect, test } from './screens';

for (let part = 0; part < 4; part++) {
  test(`임시 진단 ${part}`, async ({ page }) => {
    test.setTimeout(240_000);
    const found: unknown[] = [];
    for (let i = 0; i < 40; i++) {
      await page.goto('/app.html?library=6&theme=sepia');
      await page.getByRole('button', { name: '달빛 정류장 책 정보', exact: true }).click();
      await expect(page.getByRole('heading', { name: '책 정보' })).toBeVisible();
      await page.evaluate(async () => {
        const log: unknown[] = [];
        Object.assign(window, { probe: log });
        const panel = document.querySelector('aside')!;
        const state = (what: string) => {
          const box = panel.getBoundingClientRect();
          log.push({
            what,
            at: Math.round(performance.now()),
            inner: innerHeight,
            scrollY,
            top: box.top,
            height: box.height,
            room: panel.style.getPropertyValue('--room'),
            scrollTop: panel.scrollTop,
            parentTop: panel.parentElement!.getBoundingClientRect().top,
            focused: document.activeElement?.outerHTML.slice(0, 60),
            focusedBottom: document.activeElement?.getBoundingClientRect().bottom,
          });
        };
        const own = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
        Object.defineProperty(panel, 'scrollTop', {
          get: () => own.get!.call(panel),
          set: (value) => {
            state(`set ${value} ${new Error().stack?.split('\n').slice(2, 5).join(' | ')}`);
            own.set!.call(panel, value);
          },
        });
        addEventListener('resize', () => state('resize'));
        panel.addEventListener('scroll', () => state('scroll'));
        const { style } = document.documentElement;
        for (const size of ['200%', '150%', '200%']) {
          style.fontSize = size;
          for (let j = 0; j < 2; j++) await new Promise((done) => requestAnimationFrame(done));
        }
        state('ready');
      });
      await page.screenshot({ fullPage: true, animations: 'disabled' });
      await page.screenshot({ fullPage: true, animations: 'disabled' });
      const { scrollTop, log } = await page.evaluate(() => ({
        scrollTop: document.querySelector('aside')!.scrollTop,
        log: (window as unknown as { probe: unknown[] }).probe,
      }));
      if (scrollTop !== 0 || (part === 0 && i === 0)) found.push({ i, scrollTop, log });
    }
    console.log(`PROBE ${part} ${JSON.stringify(found)}`);
  });
}
