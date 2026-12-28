import { focusAside, restoreTabStart } from './tab-start';

/** 문단이 초점을 갖고 있는 시간(ms). 너무 짧으면 읽기 프로그램에 초점이 갔다 온 것이 전해지지 않는다. */
const HOLD_MS = 100;

/** 지금 초점을 잠깐 받은 문단. */
let held: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * 화면 읽기 프로그램이 `find`가 주는 문단부터 읽게 한다(#212). 초점을 잠깐 주었다가 거둔다. 초점이 어디든
 * 있으면 가져가지 않는다. `find`가 `'later'`를 주면 다음 프레임에 다시 묻는다. 돌려준 함수를 부르면 그만둔다.
 *
 * NVDA의 읽는 곳은 초점을 받은 요소로 옮겨 가고, 초점을 거두어도 그대로다. 선택이나 주소의 `#`은 따라오지
 * 않는다. 문단에 그대로 두면 화면을 새로 그릴 때 초점을 잃는다.
 */
export function readFrom(find: () => HTMLElement | null | undefined | 'later'): () => void {
  let frame = 0;
  const look = () => {
    const focused = document.activeElement!;
    if (focused !== document.body && focused !== held) return;
    const paragraph = find();
    if (paragraph === 'later') frame = requestAnimationFrame(look);
    else if (paragraph) hold(paragraph);
  };
  // 사라진 단추의 초점을 본문으로 옮기는 일이 먼저 끝나게 한다.
  frame = requestAnimationFrame(look);
  return () => cancelAnimationFrame(frame);
}

function hold(paragraph: HTMLElement) {
  release();
  held = paragraph;
  paragraph.tabIndex = -1;
  focusAside(paragraph);
  timer = setTimeout(release, HOLD_MS);
  // 독자가 먼저 움직이면 초점을 주지 않았을 때와 같게 한다. 브라우저가 그 키나 누르기를 처리하기 전에 거둔다.
  addEventListener('keydown', releaseOnKey, true);
  addEventListener('pointerdown', release, true);
}

function release() {
  if (!held) return;
  const paragraph = held;
  held = null;
  clearTimeout(timer);
  removeEventListener('keydown', releaseOnKey, true);
  removeEventListener('pointerdown', release, true);
  const kept = document.activeElement === paragraph;
  if (kept) paragraph.blur();
  paragraph.removeAttribute('tabindex');
  if (!kept) return;
  // 다음 Tab이 시작할 자리는 `tab-start.ts`가 되살린다.
  const { body } = document;
  body.tabIndex = -1;
  focusAside(body);
  body.removeAttribute('tabindex');
}

function releaseOnKey(event: KeyboardEvent) {
  release();
  // App이 이 키를 볼 때는 문단이 아직 초점을 갖고 있었다.
  restoreTabStart(event);
}
