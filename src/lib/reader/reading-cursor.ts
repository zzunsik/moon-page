/** 문단이 초점을 갖고 있는 시간(ms). 너무 짧으면 읽기 프로그램에 초점이 갔다 온 것이 전해지지 않는다. */
const HOLD_MS = 100;

/** 지금 초점을 잠깐 받은 문단. */
let held: HTMLElement | null = null;
let frame = 0;

/**
 * 화면 읽기 프로그램이 `find`가 주는 문단부터 읽게 한다(#212). 초점을 잠깐 주었다가 거둔다. 초점이 어디든
 * 있으면 가져가지 않는다.
 *
 * NVDA의 읽는 곳은 초점을 받은 요소로 옮겨 가고, 초점을 거두어도 그대로다. 선택이나 주소의 `#`은 따라오지
 * 않는다. 문단에 그대로 두면 화면을 새로 그릴 때 초점을 잃는다.
 */
export function readFrom(find: () => HTMLElement | null | undefined): void {
  cancelAnimationFrame(frame);
  // 사라진 단추의 초점을 본문으로 옮기는 일이 먼저 끝나게 한다.
  frame = requestAnimationFrame(() => {
    const focused = document.activeElement!;
    if (focused !== document.body && focused !== held) return;
    const paragraph = find();
    if (paragraph) hold(paragraph);
  });
}

function hold(paragraph: HTMLElement) {
  held = paragraph;
  paragraph.tabIndex = -1;
  paragraph.focus({ preventScroll: true });
  setTimeout(() => {
    const kept = document.activeElement === paragraph;
    if (kept) paragraph.blur();
    paragraph.removeAttribute('tabindex');
    if (held === paragraph) held = null;
    if (!kept) return;
    // 거두기만 하면 다음 Tab이 문서의 처음이 아니라 이 문단의 뒤에서 시작한다.
    const { body } = document;
    body.tabIndex = -1;
    body.focus({ preventScroll: true });
    body.removeAttribute('tabindex');
  }, HOLD_MS);
}
