// 성능 측정 스크립트가 함께 쓰는 계산과, 읽기 화면 안에서 도는 측정(docs/architecture.md 9장).
// 화면 측정(perf-web.mjs)과 실제 앱 계측(perf-app.mjs)이 같은 방법으로 잰다.

/** @param {number[]} values @param {number} ratio */
export function percentile(values, ratio) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1))];
}

/** @param {string} name @param {number[]} values */
export function describe(name, values) {
  if (values.length === 0) return `${name}: 잰 값이 없다`;
  const [half, most, max] = [0.5, 0.95, 1].map((ratio) => percentile(values, ratio).toFixed(1));
  return `${name}: ${values.length}번, 중앙값 ${half}ms, p95 ${most}ms, 최대 ${max}ms`;
}

/**
 * 꼭 재야 하는데 비어 있는 것의 이름. 재지 못한 것을 통과로 보지 않게 한다(#185).
 *
 * @param {Record<string, unknown[]>} measured 이름과 잰 값
 */
export function missing(measured) {
  return Object.keys(measured).filter((name) => measured[name].length === 0);
}

/**
 * 스크롤 프레임을 알릴 줄. 33ms를 넘은 프레임(NF-PERF-07)은 멈춘 까닭을 가르게 메인 스레드의 긴 작업
 * 시간도 적는다. 긴 작업이 없는데 멈췄으면 그리는 쪽(래스터, 합성)이나 다른 프로세스 때문이다.
 *
 * @param {string} when @param {{ gap: number, task: number }[]} frames
 */
export function describeFrames(when, frames) {
  const slow = frames.filter(({ gap }) => gap > 33);
  const share = ((slow.length / frames.length) * 100).toFixed(2);
  const gaps = frames.map(({ gap }) => gap);
  const lines = [
    describe(`${when}스크롤 프레임`, gaps),
    `${when}33ms를 넘은 프레임: ${slow.length}개(${share}%)`,
  ];
  if (slow.length > 0) {
    const worst = slow.toSorted((a, b) => b.gap - a.gap).slice(0, 5);
    const list = worst.map(({ gap, task }) => `${gap.toFixed(0)}(${task.toFixed(0)})`);
    lines.push(`${when}가장 긴 프레임(그 안의 긴 작업) ms: ${list.join(', ')}`);
  }
  return lines;
}

/**
 * 화면 안에서 돈다. 다음 쪽으로 `limit`번까지, 책이 끝나면 거기까지 넘기며 잰다.
 * 키를 누른 때부터 바뀐 화면을 그린 프레임이 끝날 때까지다.
 *
 * @param {number} limit
 */
export async function turnPages(limit) {
  const shown = () =>
    /** @type {HTMLElement} */ (document.querySelector('.clip:not(.hidden) article'));
  const painted = () =>
    new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  /** @type {number[]} */
  const inside = [];
  /** @type {number[]} */
  const across = [];
  for (let same = 0; same < 1 && inside.length + across.length < limit;) {
    const [article, transform] = [shown(), shown().style.transform];
    const from = performance.now();
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true }),
    );
    await painted();
    const took = performance.now() - from;
    if (shown() !== article) across.push(took);
    else if (shown().style.transform !== transform) inside.push(took);
    else same += 1;
    // 사람이 빠르게 넘기는 정도로 쉰다. 다음 조각은 이때 미리 받는다.
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  return { inside, across };
}

/**
 * 화면 안에서 돈다. 프레임마다 120px씩 `limit`프레임까지, 책이 끝나면 거기까지 내린다.
 * `gap`은 앞 프레임과의 간격, `task`는 그 사이에 메인 스레드에서 돈 긴 작업(50ms 이상)의 시간이다.
 *
 * @param {number} limit
 */
export async function scrollDown(limit) {
  const scroller = /** @type {HTMLElement} */ (document.querySelector('.scroller'));
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  /** @type {PerformanceEntry[]} */
  const tasks = [];
  const observer = new PerformanceObserver((list) => tasks.push(...list.getEntries()));
  observer.observe({ type: 'longtask' });
  /** @type {[number, number][]} */
  const spans = [];
  let last = await frame();
  for (let still = 0; still < 30 && spans.length < limit;) {
    const from = scroller.scrollTop;
    scroller.scrollTop += 120;
    still = scroller.scrollTop === from ? still + 1 : 0;
    const now = await frame();
    spans.push([last, now]);
    last = now;
  }
  // 긴 작업은 끝난 뒤에 알려 온다.
  await new Promise((resolve) => setTimeout(resolve, 200));
  observer.disconnect();
  return spans.map(([from, to]) => ({
    gap: to - from,
    task: tasks.reduce(
      (sum, { startTime, duration }) =>
        sum + Math.max(0, Math.min(to, startTime + duration) - Math.max(from, startTime)),
      0,
    ),
  }));
}
