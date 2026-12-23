/**
 * 끝으로 당겨진 스크롤을 알아볼 때 봐주는 오차(px).
 *
 * `scrollHeight`와 `clientHeight`는 반올림한 정수라 저마다 0.5까지, 둘의 차이는 1까지 어긋난다.
 * `scrollTop`은 소수지만 물리 픽셀에 맞춰지므로 한 칸까지 더 어긋난다. 화면 배율이 100% 이상이면 한 칸은
 * 1px을 넘지 않아 모두 더해 2px이다. 잰 값은 배율 125%에서 1.20px, 150%에서 1.33px이었다(#108).
 */
const END_ERROR = 2;

/** 스크롤이 우리가 맞춘 자리 `placed`에서 벗어났는지. 독자가 무엇으로 옮겼는지는 보지 않는다. */
export function scrolledAway(scroller: HTMLElement, placed: number): boolean {
  const { scrollTop, scrollHeight, clientHeight } = scroller;
  if (Math.abs(scrollTop - placed) <= 1) return false;
  // 목록이 짧아지면 브라우저가 스크롤을 끝으로 당긴다. 독자가 옮긴 것이 아니다.
  const pulled = scrollTop < placed && scrollHeight - clientHeight - scrollTop <= END_ERROR;
  return !pulled;
}

/**
 * 서랍의 목록을 열 때 `rowNow()`의 줄을 가운데에 두고 초점을 준다. 글자나 창의 크기가 바뀌면 줄의 높이도
 * 바뀌므로, 독자가 자리를 옮기기 전까지는 다시 가운데에 맞춘다. 돌려준 함수를 부르면 그만둔다.
 *
 * 브라우저의 스크롤 보정에 맡기면 그때그때 다른 자리에 멈춘다(#108). 그동안은 보정을 꺼 둔다. 켜 두면
 * 보정이 옮긴 자리를 독자가 옮긴 것과 구분할 수 없다.
 */
export function holdRow(
  list: HTMLElement,
  rowNow: () => HTMLElement | null | undefined,
): () => void {
  const panel = list.closest('aside')!;
  const scroller = list.closest<HTMLElement>('.content')!;
  let row = rowNow();
  /** 우리가 맞춘 스크롤 자리. */
  let placed = 0;

  const center = () => {
    const now = rowNow();
    // 열 때의 줄에 둔 초점은 읽는 자리를 따라간다. 남겨 두면 보이지 않는 곳에 있게 된다.
    const follow = now !== row && document.activeElement === row;
    row = now;
    if (follow) row?.focus({ preventScroll: true });
    // 줄이 목록보다 길면 가운데로 맞출 때 첫머리가 잘린다.
    const long = row && row.offsetHeight > scroller.clientHeight;
    row?.scrollIntoView({ block: long ? 'start' : 'center' });
    placed = scroller.scrollTop;
  };

  /** 스크롤이나 초점이 우리가 맞춘 자리에서 벗어났는지. */
  const left = () => {
    const focused = document.activeElement;
    if (focused !== row && list.contains(focused)) return true;
    return scrolledAway(scroller, placed);
  };

  scroller.style.overflowAnchor = 'none';
  const observer = new ResizeObserver(() => (left() ? release() : center()));
  const holding = new AbortController();
  const release = () => {
    observer.disconnect();
    holding.abort();
    scroller.style.overflowAnchor = '';
  };
  // 화면 읽기 프로그램은 키나 휠 없이 초점과 스크롤을 옮긴다. 무엇으로 옮겼는지가 아니라 옮겨졌는지를 본다.
  const check = () => {
    if (left()) release();
  };
  scroller.addEventListener('scroll', check, { passive: true, signal: holding.signal });
  list.addEventListener('focusin', check, { signal: holding.signal });

  center();
  // 목차를 기다리거나 탭을 화살표로 고르는 동안 서랍 안의 다른 곳에 둔 초점은 빼앗지 않는다.
  if (!panel.contains(document.activeElement)) row?.focus({ preventScroll: true });
  observer.observe(list);
  observer.observe(panel);
  return release;
}
