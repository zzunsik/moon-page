import type { Browser, Page } from '@playwright/test';

/** 동작 하나에 든 일. 러너의 속도와 상관없이 같은 코드면 거의 같다. */
export interface Cost {
  /** 화면을 다시 배치한 횟수. */
  layouts: number;
  /** 배치한 화면에 있던 객체의 수. 그리지 않고 건너뛴 줄의 안쪽은 들어가지 않는다. */
  objects: number;
  /** 스타일을 다시 계산한 요소의 수. */
  restyled: number;
}

interface TraceEvent {
  name: string;
  args: { beginData?: { totalObjects: number }; elementCount?: number };
}

/** 화면이 다시 배치되고 그 뒤의 관찰까지 끝나기를 기다린다. */
const settle = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 6; i++) await new Promise((done) => requestAnimationFrame(done));
  });

/** `run`을 하고 화면이 가라앉을 때까지 든 일을 센다. */
export async function costOf(
  browser: Browser,
  page: Page,
  run: () => Promise<unknown>,
): Promise<Cost> {
  await settle(page);
  await browser.startTracing(page, { categories: ['devtools.timeline'] });
  await run();
  await settle(page);
  const { traceEvents } = JSON.parse((await browser.stopTracing()).toString()) as {
    traceEvents: TraceEvent[];
  };
  const objects = traceEvents
    .filter(({ name }) => name === 'Layout')
    .flatMap(({ args }) => args.beginData?.totalObjects ?? []);
  const restyled = traceEvents
    .filter(({ name }) => name === 'UpdateLayoutTree')
    .map(({ args }) => args.elementCount ?? 0);
  return {
    layouts: objects.length,
    objects: Math.max(0, ...objects),
    restyled: restyled.reduce((sum, count) => sum + count, 0),
  };
}
